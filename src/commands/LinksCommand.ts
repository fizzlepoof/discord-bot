import {
    ActionRowBuilder,
    CacheType,
    ChatInputCommandInteraction,
    EmbedBuilder,
    MessageFlags,
    PermissionFlagsBits,
    StringSelectMenuBuilder,
    StringSelectMenuInteraction,
    StringSelectMenuOptionBuilder,
} from "discord.js";
import Command from "@/commands/Command";
import meshDB from "@/MeshDB";
import linkTypeCache from "@/cache/LinkTypeCache";

export const REMOVE_CUSTOM_ID_PREFIX = 'links-remove:';

export default class LinksCommand extends Command {

    constructor() {
        super("links");
    }

    public async handle(interaction: ChatInputCommandInteraction<CacheType>): Promise<void> {
        const command = interaction.options.getString('command', true);
        const typeStr = interaction.options.getString('type');
        const url = interaction.options.getString('url');
        const guildId = interaction.guildId!;

        switch (command) {
            case 'list':   return this.list(interaction, guildId);
            case 'show':   return this.show(interaction, typeStr, guildId);
            case 'add':    return this.add(interaction, typeStr, url, guildId);
            case 'remove': return this.remove(interaction, typeStr, guildId);
        }
    }

    // -------------------------------------------------------------------------
    // Select menu handler (called from index.ts on StringSelectMenuInteraction)
    // -------------------------------------------------------------------------

