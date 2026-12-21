export { onGuildMemberAdd } from './onGuildMemberAdd';
export { onGuildMemberRemove } from './onGuildMemberRemove';
export { onGuildMemberUpdate } from './onGuildMemberUpdate';
export { onInteraction } from './onInteraction';
export { onMessage } from './onMessage';
export { onMessageDelete } from './onMessageDelete';
export { onMessageUpdate } from './onMessageUpdate';
export { onRateLimit } from './onRateLimit';
export { onReactionAdd } from './onReactionAdd';
export { onReactionRemove } from './onReactionRemove';
export { onStartup } from './onStartup';
export { onVoiceUpdate } from './onVoiceUpdate';
export { onShutdown, onUncaughtException, onUnhandledRejection } from './process';

import Logger from '@/utils/logs';
import { auditError } from '../systems/others/auditor';

const { warn, error } = Logger('WARN', 'Events');

/**Cuando se recibe un error inesperado durante un evento asíncrono*/
export function onCriticalError(err: Error) {
	warn('An unexpected error occurred during an event.');
	error(err);
	auditError(err, { brief: 'Se rechazó inesperadamente una promesa de evento', ping: true });
}
