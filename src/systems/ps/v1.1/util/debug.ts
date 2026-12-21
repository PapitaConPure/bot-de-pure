// @ts-nocheck

/* eslint-disable @typescript-eslint/no-explicit-any */

import pc from 'picocolors';
import type { Expression } from '../ast/expressions';
import { EmbedData } from '../embedData';
import { makeRGBMapper as rgb } from './terminal';
import { shortenText } from './utils';

type TextMap = (unknown: string) => string;
const col = {
	orange: rgb(237, 171, 130),
	ice: rgb(27, 247, 236),
	mint: rgb(13, 222, 191),
	peach: rgb(237, 130, 157),
} as const satisfies Record<string, TextMap>;

type UnknownRecord = Record<string, unknown>;

function isInstance(obj: unknown): boolean {
	const name = obj?.constructor?.name;
	if (!name) return false;
	return !['Object', 'Array', 'Map', 'EmbedData'].includes(name);
}

function stringifyPlainPSAST(value: unknown): string {
	let valueStr: string;

	switch (typeof value) {
		case 'number':
			valueStr = pc.yellowBright(value);
			break;
		case 'string':
			valueStr = pc.greenBright(`'${value}'`);
			break;
		case 'boolean':
			valueStr = col.orange(`${value}`);
			break;
		case 'bigint':
			valueStr = pc.yellowBright(`${value}n`);
			break;
		case 'symbol':
			valueStr = pc.italic(pc.greenBright(value.toString()));
			break;
		case 'function': {
			const fnString = value
				.toString()
				.slice(9 + value.name.length)
				.replace(/(\r?\n)+/g, '')
				.replace(/[\t ]+/g, ' ');
			valueStr = col.peach(
				`fn ${value.name != null ? col.ice(value.name) : col.mint(pc.italic('<anon>'))}${pc.gray(shortenText(fnString, 48))}`,
			);
			break;
		}
		case 'undefined':
			valueStr = pc.bold(pc.gray('undefined'));
			break;
		default:
			valueStr = `${value}`;
			break;
	}

	return valueStr;
}

function stringifySimplePSAST(
	obj: object,
	indentSize = 2,
	indent = indentSize,
	maxDepth = 8,
): string {
	if (maxDepth <= 0) return pc.gray('(...)');

	const isArray = Array.isArray(obj);
	const delims = isArray ? '[]' : '{}';
	let name = '';

	if (!isArray) {
		if (Object.hasOwn(obj, 'equals')) {
			const { equals: _, ...rest } = obj as UnknownRecord;
			obj = rest;
		}
		if (Object.hasOwn(obj, 'compareTo')) {
			const { compareTo: _, ...rest } = obj as UnknownRecord;
			obj = rest;
		}
		if (Object.hasOwn(obj, 'kind')) {
			const { kind, ...rest } = obj as UnknownRecord;
			obj = rest;
			name = pc.cyan(`${kind} `);
		}

		if (Object.keys(obj).length === 0) return name ?? pc.gray(delims);
	}

	let result = `${name}${pc.gray(delims[0])} `;

	const prefixer = isArray ? () => '' : (key: string) => `${key}: `;

	let first = true;

	for (const key in obj) {
		if (first) first = false;
		else result += pc.gray(', ');

		if (Object.hasOwn(obj, key)) {
			const value = (obj as UnknownRecord)[key];
			result += `${prefixer(key)}${stringifyPSAST(value, indentSize, indent, maxDepth - 1)}`;
		}
	}

	result += ` ${pc.gray(delims[1])}`;

	return result;
}

