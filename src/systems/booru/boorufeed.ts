import type { BooruClient, Gelbooru, Post } from '@papitaconpure/booru-client';
import { getUnixTime, minutesToMilliseconds, secondsToMilliseconds } from 'date-fns';
import type { GuildTextBasedChannel, Snowflake } from 'discord.js';
import { MessageFlags } from 'discord.js';
import type { AnyBulkWriteOperation } from 'mongoose';
import { ClientNotFoundError, client } from '@/core/client';
import { globalConfigs } from '@/data/globalProps';
import { FeedConfigModel, type FeedDocument, type FeedSchemaType } from '@/models/feeds';
import type { PostFormatData, Subscription } from '@/systems/booru/boorusend';
import {
	cleanPostAttachmentRecords,
	formatBooruPostMessage,
	notifyUsers,
} from '@/systems/booru/boorusend';
import { auditAction, auditError } from '@/systems/others/auditor';
import { isNSFWChannel } from '@/utils/discord';
import { fetchGuildMembers } from '@/utils/guildratekeeper';
import Logger from '@/utils/logs';
import { attemptManyTimes, DelayScaling } from '@/utils/promises';
import { getMainBooruClient } from './booruclient';

const { debug, info, warn, error, fatal } = Logger('INFO', 'BooruFeed');

export interface FeedData extends PostFormatData {
	tags: string;
	lastFetchedAt?: Date;
	faults?: number;
}

/**Global cache for user feed tag subscriptions.*/
export const feedTagSubscriptionsCache: Map<Snowflake, Map<Snowflake, string[]>> = new Map();

/**Base update interval for feeds before accounting for chunk subdivision.*/
export const FEED_UPDATE_INTERVAL = minutesToMilliseconds(30);
/**How many Posts can a Feed request from a Booru at a time.*/
export const FEED_UPDATE_MAX_POST_COUNT = 32;
/**Maximum Feed count a chunk can contain before needing a new subdivision.*/
export const FEED_CHUNK_MAX_SIZE = 5;

/**Represents a collection of chunks to be batch-fetched together during Feed updates within a certain time period.*/
export interface FeedChunk {
	feeds: Map<string, FeedDocument>;
	tid: NodeJS.Timeout | null;
	timestamp: Date | null;
}

async function updateBooruFeeds(feedChunk: FeedChunk): Promise<void> {
	const booru = getMainBooruClient();
	if (!booru) return;

	const startMs = Date.now();
	debug(`Received a request to update Booru Feeds at ${new Date(startMs)}.`);

	const refreshedFeedChunk = await attemptManyTimes({
		task: () => refetchFeedChunk(feedChunk),
		attempts: 3,
		onEachCatch: (remaining) =>
			warn(`Failed to refresh Booru Feed chunk. ${remaining} attempts left...`),
		getFallback: () => null,
	});

	if (!refreshedFeedChunk) {
		const delayMs = Date.now() - startMs;
		error(
			new Error(
				`Failed to refresh Booru Feed chunk after ${delayMs}ms (${delayMs / 1000}s).`,
			),
			`keys: ${[...(feedChunk.feeds?.keys?.() ?? [])].join(', ')}`,
		);

		const nextMs = Math.max(10_000, FEED_UPDATE_INTERVAL - delayMs);
		setTimeout(updateBooruFeeds, nextMs, feedChunk);
		debug(
			`Next Booru Feed update request should have been programmed at ${new Date(Date.now() + nextMs)}.`,
		);

		auditAction('Feeds procesados con errores', {
			name: 'Feeds',
			value: `${feedChunk.feeds.size}`,
			inline: true,
		});
		return;
	}

	feedChunk = refreshedFeedChunk;

	debug('Refreshed the Booru Feed chunk.');

	cleanPostAttachmentRecords();
	debug('Cleaned expired Booru Post attachments.');

	try {
		debug('About to update Booru Feeds.');
		await processFeeds(booru, feedChunk).catch(console.error);
	} catch (err) {
		const now = new Date(Date.now());
		const unixNow = getUnixTime(now);

		auditError(err, {
			brief: 'Error crítico al procesar Feeds',
			details: `<t:${unixNow}:F> <t:${unixNow}:R>`,
			ping: true,
		});

		error(err, 'Booru Feeds update request crashed:', now);
	} finally {
		const delayMs = Date.now() - startMs;
		info(`Concluded a request to update Booru Feeds in ${delayMs}ms (${delayMs / 1000}s).`);

		const nextMs = Math.max(10_000, FEED_UPDATE_INTERVAL - delayMs);
		setTimeout(updateBooruFeeds, nextMs, feedChunk);
		debug(
			`Next Booru Feed update request should have been programmed at ${new Date(Date.now() + nextMs)}.`,
		);
	}

	auditAction('Feeds procesados', {
		name: 'Feeds',
		value: `${feedChunk.feeds.size}`,
		inline: true,
	});
}

