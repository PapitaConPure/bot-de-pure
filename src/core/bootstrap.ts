import Logger from '@/utils/logs';
import { discordToken } from '../data/globalProps';
import * as events from '../events';
import { initializeClient } from './client';
import { databaseUri } from './db';

const { info } = Logger('INFO', 'Bootstrap');

export async function bootstrap() {
	info('Booting bot up...');

	databaseUri.resolve();

	console.time('Discord client initialization');
	const client = initializeClient();
	console.timeEnd('Discord client initialization');

	console.time('Process events registration');
	process.on('uncaughtException', events.onUncaughtException);
	process.on('unhandledRejection', events.onUnhandledRejection);
	process.on('SIGTERM', events.onShutdown);
	console.timeEnd('Process events registration');

	console.time('Client events registration');
	client.on('clientReady', events.onStartup);
	client.on('messageCreate', events.onMessage);
	client.on('messageReactionAdd', events.onReactionAdd);
	client.on('messageReactionRemove', events.onReactionRemove);
	client.on('messageUpdate', events.onMessageUpdate);
	client.on('messageDelete', events.onMessageDelete);
	client.on('interactionCreate', events.onInteraction);
	client.on('voiceStateUpdate', events.onVoiceUpdate);
	client.on('guildMemberAdd', events.onGuildMemberAdd);
	client.on('guildMemberRemove', events.onGuildMemberRemove);
	client.on('guildMemberUpdate', events.onGuildMemberUpdate);
	client.rest.on('rateLimited', events.onRateLimit);
	client.on('error', events.onCriticalError);

	client.login(discordToken);
	console.timeEnd('Client events registration');
}