function stringifyPSASTMap(
	map: Map<unknown, unknown>,
	indentSize = 2,
	indent = indentSize,
	maxDepth = 8,
): string {
	if (maxDepth <= 0) return pc.gray('(...)');

	let spaces = ' '.repeat(indent);

	let result = col.orange(`Map (${col.ice(map.size)})`);

	if (map.size === 0) return result;

	result += ` ${pc.gray('{')}\n`;

	for (const [key, value] of map.entries()) {
		const stringifiedKey = stringifyPSAST(key, indentSize, indent + indentSize, maxDepth - 1);
		const stringifiedValue = stringifyPSAST(
			value,
			indentSize,
			indent + indentSize,
			maxDepth - 1,
		);
		result += `${spaces}${pc.gray(`(${stringifiedKey})`)} ${col.ice('→')} ${stringifiedValue}\n`;
	}

	spaces = ' '.repeat(indent - indentSize);
	result += `${spaces}${pc.gray('}')}`;

	return result;
}

export function stringifyPSAST(
	obj: unknown,
	indentSize = 2,
	indent = indentSize,
	maxDepth = 8,
): string {
	if (maxDepth <= 0) return pc.gray('(...)');

	if (typeof obj !== 'object') return stringifyPlainPSAST(obj);

	if (obj == null) return pc.red('null');

	if (obj instanceof Map) return stringifyPSASTMap(obj, indentSize, indent, maxDepth);

	if (obj instanceof EmbedData) return stringifyPSAST(obj.data, indentSize, indent);

	if (obj instanceof Buffer)
		return col.orange(`Buffer(${pc.greenBright(obj.BYTES_PER_ELEMENT)})`);

	if (isInstance(obj)) return col.orange(obj.toString());

	let asObj: object = obj;
	const isArray = Array.isArray(obj);
	const delims = isArray ? '[]' : '{}';
	let hasKind = false;
	let hasPositionalData = false;
	let name = '';
	let threshold = 2;

	if (!isArray) {
		hasKind = Object.hasOwn(asObj, 'kind');
		if (Object.hasOwn(asObj, 'equals')) {
			const { equals: _, ...rest } = asObj as UnknownRecord;
			asObj = rest;
		}
		if (Object.hasOwn(asObj, 'compareTo')) {
			const { compareTo: _, ...rest } = asObj as UnknownRecord;
			asObj = rest;
		}
		if (hasKind) {
			threshold = 3;
			if (Object.hasOwn(asObj, 'line')) hasPositionalData = true;
		}
	} else if ((asObj as unknown[]).length === 0) return pc.gray(delims);

	const values = Object.values(asObj);
	if (
		values.length <= threshold
		&& values.every((v) => typeof v !== 'object' || v == null || isInstance(v))
	) {
		const simple = stringifySimplePSAST(asObj);
		if (simple.length < 192) return simple;
	}

	if (!isArray && hasKind) {
		if (hasPositionalData) {
			const { kind, line, column: _, start, end, id, ...rest } = asObj as Expression;
			asObj = rest;
			name = `${pc.cyan(kind)} ${col.peach(`(${col.mint(line)}, ${col.mint(`${start}~${end}`)})`)} ${pc.gray(`#${id}`)} `;
		} else {
			const { kind, ...rest } = asObj as UnknownRecord;
			asObj = rest;
			name = pc.cyan(`${kind} `);
		}
	}

	if (values.length === 0) return name ?? pc.gray(delims);

	let spaces = ' '.repeat(indent);
	let result = `${name}${pc.gray(delims[0])}\n`;

	const prefixer = isArray ? () => `${spaces}` : (key: string) => `${spaces}${key}: `;

	for (const key in asObj) {
		if (Object.hasOwn(asObj, key)) {
			if (!(key in asObj)) continue;
			const value = (asObj as UnknownRecord)[key];
			result += `${prefixer(key)}${stringifyPSAST(value, indentSize, indent + indentSize, maxDepth - 1)}\n`;
		}
	}

	spaces = ' '.repeat(indent - indentSize);
	result += `${spaces}${pc.gray(delims[1])}`;

	return result;
}

export function logPSAST(ast: unknown, indentSize = 2, indentSteps = 0): void {
	const indent = indentSize + indentSize * indentSteps;
	console.log(stringifyPSAST(ast, indentSize, indent));
}
