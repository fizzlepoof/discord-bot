import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonInteraction,
    ButtonStyle,
    CacheType,
    ChatInputCommandInteraction,
    EmbedBuilder,
    MessageFlags,
    ModalBuilder,
    ModalSubmitInteraction,
    PermissionFlagsBits,
    StringSelectMenuBuilder,
    StringSelectMenuInteraction,
    StringSelectMenuOptionBuilder,
    TextInputBuilder,
    TextInputStyle,
} from "discord.js";
import Command from "@/commands/Command";
import meshDB from "@/MeshDB";
import linkTypeCache from "@/cache/LinkTypeCache";

export const REMOVE_CUSTOM_ID_PREFIX = 'links-remove:';
export const ADD_MODAL_CUSTOM_ID = 'links-add';
export const SHOW_TYPE_SELECT_CUSTOM_ID = 'links-show-type';
export const LIST_TYPE_SELECT_CUSTOM_ID = 'links-list-type';
export const REMOVE_TYPE_SELECT_CUSTOM_ID = 'links-remove-type';
export const LIST_PAGE_CUSTOM_ID_PREFIX = 'links-list:page:';

const LIST_PAGE_SIZE = 25;

export default class LinksCommand extends Command {

    constructor() {
        super("links");
    }

    public async handle(interaction: ChatInputCommandInteraction<CacheType>): Promise<void> {
        const subcommand = interaction.options.getSubcommand();
        const typeStr = interaction.options.getString('type');
        const guildId = interaction.guildId!;

        switch (subcommand) {
            case 'list':   return this.list(interaction, guildId);
            case 'show':   return this.show(interaction, typeStr, guildId);
            case 'add':    return this.add(interaction, typeStr);
            case 'remove': return this.remove(interaction, typeStr, guildId);
        }
    }

    // -------------------------------------------------------------------------
    // Select menu handlers (called from index.ts on StringSelectMenuInteraction)
    // -------------------------------------------------------------------------

    static async handleShowTypeSelection(interaction: StringSelectMenuInteraction): Promise<void> {
        const typeName = interaction.values[0];
        const guildId = interaction.guildId!;
        const embed = await LinksCommand.buildLinksEmbed(typeName, guildId);
        if (!embed) {
            await interaction.update({ content: `No links found for \`!${typeName}\`.`, components: [] });
            return;
        }
        await interaction.update({ embeds: [embed], components: [] });
    }

    static async handleListTypeSelection(interaction: StringSelectMenuInteraction): Promise<void> {
        const typeName = interaction.values[0];
        const guildId = interaction.guildId!;
        const embed = await LinksCommand.buildLinksEmbed(typeName, guildId);
        if (!embed) {
            await interaction.update({ content: `No links found for \`!${typeName}\`.`, embeds: [], components: [] });
            return;
        }
        embed.setAuthor({
            name: interaction.user.displayName,
            iconURL: interaction.user.avatarURL() ?? undefined,
        });
        await interaction.update({ content: 'Posted to channel.', embeds: [], components: [] });
        await interaction.followUp({ embeds: [embed] });
    }

    static async handleRemoveTypeSelection(interaction: StringSelectMenuInteraction): Promise<void> {
        const guildId = interaction.guildId!;
        const types = interaction.values;
        const payload = await LinksCommand.buildUrlPickerPayload(types, guildId);
        await interaction.update(payload);
    }

