import { join } from 'node:path';
import { GlobalFonts, type Image, loadImage } from '@napi-rs/canvas';
import chalk from 'chalk';
import { getUnixTime } from 'date-fns';
import type {
	Client,
	Collection,
	GuildTextBasedChannel,
	RESTPostAPIApplicationCommandsJSONBody,
} from 'discord.js';
import { REST } from 'discord.js';
import { Routes } from 'discord-api-types/v9';
import { setupMongooseAndConnect } from '@/core/db';
import { fetchSystemsResponsesFromFiles } from '@/responses/commons/sysResDiscovery';
import { registerSystemsResponses } from '@/responses/commons/sysResRegistry';
import { cleanupPurevoiceSystems } from '@/systems/others/purevoice';
import { initializeWebhookMessageOwners } from '@/utils/discordagent';
import { setupAppEmojis } from '@/utils/emojis';
import { fetchAllGuildMembers } from '@/utils/guildratekeeper';
import Logger from '@/utils/logs';
import { withTimeout } from '@/utils/promises';
import { fetchActionsFromFiles } from '../actions/commons/actionDiscovery';
import { registerActions } from '../actions/commons/actionRegistry';
import { fetchCommandsFromFiles } from '../commands/commons/commandDiscovery';
import { registerCommands } from '../commands/commons/commandRegistry';
import puré from '../core/puréRegistry';
import botStatus from '../data/botStatus.json';
import {
	discordToken,
	getHostName,
	globalConfigs,
	prefixes,
	remoteStartup,
	resolveHost,
} from '../data/globalProps';
import serverIds from '../data/serverIds.json';
import PrefixPairs from '../models/prefixpair';
import { PureTable, type PureTableSchemaType, pureTableAssets } from '../models/puretable';
import UserConfigModel from '../models/userconfigs';
import { feedTagSubscriptionsCache, setupFeedUpdateStack } from '../systems/booru/boorufeed';
import { auditSystem } from '../systems/others/auditor';
import { initializeMessageCascades } from '../systems/others/messageCascades';
import { processReminders } from '../systems/others/remindersScheduler';
import { modifyPresence, trySetLoadingPresence } from '../systems/presence/presence';

const { debug, info, warn, error, catastrophic } = Logger('INFO', 'Startup');
const { debug: slashDebug } = Logger('WARN', 'SlashStartup');
const { debug: prefixDebug } = Logger('WARN', 'PrefixesStartup');
const { debug: feedDebug } = Logger('WARN', 'FeedStartup');

