import { UTCDate } from '@date-fns/utc';
import { format } from 'date-fns';
import pc from 'picocolors';
import type { Formatter } from 'picocolors/types';
import type { ValuesOf } from 'types';

const LogLevels = {
	DEBUG: 0,
	INFO: 1,
	WARN: 2,
	ERROR: 3,
	FATAL: 4,
	CATAS: 5,
} as const;

export type LogLevelKey = keyof typeof LogLevels;
export type LogLevel = ValuesOf<typeof LogLevels>;

const LogLevelNames = {
	DEBUG: '{DEBUG}',
	INFO: '{INFO}',
	WARN: '{WARN}',
	ERROR: '{ERROR}',
	FATAL: '{FATAL}',
	CATAS: '{CATAS}',
} as const satisfies Record<LogLevelKey, `{${LogLevelKey}}`>;

const colBgBluescreen = makeRGBMapper(0, 0, 255, { bg: true });
const colWarn = makeRGBMapper(255, 140, 70);

const LogLevelColors = {
	DEBUG: pc.white,
	INFO: pc.blueBright,
	WARN: colWarn,
	ERROR: pc.redBright,
	FATAL: (input) => pc.whiteBright(colBgBluescreen(input)),
	CATAS: (input) => pc.whiteBright(colBgBluescreen(input)),
} as const satisfies Record<LogLevelKey, Formatter>;

const longestLogLevelName = Object.values(LogLevelNames)
	.map((name) => name.length)
	.reduce((a, b) => Math.max(a, b), 0);

const formattedTime = () => pc.gray(`${format(new UTCDate(), "(yyyy-MM-dd'T'HH:mm:ss.SSSX)")}`);

const logLevelPrefix = (logLevel: LogLevelKey) =>
	LogLevelColors[logLevel](LogLevelNames[logLevel].padEnd(longestLogLevelName));

const logLevelOutput = (logLevel: LogLevelKey, ...data: unknown[]) =>
	LogLevelColors[logLevel](data.join(' '));

/**
 * @param {LogLevelKey} logLevel
 * @param {string} prefix
 */