    static async handleRemoveSelection(interaction: StringSelectMenuInteraction): Promise<void> {
        const typeStr = interaction.customId.slice(REMOVE_CUSTOM_ID_PREFIX.length);
        const types = typeStr.split(',');
        const guildId = interaction.guildId!;
        const linkIds = interaction.values.map(Number);

        const removed: string[] = [];

        for (const linkId of linkIds) {
            const link = await meshDB.client.links.findUnique({ where: { id: linkId } });
            if (!link) continue;

            for (const typeName of types) {
                const linkType = await meshDB.client.linkType.findUnique({
                    where: { guildId_name: { guildId, name: typeName } },
                });
                if (!linkType) continue;

                try {
                    await meshDB.client.linkTypeAssignment.delete({
                        where: { linkId_typeId: { linkId, typeId: linkType.id } },
                    });

                    const typeCount = await meshDB.client.linkTypeAssignment.count({ where: { typeId: linkType.id } });
                    if (typeCount === 0) {
                        await meshDB.client.linkType.delete({ where: { id: linkType.id } });
                        linkTypeCache.remove(typeName);
                    }
                } catch { /* assignment didn't exist */ }
            }

            const linkCount = await meshDB.client.linkTypeAssignment.count({ where: { linkId } });
            if (linkCount === 0) {
                await meshDB.client.links.delete({ where: { id: linkId } });
            }

            removed.push(link.url);
        }

        const typeLabels = types.map((t) => `\`!${t}\``).join(', ');
        await interaction.update({
            content: removed.length > 0
                ? `Removed from ${typeLabels}:\n${removed.map((u) => `- \`${u}\``).join('\n')}`
                : 'Nothing was removed.',
            components: [],
        });
    }

    // -------------------------------------------------------------------------
    // Slash command handlers
    // -------------------------------------------------------------------------

    private async list(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
        const types = await meshDB.client.linkType.findMany({
            where: { guildId },
            select: { name: true },
            orderBy: { name: 'asc' },
        });

        if (types.length === 0) {
            await interaction.reply({ content: 'No link types have been configured yet.', flags: MessageFlags.Ephemeral });
            return;
        }

        const embed = new EmbedBuilder()
            .setTitle('Available Link Types')
            .setDescription(types.map((t) => `\`!${t.name}\``).join('\n'));

        await interaction.reply({ embeds: [embed] });
    }

    private async show(interaction: ChatInputCommandInteraction, typeStr: string | null, guildId: string): Promise<void> {
        if (!typeStr) {
            await interaction.reply({ content: 'Please provide a link type.', flags: MessageFlags.Ephemeral });
            return;
        }

        const typeName = typeStr.trim().toLowerCase();
        const linkType = await meshDB.client.linkType.findUnique({
            where: { guildId_name: { guildId, name: typeName } },
            include: { links: { include: { link: true } } },
        });

        if (!linkType || linkType.links.length === 0) {
            await interaction.reply({ content: `No links found for \`!${typeName}\`.`, flags: MessageFlags.Ephemeral });
            return;
        }

        const embed = new EmbedBuilder()
            .setTitle(`!${typeName}`)
            .setDescription(linkType.links.map((a) => a.link.url).join('\n'));

        await interaction.reply({ embeds: [embed] });
    }

    private async add(interaction: ChatInputCommandInteraction, typeStr: string | null, url: string | null, guildId: string): Promise<void> {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.reply({ content: 'You do not have permission to use this command.', flags: MessageFlags.Ephemeral });
            return;
        }

        if (!typeStr || !url) {
            await interaction.reply({ content: 'Please provide both a type and a URL.', flags: MessageFlags.Ephemeral });
            return;
        }

        const types = typeStr.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);

        const link = await meshDB.client.links.upsert({
            where: { guildId_url: { guildId, url } },
            create: { guildId, url },
            update: {},
        });

        const added: string[] = [];
        const skipped: string[] = [];

        for (const typeName of types) {
            const linkType = await meshDB.client.linkType.upsert({
                where: { guildId_name: { guildId, name: typeName } },
                create: { guildId, name: typeName },
                update: {},
            });

            const existing = await meshDB.client.linkTypeAssignment.findUnique({
                where: { linkId_typeId: { linkId: link.id, typeId: linkType.id } },
            });

            if (existing) {
                skipped.push(typeName);
            } else {
                await meshDB.client.linkTypeAssignment.create({
                    data: { linkId: link.id, typeId: linkType.id },
                });
                linkTypeCache.add(typeName);
                added.push(typeName);
            }
        }

        const lines: string[] = [];
        if (added.length > 0)   lines.push(`Added \`${url}\` to: ${added.map((t) => `\`!${t}\``).join(', ')}`);
        if (skipped.length > 0) lines.push(`Already assigned: ${skipped.map((t) => `\`!${t}\``).join(', ')}`);

        await interaction.reply({ content: lines.join('\n') });
    }

    private async remove(interaction: ChatInputCommandInteraction, typeStr: string | null, guildId: string): Promise<void> {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.reply({ content: 'You do not have permission to use this command.', flags: MessageFlags.Ephemeral });
            return;
        }

        if (!typeStr) {
            await interaction.reply({ content: 'Please provide a link type.', flags: MessageFlags.Ephemeral });
            return;
        }

        const types = typeStr.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);

        const assignments = await meshDB.client.linkTypeAssignment.findMany({
            where: { type: { guildId, name: { in: types } } },
            include: { link: true },
            distinct: ['linkId'],
            orderBy: { link: { url: 'asc' } },
        });

        if (assignments.length === 0) {
            await interaction.reply({
                content: `No links found for: ${types.map((t) => `\`!${t}\``).join(', ')}`,
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        const options = assignments.slice(0, 25).map((a) =>
            new StringSelectMenuOptionBuilder()
                .setLabel(a.link.url.length > 100 ? `${a.link.url.substring(0, 97)}...` : a.link.url)
                .setValue(String(a.link.id))
        );

        const customId = `${REMOVE_CUSTOM_ID_PREFIX}${types.join(',')}`;
        const select = new StringSelectMenuBuilder()
            .setCustomId(customId)
            .setPlaceholder(`Select URL(s) to remove`)
            .setMinValues(1)
            .setMaxValues(options.length)
            .addOptions(options);

        const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);

        await interaction.reply({
            content: `Select URL(s) to remove from ${types.map((t) => `\`!${t}\``).join(', ')}:`,
            components: [row],
            flags: MessageFlags.Ephemeral,
        });
    }
}