async function processFeeds(booru: BooruClient<Gelbooru>, feedChunk: FeedChunk) {
	if (client == null) throw new ClientNotFoundError();

	const feeds = [...feedChunk.feeds.values()];
	const bulkOps: AnyBulkWriteOperation<FeedSchemaType>[] = [];

	const guildGroups = new Map<Snowflake, FeedDocument[]>();
	for (const feed of feeds) {
		if (!guildGroups.has(feed.guildId)) guildGroups.set(feed.guildId, []);
		guildGroups.get(feed.guildId)?.push(feed);
	}

	for (const guildId of guildGroups.keys()) {
		const guild = client.guilds.cache.get(guildId);
		if (guild) await fetchGuildMembers(guild);
	}

	await Promise.all(
		feeds.map(async (feed) => {
			debug(`Processing Feed #${feed.channelId}`);

			if (client == null) throw new ClientNotFoundError();

			const guild = client.guilds.cache.get(feed.guildId);
			if (!guild) return;

			const channel = guild.channels.cache.get(feed.channelId) as
				| GuildTextBasedChannel
				| undefined;
			if (!channel) return;

			debug(
				`Identified Booru Feed #${feed.channelId} as belonging to channel "#${channel.name}" in guild "${guild.name}" (${guild.id})`,
			);

			const booruFeed = new BooruFeed(booru, feed);

			if (!booruFeed.isRunning) return;
			debug(`Feed #${feed.channelId} is running.`);

			if (!booruFeed.isProcessable) return;
			debug(`Feed #${feed.channelId} is processable.`);

			const { success, posts, newPosts } = await booruFeed.fetchPosts();
			debug(
				`Booru Feed #${channel.name} (#${feed.channelId}) tried to fetch Posts and was ${success ? 'SUCCESSFUL' : 'UNSUCCESSFUL'}.`,
			);

			if (!success) return;
			debug(
				`Booru Feed #${channel.name} (#${feed.channelId}) retrieved ${posts.length} Posts, of which ${newPosts.length} were new.`,
			);

			if (!posts.length) {
				debug(
					`Because, no Posts were retrieved for Booru Feed #${channel.name} (#${feed.channelId}), its processing will conclude as FAULTY for now.`,
				);
				const write = booruFeed.addFault();
				if (write) bulkOps.push(write);
				return;
			}

			if (!newPosts.length) {
				debug(
					`Because no new Posts were retrieved for Booru Feed #${channel.name} (#${feed.channelId}), its processing will conclude for now.`,
				);
				bulkOps.push(booruFeed.reduceFaults());
				return;
			}

			const feedSubscriptions: Subscription[] = [];

			debug(
				`Preparing candidate user Feed tag subscriptions for Booru Feed #${channel.name} (#${feed.channelId}).`,
			);
			for (const [userId, feedMap] of feedTagSubscriptionsCache) {
				const tags = feedMap.get(feed.channelId);
				if (tags) feedSubscriptions.push({ userId, followedTags: tags });
			}

			let faultedDuringSend = false;

			debug(
				`Feed #${channel.name} (#${feed.channelId}) is about to send Booru Posts ${newPosts.map((post) => post.id).join(', ')} to Discord.`,
			);
			for (const post of newPosts) {
				try {
					const { container, attachment } = await formatBooruPostMessage(
						booru,
						post,
						booruFeed,
					);

					const sent = await channel.send({
						flags: MessageFlags.IsComponentsV2,
						files: attachment != null ? [attachment] : undefined,
						components: [container],
					});

					const members = guild.members.cache;
					await notifyUsers(post, sent, members, feedSubscriptions);
					debug(
						`Booru Feed #${channel.name} (#${feed.channelId}) formatted a Post and notified users: ${post.id}`,
					);
				} catch (err) {
					faultedDuringSend = true;
					warn(`Error sending Booru Post ${post.id} in ${channel.name}`);
					error(err);

					auditError(err, {
						brief: 'Error enviando Post de Feed',
						details: `Post ${post.id} in ${channel.id}`,
					});
				}
			}

			debug(
				`Booru Feed #${channel.name} (#${feed.channelId}) ${faultedDuringSend ? 'FAILED TO SEND' : 'SUCCESSFULLY SENT'} Posts to Discord.`,
			);

			if (faultedDuringSend) {
				const write = booruFeed.addFault();
				if (write) bulkOps.push(write);
				return;
			} else bulkOps.push(booruFeed.reduceFaults());

			const update: Partial<FeedData> = {};

			if (booruFeed.faults > 0) update.faults = booruFeed.faults;
			update.lastFetchedAt = booruFeed.lastFetchedAt;

			feed.faults = booruFeed.faults;
			feed.lastFetchedAt = booruFeed.lastFetchedAt;

			bulkOps.push({
				updateOne: {
					filter: { channelId: feed.channelId },
					update: { $set: update },
				},
			});
		}),
	);

	debug.dir(bulkOps, { depth: null });

	if (bulkOps.length)
		await attemptManyTimes({
			task: () => FeedConfigModel.bulkWrite(bulkOps),
			attempts: 3,
			onEachCatch: (remaining, err) => {
				warn(`Failed Booru Feed chunk bulk-write operation. ${remaining} attempts left...`);
				warn(`Reason: ${err.message}`);
			},
		});

	debug('Finished writing to DB.');
}

