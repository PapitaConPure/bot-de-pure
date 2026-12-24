import Mongoose from 'mongoose';
import _Int32 from 'mongoose-int32';
import Logger from '@/utils/logs';
import { type AttemptManyTimesOptions, attemptManyTimes, Backoff } from '@/utils/promises';
import { shuffle } from '@/utils/random';

const { debug, warn, error, fatal } = Logger('DEBUG', 'Queue');

const Int32 = _Int32.loadType(Mongoose);
const TypeSafeInt32 = Int32 as unknown as typeof Number;

/**Defines a database-backed queue of numbers.*/
const QueueSchema = new Mongoose.Schema(
	{
		/**The queue's unique ID.*/
		queueId: {
			type: String,
			required: true,
			unique: true,
			minLength: [1, 'La ID de la cola no puede estar vacía.'],
		},
		/**The queue's number members.*/
		content: {
			type: [Number],
			required: true,
		},
		/**The member traversal counter.*/
		__count: {
			type: TypeSafeInt32,
			default: 0,
		},
	},
	{
		methods: {
			regenerate(queueGenOptions?: QueueGenerationOptions): void {
				this.__count = 0;
				this.content = generateQueueValues(queueGenOptions);
			},
			getNext(): QueueItem {
				const item = this.content[this.__count];
				if (item == null) throw new Error('Queue is exhausted');
				this.__count++;
				return item;
			},
			tryGetNext(): { success: true; item: QueueItem } | { success: false } {
				const item = this.content[this.__count];
				if (item == null) return { success: false };

				this.__count++;

				return { success: true, item };
			},
		},
		optimisticConcurrency: true,
	},
);

const QueueModel = Mongoose.model('Queue', QueueSchema);

export type QueueDocument = InstanceType<typeof QueueModel>;

interface QueueQuery {
	queueId: string;
}

interface QueueGenerationOptions {
	length?: number;
	mapFn?: (index: number) => number;
	sort?: QueueSortFn;
}

interface QueueOptions extends QueueQuery, QueueGenerationOptions {}

type QueueItem = number;

type QueueSortFn = (queue: QueueItem[]) => QueueItem[];

const valueSort = (a: QueueItem, b: QueueItem) => a - b;
const valueSortRev = (a: QueueItem, b: QueueItem) => b - a;

/**Provides a collection of predefined queue sorting modes.*/
export const QueueSorts = {
	/**Does not sort the generated queue elements. All elements will be retrieved in the same order they were generated.*/
	None: (queue) => queue,
	/**Inverts the order in which the queue elements were initially generated.*/
	Reverse: (queue) => queue.reverse(),
	/**Sorts the queue elements based on lexicographic value in ascending order.*/
	Lex: (queue) => queue.sort(),
	/**Sorts the queue elements based on reverse lexicographic value in descending order.*/
	LexRev: (queue) => queue.sort().reverse(),
	/**Sorts the queue elements based on their value in ascending order.*/
	Value: (queue) => queue.sort(valueSort),
	/**Sorts the queue elements based on their value in descending order.*/
	ValueRev: (queue) => queue.sort(valueSortRev),
	/**Sorts the queue elements randomly.*/
	Random: (queue) => {
		shuffle(queue);
		return queue;
	},
} as const satisfies Record<string, QueueSortFn>;

function generateQueueValues(queueGenOptions?: QueueGenerationOptions): QueueItem[] {
	const {
		length = 1,
		mapFn = (i) => i,
		sort = QueueSorts.None,
	} = queueGenOptions ?? ({} as QueueGenerationOptions);

	const safeLength = Number.isFinite(length) ? Math.max(1, Math.floor(length)) : 1;

	if (typeof mapFn !== 'function') throw new TypeError('"mapFn" must be a function.');

	const queue = Array.from({ length: safeLength }, (_, k) => mapFn(k));

	return sort(queue);
}

/**
 * Generates a new queue without writing it to the database.
 *
 * You might want to use {@link getQueueItem} instead of directly calling this function yourself.
 * @param options Queue definition and generation options.
 * @returns The newly created queue's Mongoose document.
 */
export function createQueue(options: QueueOptions): QueueDocument {
	const { queueId, ...queueGenOptions } = options;
	return new QueueModel({
		queueId,
		content: generateQueueValues(queueGenOptions),
	});
}

/**
 * Writes the specified queue document to the database.
 * @param queue The queue to save.
 */
export async function saveQueue(queue: QueueDocument): Promise<void> {
	await queue.save();
}

/**
 * Consumes the next item in the queue, and writes this change to the database.
 *
 * If the queue does not exist or is exhausted, it will be created or regenerated respectively, based on the provided queue generation values.
 * @param options Queue definition and generation options.
 * @returns The consumed queue item.
 */
export async function getQueueItem(
	options: QueueOptions,
	reattemptOverrides: Omit<Partial<AttemptManyTimesOptions<QueueItem>>, 'task'> = {},
): Promise<QueueItem> {
	const { queueId, ...queueGenOptions } = options;
	const queueQuery = { queueId };

	return attemptManyTimes({
		task: async () => {
			const queue = (await QueueModel.findOne(queueQuery)) || createQueue(options);

			debug(`queue content = ${queue.content}`);

			const result = queue.tryGetNext();

			let item: QueueItem;
			if (result.success) item = result.item;
			else {
				queue.regenerate(queueGenOptions);
				item = queue.getNext();
			}

			await queue.save();
			return item;
		},
		attempts: 3,
		baseDelayMs: 1000,
		backoff: Backoff.Exponential(2, { jitterSpace: 'totalFactor', jitterAmount: 0.5 }),
		onEachCatch(remaining, err) {
			if (
				err instanceof Mongoose.Error.VersionError
				|| (err instanceof Mongoose.mongo.MongoServerError && err.code === 11000)
			) {
				warn(
					`Failed to get a queue item due to an error. ${remaining} attempts remaining...`,
				);
				error(err);
				return;
			}

			warn('Failed to get a queue item due to a fatal error.');
			fatal(err);
		},
		...reattemptOverrides,
	});
}
