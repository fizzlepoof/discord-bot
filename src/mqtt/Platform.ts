import fs from 'fs';
import path from 'path';
import MeshPacketCache, { ServiceEnvelope } from '../MeshPacketCache';
import config from 'Config';
import logger from '../Logger';
import { Client } from 'discord.js';

const LOG_DIR = path.join(process.cwd(), 'logs');

function logRawPacket(platform: 'meshtastic' | 'meshcore', topic: string, message: Buffer): void {
  try {
    const entry: Record<string, unknown> = { timestamp: new Date().toISOString(), topic };
    if (platform === 'meshcore') {
      try {
        entry.payload = JSON.parse(message.toString());
      } catch {
        entry.payload = message.toString('base64');
      }
    } else {
      entry.message = message.toString('base64');
    }
    fs.appendFileSync(path.join(LOG_DIR, `${platform}.log`), JSON.stringify(entry) + '\n');
  } catch {
    // never let logging break message processing
  }
}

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
        if (config.content.mqtt.loggingEnabled) logRawPacket('meshtastic', topic, message);
        const { Meshtastic } = await import('./Meshtastic');
        await new Meshtastic(meshPacketCache, nodeInfoUpdates, discordClient).handle(topic, message);
      } else if (topic.includes('meshcore')) {
        if (config.content.mqtt.loggingEnabled) logRawPacket('meshcore', topic, message);
        const { Meshcore } = await import('./Meshcore');
        await new Meshcore(meshPacketCache, discordClient).handle(topic, message);
      }
    } catch (err) {
      logger.error(err);
    }
  }
}
