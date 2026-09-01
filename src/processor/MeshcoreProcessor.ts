import meshDB from 'MeshDB';
import meshRedis from '@/MeshRedis';
import logger from '@/Logger';
import { PacketGroup } from '@/MeshPacketCache';
import { Client, Guild, EmbedBuilder, GuildMember, User as DiscordUser, userMention, Colors } from 'discord.js';
import config from 'Config';
import { fetchDiscordChannel } from 'DiscordUtils';
import { Platform } from '@/processor/Platform';
import FifoCache from '@/FifoCache';
import { FlagRepository } from '@repositories/FlagRepository';
import { Flags } from 'Flags';
import { Node } from '@/generated/prisma/client'

export class MeshcoreProcessor extends Platform {
  private static readonly pendingSends = new Set<string>();
  private static readonly advertMessageIds = new Map<string, string>(); // `${publicKey}:${guildId}` → Discord message ID
  private static readonly announcedNodes = new Set<string>();

  async process(
    packetGroup: PacketGroup,
    client: Client,
    guild: Guild,
    discordMessageIdCache: FifoCache<string, string>,
  ): Promise<void> {
    const envelope = packetGroup.serviceEnvelopes[0];
    const packet = envelope.packet;
    const packetTopic = envelope.topic;

    const topicsForGuild: string[] | null = config.content?.discord.guilds[guild.id]?.topics ?? null;
    if (topicsForGuild === null) {
      logger.info('[meshcore] no topics for guild');
      return;
    }

    let hasTopic = false;
    topicsForGuild.forEach((topic) => {
      hasTopic ||= packetTopic.startsWith(topic);
    });

    if (!hasTopic) {
      logger.info(`[meshcore] no topic found for packet_topic=${packetTopic} on ${guild.id}`);
      return;
    }

    const rawText = packet.decoded.payload.toString();
    const colonIdx = rawText.indexOf(': ');
    const sender = colonIdx > 0 ? rawText.slice(0, colonIdx) : envelope.gatewayId;

    const messageText = (colonIdx > 0 ? rawText.slice(colonIdx + 2) : rawText) || '​';

    const channelId = envelope.channelId;
    const discordChannel = fetchDiscordChannel(guild, config.getDiscordChannelForMeshChannel(guild.id, channelId, 'meshcore'));

    if (discordChannel === null) {
      logger.warn(`[meshcore] no discord channel found for channelId: ${channelId}`);
      return;
    }

    let ownerField: { name: string; value: string; inline: boolean } | null = null;
    let avatarUrl: string | null = null;
    let mapImageUrl: string | null = null;

    const senderNode = await meshDB.client.node.findFirst({
      where: { longName: sender, platform: 'meshcore' },
    });

    if (senderNode) {
      const rawPosition = await meshRedis.getLastPosition(senderNode.hexId);
      if (typeof rawPosition === 'string') {
        const pos = JSON.parse(rawPosition);
        const showPosition = await MeshcoreProcessor.canShowPosition(senderNode);

        if (showPosition) {
          mapImageUrl = `https://api.smerty.org/api/v1/maps/static?lat=${pos.latitude / 1e7}&lon=${pos.longitude / 1e7}&width=400&height=100&zoom=12`;
        }
      }
    }

    if (senderNode?.discordId) {
      try {
        let guildMember: GuildMember | DiscordUser;
        try {
          guildMember = await guild.members.fetch(senderNode.discordId);
        } catch {
          guildMember = await client.users.fetch(senderNode.discordId);
        }
        avatarUrl = guildMember.displayAvatarURL();
        ownerField = { name: 'Owner', value: userMention(guildMember.id), inline: false };
      } catch (e) {
        logger.error(`[meshcore] failed to fetch discord user ${senderNode.discordId}: ${e instanceof Error ? e.stack : e}`);
      }
    }

    const bannedGateways: string[] = config.content?.meshcore?.bannedGateways ?? [];
    const bannedFirmwarePrefixes: string[] = config.content?.meshcore?.bannedFirmwarePrefixes ?? [];
    const uniqueObservers = packetGroup.serviceEnvelopes.filter(
      (se, i, self) =>
        !bannedGateways.includes(se.gatewayId) &&
        !bannedFirmwarePrefixes.some(prefix => se.clientVersion?.startsWith(prefix)) &&
        self.findIndex(s => s.gatewayId === se.gatewayId) === i
    );

    if (uniqueObservers.length === 0) {
      logger.info(`[meshcore] all observers are banned for packet ${packet.id}. Ignoring message.`);
      return;
    }

    const observerNodes = await Promise.all(
      uniqueObservers.map(se => meshDB.client.node.findFirst({ where: { hexId: se.gatewayId } }))
    );

    const sortedObservers = uniqueObservers
      .map((se, i) => ({ se, node: observerNodes[i] }))
      .sort((a, b) => b.se.packet.rxRssi - a.se.packet.rxRssi);

    const observerLines = sortedObservers.map(({ se, node }, i) => {
      const displayName = node?.longName ?? se.gatewayId.slice(0, 4).toLowerCase();
      const line = `[${displayName}](https://analyzer.nashme.sh/#/nodes/${se.gatewayId}) (${se.packet.rxSnr} / ${se.packet.rxRssi} dBm)`;
      return i === 0 ? `**${line}**` : line;
    });

    const observerValue = (() => {
      const lines: string[] = [];
      for (let i = 0; i < observerLines.length; i++) {
        const remaining = observerLines.length - i;
        const suffix = remaining > 0 ? `\nand ${remaining} other observer${remaining === 1 ? '' : 's'} (${uniqueObservers.length} total)` : '';
        const candidate = [...lines, observerLines[i]].join('\n');
        if (candidate.length + suffix.length > 1024) {
          return lines.join('\n') + `\nand ${remaining} other observer${remaining === 1 ? '' : 's'} (${uniqueObservers.length} total)`;
        }
        lines.push(observerLines[i]);
      }
      return lines.join('\n');
    })();
    const observerFields = observerValue ? [{
      name: 'Observers',
      value: observerValue,
      inline: false,
    }] : [];

    const allPaths = packetGroup.serviceEnvelopes
      .map(se => se.pathHashes ?? [])
      .filter(p => p.length > 0);
    const shortestPath = allPaths.length > 0 ? allPaths.reduce((best, p) => p.length < best.length ? p : best) : [];
    const longestPath = allPaths.length > 0 ? allPaths.reduce((best, p) => p.length > best.length ? p : best) : [];
    const minHops = shortestPath.length;
    const maxHops = longestPath.length;

    let pathField: { name: string; value: string; inline: boolean }[] = [];
    if (maxHops > 0) {
      const hopsLabel = minHops === maxHops ? `${minHops}` : `${minHops}–${maxHops}`;
      const resolvedLongest = await MeshcoreProcessor.resolvePathHashes(longestPath);
      pathField = [{ name: `Longest Observed Path (${hopsLabel} hops)`, value: MeshcoreProcessor.formatPath(resolvedLongest), inline: false }];
    }

    const authorOptions: { name: string; url?: string; iconURL?: string } = {
      name: sender,
      ...(senderNode ? { url: `https://analyzer.nashme.sh/#/nodes/${senderNode.hexId}` } : {}),
    };
    if (avatarUrl) {
      authorOptions.iconURL = avatarUrl;
    }

    const scopeLabel = (() => {
      const regionPrefix = envelope.region ? `\`${envelope.region}\` ` : '';
      switch (envelope.routeScope) {
        case 'flood': return 'Flood';
        case 'region': return `${regionPrefix}Region`;
        case 'direct': return 'Direct';
        case 'direct+region': return `Direct (${regionPrefix}Region)`;
        default: return null;
      }
    })();

    const isTransportScoped = envelope.routeScope === 'region' || envelope.routeScope === 'direct+region';

    const embed = new EmbedBuilder()
      .setAuthor(authorOptions)
      .setDescription(messageText)
      .addFields(
        ...(ownerField ? [ownerField] : []),
        { name: scopeLabel ? `${scopeLabel} Packet` : 'Packet', value: `[${envelope.contentHash}](https://analyzer.nashme.sh/#/packets/${envelope.contentHash})`, inline: true },
        ...pathField,
        ...observerFields,
      )
      .setTimestamp(new Date(packet.rxTime * 1000))
      .setFooter({ text: `#${channelId}` });

    if (isTransportScoped) {
      embed.setColor(Colors.Purple);
    }

    if (mapImageUrl) {
      embed.setImage(mapImageUrl);
    }

    const packetKey = packet.id.toString();
    if (discordMessageIdCache.exists(packetKey)) {
      const discordMessageId = discordMessageIdCache.get(packetKey);
      const originalMessage = await discordChannel.messages.fetch(discordMessageId);
      await originalMessage.edit({ embeds: [embed] });
    } else if (!MeshcoreProcessor.pendingSends.has(packetKey)) {
      MeshcoreProcessor.pendingSends.add(packetKey);
      try {
        const discordMessage = await discordChannel.send({ embeds: [embed] });
        discordMessageIdCache.set(packetKey, discordMessage.id);
      } finally {
        MeshcoreProcessor.pendingSends.delete(packetKey);
      }
    }
  }