export default function Logger(logLevel: LogLevelKey, prefix: string = '') {
	const LOG_LEVEL = LogLevels[logLevel];

	prefix = prefix.trim();
	if (!prefix.startsWith('[')) prefix = `[${prefix}`;
	if (!prefix.endsWith(']')) prefix = `${prefix}]`;
	prefix = pc.cyanBright(prefix);

	/**
	 * @description
	 * Realiza auditoría de depuración.
	 * Requiere un nivel de advertencias de "DEBUG".
	 * @param data Los datos de interés del evento.
	 */
	function debug(...data: unknown[]) {
		LOG_LEVEL <= LogLevels.DEBUG
			&& console.log(
				formattedTime(),
				logLevelPrefix('DEBUG'),
				prefix,
				logLevelOutput('DEBUG', ...data),
			);
	}

	/**
	 * La firma es idéntica a {@link console.dir}. Produce una auditoría de depuración utilizando el mismo.
	 * Requiere un nivel de advertencias de "DEBUG"
	 * @see https://developer.mozilla.org/en-US/docs/Web/API/console/dir_static
	 */
	debug.dir = (data: unknown, options?: Record<string, unknown>) => {
		if (LOG_LEVEL > LogLevels.DEBUG) return;
		console.log(formattedTime(), logLevelPrefix('DEBUG'), prefix);
		console.log(logLevelOutput('DEBUG', '- '.repeat(5)));
		console.dir(data, options);
		console.log(logLevelOutput('DEBUG', '~ '.repeat(5)));
	};

	/**
	 * La firma es idéntica a {@link console.table}. Produce una auditoría de depuración utilizando el mismo.
	 * Requiere un nivel de advertencias de "DEBUG"
	 */
	debug.table = (data: unknown, properties?: string[]) => {
		if (LOG_LEVEL > LogLevels.DEBUG) return;
		console.log(formattedTime(), logLevelPrefix('DEBUG'), prefix);
		console.log(logLevelOutput('DEBUG', '- '.repeat(5)));
		console.table(data, properties);
		console.log(logLevelOutput('DEBUG', '~ '.repeat(5)));
	};

	/**
	 * @description
	 * Realiza auditoría de información.
	 * Requiere un nivel de advertencias hasta "INFO".
	 * @param data Los datos de interés del evento.
	 */
	function info(...data: unknown[]) {
		LOG_LEVEL <= LogLevels.INFO
			&& console.info(
				formattedTime(),
				logLevelPrefix('INFO'),
				prefix,
				logLevelOutput('INFO', ...data),
			);
	}

	/**
	 * La firma es idéntica a {@link console.dir}. Produce una auditoría de información utilizando el mismo.
	 * Requiere un nivel de advertencias de "INFO"
	 * @see https://developer.mozilla.org/en-US/docs/Web/API/console/dir_static
	 */
	info.dir = (data: unknown, options?: Record<string, unknown>) => {
		if (LOG_LEVEL > LogLevels.INFO) return;
		console.log(formattedTime(), logLevelPrefix('INFO'), prefix);
		console.log(logLevelOutput('INFO', '- '.repeat(5)));
		console.dir(data, options);
		console.log(logLevelOutput('INFO', '- '.repeat(5)));
	};

	/**
	 * La firma es idéntica a {@link console.table}. Produce una auditoría de depuración utilizando el mismo.
	 * Requiere un nivel de advertencias de "INFO"
	 */
	info.table = (data: unknown, properties?: string[]) => {
		if (LOG_LEVEL > LogLevels.INFO) return;
		console.log(formattedTime(), logLevelPrefix('INFO'), prefix);
		console.log(logLevelOutput('INFO', '- '.repeat(5)));
		console.table(data, properties);
		console.log(logLevelOutput('INFO', '~ '.repeat(5)));
	};

	/**
	 * @description
	 * Realiza la auditoría de una advertencia.
	 * Requiere un nivel de advertencias hasta "WARN".
	 * @param data Los datos de interés del evento.
	 */
	function warn(...data: unknown[]) {
		LOG_LEVEL <= LogLevels.WARN
			&& console.warn(
				formattedTime(),
				logLevelPrefix('WARN'),
				prefix,
				logLevelOutput('WARN', ...data),
			);
	}

	/**
	 * @description
	 * Realiza la auditoría de un error junto a la pila de ejecución, sin arrojar el error.
	 * La auditoría primaria requiere un nivel de advertencias hasta "ERROR".
	 * @param err El error que ocasionó este evento.
	 * @param data Los datos de interés del evento.
	 */
	function error(err: Error, ...data: unknown[]) {
		LOG_LEVEL <= LogLevels.ERROR
			&& console.error(
				formattedTime(),
				logLevelPrefix('ERROR'),
				prefix,
				logLevelOutput('ERROR', err, ...data),
			);
	}

	/**
	 * @description
	 * Realiza la auditoría de un mensaje de error.
	 * La auditoría primaria requiere un nivel de advertencias hasta "ERROR".
	 * @param err El error que ocasionó este evento.
	 * @param data Los datos de interés del evento.
	 */
	error.message = (...data: unknown[]) => {
		LOG_LEVEL <= LogLevels.ERROR
			&& console.error(
				formattedTime(),
				logLevelPrefix('ERROR'),
				prefix,
				logLevelOutput('ERROR', ...data),
			);
	}

	/**
	 * @description
	 * Realiza la auditoría de un error fatal junto a la pila de ejecución y arroja el error.
	 * La auditoría primaria requiere un nivel de advertencias hasta "FATAL".
	 * El error se arrojará sin importar el nivel de auditoría.
	 * @param err El error que ocasionó este evento.
	 * @param data Los datos de interés del evento.
	 */
	function fatal(err: Error, ...data: unknown[]): never {
		LOG_LEVEL <= LogLevels.FATAL
			&& console.error(
				formattedTime(),
				logLevelPrefix('FATAL'),
				prefix,
				logLevelOutput('FATAL', err, ...data),
			);
		throw err;
	}

	/**
	 * @description
	 * Realiza la auditoría de un error fatal junto a la pila de ejecución y arroja el error.
	 * Resultará en una auditoría y la interrupción del proceso sin importar el nivel de auditoría.
	 * @param err El error que ocasionó este evento.
	 * @param data Los datos de interés del evento.
	 */
	function catastrophic(err: Error, ...data: unknown[]) {
		console.error(
			formattedTime(),
			logLevelPrefix('CATAS'),
			prefix,
			logLevelOutput('CATAS', err, ...data),
		);
		try {
			throw err;
		} finally {
			process.exit(1);
		}
	}

	return { debug, info, warn, error, fatal, catastrophic };
}

function replaceClose(str: string, close: string, replace: string, index: number): string {
	let result = '';
	let cursor = 0;

	do {
		result += str.substring(cursor, index) + replace;
		cursor = index + close.length;
		index = str.indexOf(close, cursor);
	} while (~index);

	return `${result}${str.substring(cursor)}`;
}

function formatter(open: string, close: string, replace = open): (input: unknown) => string {
	return (input) => {
		const str = `${input}`;
		const index = str.indexOf(close, open.length);

		return ~index
			? open + replaceClose(str, close, replace, index) + close
			: open + str + close;
	};
}

export function makeRGBMapper(
	r: number,
	g: number,
	b: number,
	options: { bg?: boolean } = {},
): (input: unknown) => string {
	return options?.bg
		? formatter(`\x1b[48;2;${r};${g};${b}m`, '\x1b[49m')
		: formatter(`\x1b[38;2;${r};${g};${b}m`, '\x1b[39m');
}
