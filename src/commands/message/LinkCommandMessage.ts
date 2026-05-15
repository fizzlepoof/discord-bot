import { Guild, Message, TextChannel } from "discord.js";
import CommandMessage from "@/commands/message/CommandMessage";
import meshDB from "@/MeshDB";

export default class LinkCommandMessage extends CommandMessage {

    constructor(tag: string) {
        super(tag);
    }

    public async handle(guild: Guild | null, commandArgs: string[], message: Message): Promise<void> {
        if (guild === null) {
            return;
        }

        await this.displayLinks(<TextChannel>message.channel, guild.id);
    }

    private async displayLinks(channel: TextChannel, guildId: string): Promise<void> {
        const links = await meshDB.client.links.findMany({
            where: { type: this.name, guildId },
        });

        if (links.length === 0) {
            await channel.send('No links are currently stored');
            return;
        }

        let hasAffiliate = false;
        let rows: string[] = links.map((link) => {
            hasAffiliate ||= link.isAffiliate;
            return `- ${link.url}`;
        });

        if (rows.length === 1) {
            rows = [links[0].url];
        }

        if (hasAffiliate) {
            rows.unshift(rows.length === 1
                ? 'Support our infrastructure by using our affiliate link!'
                : 'Support our infrastructure by using our affiliate links!'
            );
        }

        await channel.send(rows.join('\n'));
    }
}
