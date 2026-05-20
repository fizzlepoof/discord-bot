import { CacheType, ChatInputCommandInteraction, EmbedBuilder, MessageFlags, PermissionFlagsBits } from "discord.js";
import Command from "@/commands/Command";
import meshDB from "@/MeshDB";
import linkTypeCache from "@/cache/LinkTypeCache";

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
            case 'remove': return this.remove(interaction, typeStr, url, guildId);
        }
    }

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

    private async remove(interaction: ChatInputCommandInteraction, typeStr: string | null, url: string | null, guildId: string): Promise<void> {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.reply({ content: 'You do not have permission to use this command.', flags: MessageFlags.Ephemeral });
            return;
        }

        if (!typeStr || !url) {
            await interaction.reply({ content: 'Please provide both a type and a URL.', flags: MessageFlags.Ephemeral });
            return;
        }

        const types = typeStr.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);

        const link = await meshDB.client.links.findUnique({
            where: { guildId_url: { guildId, url } },
        });

        if (!link) {
            await interaction.reply({ content: `No link found for \`${url}\`.`, flags: MessageFlags.Ephemeral });
            return;
        }

        const removed: string[] = [];
        const notFound: string[] = [];

        for (const typeName of types) {
            const linkType = await meshDB.client.linkType.findUnique({
                where: { guildId_name: { guildId, name: typeName } },
            });

            if (!linkType) {
                notFound.push(typeName);
                continue;
            }

            try {
                await meshDB.client.linkTypeAssignment.delete({
                    where: { linkId_typeId: { linkId: link.id, typeId: linkType.id } },
                });
                removed.push(typeName);

                const typeAssignments = await meshDB.client.linkTypeAssignment.count({ where: { typeId: linkType.id } });
                if (typeAssignments === 0) {
                    await meshDB.client.linkType.delete({ where: { id: linkType.id } });
                    linkTypeCache.remove(typeName);
                }
            } catch {
                notFound.push(typeName);
            }
        }

        // Clean up the link row if it has no remaining type assignments
        const linkAssignments = await meshDB.client.linkTypeAssignment.count({ where: { linkId: link.id } });
        if (linkAssignments === 0) {
            await meshDB.client.links.delete({ where: { id: link.id } });
        }

        const lines: string[] = [];
        if (removed.length > 0)  lines.push(`Removed \`${url}\` from: ${removed.map((t) => `\`!${t}\``).join(', ')}`);
        if (notFound.length > 0) lines.push(`Not found: ${notFound.map((t) => `\`!${t}\``).join(', ')}`);

        await interaction.reply({
            content: lines.join('\n') || 'Nothing was removed.',
            flags: removed.length === 0 ? MessageFlags.Ephemeral : undefined,
        });
    }
}