  private static buildAdvertEmbed(
    publicKey: string,
    nodeName: string | null,
    resolvedPath: string[],
    timestamp: number,
    contentHash?: string,
  ): EmbedBuilder {
    const displayName = nodeName ?? publicKey.slice(0, 8);
    return new EmbedBuilder()
      .setTitle('New Node Seen')
      .setDescription(`**${displayName}** has appeared on the mesh for the first time.`)
      .addFields(
        { name: 'Public Key', value: `\`${publicKey}\``, inline: true },
        { name: 'Analyzer', value: `[View Node](https://analyzer.nashme.sh/#/nodes/${publicKey})`, inline: true },
        ...(contentHash ? [{ name: 'Packet', value: `[${contentHash}](https://analyzer.nashme.sh/#/packets/${contentHash})`, inline: true }] : []),
        ...(resolvedPath.length > 0 ? [{ name: `Longest Observed Path (${resolvedPath.length} hops)`, value: MeshcoreProcessor.formatPath(resolvedPath), inline: false }] : []),
      )
      .setTimestamp(new Date(timestamp * 1000))
      .setColor(0x00b0f4);
  }

  static async announceNewNode(
    client: Client,
    publicKey: string,
    nodeName: string | null,
    resolvedPath: string[],
    timestamp: number,
    contentHash?: string,
  ): Promise<void> {
    if (MeshcoreProcessor.announcedNodes.has(publicKey)) return;
    MeshcoreProcessor.announcedNodes.add(publicKey);

    const embed = MeshcoreProcessor.buildAdvertEmbed(publicKey, nodeName, resolvedPath, timestamp, contentHash);
    const displayName = nodeName ?? publicKey.slice(0, 8);

    for (const guildConfig of config.getGuilds()) {
      const channelId = config.getDiscordChannelForMeshChannel(guildConfig.guildId, 'public', 'meshcore');
      if (!channelId) continue;
      const guild = client.guilds.cache.get(guildConfig.guildId);
      if (!guild) continue;
      const channel = fetchDiscordChannel(guild, channelId);
      if (!channel) continue;
      try {
        const msg = await (channel as any).send({ embeds: [embed] });
        MeshcoreProcessor.advertMessageIds.set(`${publicKey}:${guildConfig.guildId}`, msg.id);
        logger.info(`[meshcore] announced new node ${displayName} to guild ${guildConfig.guildId}`);
      } catch (e) {
        logger.error(`[meshcore] failed to announce new node: ${e instanceof Error ? e.stack : e}`);
      }
    }
  }