function getNextBaseDelay(): number {
	const now = new Date();

	let delay =
		FEED_UPDATE_INTERVAL
		- (now.getMinutes() * 60e3 + now.getSeconds() * 1e3 + now.getMilliseconds());

	while (delay <= 0) delay += FEED_UPDATE_INTERVAL;

	delay += 30e3;
	return delay;
}

function getNextChunkDelay(
	feedBaseUpdateDelay: number,
	chunkIndex: number,
	feedChunks: FeedChunk[],
) {
	const chunkCount = feedChunks.length;
	const chunkDelay = feedBaseUpdateDelay + (FEED_UPDATE_INTERVAL * chunkIndex) / chunkCount;
	return chunkDelay > FEED_UPDATE_INTERVAL ? chunkDelay - FEED_UPDATE_INTERVAL : chunkDelay;
}

export async function setupFeedUpdateStack() {
	const feeds = await FeedConfigModel.find({});

	const shortestUpdateDelayMs = rebuildFeedChunks(feeds);
	const feedCount = feeds.length;
	const feedChunks = globalConfigs.feedChunks;
	const chunkCount = feedChunks.length;

	if (!shortestUpdateDelayMs) {
		const err = new Error("Couldn't set up Booru Feed chunks.");
		return fatal(err);
	}

	debug.dir({ feedCount, chunkCount, feedChunks, shortestUpdateDelayMs }, { depth: null });

	auditAction(
		'Se prepararon Feeds',
		{
			name: 'Primer Envío',
			value: `<t:${getUnixTime(Date.now() + shortestUpdateDelayMs)}:R>`,
			inline: true,
		},
		{ name: 'Intervalo Base', value: `${FEED_UPDATE_INTERVAL / 60e3} minutos`, inline: true },
		{
			name: 'Subdivisiones',
			value: `${chunkCount}\n-# ${feedCount} Feeds en total`,
			inline: true,
		},
	);
}

function rebuildFeedChunks(feeds: Iterable<FeedDocument>) {
	const feedMap = new Map<string, FeedDocument>();

	if (globalConfigs.feedChunks)
		globalConfigs.feedChunks.forEach(
			(feedChunks) => feedChunks.tid && clearTimeout(feedChunks.tid),
		);

	for (const feed of feeds) feedMap.set(feed.channelId, feed);

	const feedChunks = paginateFeeds(feedMap, FEED_CHUNK_MAX_SIZE);

	const feedUpdateStart = getNextBaseDelay();
	let shortestUpdateDelayMs: number | undefined;

	feedChunks.forEach((feedChunk, i) => {
		const delay = getNextChunkDelay(feedUpdateStart, i, feedChunks);

		if (!shortestUpdateDelayMs || delay < shortestUpdateDelayMs) shortestUpdateDelayMs = delay;

		feedChunk.tid = setTimeout(updateBooruFeeds, delay, feedChunk);
		feedChunk.timestamp = new Date(Date.now() + delay);
	});

	globalConfigs.feedChunks = feedChunks;

	return shortestUpdateDelayMs;
}

function paginateFeeds(map: Map<string, FeedDocument>, size: number): FeedChunk[] {
	const entries = [...map.entries()];
	const result: FeedChunk[] = [];

	for (let i = 0; i < entries.length; i += size) {
		result.push({
			feeds: new Map(entries.slice(i, i + size)),
			tid: null,
			timestamp: null,
		});
	}

	return result;
}

