import { readFileSync } from 'node:fs';
import Mongoose from 'mongoose';
import { EnvVarError } from '@/errors/envVar';
import Logger from '@/utils/logs';
import { getRuntimeEnvHint } from '@/utils/runtime';

const { debug, info, warn, error } = Logger('INFO', 'DB');

let redacted = false;

export const databaseUri = {
	redact: () => {
		process.env.MONGODB_URI = undefined;
		process.env.MONGODB_PASSWORD = undefined;
		redacted = true;
		databaseUri.resolve = () => {
			throw new Error('Database URI was redacted.');
		};
		databaseUri.redact = () => {
			throw new Error('Database URI was already redacted.');
		};
	},
	resolve() {
		if (redacted) throw new Error('Access to this method was blocked by the application.');

		if (process.env?.MONGODB_URI) return process.env?.MONGODB_URI;

		if (process.env.MONGODB_USERNAME && process.env.MONGODB_PASSWORD) {
			const config = getSecretConfig();
			return `mongodb://${config.username}:${config.password}@db-prod-local:27017/bot-prod-local?authSource=admin`;
		}

		const hint = getRuntimeEnvHint();
		throw new EnvVarError({
			hint: `Missing MongoDB database environment variable.\n\n${hint}`,
		});
	},
};

function getSecretConfig() {
	return JSON.parse(readFileSync('/run/secrets/mongo_config', 'utf-8'));
}

Mongoose.connection.on('error', (err) => {
	const message = err?.message || err || 'No details were provided.';
	warn(`Database connection failed! ${message}`);
	error(err);
});

Mongoose.connection.on('disconnected', (message) => {
	const reason = message || 'No specific reason provided. Is the bot connected to the Internet?';
	warn(`Database connection lost! ${reason}`);
});

export function setupMongooseAndConnect() {
	debug('Establishing connection...');

	const mongoUri: string = databaseUri.resolve();
	databaseUri.redact();

	Mongoose.set('strictQuery', false);
	Mongoose.connect(mongoUri);

	info('Connection established.');
}
