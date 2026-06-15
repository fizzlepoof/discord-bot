import { PacketGroup } from '@/MeshPacketCache';
import { Client } from 'discord.js';
import { MeshcoreProcessor } from '@/processor/MeshcoreProcessor';

export class MeshcoreAdvertProcessor {
  private static readonly pendingAnnouncements = new Set<string>();

  async process(packetGroup: PacketGroup, client: Client): Promise<void> {
    const envelopes = packetGroup.serviceEnvelopes;

    const meta = envelopes.find(se => se.advertMeta)?.advertMeta;
    if (!meta) return;

    if (!envelopes.some(se => se.advertMeta?.isNewNode)) {
      // Not a new node announcement — update the existing Discord message with latest path/observers
      await MeshcoreProcessor.updateAdvertMessage(
        client,
        meta.publicKey,
        meta.nodeName,
        await MeshcoreProcessor.resolvePathHashes(
          envelopes.map(se => se.pathHashes ?? []).reduce((best, p) => p.length > best.length ? p : best, [])
        ),
        envelopes[0].packet.rxTime,
        envelopes[0].contentHash,
      );
      return;
    }

    if (MeshcoreAdvertProcessor.pendingAnnouncements.has(meta.publicKey)) return;
    MeshcoreAdvertProcessor.pendingAnnouncements.add(meta.publicKey);

    try {
      const longestPath = envelopes
        .map(se => se.pathHashes ?? [])
        .reduce((best, p) => p.length > best.length ? p : best, []);

      const resolvedPath = await MeshcoreProcessor.resolvePathHashes(longestPath);

      await MeshcoreProcessor.announceNewNode(
        client,
        meta.publicKey,
        meta.nodeName,
        resolvedPath,
        envelopes[0].packet.rxTime,
        envelopes[0].contentHash,
      );

      // Prevent re-announcement if more observers arrive after this processing window
      envelopes.forEach(se => { if (se.advertMeta) se.advertMeta.isNewNode = false; });
    } finally {
      MeshcoreAdvertProcessor.pendingAnnouncements.delete(meta.publicKey);
    }
  }
}
