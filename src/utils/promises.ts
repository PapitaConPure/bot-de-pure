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

interface attemptManyTimesOptions<TResult> {
	task: () => Promise<TResult>;
	attempts: number;
	onEachCatch?: (remaining: number, err: Error) => void;
	onReattempt?: (remaining: number) => void;
	getFallback?: () => TResult;
}

export async function attemptManyTimes<TResult>(
	options: attemptManyTimesOptions<TResult>,
): Promise<TResult> {
	let { attempts = 3 } = options;

	if (attempts < 1) throw new RangeError('Invalid repetitions.');

	const { task, onEachCatch, onReattempt, getFallback } = options;

	while (attempts-- > 0) {
		try {
			const result = await task();
			return result;
		} catch (err) {
			onEachCatch?.(attempts, Error.isError(err) ? err : new Error(err));
			if (attempts <= 0) {
				if (getFallback) return getFallback();
				throw err;
			}
			onReattempt?.(attempts);
		}
	}

	return undefined as never;
}
