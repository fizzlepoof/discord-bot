import { PacketGroup } from '@/MeshPacketCache';
import { Client } from 'discord.js';
import { MeshcoreProcessor } from '@/processor/MeshcoreProcessor';

export class MeshcoreAdvertProcessor {
  async process(packetGroup: PacketGroup, client: Client): Promise<void> {
    const envelopes = packetGroup.serviceEnvelopes;

    if (!envelopes.some(se => se.advertMeta?.isNewNode)) return;

    const longestPath = envelopes
      .map(se => se.pathHashes ?? [])
      .reduce((best, p) => p.length > best.length ? p : best, []);

    const resolvedPath = await MeshcoreProcessor.resolvePathHashes(longestPath);

    const meta = envelopes.find(se => se.advertMeta)?.advertMeta;
    if (!meta) return;

    await MeshcoreProcessor.announceNewNode(
      client,
      meta.publicKey,
      meta.nodeName,
      resolvedPath,
      envelopes[0].packet.rxTime,
    );

    // Prevent re-announcement if more observers arrive after this processing window
    envelopes.forEach(se => { if (se.advertMeta) se.advertMeta.isNewNode = false; });
  }
}