async function refetchFeedChunk(feedChunk: FeedChunk) {
	feedChunk.feeds = new Map(
		[
			...(await FeedConfigModel.find({
				channelId: { $in: [...feedChunk.feeds.values()].map((feed) => feed.channelId) },
			})),
		].map((feed) => [feed.channelId, feed]),
	);

	return feedChunk;
}

/**
 * @description Añade la Guild actual a la cadena de actualización de Feeds si aún no está en ella.
 * @returns La cantidad de milisegundos que faltan para actualizar el Feed añadido por primera vez, ó -1 si no se pudo agregar.
 */
export function addFeedToUpdateStack(feed: FeedDocument): number {
	const feedChunks = globalConfigs.feedChunks;

	if (feedChunks.some((feedChunk) => feedChunk.feeds.has(feed.channelId))) return 0;

	const lastChunk = feedChunks[feedChunks.length - 1];
	const feedUpdateStart = getNextBaseDelay();
	let shortestUpdateDelayMs: number | undefined;

	if (lastChunk.feeds.size < FEED_CHUNK_MAX_SIZE) {
		lastChunk.feeds.set(feed.channelId, feed);
		shortestUpdateDelayMs = +(lastChunk.timestamp ?? 0) - Date.now();
	} else {
		const newChunk: FeedChunk = {
			feeds: new Map([[feed.channelId, feed]]),
			tid: null,
			timestamp: null,
		};
		const delay = getNextChunkDelay(feedUpdateStart, feedChunks.length - 1, feedChunks);

		if (!shortestUpdateDelayMs || delay < shortestUpdateDelayMs) shortestUpdateDelayMs = delay;

		newChunk.tid = setTimeout(updateBooruFeeds, delay, newChunk);
		newChunk.timestamp = new Date(Date.now() + delay);
		feedChunks.push(newChunk);
	}

	auditAction(`Canal ${feed.channelId} incorporado a Feeds`);
	return shortestUpdateDelayMs;
}

export function updateFollowedFeedTagsCache(
	userId: Snowflake,
	channelId: Snowflake,
	newTags: string[],
): void {
	if (typeof userId !== 'string')
		throw ReferenceError('Se requiere una ID de usuario de tipo string');
	if (typeof channelId !== 'string')
		throw ReferenceError('Se requiere una ID de canal de tipo string');
	if (!Array.isArray(newTags)) throw TypeError('Las tags a incorporar deben ser un array');

	if (!feedTagSubscriptionsCache.has(userId)) feedTagSubscriptionsCache.set(userId, new Map());

	const userMap = feedTagSubscriptionsCache.get(userId) as Map<string, string[]>;

	if (!newTags.length) {
		userMap.delete(channelId);
		if (!userMap.size) feedTagSubscriptionsCache.delete(userId);
		return;
	}

	userMap.set(channelId, newTags);
}

export interface FeedOptions {
	lastFetchedAt?: Date | null;
	faults?: number | null;
	maxGeneralTags?: number | null;
	maxArtistTags?: number | null;
	maxCharacterTags?: number | null;
	maxCopyrightTags?: number | null;
	omittedTags?: string[] | null;
	icon?: string | null;
	title?: string | null;
	subtitle?: string | null;
}

export class BooruFeed {
	readonly booru: BooruClient<Gelbooru>;
	readonly #feedDocument: FeedDocument;
	readonly #omittedTagsCache: string[];

	readonly channel: GuildTextBasedChannel | null;

