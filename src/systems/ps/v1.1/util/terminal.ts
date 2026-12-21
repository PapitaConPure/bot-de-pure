const replaceClose = (str: string, close: string, replace: string, index: number): string => {
	let result = '';
	let cursor = 0;

	do {
		result += str.substring(cursor, index) + replace;
		cursor = index + close.length;
		index = str.indexOf(close, cursor);
	} while (~index);

	return `${result}${str.substring(cursor)}`;
};

function formatter(open: string, close: string, replace = open): (input: unknown) => string {
	return (input) => {
		const str = `${input}`;
		const index = str.indexOf(close, open.length);

		return ~index
			? open + replaceClose(str, close, replace, index) + close
			: open + str + close;
	};
}

export function makeRGBMapper(r: number, g: number, b: number): (input: unknown) => string {
	return formatter(`\x1b[38;2;${r};${g};${b}m`, '\x1b[39m');
}
