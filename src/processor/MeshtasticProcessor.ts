import { nodeId2hex } from '@/NodeUtils';
import { createDiscordMessage } from '@/DiscordMessageUtils';
import meshRedis from '@/MeshRedis';
import logger from '@/Logger';
import { PacketGroup } from '@/MeshPacketCache';
import { Client, Guild } from 'discord.js';
import config from 'Config';
import { fetchDiscordChannel } from 'DiscordUtils';
import { Platform } from '@/processor/Platform';
import FifoCache from '@/FifoCache';

export class MeshtasticProcessor extends Platform {
  async process(
    packetGroup: PacketGroup,
    client: Client,
    guild: Guild,
    discordMessageIdCache: FifoCache<string, string>,
  ): Promise<void> {
    const packet = packetGroup.serviceEnvelopes[0].packet;
    const packetTopic = packetGroup.serviceEnvelopes[0].topic;
    let text = packet.decoded.payload.toString();
    const to = nodeId2hex(packet.to);
    const portNum = packet?.decoded?.portnum;

    if (portNum === 3) {
      text = 'Position Packet';
    }

    if (text.match(/^seq \d+$/)) {
      return;
    }

    if (process.env.ENVIRONMENT === 'production' && to !== 'ffffffff') {
      logger.info(
        `MessageId: ${packetGroup.id} Not to public channel: ${packetGroup.serviceEnvelopes.map((envelope) => envelope.topic)}`,
      );
      return;
    }

    const topicsForGuild: string[] | null = config.content?.discord.guilds[guild.id]?.topics ?? null;
    if (topicsForGuild === null) {
      logger.info('no topics for guild');
      return;
    }

    let hasTopic = false;
    topicsForGuild.forEach((topic) => {
      hasTopic ||= packetTopic.startsWith(topic);
    });

    if (!hasTopic) {
      logger.info(`No topic found for packet_topic=${packetTopic} on ${guild.id}`);
      return;
    }

    const nodeId = nodeId2hex(packet.from);

    const gatewayId = packetGroup.serviceEnvelopes[0].gatewayId;
    const bannedGateways: string[] = config.content?.meshtastic?.bannedGateways ?? [];
    if (bannedGateways.includes(gatewayId)) {
      logger.info(`Gateway ${gatewayId} is banned. Ignoring message.`);
      return;
    }

    const isBannedNode = await meshRedis.isBannedNode(nodeId);
    if (isBannedNode) {
      logger.info(`Node ${nodeId} is banned. Ignoring message.`);
      return;
    }

    const balloonNode = await meshRedis.isBalloonNode(nodeId);
    const channelId = packetGroup.serviceEnvelopes[0].channelId;
    const content = await createDiscordMessage(packetGroup, text, balloonNode, client, guild, channelId);

    const discordChannel = fetchDiscordChannel(guild, config.getDiscordChannelForMeshChannel(guild.id, channelId, 'meshtastic'));

    if (discordChannel === null) {
      logger.warn('No discord channel found for channelId: ' + packetGroup.serviceEnvelopes[0].channelId);
      return;
    }

    if (discordMessageIdCache.exists(packet.id.toString())) {
      logger.info('Updating message: ' + packet.id.toString());
      const discordMessageId = discordMessageIdCache.get(packet.id.toString());
      const originalMessage = await discordChannel.messages.fetch(discordMessageId);
      originalMessage.edit(content);
    } else {
      logger.info('Sending message: ' + packet.id.toString());
      let discordMessage;

      if (
        packet.decoded.replyId &&
        packet.decoded.replyId > 0 &&
        discordMessageIdCache.exists(packet.decoded.replyId.toString())
      ) {
        const discordMessageId = discordMessageIdCache.get(packet.decoded.replyId.toString());
        const existingMessage = await discordChannel.messages.fetch(discordMessageId);
        discordMessage = await existingMessage.reply(content);
      } else {
        discordMessage = await discordChannel.send(content);
      }
      discordMessageIdCache.set(packet.id.toString(), discordMessage.id);
    }
  }
}
