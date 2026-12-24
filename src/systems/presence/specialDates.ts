import { UTCDate } from '@date-fns/utc';
import { getDate, getMonth } from 'date-fns';
import { txtToArray } from '@/utils/io';
import Logger from '@/utils/logs';

const { fatal } = Logger('WARN', 'PresenceSpecialDate');

export type AtLeastOnePresenceMessage = [string, ...string[]];
export type PresenceRecurringSpecialDateKey = `${string}-${string}`;
export type PresenceYearSpecificSpecialDateKey = `${string}-${string}-${string}`;
export type PresenceSpecialDateKey =
	| PresenceRecurringSpecialDateKey
	| PresenceYearSpecificSpecialDateKey;
export interface PresenceSpecialDate {
	date: PresenceSpecialDateKey;
	messages: AtLeastOnePresenceMessage;
}

const dateRegex = /^#\s*(?:(\d{4})-)?(\d{2})-(\d{2})$/;

function parseDateLine(match: RegExpExecArray): PresenceSpecialDateKey {
	const [expression, year, month, day] = match;

	const yearKey = year ? (year.length === 4 ? year : `20${year}`) : '';
	const monthKey = month.padStart(2, '0');
	const dayKey = day.padStart(2, '0');

	const monthNumber = +month;
	const dayNumber = +day;
	const validationDate = new UTCDate(year ? +yearKey : 2000, monthNumber - 1, dayNumber);
	if (getMonth(validationDate) !== monthNumber - 1 || getDate(validationDate) !== dayNumber) {
		const err = new Error(
			`Invalid special date expression: "${expression}", at: ${match.index}`,
		);
		return fatal(err);
	}

	return `${year ? `${yearKey}-` : ''}${monthKey}-${dayKey}`;
}

/**
 * Parses special-date declarations and their associated messages.
 * @param path The file to parse.
 * @returns A collection that maps special date keys to special date messages.
 */
export function parsePresenceSpecialDates(path: string): PresenceSpecialDate[] {
	const result: PresenceSpecialDate[] = [];

	const lines = txtToArray(import.meta.url, path);
	let currentDate: PresenceSpecialDateKey | undefined;

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line) continue;

		const match = dateRegex.exec(line);
		if (match) {
			currentDate = parseDateLine(match);
			continue;
		}

		if (line.startsWith('#') || !currentDate) continue;

		const entry = result.find((entry) => entry.date === currentDate);

		if (entry) entry.messages.push(line);
		else result.push({ date: currentDate, messages: [line] });
	}

	return result;
}

function parseDiff(component: number, other?: string): string | null {
	const otherArg = other != null ? +other : Number.NaN;
	if (Number.isNaN(otherArg)) return null;
	return `${component - otherArg}`;
}

const parseDateComponentExpression = (component: number, other?: string): string =>
	parseDiff(component, other) ?? `${component}`;

const parseYearExpression = (today: Date, other?: string) =>
	parseDateComponentExpression(today.getUTCFullYear(), other);
const parseMonthExpression = (today: Date, other?: string) =>
	parseDateComponentExpression(today.getUTCMonth() + 1, other);
const parseDayExpression = (today: Date, other?: string) =>
	parseDateComponentExpression(today.getUTCDate(), other);

const templateRegex = /\{(year|month|day)(?:-(\d{1,4}))?\}/gi;

/**Replaces date template expressions.*/
export function formatSpecialDateMessage(message: string, today: Date): string {
	return message.replace(templateRegex, (_, nameExpr: string, otherExpr: string) => {
		switch (nameExpr.toLowerCase()) {
			case 'year':
				return parseYearExpression(today, otherExpr);
			case 'month':
				return parseMonthExpression(today, otherExpr);
			case 'day':
				return parseDayExpression(today, otherExpr);
			default: {
				const err = new Error('Invalid expression.');
				return fatal(err);
			}
		}
	});
}

/**
 * Gets the special messages for today, preferring year-specific dates.
 * @param specialDates The collection of special date messages to retrieve from.
 * @param today The {@link Date} of today.
 * @returns A list of strings, or `undefined` if the special date key wasn't registered.
 */
export function getSpecialDateMessages(
	specialDates: PresenceSpecialDate[],
	today: Date,
): AtLeastOnePresenceMessage | undefined {
	const yearKey = `${today.getUTCFullYear()}`;
	const monthKey = `${today.getUTCMonth() + 1}`.padStart(2, '0');
	const dayKey = `${today.getUTCDate()}`.padStart(2, '0');

	const yearSpecificDateKey = `${yearKey}-${monthKey}-${dayKey}` as PresenceSpecialDateKey;
	const recurringDateKey = `${monthKey}-${dayKey}` as PresenceSpecialDateKey;

	const entries = specialDates.filter(
		(entry) => entry.date === yearSpecificDateKey || entry.date === recurringDateKey,
	);

	if (!entries) return;

	return entries.flatMap((entry) => entry.messages) as AtLeastOnePresenceMessage;
}
