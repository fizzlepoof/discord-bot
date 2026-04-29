import { ServiceEnvelope, Position, User } from "../index";
import MeshPacketCache, { ServiceEnvelope as MeshServiceEnvelope, MeshPlatform } from "./MeshPacketCache";
import { decrypt } from "./decrypt";
import meshRedis from "./MeshRedis";
import { nodeId2hex } from "./NodeUtils";
import logger from "./Logger";
import { Message } from "protobufjs";
import meshDB from "MeshDB";
import config from "Config";
import { MeshCoreDecoder } from "@michaelhart/meshcore-decoder";
import type { GroupTextPayload, AdvertPayload } from "@michaelhart/meshcore-decoder";

const handleMqttMessage = async (topic, message, meshPacketCache, NODE_INFO_UPDATES, discordClient?: Client) => {
  try {
    const platform: MeshPlatform = topic.startsWith("meshcore") ? 'meshcore' : 'meshtastic';

    if (topic.includes("msh")) {
      if (!topic.includes("/json")) {
        if (topic.includes("/stat/")) {
          return;
        }
        let envelope: Message<{}>;

        try {
          envelope = ServiceEnvelope.decode(message);
        } catch (envDecodeErr) {
          if (
            String(envDecodeErr).indexOf(
              "invalid wire type 7 at offset 1",
            ) === -1
          ) {
            logger.error(
              `MessageId: Error decoding service envelope: ${envDecodeErr}`,
            );
          }
          return;
        }
        if (!envelope || !envelope.packet) {
          logger.error("[handleMqttCommand] Invalid service envelope decoded");
          return;
        }

        if (
          ["msh/US"].some((t) => {
            return topic.startsWith(t);
          }) ||
          meshPacketCache.exists(envelope.packet.id)
        ) {
          const isEncrypted = envelope.packet.encrypted?.length > 0;
          if (isEncrypted) {
            const decoded = decrypt(envelope.packet);
            if (decoded) {
              envelope.packet.decoded = decoded;
            }
          }

          const portnum = envelope.packet?.decoded?.portnum;
          const from = envelope.packet.from.toString(16);

          const exists = await meshDB.client.node.findFirst({
            where: {
              hexId: from
            }
          });

          if (!exists) {
            await meshDB.client.node.create({
              data: {
                hexId: from,
                platform: 'meshtastic',
              }
            });
          }

          if (portnum === 1) {
            (envelope as any).platform = platform;
            meshPacketCache.add(envelope, topic, config.content.mqtt.host);
          } else if (portnum === 3) {
            const position: Message = Position.decode(envelope.packet.decoded.payload);

            if (!position || (!position.latitudeI && !position.longitudeI)) {
              return;
            }

            await meshRedis.setLastPosition(from, position.latitudeI, position.longitudeI);
          } else if (portnum === 4) {
            if (!NODE_INFO_UPDATES) {
              logger.info("Node info updates disabled");
              return;
            }
            const user = User.decode(envelope.packet.decoded.payload);

            await meshDB.client.node.update({
              data: {
                longName: user.longName,
              },
              where: {
                hexId: from
              }
            });

            meshRedis.updateNodeDB(
              from,
              user.longName,
              user,
              envelope.packet.hopStart,
            );
          }
        }
      }
    } else if (topic.includes("meshcore")) {
      try {
        const payload = JSON.parse(message.toString());
        logger.info(`[meshcore] raw: ${JSON.stringify(payload)}`);

        if (payload.type === "PACKET" && (payload.packet_type === "3" || payload.packet_type === "5")) {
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
              pathHashes,
            };

            meshPacketCache.add(envelope, topic, config.content.mqtt.host);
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
        } else if (payload.type === "PACKET" && payload.packet_type === "4") {
          let packet;
          try {
            packet = MeshCoreDecoder.decode(payload.raw);
          } catch (e) {
            logger.error(`[meshcore] failed to decode advert: ${e}`);
            return;
          }

          const advert = packet.payload.decoded as AdvertPayload | null;
          if (!advert) {
            logger.warn(`[meshcore] advert payload missing`);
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
            create: {
              hexId: publicKey,
              longName: nodeName,
              platform: 'meshcore',
            },
          });
        } else if (topic.endsWith('/status') && payload.origin_id) {
          const originId = payload.origin_id.toLowerCase();
          const exists = await meshDB.client.node.findFirst({
            where: { hexId: originId }
          });

          if (!exists) {
            await meshDB.client.node.create({
              data: {
                hexId: originId,
                longName: payload.origin ?? null,
                platform: 'meshcore',
              }
            });
            logger.info(`[meshcore] stored new node from status: ${originId} (${payload.origin ?? 'unnamed'})`);
          }
        }
      } catch (e) {
        logger.error(`[meshcore] Failed to parse: ${e}`);
      }
    }
  } catch (err) {
    logger.error("Error: " + String(err));
  }
};

export { handleMqttMessage };
