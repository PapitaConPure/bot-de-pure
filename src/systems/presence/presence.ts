import { secondsToMilliseconds } from 'date-fns';
import { ActivityType, type Client } from 'discord.js';
import { getQueueItem, QueueSorts } from '@/models/queues';
import { txtToArray } from '@/utils/io';
import Logger from '@/utils/logs';
import { Backoff } from '@/utils/promises';
import { randRange } from '@/utils/random';
import {
	type AtLeastOnePresenceMessage,
	formatSpecialDateMessage,
	getSpecialDateMessages,
	parsePresenceSpecialDates,
} from './specialDates';

const { debug, info, warn, error } = Logger('INFO', 'Presence');

const presence = {
	status: txtToArray(import.meta.url, './status.txt'),
	specialDates: parsePresenceSpecialDates('./special-dates.txt'),
};

const PRESENCE_TICK_INTERVAL_RANGE = [20, 35] as const;

export async function trySetLoadingPresence(client: Client) {
	try {
		return client.user?.setActivity({
			type: 4,
			name: 'loading',
			state: `⏳ Despertando...`,
		});
	} catch (err) {
		warn(
			'Ocurrió un error al intentar mostrar la actividad para "cargando" durante la inicialización del bot.',
		);
		error(err);
	}
}

/**
 * @description
 * Updates the presence status message displayed by Bot de Puré and reschedules the action within a certain time window.
 *
 * @copyright Imagine Breaker#6299 (`imbreaker.`) & Sassafras#3331 (`sassafras_doya`)
 */
export async function modifyPresence(client: Client): Promise<void> {
	try {
		const status = await getStatusMessage();

		client.user?.setActivity({
			type: ActivityType.Custom,
			name: 'customstatus',
			state: `🥔 ${status}`,
		});

		info(`Status changed to: ${status}`);
	} catch (err) {
		error(err);
	}

	//Schedule next activity update
	const [minInterval, maxInterval] = PRESENCE_TICK_INTERVAL_RANGE;
	const stepTime = randRange(minInterval, maxInterval);
	setTimeout(modifyPresence, 60e3 * stepTime, client);
}

async function getStatusMessage(): Promise<string> {
	const now = new Date();
	const specialMessages = getSpecialDateMessages(presence.specialDates, now);

	if (specialMessages?.length) return getSpecialStatusMessage(specialMessages, now);

	const queueIndex = await getQueueItem(
		{
			queueId: 'presenceStatus',
			length: presence.status.length,
			sort: QueueSorts.Random,
		},
		{
			attempts: 5,
			baseDelayMs: secondsToMilliseconds(2),
			maxDelayMs: secondsToMilliseconds(10),
			backoff: Backoff.Exponential(2),
		},
	);

	return presence.status[queueIndex];
}

async function getSpecialStatusMessage(
	specialMessages: AtLeastOnePresenceMessage,
	now: Date,
): Promise<string> {
	const queueIndex = await getQueueItem(
		{
			queueId: 'presenceSpecialStatus',
			length: specialMessages.length,
			sort: QueueSorts.Random,
		},
		{
			attempts: 5,
			baseDelayMs: secondsToMilliseconds(2),
			maxDelayMs: secondsToMilliseconds(10),
			backoff: Backoff.Exponential(2),
		},
	);

	const specialMessage = specialMessages[queueIndex];
	debug(`queueIndex = ${queueIndex}`);
	debug(`specialMessage = ${specialMessage}`);
	return formatSpecialDateMessage(specialMessage, now);
}