    static async handleRemoveSelection(interaction: StringSelectMenuInteraction): Promise<void> {
        const typeStr = interaction.customId.slice(REMOVE_CUSTOM_ID_PREFIX.length);
        const types = typeStr.split(',');
        const guildId = interaction.guildId!;
        const userId = interaction.user.id;
        const isAdmin = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ?? false;
        const linkIds = interaction.values.map(Number);

        const removed: string[] = [];
        const denied: string[] = [];

        for (const linkId of linkIds) {
            const link = await meshDB.client.links.findUnique({ where: { id: linkId } });
            if (!link) continue;

            const canRemove = isAdmin || link.addedBy === userId;
            if (!canRemove) {
                denied.push(link.url);
                continue;
            }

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
        const lines: string[] = [];
        if (removed.length > 0) lines.push(`Removed from ${typeLabels}:\n${removed.map((u) => `- \`${u}\``).join('\n')}`);
        if (denied.length > 0)  lines.push(`You do not have permission to remove the following links. Please reach out to a server admin:\n${denied.map((u) => `- \`${u}\``).join('\n')}`);

        await interaction.update({
            content: lines.join('\n\n') || 'Nothing was removed.',
            components: [],
        });
    }

    // -------------------------------------------------------------------------
    // Slash command handlers
    // -------------------------------------------------------------------------

    private async list(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
        const total = await meshDB.client.linkType.count({ where: { guildId } });

        if (total === 0) {
            await interaction.reply({ content: 'No link types have been configured yet.', flags: MessageFlags.Ephemeral });
            return;
        }

        await interaction.reply({ ...await LinksCommand.buildListPage(guildId, 0), flags: MessageFlags.Ephemeral });
    }

    static async handleListPage(interaction: ButtonInteraction): Promise<void> {
        const page = parseInt(interaction.customId.slice(LIST_PAGE_CUSTOM_ID_PREFIX.length), 10);
        const guildId = interaction.guildId!;
        await interaction.update(await LinksCommand.buildListPage(guildId, page));
    }

    private static async buildListPage(guildId: string, page: number): Promise<{
        embeds: EmbedBuilder[];
        components: ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>[];
    }> {
        const types = await meshDB.client.linkType.findMany({
            where: { guildId },
            select: { name: true },
            orderBy: { name: 'asc' },
        });

        const totalPages = Math.max(1, Math.ceil(types.length / LIST_PAGE_SIZE));
        const safePage = Math.max(0, Math.min(page, totalPages - 1));
        const pageTypes = types.slice(safePage * LIST_PAGE_SIZE, (safePage + 1) * LIST_PAGE_SIZE);

        const embed = new EmbedBuilder()
            .setTitle('Available Link Types')
            .setDescription(pageTypes.map((t) => `\`!${t.name}\``).join('\n'))
            .setFooter({ text: totalPages > 1 ? `Page ${safePage + 1} of ${totalPages} · ${types.length} types total` : `${types.length} type${types.length === 1 ? '' : 's'}` });

        const select = new StringSelectMenuBuilder()
            .setCustomId(LIST_TYPE_SELECT_CUSTOM_ID)
            .setPlaceholder('Select a type to view its links')
            .addOptions(pageTypes.map((t) => new StringSelectMenuOptionBuilder().setLabel(t.name).setValue(t.name)));

        const components: ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>[] = [
            new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),
        ];

        if (totalPages > 1) {
            const prev = new ButtonBuilder()
                .setCustomId(`${LIST_PAGE_CUSTOM_ID_PREFIX}${safePage - 1}`)
                .setLabel('← Previous')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(safePage === 0);
            const next = new ButtonBuilder()
                .setCustomId(`${LIST_PAGE_CUSTOM_ID_PREFIX}${safePage + 1}`)
                .setLabel('Next →')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(safePage === totalPages - 1);
            components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(prev, next));
        }

        return { embeds: [embed], components };
    }

    private async show(interaction: ChatInputCommandInteraction, typeStr: string | null, guildId: string): Promise<void> {
        if (!typeStr) {
            const types = await meshDB.client.linkType.findMany({
                where: { guildId },
                select: { name: true },
                orderBy: { name: 'asc' },
            });

            if (types.length === 0) {
                await interaction.reply({ content: 'No link types have been configured yet.', flags: MessageFlags.Ephemeral });
                return;
            }

            const options = types.slice(0, 25).map((t) =>
                new StringSelectMenuOptionBuilder().setLabel(t.name).setValue(t.name)
            );

            const select = new StringSelectMenuBuilder()
                .setCustomId(SHOW_TYPE_SELECT_CUSTOM_ID)
                .setPlaceholder('Select a link type')
                .addOptions(options);

            const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);
            await interaction.reply({ content: 'Select a link type to view:', components: [row], flags: MessageFlags.Ephemeral });
            return;
        }

        const typeName = typeStr.trim().toLowerCase();
        const embed = await LinksCommand.buildLinksEmbed(typeName, guildId);

        if (!embed) {
            await interaction.reply({ content: `No links found for \`!${typeName}\`.`, flags: MessageFlags.Ephemeral });
            return;
        }

        await interaction.reply({ embeds: [embed] });
    }

    private async add(interaction: ChatInputCommandInteraction, typeStr: string | null): Promise<void> {
        const urlInput = new TextInputBuilder()
            .setCustomId('links-add-url')
            .setLabel('URL(s) — one per line')
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder('https://example.com\nhttps://another.com')
            .setRequired(true);

        const typesInput = new TextInputBuilder()
            .setCustomId('links-add-types')
            .setLabel('Type(s) (comma-separated, e.g. antenna,cable)')
            .setStyle(TextInputStyle.Short)
            .setRequired(true);

        if (typeStr) typesInput.setValue(typeStr);

        const modal = new ModalBuilder()
            .setCustomId(ADD_MODAL_CUSTOM_ID)
            .setTitle('Add Link')
            .addComponents(
                new ActionRowBuilder<TextInputBuilder>().addComponents(urlInput),
                new ActionRowBuilder<TextInputBuilder>().addComponents(typesInput),
            );

        await interaction.showModal(modal);
    }

    static async handleAddModal(interaction: ModalSubmitInteraction): Promise<void> {
        const guildId = interaction.guildId!;
        const addedBy = interaction.user.id;
        const urls = interaction.fields.getTextInputValue('links-add-url')
            .split('\n').map((u) => u.trim()).filter(Boolean);
        const typeStr = interaction.fields.getTextInputValue('links-add-types').trim();

        if (urls.length === 0 || !typeStr) {
            await interaction.reply({ content: 'URL(s) and type(s) are required.', flags: MessageFlags.Ephemeral });
            return;
        }

        const invalidUrls = urls.filter((u) => {
            try { const parsed = new URL(u); return !['http:', 'https:'].includes(parsed.protocol); } catch { return true; }
        });

        if (invalidUrls.length > 0) {
            await interaction.reply({
                content: `URLs must start with \`http://\` or \`https://\`. The following entries are invalid:\n${invalidUrls.map((u) => `- \`${u}\``).join('\n')}`,
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        const types = typeStr.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);

        const addedUrls: string[] = [];
        const skippedUrls: string[] = [];

        for (const url of urls) {
            const link = await meshDB.client.links.upsert({
                where: { guildId_url: { guildId, url } },
                create: { guildId, url, addedBy },
                update: {},
            });

            let anyAdded = false;
            for (const typeName of types) {
                const linkType = await meshDB.client.linkType.upsert({
                    where: { guildId_name: { guildId, name: typeName } },
                    create: { guildId, name: typeName },
                    update: {},
                });

                const existing = await meshDB.client.linkTypeAssignment.findUnique({
                    where: { linkId_typeId: { linkId: link.id, typeId: linkType.id } },
                });

                if (!existing) {
                    await meshDB.client.linkTypeAssignment.create({
                        data: { linkId: link.id, typeId: linkType.id },
                    });
                    linkTypeCache.add(typeName);
                    anyAdded = true;
                }
            }

            if (anyAdded) {
                addedUrls.push(url);
            } else {
                skippedUrls.push(url);
            }
        }

        const typeLabels = types.map((t) => `\`!${t}\``).join(', ');
        const lines: string[] = [];
        if (addedUrls.length > 0)   lines.push(`Added to ${typeLabels}:\n${addedUrls.map((u) => `- \`${u}\``).join('\n')}`);
        if (skippedUrls.length > 0) lines.push(`Already assigned:\n${skippedUrls.map((u) => `- \`${u}\``).join('\n')}`);

        await interaction.reply({ content: lines.join('\n') || 'No changes made.' });
    }

    private async remove(interaction: ChatInputCommandInteraction, typeStr: string | null, guildId: string): Promise<void> {
        if (!typeStr) {
            const types = await meshDB.client.linkType.findMany({
                where: { guildId },
                select: { name: true },
                orderBy: { name: 'asc' },
            });

            if (types.length === 0) {
                await interaction.reply({ content: 'No link types have been configured yet.', flags: MessageFlags.Ephemeral });
                return;
            }

            const options = types.slice(0, 25).map((t) =>
                new StringSelectMenuOptionBuilder().setLabel(t.name).setValue(t.name)
            );

            const select = new StringSelectMenuBuilder()
                .setCustomId(REMOVE_TYPE_SELECT_CUSTOM_ID)
                .setPlaceholder('Select type(s) to remove links from')
                .setMinValues(1)
                .setMaxValues(options.length)
                .addOptions(options);

            const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);
            await interaction.reply({ content: 'Select link type(s) to remove from:', components: [row], flags: MessageFlags.Ephemeral });
            return;
        }

        const types = typeStr.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
        const payload = await LinksCommand.buildUrlPickerPayload(types, guildId);
        await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
    }

    // -------------------------------------------------------------------------
    // Shared helpers
    // -------------------------------------------------------------------------

    private static async buildLinksEmbed(typeName: string, guildId: string): Promise<EmbedBuilder | null> {
        const linkType = await meshDB.client.linkType.findUnique({
            where: { guildId_name: { guildId, name: typeName } },
            include: { links: { include: { link: true } } },
        });

        if (!linkType || linkType.links.length === 0) return null;

        return new EmbedBuilder()
            .setTitle(`!${typeName}`)
            .setDescription(linkType.links.map((a) => a.link.url).join('\n'));
    }

    private static async buildUrlPickerPayload(types: string[], guildId: string): Promise<{
        content: string;
        components: ActionRowBuilder<StringSelectMenuBuilder>[];
    }> {
        const assignments = await meshDB.client.linkTypeAssignment.findMany({
            where: { type: { guildId, name: { in: types } } },
            include: { link: true },
            distinct: ['linkId'],
            orderBy: { link: { url: 'asc' } },
        });

        if (assignments.length === 0) {
            return {
                content: `No links found for: ${types.map((t) => `\`!${t}\``).join(', ')}`,
                components: [],
            };
        }

        const options = assignments.slice(0, 25).map((a) =>
            new StringSelectMenuOptionBuilder()
                .setLabel(a.link.url.length > 100 ? `${a.link.url.substring(0, 97)}...` : a.link.url)
                .setValue(String(a.link.id))
        );

        const customId = `${REMOVE_CUSTOM_ID_PREFIX}${types.join(',')}`;
        const select = new StringSelectMenuBuilder()
            .setCustomId(customId)
            .setPlaceholder('Select URL(s) to remove')
            .setMinValues(1)
            .setMaxValues(options.length)
            .addOptions(options);

        return {
            content: `Select URL(s) to remove from ${types.map((t) => `\`!${t}\``).join(', ')}:`,
            components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
        };
    }
}
