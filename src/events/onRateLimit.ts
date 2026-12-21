import Logger from '@/utils/logs';

const { warn } = Logger('WARN', 'RateLimit');

export function onRateLimit(rateLimit: import('discord.js').RateLimitData) {
	warn(
		`(${rateLimit.timeToReset}ms / global ${rateLimit.global}):`,
		`${rateLimit.method} →`,
		rateLimit.route,
	);
}
