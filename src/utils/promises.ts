import { clamp, sleep } from './misc';
import { randRange } from './random';

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	return Promise.race([
		promise,
		new Promise<T>((_, reject) => setTimeout(() => reject(new Error('Timeout')), ms)),
	]);
}

export function makeTimeoutRejectionPromise(ms: number = 20_000): Promise<never> {
	return new Promise<never>((_, reject) =>
		setTimeout(() => reject(new Error('DB took too long')), ms),
	);
}

interface LinearDelayScalingData {
	step: number;
	jitter?: DelayJitterDefinition;
}

interface ExponentialDelayScalingData {
	factor: number;
	jitter?: DelayJitterDefinition;
}

interface DelayJitterDefinition {
	jitterAmount: number;
	jitterSpace: 'incrementFactor' | 'totalFactor' | 'incrementPercent' | 'totalPercent' | 'ms';
}

interface BaseDelayScalingDefinition<T extends string> {
	type: T;
}

interface LinearDelayScalingDefinition
	extends BaseDelayScalingDefinition<'Linear'>,
		LinearDelayScalingData {}

interface ExponentialDelayScalingDefinition
	extends BaseDelayScalingDefinition<'Exponential'>,
		ExponentialDelayScalingData {}

interface CustomDelayScalingDefinition extends BaseDelayScalingDefinition<'Custom'> {
	argument: (previousMs: number, attempt: number) => number;
}

type DelayScalingDefinition =
	| LinearDelayScalingDefinition
	| ExponentialDelayScalingDefinition
	| CustomDelayScalingDefinition;

interface attemptManyTimesOptions<TResult> {
	task: () => Promise<TResult>;
	attempts: number;
	baseDelayMs?: number;
	maxDelayMs?: number;
	delayScaling?: DelayScalingDefinition;
	shouldRetry?: (result: TResult) => boolean;
	onEachCatch?: (remaining: number, err: Error) => void;
	onReattempt?: (remaining: number) => void;
	getFallback?: () => TResult | Promise<TResult>;
}

export async function attemptManyTimes<TResult>(
	options: attemptManyTimesOptions<TResult>,
): Promise<TResult> {
	const {
		task,
		attempts: maxAttempts = 3,
		baseDelayMs = 0,
		maxDelayMs = Number.MAX_VALUE,
		delayScaling,
		shouldRetry,
		onEachCatch,
		onReattempt,
		getFallback,
	} = options;

	if (maxAttempts < 1) throw new RangeError('Max attempt count must be at least 1.');

	let previousMs = 0;
	for (let attempt = 1; attempt <= maxAttempts; attempt++) {
		const remainingAttempts = maxAttempts - attempt;

		let result: TResult;
		try {
			result = await task();
		} catch (err) {
			onEachCatch?.(remainingAttempts, Error.isError(err) ? err : new Error(`${err}`));

			if (remainingAttempts <= 0) return getFallbackOrThrow(err);

			await beginReattempt();
			continue;
		}

		if (!shouldRetry?.(result)) return result;

		if (remainingAttempts <= 0)
			return getFallbackOrThrow(
				new Error('The task concluded successfully, but produced an unwanted result.'),
			);

		await beginReattempt();

		async function beginReattempt(): Promise<void> {
			onReattempt?.(remainingAttempts);

			const rawDelayMs = calculateNextAttemptDelay(
				baseDelayMs,
				previousMs,
				attempt,
				delayScaling,
			);
			const jitteredDelayMs = calculateJitter(rawDelayMs, previousMs, delayScaling);
			const delayMs = clamp(jitteredDelayMs, 0, maxDelayMs);

			if (delayMs > 0) await sleep(delayMs);
			previousMs = rawDelayMs;
		}
	}

	return undefined as never;

	function getFallbackOrThrow(err: Error): TResult | Promise<TResult> {
		if (getFallback) return getFallback();
		throw err;
	}
}

function calculateNextAttemptDelay(
	baseDelayMs: number,
	previousMs: number,
	attempt: number,
	definition?: DelayScalingDefinition,
): number {
	let unboundMs: number;
	switch (definition?.type) {
		case 'Linear':
			unboundMs = attempt === 1 ? baseDelayMs : previousMs + definition.step;
			break;
		case 'Exponential':
			unboundMs = attempt === 1 ? baseDelayMs : previousMs * definition.factor;
			break;
		case 'Custom':
			unboundMs = definition.argument(previousMs, attempt);
			break;
		default:
			unboundMs = 0;
			break;
	}

	return unboundMs;
}

function calculateJitter(
	delayMs: number,
	previousMs: number,
	definition?: DelayScalingDefinition,
): number {
	let jitter: DelayJitterDefinition | undefined;

	switch (definition?.type) {
		case 'Linear':
		case 'Exponential':
			jitter = definition.jitter;
			break;
	}

	if (!jitter) return delayMs;

	const variation = randRange(-1, 1);
	let jitterArgument: number;

	switch (jitter.jitterSpace) {
		case 'incrementPercent':
		case 'totalPercent':
			jitterArgument = jitter.jitterAmount * 0.01;
			break;
		default:
			jitterArgument = jitter.jitterAmount;
			break;
	}

	switch (jitter.jitterSpace) {
		case 'incrementFactor':
		case 'incrementPercent': {
			const increment = delayMs - previousMs;
			return previousMs + increment * (1 + variation * jitterArgument);
		}
		case 'totalFactor':
		case 'totalPercent':
			return delayMs * (1 + variation * jitterArgument);
		case 'ms':
			return delayMs + variation * jitterArgument;
	}
}
