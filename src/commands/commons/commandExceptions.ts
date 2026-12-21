import {
	type AutocompleteInteraction,
	EmbedBuilder,
	type GuildMember,
	type MessageContextMenuCommandInteraction,
	type User,
	type UserContextMenuCommandInteraction,
} from 'discord.js';
import type { CommandOptions, CommandTagResolvable } from '@/commands/commons';
import { reportFormUrl } from '@/data/globalProps';
import serverIds from '@/data/serverIds.json';
import userIds from '@/data/userIds.json';
import GuildConfig from '@/models/guildconfigs';
import { auditError } from '@/systems/others/auditor';
import type { AnyCommandInteraction, CommandRequest } from '@/types/commands';
import { isNotModerator } from '@/utils/discord';
import Logger from '@/utils/logs';
import { Command } from './commandBuilder';

const { warn, error } = Logger('WARN', 'CmdExceptions');

type ExclusionTestFn = (request: CommandRequest | AnyCommandInteraction) => Promise<boolean>;

export interface CommandExclusionMetadata {
	title: string;
	desc: string;
}

export interface CommandExclusion extends CommandExclusionMetadata {
	tag: CommandTagResolvable;
	test: ExclusionTestFn;
}

const isNotByPapita: ExclusionTestFn = async (request) =>
	request.member?.user.id !== userIds.papita;

export const commandExclusions: CommandExclusion[] = [
	{
		tag: 'OUTDATED',
		title: 'Comando desactualizado',
		desc: 'El comando no se encuentra disponible debido a que su función ya no es requerida en absoluto o su mantención no se encontró justificada',
		test: async (request) => isNotByPapita(request),
	},
	{
		tag: 'MAINTENANCE',
		title: 'Comando en mantenimiento',
		desc: 'El comando no se encuentra disponible debido a que está en proceso de actualización o reparación en este momento. Espera a que se actualice~',
		test: async (request) => isNotByPapita(request),
	},
	{
		tag: 'MOD',
		title: 'Comando exclusivo para moderación',
		desc: 'El comando es de uso restringido para moderación.\n**Considero a alguien como moderador cuando** tiene permisos para administrar roles *(MANAGE_ROLES)* o mensajes *(MANAGE_MESSAGES)*\nNota: esto cambiará en una futura actualización, o puede ya haber cambiado pero no se ha actualizado este mensaje de error',
		test: async (request) => isNotModerator(request.member as GuildMember),
	},
	{
		tag: 'CHAOS',
		title: 'Los Comandos Caóticos están desactivados',
		desc: 'Este comando se considera un Comando Caótico debido a su volatilidad y tendencia a corromper la paz. Los comandos caóticos están desactivados por defecto. Refiérete al comando "caos" para ver cómo activarlos',
		test: async (request) => {
			if (!request.guild) return true;
			const gcfg =
				(await GuildConfig.findOne({ guildId: request.guild.id }))
				|| new GuildConfig({ guildId: request.guild.id });
			return (await isNotByPapita(request)) && !gcfg.chaos;
		},
	},
	{
		tag: 'GUIDE',
		title: 'Símbolo de página de guía',
		desc: 'Esto no es un comando, sino que una *página de guía* para buscarse con el comando de ayuda (`p!ayuda <guía>`)',
		test: async () => true,
	},
	{
		tag: 'PAPA',
		title: 'Comando exclusivo de Papita con Puré',
		desc: 'El comando es de uso restringido para el usuario __Papita con Puré#6932__. Esto generalmente se debe a que el comando es usado para pruebas o ajustes globales/significativos/sensibles del Bot',
		test: async (request) => isNotByPapita(request),
	},
	{
		tag: 'SAKI',
		title: 'Comando exclusivo de Saki Scans',
		desc: [
			'El comando es de uso restringido para el servidor __Saki Scans__.',
			'Esto generalmente se debe a que cumple funciones que solo funcionan allí o que solo tiene sentido que se mantengan en dicho lugar',
			'Si te interesa, puedes [unirte al servidor](https://discord.gg/pPwP2UNvAC)',
		].join('\n'),
		test: async (request) =>
			(await isNotByPapita(request))
			&& (request.guild == null || request.guild.id !== serverIds.saki),
	},
];

