import {
    ActionRowBuilder,
    APIEmbedField,
    ChatInputCommandInteraction,
    EmbedBuilder,
    MessageFlags,
    StringSelectMenuBuilder,
    StringSelectMenuInteraction,
    StringSelectMenuOptionBuilder,
    User,
} from "discord.js";
import Command from "@/commands/Command";
import meshDB from "@/MeshDB";
import { NodeError } from "errors/NodeError";
import { Node } from "@/generated/prisma/client";

export const UNLINKNODE_SELECT_CUSTOM_ID = 'unlinknode-select';

export default class UnlinkNodeCommand extends Command {

    constructor() {
        super("unlinknode");
    }

    public getHelpFields(): APIEmbedField[] {
        return [
            {
                name: 'Unlinking a node',
                value: '`/unlinknode nodeid`'
            },
            {
                name: 'Example for Meshtastic',
                value: '`/unlinknode 677d3afe`'
            },
            {
                name: 'Example for Meshcore',
                value: '`/unlinknode 3166fb1657f2d94d6a63ccd7277d69ac95f7b6ebc18f8f9771156e5d9cc0e688`'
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

            const options = nodes.slice(0, 25).map((n) =>
                new StringSelectMenuOptionBuilder()
                    .setLabel((n.longName ?? n.hexId).slice(0, 100))
                    .setValue(n.hexId)
            );

            const select = new StringSelectMenuBuilder()
                .setCustomId(UNLINKNODE_SELECT_CUSTOM_ID)
                .setPlaceholder('Select a node to unlink')
                .addOptions(options);

            const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);
            await interaction.reply({ content: 'Select a node to unlink:', components: [row], flags: MessageFlags.Ephemeral });
            return;
        }

        const nodeId = this.fetchNodeId(interaction);
        if (nodeId === null) {
            throw new NodeError({ name: 'INVALID_NODE_PROVIDED' });
        }

        const node = await UnlinkNodeCommand.performUnlink(nodeId, interaction.user.id);
        await interaction.reply({
            embeds: [UnlinkNodeCommand.buildSuccessEmbed(node, interaction.user)],
            flags: MessageFlags.Ephemeral,
        });
    }

    static async handleSelection(interaction: StringSelectMenuInteraction): Promise<void> {
        const nodeId = interaction.values[0];
        const node = await UnlinkNodeCommand.performUnlink(nodeId, interaction.user.id);
        await interaction.update({
            embeds: [UnlinkNodeCommand.buildSuccessEmbed(node, interaction.user)],
            components: [],
        });
    }

    private static async performUnlink(nodeId: string, userId: string): Promise<Node> {
        const node = await meshDB.client.node.findFirst({ where: { hexId: nodeId } });
        if (!node) throw new NodeError({ name: 'NODE_NOT_FOUND' });
        if (node.discordId === null) throw new NodeError({ name: 'NODE_IS_NOT_LINKED' });
        if (node.discordId !== userId) throw new NodeError({ name: 'NODE_DOES_NOT_BELONG_TO_USER' });

        await meshDB.client.node.update({ data: { discordId: null }, where: { hexId: nodeId } });
        await meshDB.client.flag.deleteMany({ where: { node: { hexId: nodeId } } });

        return node;
    }

    private static buildSuccessEmbed(node: Node, user: User): EmbedBuilder {
        return new EmbedBuilder()
            .setTitle(`${node.longName ?? node.hexId} has been successfully unlinked!`)
            .setAuthor({
                name: user.displayName,
                iconURL: user.avatarURL() ?? '',
            })
            .setColor("#fefdf5")
            .setFooter({
                text: "NashMesh",
                iconURL: "https://nashme.sh/static/images/logo.png",
            })
            .setTimestamp();
    }
}
