import { PacketGroup } from '@/MeshPacketCache';
import { Client, Guild } from 'discord.js';
import FifoCache from '@/FifoCache';
import logger from '@/Logger';

export abstract class Platform {
  abstract process(
    packetGroup: PacketGroup,
    client: Client,
    guild: Guild,
    discordMessageIdCache: FifoCache<string, string>,
  ): Promise<void>;

  static async route(
    packetGroup: PacketGroup,
    client: Client,
    guild: Guild,
    discordMessageIdCache: FifoCache<string, string>,
  ): Promise<void> {
    const platform = packetGroup.serviceEnvelopes[0].platform;
    if (platform === 'meshcore') {
      const { MeshcoreProcessor } = await import('@/processor/MeshcoreProcessor');
      return new MeshcoreProcessor().process(packetGroup, client, guild, discordMessageIdCache);
    }
    const { MeshtasticProcessor } = await import('@/processor/MeshtasticProcessor');
    return new MeshtasticProcessor().process(packetGroup, client, guild, discordMessageIdCache);
  }

  static async routeAdvert(packetGroup: PacketGroup, client: Client): Promise<void> {
    try {
      const { MeshcoreAdvertProcessor } = await import('@/processor/MeshcoreAdvertProcessor');
      await new MeshcoreAdvertProcessor().process(packetGroup, client);
    } catch (err) {
      logger.error(`[advertProcessing] ${err instanceof Error ? err.stack : err}`);
    }
  }
}
