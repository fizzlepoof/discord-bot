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
        const type = interaction.options.getString('type');
        const url = interaction.options.getString('url');
        const guildId = interaction.guildId!;

        switch (command) {
            case 'list':   return this.list(interaction);
            case 'show':   return this.show(interaction, type, guildId);
            case 'add':    return this.add(interaction, type, url, guildId);
            case 'remove': return this.remove(interaction, type, url, guildId);
        }
    }

    private async list(interaction: ChatInputCommandInteraction): Promise<void> {
        const links = await meshDB.client.links.findMany({
            distinct: ['type'],
            select: { type: true },
        });

        if (links.length === 0) {
            await interaction.reply({ content: 'No link types have been configured yet.', flags: MessageFlags.Ephemeral });
            return;
        }

        const embed = new EmbedBuilder()
            .setTitle('Available Link Types')
            .setDescription(links.map((l) => `\`!${l.type}\``).join('\n'));

        await interaction.reply({ embeds: [embed] });
    }

    private async show(interaction: ChatInputCommandInteraction, type: string | null, guildId: string): Promise<void> {
        if (!type) {
            await interaction.reply({ content: 'Please provide a link type.', flags: MessageFlags.Ephemeral });
            return;
        }

        const links = await meshDB.client.links.findMany({
            where: { type, guildId },
        });

        if (links.length === 0) {
            await interaction.reply({ content: `No links found for \`!${type}\`.`, flags: MessageFlags.Ephemeral });
            return;
        }

        const embed = new EmbedBuilder()
            .setTitle(`!${type}`)
            .setDescription(links.map((l) => l.url).join('\n'));

        await interaction.reply({ embeds: [embed] });
    }

    private async add(interaction: ChatInputCommandInteraction, type: string | null, url: string | null, guildId: string): Promise<void> {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.reply({ content: 'You do not have permission to use this command.', flags: MessageFlags.Ephemeral });
            return;
        }

        if (!type || !url) {
            await interaction.reply({ content: 'Please provide both a type and a URL.', flags: MessageFlags.Ephemeral });
            return;
        }

        try {
            await meshDB.client.links.create({ data: { guildId, url, type } });
            linkTypeCache.add(type);
            await interaction.reply({ content: `Added \`${url}\` to \`!${type}\`.` });
        } catch {
            await interaction.reply({ content: `Could not add link — \`${url}\` may already exist for this guild.`, flags: MessageFlags.Ephemeral });
        }
    }

    private async remove(interaction: ChatInputCommandInteraction, type: string | null, url: string | null, guildId: string): Promise<void> {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
            await interaction.reply({ content: 'You do not have permission to use this command.', flags: MessageFlags.Ephemeral });
            return;
        }

        if (!type || !url) {
            await interaction.reply({ content: 'Please provide both a type and a URL.', flags: MessageFlags.Ephemeral });
            return;
        }

        try {
            await meshDB.client.links.delete({ where: { guildId_url: { guildId, url } } });

            const remaining = await meshDB.client.links.count({ where: { type } });
            if (remaining === 0) linkTypeCache.remove(type);

            await interaction.reply({ content: `Removed \`${url}\` from \`!${type}\`.` });
        } catch {
            await interaction.reply({ content: `No link found for \`${url}\` in \`!${type}\`.`, flags: MessageFlags.Ephemeral });
        }
    }
}
