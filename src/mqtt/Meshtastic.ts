import { ServiceEnvelope, Position, User } from '../../index';
import MeshPacketCache, { ServiceEnvelope as MeshServiceEnvelope } from '@/MeshPacketCache';
import { Platform } from '@/mqtt/Platform';
import { decrypt } from '@/decrypt';
import meshRedis from '@/MeshRedis';
import logger from '@/Logger';
import meshDB from 'MeshDB';
import config from 'Config';
import { Message } from 'protobufjs';
import { Client } from 'discord.js';

export class Meshtastic extends Platform {
  private nodeInfoUpdates: boolean;

  constructor(meshPacketCache: MeshPacketCache, nodeInfoUpdates: boolean, discordClient?: Client) {
    super(meshPacketCache, discordClient);
    this.nodeInfoUpdates = nodeInfoUpdates;
  }

  async handle(topic: string, message: Buffer): Promise<void> {
    if (topic.includes('/json') || topic.includes('/stat/')) return;

    let envelope: Message<{}>;
    try {
      envelope = ServiceEnvelope.decode(message);
    } catch (envDecodeErr) {
      if (String(envDecodeErr).indexOf('invalid wire type 7 at offset 1') === -1) {
        logger.error(`MessageId: Error decoding service envelope: ${envDecodeErr instanceof Error ? envDecodeErr.stack : envDecodeErr}`);
      }
      return;
    }

    if (!envelope || !envelope.packet) {
      logger.error('[handleMqttCommand] Invalid service envelope decoded');
      return;
    }

    if (!['msh/US'].some((t) => topic.startsWith(t)) && !this.meshPacketCache.exists(envelope.packet.id)) {
      return;
    }

    const isEncrypted = envelope.packet.encrypted?.length > 0;
    if (isEncrypted) {
      const decoded = decrypt(envelope.packet);
      if (decoded) {
        envelope.packet.decoded = decoded;
      }
    }

    const portnum = envelope.packet?.decoded?.portnum;
    const from = envelope.packet.from.toString(16);

    const exists = await meshDB.client.node.findFirst({ where: { hexId: from } });
    if (!exists) {
      await meshDB.client.node.create({ data: { hexId: from, platform: 'meshtastic' } });
    }

    if (portnum === 1) {
      (envelope as any).platform = 'meshtastic';
      this.addToCache(envelope as unknown as MeshServiceEnvelope, topic);
    } else if (portnum === 3) {
      const position: Message = Position.decode(envelope.packet.decoded.payload);
      if (!position || (!position.latitudeI && !position.longitudeI)) return;
      await meshRedis.setLastPosition(from, position.latitudeI, position.longitudeI);
    } else if (portnum === 4) {
      if (!this.nodeInfoUpdates) {
        logger.info('Node info updates disabled');
        return;
      }
      const user = User.decode(envelope.packet.decoded.payload);
      await meshDB.client.node.update({
        data: { longName: user.longName },
        where: { hexId: from },
      });
      meshRedis.updateNodeDB(from, user.longName, user, envelope.packet.hopStart);
    }
  }
}
