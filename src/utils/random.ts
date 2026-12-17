import { globalConfigs } from '@/data/globalProps';

export interface WeightedDecision<TValue> {
	value: TValue;
	weight: number;
}

/**
 * @description
 * Selects a value from a list of weighted options using a random distribution.
 *
 * Each option's probability is proportional to its `weight` relative to the total weight.
 * For example, an option with weight `2` is twice as likely to be selected as an option with weight `1`.
 * @param options An array of weighted options to choose from.
 * @returns The randomly selected value based on weight, or `undefined` if no options are provided.
 *
 * @example
 * const result = makeWeightedDecision([
 *   { value: 'common', weight: 80 },
 *   { value: 'rare', weight: 15 },
 *   { value: 'legendary', weight: 5 }
 * ]);
 *
 * // 'common' is most likely, 'legendary' is least likely
 * console.log(result);
 */
export function makeWeightedDecision<TValue = unknown>(
	options: readonly WeightedDecision<TValue>[],
): TValue {
	if (!options.length) return undefined as TValue;

	const optionCount = options.length;

	let totalWeight = 0;
	for (const option of options) totalWeight += option.weight;

	if (totalWeight === 0) {
		const r = Math.floor(Math.random() * optionCount);
		return options[r].value;
	}

	let r = Math.random() * totalWeight;
	for (const option of options) {
		if (r < option.weight) return option.value;
		r -= option.weight;
	}

	return options[optionCount - 1].value;
}

/**
 * @description Devuelve un valor aleatorio entre 0 y otro valor.
 * @param maxExclusive Máximo valor; excluído del resultado. 1 por defecto.
 * @param [round=false] Si el número debería ser redondeado hacia abajo. `true` por defecto.
 */
export function rand(maxExclusive: number, round: boolean = true) {
	maxExclusive = +maxExclusive;
	const negativeHandler = maxExclusive < 0 ? -1 : 1;
	maxExclusive = maxExclusive * negativeHandler;
	const value =
		((globalConfigs.seed + maxExclusive * Math.random()) % maxExclusive) * negativeHandler;
	return round ? Math.floor(value) : value;
}
/**
 * @description Devuelve un valor aleatorio dentro de un rango entre 2 valores.
 * @param minInclusive Mínimo valor; puede ser incluído en el resultado.
 * @param maxExclusive Máximo valor; excluído del resultado.
 * @param round Si el número debería ser redondeado hacia abajo. `false` por defecto.
 */
export function randRange(minInclusive: number, maxExclusive: number, round: boolean = true) {
	minInclusive = 1 * minInclusive;
	maxExclusive = 1 * maxExclusive;
	const range = maxExclusive - minInclusive;
	const value = minInclusive + ((globalConfigs.seed + range * Math.random()) % range);
	return round ? Math.floor(value) : value;
}

/**
 * @description Shuffles the supplied array in place using the Fisher–Yates algorithm.
 * @see https://en.wikipedia.org/wiki/Fisher%E2%80%93Yates_shuffle
 * @param arr The array to shuffle.
 */
export function shuffle<T>(arr: T[]): void {
	for (let i = arr.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[arr[i], arr[j]] = [arr[j], arr[i]];
	}
}

/**
 * @description Creates an array from the one supplied and shuffles it using the Fisher–Yates algorithm.
 * @see https://en.wikipedia.org/wiki/Fisher%E2%80%93Yates_shuffle
 * @param arr The array make a shuffled copy of.
 * @returns The shuffled array.
 */
export function toShuffled<T>(arr: readonly T[]): T[] {
	const newArr = [...arr];
	shuffle(newArr);
	return newArr;
}
