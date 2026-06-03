import {
    ActionRowBuilder,
    APIEmbedField,
    AutocompleteInteraction,
    ButtonBuilder,
    ButtonInteraction,
    ButtonStyle,
    ChatInputCommandInteraction,
    EmbedBuilder,
    MessageFlags,
    StringSelectMenuBuilder,
    StringSelectMenuInteraction,
    StringSelectMenuOptionBuilder,
} from "discord.js";
import Command from "@commands/Command";
import meshDB from "MeshDB";
import { FlagProperties, Flags, FlagValue } from "Flags";
import { FlagRepository } from "@repositories/FlagRepository";
import { NodeError } from "errors/NodeError";
import { Node } from "@/generated/prisma/client";

export const FLAGS_NODE_SELECT_CUSTOM_ID = 'flags-node-select';
export const FLAGS_TOGGLE_CUSTOM_ID_PREFIX = 'flags-toggle:';

export default class FlagCommand extends Command {

    constructor() {
        super("flag");
    }

    public getHelpFields(): APIEmbedField[] {
        return [
            {
                name: 'Manage flags',
                value: '`/flags` — opens an interactive flags panel for your node',
            },
            {
                name: 'Available flags',
                value: Flags.getFlags().map(f => `\`${f.key}\` (default: \`${f.default}\`)`).join('\n'),
            },
        ];
    }

    public async handle(interaction: ChatInputCommandInteraction): Promise<void> {
        const rawNodeId = interaction.options.getString('nodeid');

        if (rawNodeId === null) {
            const nodes = await meshDB.client.node.findMany({
                where: { discordId: interaction.user.id },
                orderBy: { longName: 'asc' },
            });

            if (nodes.length === 0) {
                await interaction.reply({ content: 'You have no linked nodes.', flags: MessageFlags.Ephemeral });
                return;
            }

            if (nodes.length === 1) {
                const panel = await FlagCommand.buildFlagsPanel(nodes[0]);
                await interaction.reply({ ...panel, flags: MessageFlags.Ephemeral });
                return;
            }

            const options = nodes.slice(0, 25).map((n) =>
                new StringSelectMenuOptionBuilder()
                    .setLabel((n.longName ?? n.hexId).slice(0, 100))
                    .setValue(n.hexId)
            );

            const select = new StringSelectMenuBuilder()
                .setCustomId(FLAGS_NODE_SELECT_CUSTOM_ID)
                .setPlaceholder('Select a node')
                .addOptions(options);

            await interaction.reply({
                content: 'Select a node to manage flags:',
                components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        const nodeId = this.fetchNodeId(interaction);
        if (!nodeId) throw new NodeError({ name: 'INVALID_NODE_PROVIDED' });

        const node = await FlagCommand.requireOwnNode(nodeId, interaction.user.id);
        const panel = await FlagCommand.buildFlagsPanel(node);
        await interaction.reply({ ...panel, flags: MessageFlags.Ephemeral });
    }

    static async handleAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
        const partial = interaction.options.getFocused().trim();

        const nodes = await meshDB.client.node.findMany({
            where: {
                discordId: interaction.user.id,
                ...(partial ? {
                    OR: [
                        { hexId: { contains: partial } },
                        { longName: { contains: partial } },
                    ],
                } : {}),
            },
            take: 25,
            orderBy: { longName: 'asc' },
        });

        await interaction.respond(
            nodes.map((n) => ({
                name: (n.longName
                    ? `${n.longName} (${n.hexId.slice(0, 8)})`
                    : n.hexId.slice(0, 8)
                ).slice(0, 100),
                value: n.hexId,
            }))
        );
    }

    static async handleNodeSelection(interaction: StringSelectMenuInteraction): Promise<void> {
        const hexId = interaction.values[0];
        const node = await FlagCommand.requireOwnNode(hexId, interaction.user.id);
        const panel = await FlagCommand.buildFlagsPanel(node);
        await interaction.update(panel);
    }

    static async handleToggle(interaction: ButtonInteraction): Promise<void> {
        const rest = interaction.customId.slice(FLAGS_TOGGLE_CUSTOM_ID_PREFIX.length);
        const colonIdx = rest.indexOf(':');
        const hexId = rest.slice(0, colonIdx);
        const flagKey = rest.slice(colonIdx + 1);

        const node = await FlagCommand.requireOwnNode(hexId, interaction.user.id);

        const flagProperties = Flags.getFlagProperties(flagKey);
        if (!flagProperties) {
            await interaction.update({ content: `Flag '${flagKey}' not found.`, embeds: [], components: [] });
            return;
        }

        const existing = await FlagRepository.getFlag(node, flagKey);
        const currentValue = existing?.value ?? flagProperties.default;
        await FlagRepository.setFlag(node, flagKey, !currentValue as FlagValue);

        const panel = await FlagCommand.buildFlagsPanel(node);
        await interaction.update(panel);
    }

    private static async requireOwnNode(hexId: string, userId: string): Promise<Node> {
        const node = await meshDB.client.node.findFirst({ where: { hexId } });
        if (!node) throw new NodeError({ name: 'NODE_NOT_FOUND' });
        if (!node.discordId) throw new NodeError({ name: 'NODE_IS_NOT_LINKED' });
        if (node.discordId !== userId) throw new NodeError({ name: 'NODE_DOES_NOT_BELONG_TO_USER' });
        return node;
    }

    private static async buildFlagsPanel(node: Node): Promise<{
        embeds: EmbedBuilder[];
        components: ActionRowBuilder<ButtonBuilder>[];
    }> {
        const allFlags = Flags.getFlags();
        const saved = await FlagRepository.getFlags(node);
        const savedMap: Record<string, FlagValue> = {};
        saved.forEach((f) => { savedMap[f.key] = f.value as FlagValue; });

        const displayName = node.longName ?? node.hexId.slice(0, 8);

        const fields = allFlags.map((fp): APIEmbedField => ({
            name: fp.key,
            value: String(savedMap[fp.key] ?? fp.default),
            inline: true,
        }));

        const embed = new EmbedBuilder()
            .setTitle(`Flags — ${displayName}`)
            .addFields(...fields)
            .setColor('#fefdf5')
            .setFooter({ text: `!${node.hexId.slice(0, 8)}` });

        const buttons = allFlags.map((fp: FlagProperties) => {
            const value = savedMap[fp.key] ?? fp.default;
            const isOn = value === true;
            return new ButtonBuilder()
                .setCustomId(`${FLAGS_TOGGLE_CUSTOM_ID_PREFIX}${node.hexId}:${fp.key}`)
                .setLabel(`${fp.key}: ${isOn ? 'ON' : 'OFF'}`)
                .setStyle(isOn ? ButtonStyle.Success : ButtonStyle.Secondary);
        });

        const components = buttons.length > 0
            ? [new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons)]
            : [];

        return { embeds: [embed], components };
    }
}