export async function findFirstCommandExclusion(
	command: Command<CommandOptions | undefined>,
	request: CommandRequest | AnyCommandInteraction,
): Promise<CommandExclusion | null> {
	const flags = command.flags;
	if (!flags) return null;

	const possibleExclusions = await Promise.all(
		commandExclusions.map((exception) => flags.has(exception.tag) && exception.test(request)),
	);
	const ex = commandExclusions.filter((_, i) => possibleExclusions[i]);

	return ex?.[0];
}

interface CommandExceptionEmbedOptions {
	cmdString: string;
}

export function generateCommandExclusionEmbed(
	exclusion: CommandExclusionMetadata,
	{ cmdString = '' }: CommandExceptionEmbedOptions,
): EmbedBuilder {
	return new EmbedBuilder()
		.setColor(0xf01010)
		.setAuthor({ name: 'Un momento...' })
		.setTitle(`${exclusion.title}`)
		.addFields({ name: cmdString, value: `${exclusion.desc}` })
		.setThumbnail('https://i.imgur.com/vZaDu1o.jpg')
		.setFooter({ text: '¿Dudas? ¿Sugerencias? Contacta con Papita con Puré#6932' });
}

interface ErrorLogOptions {
	brief?: string;
	details?: string;
}

/**@returns Whether the error was due to a lack of permissions (`true`) or not (`false`).*/
export function handleAndAuditError(
	err: Error,
	request:
		| CommandRequest
		| AnyCommandInteraction
		| AutocompleteInteraction
		| UserContextMenuCommandInteraction
		| MessageContextMenuCommandInteraction,
	logOptions: ErrorLogOptions = {},
) {
	if (err.message === 'Missing Permissions') {
		const user: User = 'author' in request ? request.author : request.user;
		const permsEmbed = new EmbedBuilder()
			.setColor(0x0000ff)
			.setAuthor({
				name: `${request.guild?.name} • ${request.channel ? ('name' in request.channel ? request.channel?.name : request.channelId) : '<Canal desconocido>'} (Click para ver)`,
				iconURL: user.displayAvatarURL({ size: 128 }),
				url: 'url' in request ? request.url : 'https://discordapp.com',
			})
			.setThumbnail('https://i.imgur.com/ftAxUen.jpg')
			.addFields(
				{
					name: '¡Me faltan permisos!',
					value: [
						'No tengo los permisos necesarios para ejecutar el comando o acción que acabas de pedirme en ese canal',
						'Soy una niña educada, así que no haré nada hasta que me den permiso. Puedes comentarle el asunto a algún moderador del server para que lo revise',
					].join('\n'),
				},
				{
					name: 'Reportar un error',
					value: `¿Crees que esto se trata de otro problema? Eso nunca debería ser el caso, pero de ser así, puedes [reportarlo](${reportFormUrl})`,
				},
			);

		user.send({ embeds: [permsEmbed] }).catch(console.error);
		return true;
	}

	const { details } = logOptions;
	let { brief } = logOptions;
	if (!brief) {
		if (Command.requestIsMessage(request))
			brief = 'Ha ocurrido un error al ejecutar un comando';
		else if (request.isCommand()) brief = 'Ha ocurrido un error al procesar un comando Slash';
		else if (request.isButton()) brief = 'Ha ocurrido un error al procesar una acción de botón';
		else if (request.isStringSelectMenu())
			brief = 'Ha ocurrido un error al procesar una acción de menú desplegable';
		else if (request.isModalSubmit())
			brief = 'Ha ocurrido un error al procesar una acción de ventana modal';
		else brief = 'Ha ocurrido un error desconocido';
	}

	warn(brief);
	error(err);
	auditError(err, { request, brief, details, ping: true });
	return false;
}