  static async updateAdvertMessage(
    client: Client,
    publicKey: string,
    nodeName: string | null,
    resolvedPath: string[],
    timestamp: number,
    contentHash?: string,
  ): Promise<void> {
    const embed = MeshcoreProcessor.buildAdvertEmbed(publicKey, nodeName, resolvedPath, timestamp, contentHash);

    for (const guildConfig of config.getGuilds()) {
      const messageId = MeshcoreProcessor.advertMessageIds.get(`${publicKey}:${guildConfig.guildId}`);
      if (!messageId) continue;
      const channelId = config.getDiscordChannelForMeshChannel(guildConfig.guildId, 'public', 'meshcore');
      if (!channelId) continue;
      const guild = client.guilds.cache.get(guildConfig.guildId);
      if (!guild) continue;
      const channel = fetchDiscordChannel(guild, channelId);
      if (!channel) continue;
      try {
        const existing = await (channel as any).messages.fetch(messageId);
        await existing.edit({ embeds: [embed] });
        logger.info(`[meshcore] updated advert message for ${publicKey} in guild ${guildConfig.guildId}`);
      } catch (e) {
        logger.error(`[meshcore] failed to update advert message: ${e instanceof Error ? e.stack : e}`);
      }
    }
  }

  private static async canShowPosition(node: Node): Promise<boolean> {
    const flag = await FlagRepository.getFlag(node, Flags.SHOW_POSITION.key);
    if (!flag) {
      return Flags.SHOW_POSITION.default as boolean ?? false;
    }
    return typeof flag.value === 'boolean' ? flag.value : false;
  }

  static formatPath(nodes: string[]): string {
    const SEP = ' → ';
    const LIMIT = 1024;
    const fmt = (h: string) => `\`${h}\``;
    const build = (h: number, t: number) =>
      nodes.slice(0, h).map(fmt).join(SEP) + SEP + '...' + SEP + nodes.slice(-t).map(fmt).join(SEP);

    const full = nodes.map(fmt).join(SEP);
    if (full.length <= LIMIT) return full;

    let head = 1;
    let tail = 1;
    while (head + tail < nodes.length) {
      if (head + 1 + tail < nodes.length && build(head + 1, tail).length <= LIMIT) {
        head++;
      } else if (head + tail + 1 < nodes.length && build(head, tail + 1).length <= LIMIT) {
        tail++;
      } else {
        break;
      }
    }

    return build(head, tail);
  }

  static async resolvePathHashes(hashes: string[]): Promise<string[]> {
    if (hashes.length === 0) return [];
    const nodes = await meshDB.client.node.findMany({
      where: { OR: hashes.map(hash => ({ hexId: { startsWith: hash.toLowerCase() }, platform: 'meshcore' })) },
    });
    return hashes.map(hash => {
      const lc = hash.toLowerCase();
      const matches = nodes.filter(n => n.hexId.startsWith(lc));
      return matches.length === 1 && matches[0].longName ? matches[0].longName : hash;
    });
  }
}