export async function onStartup(client: Client) {
	globalConfigs.maintenance = '1';

	info(chalk.cyan('Obtaining hostname...'));
	await resolveHost({
		fallback: 'Desconocido',
		onFailure: () => warn('Failed to get hostname. Set a default name instead.'),
	});
	debug(`Hostname: ${getHostName()}`);

	info('Trying to set "loading" presence...');
	await trySetLoadingPresence(client);

	info(chalk.magenta('Setting up emoji definitions...'));
	await setupAppEmojis();

	info(chalk.magenta('Fetching Discord guild members...'));
	await fetchAllGuildMembers();

	info(chalk.bold.magentaBright('Compiling Commands...'));
	const commands = await fetchCommandsFromFiles();
	registerCommands(commands, false);

	info(chalk.bold.magentaBright('Compiling Actions...'));
	const actions = await fetchActionsFromFiles();
	registerActions(actions, false);

	info(chalk.bold.magentaBright('Compiling Auto-Systems...'));
	const systemResponses = await fetchSystemsResponsesFromFiles();
	registerSystemsResponses(systemResponses, false);

	if (remoteStartup) info('Everything will be set up for a production environment.');
	else info('Everything will be set up for a development environment.');

	info('Loading Slash and Context Commands...');
	const restGlobal = new REST({ version: '9' }).setToken(discordToken);
	const commandData = (
		puré.slash as Collection<string, RESTPostAPIApplicationCommandsJSONBody>
	).concat(puré.contextMenu);

	try {
		if (!client.application)
			return catastrophic(
				new ReferenceError("'client.application' was not properly defined."),
			);

		await restGlobal.put(Routes.applicationCommands(client.application.id), {
			body: commandData,
		});

		slashDebug(`Registered Commands:`, restGlobal);
	} catch (err) {
		warn(chalk.bold.redBright('Failed to load Slash and/or Contextual Commands.'));
		error(err);
	}

	info('Calculating seed and time (compatibility)...');
	const currentTime = Date.now();
	globalConfigs.startupTime = currentTime;
	globalConfigs.seed = currentTime / 60000;

	info('Indexing special "slot" channels...');
	(
		await Promise.all([
			client.guilds.cache.get(serverIds.slot1),
			client.guilds.cache.get(serverIds.slot2),
			client.guilds.cache.get(serverIds.slot3),
		])
	).forEach((guild, i) => {
		globalConfigs.slots[`slot${i + 1}`] = guild;
	});
	globalConfigs.logch = globalConfigs.slots.slot1.channels.resolve(
		'870347940181471242',
	) as GuildTextBasedChannel;

	//Cargado de datos de base de datos
	info('Loading database...');
	debug('Connecting to cluster...');
	setupMongooseAndConnect();

	debug('Fetching documents...');
	const [prefixPairs, userConfigs] = await Promise.all([
		PrefixPairs.find({}),
		UserConfigModel.find({}),
	]);

	debug('Setting up prefixes...');
	prefixPairs.forEach((pp) => {
		prefixes[pp.guildId] = {
			raw: pp.pure.raw,
			regex: pp.pure.regex,
		};
	});
	prefixDebug.table(prefixes);

	debug('Setting up Message Cascades...');
	await initializeMessageCascades();

	debug('Setting up PuréVoice System...');
	await cleanupPurevoiceSystems();

	debug('Setting up Feed Subscriptions...');
	userConfigs.forEach((config) => {
		const suscriptions = new Map<string, string[]>();
		for (const [chId, tags] of config.feedTagSuscriptions) suscriptions.set(chId, tags);
		feedTagSubscriptionsCache.set(config.userId, suscriptions);
	});
	feedDebug({ feedTagSuscriptionsCache: feedTagSubscriptionsCache });

	debug('Setting up Reminders...');
	await processReminders();

	debug('Setting up Webhook Message Owners...');
	await initializeWebhookMessageOwners();

	debug('Setting up PuréTable...');
	const puretable = (await PureTable.findOne({})) ?? new PureTable();
	puretable.cells = [...puretable.cells].map((arr) =>
		[...(arr as unknown as string[])].map((cell: string) =>
			client.emojis.cache.get(cell) ? cell : pureTableAssets.defaultEmote,
		),
	) as unknown as PureTableSchemaType['cells'];
	const uniqueEmoteIds = new Set<string>();
	const pendingEmoteCells: Promise<{ id: string; image: Image }>[] = [];
	puretable.cells.flat().forEach((cell) => uniqueEmoteIds.add(`${cell}`));

	async function getEmoteCell(id: string) {
		const emoji = client.emojis.cache.get(id);
		if (!emoji)
			throw new Error('Emoji unexpectedly not found even after emoji cleanup for PuréTable.');

		const image = await withTimeout(
			loadImage(emoji.imageURL({ extension: 'png', size: 64 })),
			20_000,
		);

		return { id, image };
	}

	for (const id of uniqueEmoteIds) pendingEmoteCells.push(getEmoteCell(id));
	const [, pureTableImage, emoteCells] = await Promise.all([
		puretable.save(),
		loadImage('https://i.imgur.com/hp8pV81.png'),
		(async () => {
			const results = await Promise.allSettled(pendingEmoteCells);
			return results
				.filter((result) => result.status === 'fulfilled')
				.map((result) => result.value);
		})(),
	]);
	pureTableAssets.image = pureTableImage;
	globalConfigs.loademotes = {};
	for (const cell of emoteCells)
		Object.defineProperty(globalConfigs.loademotes, cell.id, { value: cell.image });

	debug('Initializing periodic user presence changes.');
	modifyPresence(client);

	info('Registering fonts...');
	GlobalFonts.registerFromPath(
		join(__dirname, '..', 'assets', 'fonts', 'Alice-Regular.ttf'),
		'headline',
	);
	GlobalFonts.registerFromPath(
		join(__dirname, '..', 'assets', 'fonts', 'cuyabra.otf'),
		'cuyabra',
	);
	GlobalFonts.registerFromPath(
		join(__dirname, '..', 'assets', 'fonts', 'teen bd.ttf'),
		'cardname',
	);
	GlobalFonts.registerFromPath(
		join(__dirname, '..', 'assets', 'fonts', 'kirsty rg.otf'),
		'cardclass',
	);
	GlobalFonts.registerFromPath(
		join(__dirname, '..', 'fonts', 'asap-condensed.semichalk.bold.ttf'),
		'cardbody',
	);
	GlobalFonts.registerFromPath(join(__dirname, '..', 'fonts', 'BebasNeue_1.otf'), 'bebas');
	GlobalFonts.registerFromPath(join(__dirname, '..', 'fonts', 'DINPro-Cond.otf'), 'dinpro');

	globalConfigs.maintenance = '';
	info('Bot is up and running!');
	auditSystem(
		'Bot conectado y funcionando',
		{ name: 'Host', value: getHostName(), inline: true },
		{ name: 'N. de versión', value: botStatus.version.number, inline: true },
		{ name: 'Fecha', value: `<t:${getUnixTime(new Date(Date.now()))}:f>`, inline: true },
	);

	await setupFeedUpdateStack();
}
