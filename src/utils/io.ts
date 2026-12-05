import { readFileSync } from 'node:fs';
import { resolveFrom } from './runtimeFs';

export const txtToArray = (base: string, path: string) =>
	readFileSync(resolveFrom(base, path), { encoding: 'utf-8' })
		.split(/\r?\n/)
		.filter((line) => line.length > 0);
