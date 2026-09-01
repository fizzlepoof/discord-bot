import { MeshCoreDecoder } from '@michaelhart/meshcore-decoder';
import { GroupTextPayload, AdvertPayload, PayloadType, RouteType } from '@michaelhart/meshcore-decoder';
import MeshPacketCache, { ServiceEnvelope as MeshServiceEnvelope } from '@/MeshPacketCache';
import { Platform } from '@/mqtt/Platform';
import meshDB from 'MeshDB';
import meshRedis from '@/MeshRedis';
import config from 'Config';
import logger from '@/Logger';
import { MeshcoreProcessor } from '@/processor/MeshcoreProcessor';
import { Client } from 'discord.js';
import { PAYLOAD_TYPE_ADVERT, PAYLOAD_TYPE_GRP_TXT } from '@/mqtt/meshcore/PacketTypes';
import { matchRegion } from '@/mqtt/meshcore/RegionMatcher';
import coreScope from '@/CoreScope';

export class Meshcore extends Platform {
  private readonly clientVersions = new Map<string, string>();
  private readonly seenNodes = new Map<string, string | null>();

  constructor(meshPacketCache: MeshPacketCache, discordClient?: Client) {
    super(meshPacketCache, discordClient);
  }

  async handle(topic: string, message: Buffer): Promise<void> {
    const payload = JSON.parse(message.toString());
    if (config.content.meshcore?.rawLogging) {
      logger.info(`[meshcore] raw: ${JSON.stringify(payload)}`);
    }

    const packetType = parseInt(payload.packet_type, 10);
    // if (payload.type === 'PACKET' && (packetType === PAYLOAD_TYPE_ACK || packetType === PAYLOAD_TYPE_GRP_TXT)) {
    if (payload.type === 'PACKET' && packetType === PayloadType.GroupText) {
      await this.handleGroupText(topic, payload);
    } else if (payload.type === 'PACKET' && packetType === PayloadType.Advert) {
      await this.handleAdvert(topic, payload);
    } else if (topic.endsWith('/status') && payload.origin_id) {
      await this.handleStatus(payload);
    }
  }

