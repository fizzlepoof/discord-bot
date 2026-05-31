import {
    ActionRowBuilder,
    APIEmbedField,
    AutocompleteInteraction,
    CacheType,
    ChatInputCommandInteraction,
    EmbedBuilder,
    MessageFlags,
    ModalBuilder,
    ModalSubmitInteraction,
    TextInputBuilder,
    TextInputStyle,
    User,
} from "discord.js";
import Command from "@/commands/Command";
import meshDB from "@/MeshDB";
import { NodeError } from "errors/NodeError";
import { Node } from "@/generated/prisma/client";
import { nodeHex2id, validateNodeId } from "NodeUtils";

export const LINKNODE_MODAL_CUSTOM_ID = 'linknode-modal';
const LINKNODE_NODEID_INPUT_ID = 'linknode-nodeid';

export default class LinkNodeCommand extends Command {

    constructor() {
        super("linknode");
    }

    public getHelpFields(): APIEmbedField[] {
        return [
            {
                name: 'Linking a node',
                value: '`/linknode nodeid`'
            },
            {
                name: 'Example for Meshtastic',
                value: '`/linknode 677d3afe`'
            },
            {
                name: 'Example for Meshcore',
                value: '`/linknode 3166fb1657f2d94d6a63ccd7277d69ac95f7b6ebc18f8f9771156e5d9cc0e688`'
            },
        ];
    }

    public async handle(interaction: ChatInputCommandInteraction<CacheType>): Promise<void> {
        const rawNodeId = interaction.options.getString('nodeid');

        if (rawNodeId === null) {
            const modal = new ModalBuilder()
                .setCustomId(LINKNODE_MODAL_CUSTOM_ID)
                .setTitle('Link Your Node')
                .addComponents(
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId(LINKNODE_NODEID_INPUT_ID)
                            .setLabel('Node ID')
                            .setStyle(TextInputStyle.Short)
                            .setPlaceholder('8-char hex (Meshtastic) or 64-char key (Meshcore)')
                            .setRequired(true)
                    )
                );
            await interaction.showModal(modal);
            return;
        }

        const nodeId = this.fetchNodeId(interaction);
        if (nodeId === null) {
            throw new NodeError({ name: 'INVALID_NODE_PROVIDED' });
        }

        const { node, isMeshcore } = await LinkNodeCommand.performLink(nodeId, interaction.user.id);
        await interaction.reply({
            embeds: [LinkNodeCommand.buildSuccessEmbed(node, interaction.user, isMeshcore)],
            flags: MessageFlags.Ephemeral,
        });
    }

    static async handleAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
        const partial = interaction.options.getFocused().trim();

        const nodes = await meshDB.client.node.findMany({
            where: {
                discordId: null,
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

    static async handleModal(interaction: ModalSubmitInteraction): Promise<void> {
        const raw = interaction.fields.getTextInputValue(LINKNODE_NODEID_INPUT_ID).trim().replace('!', '');
        const nodeId = validateNodeId(raw);
        if (!nodeId) {
            await interaction.reply({ content: 'Node ID must be hex-formatted. ex: `677d3afe`', flags: MessageFlags.Ephemeral });
            return;
        }

        const { node, isMeshcore } = await LinkNodeCommand.performLink(nodeId, interaction.user.id);
        await interaction.reply({
            embeds: [LinkNodeCommand.buildSuccessEmbed(node, interaction.user, isMeshcore)],
            flags: MessageFlags.Ephemeral,
        });
    }

    private static async performLink(nodeId: string, userId: string): Promise<{ node: Node; isMeshcore: boolean }> {
        const existing = await meshDB.client.node.findFirst({ where: { hexId: nodeId } });

        if (!existing) {
            throw new NodeError({ name: 'NODE_NOT_FOUND' });
        }

        if (existing.discordId !== null) {
            if (existing.discordId === userId) {
                throw new NodeError({ name: 'NODE_IS_ALREADY_LINKED_TO_USER' });
            }
            throw new NodeError({ name: 'NODE_IS_ALREADY_LINKED' });
        }

        const isMeshcore = nodeId.length === 64;
        const node = await meshDB.client.node.upsert({
            update: { discordId: { set: userId } },
            create: { discordId: userId, hexId: nodeId, platform: isMeshcore ? 'meshcore' : 'meshtastic' },
            where: { hexId: nodeId },
        });

        return { node, isMeshcore };
    }

    private static buildSuccessEmbed(node: Node, user: User, isMeshcore: boolean): EmbedBuilder {
        const fields = isMeshcore ? [
            {
                name: "Analyzer",
                value: `Check out your node on the [NashMe.sh Analyzer](https://analyzer.nashme.sh/#/nodes/${node.hexId}).`,
                inline: true,
            },
            {
                name: "Flags",
                value: 'Check out `/help flags` to set flags for your node.',
                inline: true,
            },
        ] : [
            {
                name: "Malla",
                value: `Check out metrics and more for your node on our [Malla](https://malla.nashme.sh/node/${nodeHex2id(node.hexId)}).`,
                inline: true,
            },
            {
                name: "Potato",
                value: `Check to see if your node has been seen on our [Potato map](https://potato.nashme.sh/nodes/!${node.hexId}).`,
                inline: true,
            },
            {
                name: "Flags",
                value: 'Check out `/help flags` to set flags for your node.',
                inline: true,
            },
        ];

        return new EmbedBuilder()
            .setTitle(`${node.longName ?? node.hexId} has been successfully linked!`)
            .setAuthor({
                name: user.displayName,
                iconURL: user.avatarURL() ?? '',
            })
            .addFields(...fields)
            .setColor("#fefdf5")
            .setFooter({
                text: "NashMesh",
                iconURL: "https://nashme.sh/static/images/logo.png",
            })
            .setTimestamp();
    }
}