	constructor(booru: BooruClient<Gelbooru>, feed: FeedDocument) {
		if (!client) throw new ClientNotFoundError();

		const { guildId, channelId } = feed;

		const guild = client?.guilds.cache.get(guildId);
		const channel = guild?.channels.cache.get(channelId);

		this.booru = booru;
		this.#feedDocument = feed;
		this.#omittedTagsCache = this.#feedDocument.omitRedundantTags
			? getSimpleTagNames(this.#feedDocument.searchTags)
			: [];
		this.channel = channel?.isTextBased() ? channel : null;

		debug(`Created a BooruFeed with lastFetchedAt=${this.#feedDocument.lastFetchedAt}`);
	}

	get isProcessable() {
		return !!this.booru && !!this.channel && !!this.#feedDocument.searchTags;
	}

	get isRunning() {
		return !this.#feedDocument.faults || this.#feedDocument.faults < 10;
	}

	get lastFetchedAt() {
		return this.#feedDocument.lastFetchedAt;
	}

	get faults() {
		return this.#feedDocument.faults;
	}

	get maxGeneralTags() {
		return this.#feedDocument.maxGeneralTags;
	}

	get maxArtistTags() {
		return this.#feedDocument.maxArtistTags;
	}

	get maxCharacterTags() {
		return this.#feedDocument.maxCharacterTags;
	}

	get maxCopyrightTags() {
		return this.#feedDocument.maxCopyrightTags;
	}

	get omittedTags() {
		//Yeah it's a ref but no I won't clone it every time
		return this.#omittedTagsCache;
	}

	get icon() {
		return this.#feedDocument.icon;
	}

	get title() {
		return this.#feedDocument.title;
	}

	get subtitle() {
		return this.#feedDocument.subtitle;
	}

	get allowNSFW() {
		return this.channel ? isNSFWChannel(this.channel) : false;
	}

	/**@description Obtiene {@linkcode Post}s que no han sido publicados.*/
	async fetchPosts(): Promise<
		| { success: true; posts: Post[]; newPosts: Post[] }
		| { success: false; posts: []; newPosts: [] }
	> {
		const searchTags = this.#feedDocument.searchTags;
		try {
			const fetched = await attemptManyTimes({
				task: () => this.booru.search(searchTags, { limit: FEED_UPDATE_MAX_POST_COUNT }),
				attempts: 3,
				maxElapsedMs: minutesToMilliseconds(10),
				baseDelayMs: secondsToMilliseconds(1),
				delayScaling: DelayScaling.Exponential(2, {
					jitterSpace: 'totalFactor',
					jitterAmount: 0.5,
				}),
				onEachCatch(remaining, err) {
					debug(`Failed to fetch posts from booru. ${remaining} attempts left...`);
					debug(`Error was: ${err}`);
				},
			});

			if (!fetched.length) return { success: true, posts: [], newPosts: [] };

			fetched.reverse();
			const lastFetchedAt = new Date(this.#feedDocument.lastFetchedAt);
			const firstPost = fetched[0];
			const lastPost = fetched[fetched.length - 1];
			const mostRecentPost = firstPost.createdAt > lastPost.createdAt ? firstPost : lastPost;
			this.#feedDocument.lastFetchedAt = mostRecentPost.createdAt;

			debug.dir({
				lastFetchedAt,
				firstPostCreatedAt: firstPost.createdAt,
				lastPostCreatedAt: lastPost.createdAt,
				mostRecentPostCreatedAt: mostRecentPost.createdAt,
				thisLastFetchedAt: this.#feedDocument.lastFetchedAt,
			});

			const newPosts = fetched.filter((post) => post.createdAt > lastFetchedAt);

			return { success: true, posts: fetched, newPosts: newPosts };
		} catch (err) {
			warn('A problem occurred while fetching search results of a Feed.');
			debug({
				guildName: this.channel?.guild?.name,
				channelId: this.#feedDocument.channelId,
				feedTags: this.#feedDocument.searchTags,
			});
			error(err);

			return { success: false, posts: [], newPosts: [] };
		}
	}

	addFault(): AnyBulkWriteOperation<FeedSchemaType> | undefined {
		const channel = this.channel;
		const guild = channel?.guild;

		if (this.#feedDocument.faults >= 10) return undefined;

		auditAction(
			'Comprobando eliminación de un Feed no disponible',
			{ name: 'Servidor', value: `${guild} ?? 'No disponible'`, inline: true },
			{ name: 'Canal', value: `${channel ?? 'No disponible'}`, inline: true },
			{ name: 'Reintentos', value: `${this.faults + 1} / 10`, inline: true },
		);

		this.#feedDocument.faults++;

		return {
			updateOne: {
				filter: { channelId: this.#feedDocument.channelId },
				update: { $set: { faults: this.#feedDocument.faults } },
			},
		};
	}

	reduceFaults(): AnyBulkWriteOperation<FeedSchemaType> {
		this.#feedDocument.faults = Math.max(0, this.#feedDocument.faults - 2);

		return {
			updateOne: {
				filter: { channelId: this.#feedDocument.channelId },
				update: {
					$set: {
						faults: this.#feedDocument.faults,
						lastFetchedAt: this.#feedDocument.lastFetchedAt,
					},
				},
			},
		};
	}
}

const gelbooruPropertyTagRegex = /^(?:sort|rating|score|width|height|user|fav|pool|md5):[^\s]+$/i;
export function getSimpleTagNames(tagsString: string) {
	return tagsString
		.split(/\s+/)
		.filter((t) => t && !t.startsWith('-') && !gelbooruPropertyTagRegex.test(t));
}