  private async handleGroupText(topic: string, payload: any): Promise<void> {
    if (payload.direction === 'tx') return;

    const observerId = (payload.origin_id as string).toLowerCase();
    const observerName: string | null = payload.origin ?? null;
    if (this.seenNodes.get(observerId) !== observerName) {
      await meshDB.client.node.upsert({
        where: { hexId: observerId },
        update: { longName: observerName },
        create: { hexId: observerId, longName: observerName, platform: 'meshcore' },
      });
      this.seenNodes.set(observerId, observerName);
    }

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
      const contentHash = (payload.hash as string).toLowerCase();
      const hopCount = packet.pathLength;
      const senderName = sender ?? payload.origin;
      const routeScope =
        packet.routeType === RouteType.TransportFlood ? 'region' :
        packet.routeType === RouteType.Flood ? 'flood' :
        packet.routeType === RouteType.TransportDirect ? 'direct+region' :
        'direct';

      const isTransportScoped = packet.routeType === RouteType.TransportFlood || packet.routeType === RouteType.TransportDirect;
      const region = isTransportScoped && packet.transportCodes
        ? matchRegion(await this.getRegionCandidates(), packet.payloadType, packet.payload.raw, packet.transportCodes[0])
        : undefined;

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
        clientVersion: this.clientVersions.get(observerId),
        routeScope,
        region,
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

  /**
   * Candidate region names for transport-code scope matching. Prefers
   * CoreScope's hashRegions (cached with an adjustable TTL, see CoreScope.ts)
   * when configured; falls back to the static meshcore.regions config list
   * when CoreScope isn't set up.
   */
  private async getRegionCandidates(): Promise<string[]> {
    if (!coreScope.isInitialized()) {
      return config.content.meshcore?.regions ?? [];
    }
    return coreScope.getHashRegions();
  }

  private static parseAdvertName(payloadHex: string): string | null {
    try {
      const bytes = Buffer.from(payloadHex, 'hex');
      if (bytes.length < 101) return null;

      const flags = bytes[100];
      if (!(flags & 0x80)) return null; // HasName bit

      let offset = 101;
      if (flags & 0x10) offset += 8; // HasLocation: lat(4) + lon(4)
      if (flags & 0x20) offset += 2; // HasFeature1
      if (flags & 0x40) offset += 2; // HasFeature2

      if (offset >= bytes.length) return null;
      const name = bytes.slice(offset).toString('utf8').replace(/\0.*$/, '').trim();
      return name || null;
    } catch {
      return null;
    }
  }

  private async handleAdvert(topic: string, payload: any): Promise<void> {
    let publicKey: string;
    let nodeName: string | null = null;
    let locationLat: number | null = null;
    let locationLon: number | null = null;
    let pathHashes: string[] | undefined;

    try {
      const packet = MeshCoreDecoder.decode(payload.raw);
      if (packet.payload.raw.length < 64) throw new Error('advert payload too short');
      publicKey = packet.payload.raw.slice(0, 64).toLowerCase();
      nodeName = Meshcore.parseAdvertName(packet.payload.raw);
      const appData = (packet.payload.decoded as any)?.appData;
      if (appData?.hasLocation && appData.location) {
        locationLat = appData.location.latitude;
        locationLon = appData.location.longitude;
      }
      pathHashes = (packet.path as string[] | undefined) ?? undefined;
    } catch {
      if (!payload.origin_id) {
        logger.warn('[meshcore] advert: binary decode failed and no origin_id fallback');
        return;
      }
      publicKey = payload.origin_id.toLowerCase();
    }

    const timestamp = Date.now() / 1000;

    if (locationLat !== null && locationLon !== null) {
      await meshRedis.setLastPosition(publicKey, locationLat * 1e7, locationLon * 1e7, 60 * 60 * 24);
      logger.info(`[meshcore] advert position stored for ${nodeName} (${publicKey}): ${locationLat}, ${locationLon}`);
    }

    logger.info(`[meshcore] advert public_key=${publicKey} name=${nodeName}`);

    const existingNode = await meshDB.client.node.findFirst({ where: { hexId: publicKey } });

    await meshDB.client.node.upsert({
      where: { hexId: publicKey },
      update: { longName: nodeName },
      create: { hexId: publicKey, longName: nodeName, platform: 'meshcore' },
    });

    if (!config.content.meshcore?.announceAdverts || !this.discordClient) return;

    const hash = (payload.hash as string | undefined)?.toLowerCase();

    // No hash (e.g. tx-direction packets): announce immediately with whatever path we have
    if (!hash) {
      if (!existingNode && nodeName) {
        const resolvedPath = await MeshcoreProcessor.resolvePathHashes(pathHashes ?? []);
        await MeshcoreProcessor.announceNewNode(this.discordClient, publicKey, nodeName, resolvedPath, timestamp);
      }
      return;
    }

    const isNewNode = !existingNode;
    const packetId = parseInt(hash.slice(0, 8), 16);
    const alreadyPending = this.meshPacketCache.exists(packetId);

    // Only accumulate if this is a new node or another observer of an already-pending advert
    if (!isNewNode && !alreadyPending) return;

    const envelope: MeshServiceEnvelope = {
      packet: {
        from: 0,
        to: 0xFFFFFFFF,
        channel: 0,
        encrypted: Buffer.alloc(0),
        id: packetId,
        rxTime: timestamp,
        rxSnr: parseFloat(payload.SNR ?? '0'),
        hopLimit: 0,
        hopStart: 0,
        wantAck: false,
        rxRssi: parseInt(payload.RSSI ?? '0'),
        decoded: { portnum: 0, payload: Buffer.alloc(0) },
      },
      mqttTime: new Date(),
      channelId: '',
      gatewayId: (payload.origin_id as string | undefined)?.toLowerCase() ?? publicKey,
      topic,
      mqttServer: config.content.mqtt.host,
      platform: 'meshcore',
      contentHash: hash,
      pathHashes,
      packetType: 'advert',
      advertMeta: { publicKey, nodeName, isNewNode },
    };

    this.addToCache(envelope, topic);
  }

  private async handleStatus(payload: any): Promise<void> {
    const originId = payload.origin_id.toLowerCase();

    if (payload.client_version) {
      this.clientVersions.set(originId, payload.client_version);
    }

    if (!this.seenNodes.has(originId)) {
      const exists = await meshDB.client.node.findFirst({ where: { hexId: originId } });
      if (!exists) {
        await meshDB.client.node.create({
          data: { hexId: originId, longName: payload.origin ?? null, platform: 'meshcore' },
        });
        logger.info(`[meshcore] stored new node from status: ${originId} (${payload.origin ?? 'unnamed'})`);
      }
      this.seenNodes.set(originId, payload.origin ?? null);
    }
  }
}
