import { ActivityType, type Client } from 'discord.js';
import { getQueueItem, QueueSorts } from '@/models/queues';
import { txtToArray } from '@/utils/io';
import Logger from '@/utils/logs';
import { randRange } from '@/utils/random';
import {
	formatSpecialDateMessage,
	getSpecialDateMessages,
	parsePresenceSpecialDates,
} from './specialDates';

const { debug, warn, error } = Logger('DEBUG', 'Presence');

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
export async function modifyPresence(client: Client, steps: number = 0): Promise<void> {
	try {
		const status = await getStatusMessage();

		client.user?.setActivity({
			type: ActivityType.Custom,
			name: 'customstatus',
			state: `🥔 ${status}`,
		});
	} catch (err) {
		error(err);
	}

	//Schedule next activity update
	const [minInterval, maxInterval] = PRESENCE_TICK_INTERVAL_RANGE;
	const stepTime = randRange(minInterval, maxInterval);
	setTimeout(modifyPresence, 60e3 * stepTime, client, steps + 1);
}

async function getStatusMessage(): Promise<string> {
	const now = new Date(Date.now());
	const specialMessages = getSpecialDateMessages(presence.specialDates, now);

	if (specialMessages?.length) {
		const queueIndex = await getQueueItem({
			queueId: 'presenceSpecialStatus',
			length: specialMessages.length,
			sort: QueueSorts.Random,
		});

		const specialMessage = specialMessages[queueIndex];
		debug(`queueIndex = ${queueIndex}`);
		debug(`specialMessage = ${specialMessage}`);
		if(specialMessage)
			return formatSpecialDateMessage(specialMessage, now);
	} else {
		const queueIndex = await getQueueItem({
			queueId: 'presenceStatus',
			length: presence.status.length,
			sort: QueueSorts.Random,
		});

		return presence.status[queueIndex];
	}

	return '';
}
