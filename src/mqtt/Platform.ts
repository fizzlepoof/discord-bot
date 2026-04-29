import MeshPacketCache, { ServiceEnvelope } from '../MeshPacketCache';
import config from 'Config';
import logger from '../Logger';
import { Client } from 'discord.js';

export abstract class Platform {
  protected meshPacketCache: MeshPacketCache;
  protected discordClient?: Client;

  constructor(meshPacketCache: MeshPacketCache, discordClient?: Client) {
    this.meshPacketCache = meshPacketCache;
    this.discordClient = discordClient;
  }

  abstract handle(topic: string, message: Buffer): Promise<void>;

  protected addToCache(envelope: ServiceEnvelope, topic: string): void {
    this.meshPacketCache.add(envelope, topic, config.content.mqtt.host);
  }

  static async route(
    topic: string,
    message: Buffer,
    meshPacketCache: MeshPacketCache,
    nodeInfoUpdates: boolean,
    discordClient?: Client,
  ): Promise<void> {
    try {
      if (topic.includes('msh')) {
        const { Meshtastic } = await import('./Meshtastic');
        await new Meshtastic(meshPacketCache, nodeInfoUpdates, discordClient).handle(topic, message);
      } else if (topic.includes('meshcore')) {
        const { Meshcore } = await import('./Meshcore');
        await new Meshcore(meshPacketCache, discordClient).handle(topic, message);
      }
    } catch (err) {
      logger.error('Error: ' + String(err));
    }
  }
}
