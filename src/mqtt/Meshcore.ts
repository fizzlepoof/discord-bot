import { MeshCoreDecoder } from '@michaelhart/meshcore-decoder';
import type { GroupTextPayload, AdvertPayload } from '@michaelhart/meshcore-decoder';
import MeshPacketCache, { ServiceEnvelope as MeshServiceEnvelope } from '../MeshPacketCache';
import { Platform } from './Platform';
import meshDB from 'MeshDB';
import config from 'Config';
import logger from '../Logger';
import { Client } from 'discord.js';

export class Meshcore extends Platform {
  constructor(meshPacketCache: MeshPacketCache, discordClient?: Client) {
    super(meshPacketCache, discordClient);
  }

  async handle(topic: string, message: Buffer): Promise<void> {
    const payload = JSON.parse(message.toString());
    logger.info(`[meshcore] raw: ${JSON.stringify(payload)}`);

    if (payload.type === 'PACKET' && (payload.packet_type === '3' || payload.packet_type === '5')) {
      await this.handleGroupText(topic, payload);
    } else if (payload.type === 'PACKET' && payload.packet_type === '4') {
      await this.handleAdvert(payload);
    } else if (topic.endsWith('/status') && payload.origin_id) {
      await this.handleStatus(payload);
    }
  }

  private async handleGroupText(topic: string, payload: any): Promise<void> {
    const channelKeys: Record<string, string> = config.content.meshcore?.channels ?? {};
    let decoded = false;

    for (const [channelName, keyHex] of Object.entries(channelKeys)) {
      const keyStore = MeshCoreDecoder.createKeyStore({ channelSecrets: [keyHex] });
      let packet;
      try {
        packet = MeshCoreDecoder.decode(payload.raw, { keyStore });
      } catch {
        continue;
      }

      const grpText = packet.payload.decoded as GroupTextPayload | null;
      if (!grpText?.decrypted) continue;

      const { timestamp: plaintextTimestamp, sender, message: messageText } = grpText.decrypted;
      const contentHash = packet.messageHash;
      const hopCount = packet.pathLength;
      const senderName = sender ?? payload.origin;

      logger.info(`[meshcore] [${channelName}] id=${contentHash} hops=${hopCount} observer=${payload.origin} observer_id=${payload.origin_id.toLowerCase()} from=${senderName}: ${messageText}`);

      const packetId = parseInt(contentHash.slice(0, 8), 16);
      const fromId = packet.path?.[0]
        ? parseInt(packet.path[0], 16)
        : parseInt(payload.origin_id.slice(0, 8), 16);

      const envelope: MeshServiceEnvelope = {
        packet: {
          from: fromId,
          to: 0xFFFFFFFF,
          channel: 0,
          encrypted: Buffer.alloc(0),
          id: packetId,
          rxTime: plaintextTimestamp,
          rxSnr: parseFloat(payload.SNR ?? '0'),
          hopLimit: 0,
          hopStart: hopCount,
          wantAck: false,
          rxRssi: parseInt(payload.RSSI ?? '0'),
          decoded: {
            portnum: 1,
            payload: Buffer.from(`${senderName}: ${messageText}`),
          },
        },
        mqttTime: new Date(),
        channelId: channelName,
        gatewayId: payload.origin_id.toLowerCase(),
        topic,
        mqttServer: config.content.mqtt.host,
        platform: 'meshcore',
        contentHash: contentHash.toLowerCase(),
        pathHashes: packet.path ?? undefined,
      };

      this.addToCache(envelope, topic);
      decoded = true;
      break;
    }

    if (!decoded) {
      let channelHashHex = 'unknown';
      try {
        const base = MeshCoreDecoder.decode(payload.raw);
        channelHashHex = (base.payload.decoded as GroupTextPayload)?.channelHash ?? 'unknown';
      } catch {}
      logger.info(`[meshcore] no key matched channel 0x${channelHashHex} (origin=${payload.origin})`);
    }
  }

  private async handleAdvert(payload: any): Promise<void> {
    let packet;
    try {
      packet = MeshCoreDecoder.decode(payload.raw);
    } catch (e) {
      logger.error(`[meshcore] failed to decode advert: ${e instanceof Error ? e.stack : e}`);
      return;
    }

    const advert = packet.payload.decoded as AdvertPayload | null;
    if (!advert?.publicKey) {
      logger.warn('[meshcore] advert payload missing or has no publicKey');
      return;
    }

    const publicKey = advert.publicKey.toLowerCase();
    const nodeName = advert.appData.name ?? null;
    const latitude = advert.appData.location?.latitude ?? null;
    const longitude = advert.appData.location?.longitude ?? null;
    const hopCount = packet.pathLength;

    logger.info(`[meshcore] advert public_key=${publicKey} name=${nodeName} lat=${latitude} lon=${longitude} ts=${advert.timestamp} hops=${hopCount} observer=${payload.origin_id?.toLowerCase()}`);

    await meshDB.client.node.upsert({
      where: { hexId: publicKey },
      update: { longName: nodeName },
      create: { hexId: publicKey, longName: nodeName, platform: 'meshcore' },
    });
  }

  private async handleStatus(payload: any): Promise<void> {
    const originId = payload.origin_id.toLowerCase();
    const exists = await meshDB.client.node.findFirst({ where: { hexId: originId } });

    if (!exists) {
      await meshDB.client.node.create({
        data: { hexId: originId, longName: payload.origin ?? null, platform: 'meshcore' },
      });
      logger.info(`[meshcore] stored new node from status: ${originId} (${payload.origin ?? 'unnamed'})`);
    }
  }
}
