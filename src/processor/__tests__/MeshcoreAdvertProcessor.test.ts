import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MeshcoreAdvertProcessor } from '@/processor/MeshcoreAdvertProcessor';
import { MeshcoreProcessor } from '@/processor/MeshcoreProcessor';
import { PacketGroup, ServiceEnvelope, AdvertMeta } from '@/MeshPacketCache';

const { mockChannelSend, mockNodeFindMany } = vi.hoisted(() => ({
  mockChannelSend: vi.fn().mockResolvedValue({}),
  mockNodeFindMany: vi.fn().mockResolvedValue([]),
}));

vi.mock('MeshDB', () => ({
  default: { client: { node: { findMany: mockNodeFindMany } } },
}));

vi.mock('Config', () => ({
  default: {
    getGuilds: vi.fn().mockReturnValue([{ guildId: 'guild-1' }]),
    getDiscordChannelForMeshChannel: vi.fn().mockReturnValue('channel-1'),
  },
}));

vi.mock('Logger', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('DiscordUtils', () => ({
  fetchDiscordChannel: vi.fn().mockReturnValue({ send: mockChannelSend }),
}));

function makeClient() {
  return { guilds: { cache: { get: vi.fn().mockReturnValue({ id: 'guild-1' }) } } } as any;
}

function makeEnvelope(advertMeta: AdvertMeta, pathHashes?: string[]): ServiceEnvelope {
  return {
    packet: { from: 0, to: 0, channel: 0, encrypted: Buffer.alloc(0), id: 1, rxTime: 1000, rxSnr: 0, hopLimit: 0, hopStart: 0, wantAck: false, rxRssi: 0, decoded: { portnum: 0, payload: Buffer.alloc(0) } },
    mqttTime: new Date(),
    channelId: '',
    gatewayId: 'aabbccdd',
    topic: 'meshcore/test',
    mqttServer: 'mqtt.test',
    platform: 'meshcore',
    packetType: 'advert',
    pathHashes,
    advertMeta,
  };
}

function makeGroup(envelopes: ServiceEnvelope[]): PacketGroup {
  return { id: 1, time: new Date(), rxTime: 1000, dirty: true, serviceEnvelopes: envelopes };
}

describe('MeshcoreAdvertProcessor', () => {
  let processor: MeshcoreAdvertProcessor;

  beforeEach(() => {
    vi.clearAllMocks();
    mockNodeFindMany.mockResolvedValue([]);
    (MeshcoreProcessor as any).announcedNodes.clear();
    (MeshcoreAdvertProcessor as any).pendingAnnouncements.clear();
    processor = new MeshcoreAdvertProcessor();
  });

  it('announces new node with no path when pathHashes is empty', async () => {
    const group = makeGroup([
      makeEnvelope({ publicKey: 'aabbccdd', nodeName: 'Test Node', isNewNode: true }),
    ]);

    await processor.process(group, makeClient());

    expect(mockChannelSend).toHaveBeenCalledOnce();
    const embed = mockChannelSend.mock.calls[0][0].embeds[0];
    const fields: { name: string }[] = embed.data.fields ?? [];
    expect(fields.find(f => f.name?.startsWith('Longest Observed Path'))).toBeUndefined();
  });

  it('announces new node and includes resolved path field', async () => {
    mockNodeFindMany.mockResolvedValue([{ hexId: '1234abcd', longName: 'Relay Node' }]);

    const group = makeGroup([
      makeEnvelope({ publicKey: 'aabbccdd', nodeName: 'Test Node', isNewNode: true }, ['1234abcd', 'aabbccdd']),
    ]);

    await processor.process(group, makeClient());

    expect(mockChannelSend).toHaveBeenCalledOnce();
    const embed = mockChannelSend.mock.calls[0][0].embeds[0];
    const pathField = (embed.data.fields ?? []).find((f: { name: string }) => f.name?.startsWith('Longest Observed Path'));
    expect(pathField).toBeDefined();
    expect(pathField.value).toContain('Relay Node');
  });

  it('picks the longest path across multiple observer envelopes', async () => {
    const group = makeGroup([
      makeEnvelope({ publicKey: 'aabbccdd', nodeName: 'Test Node', isNewNode: true }, ['aa']),
      makeEnvelope({ publicKey: 'aabbccdd', nodeName: 'Test Node', isNewNode: false }, ['aa', 'bb', 'cc']),
      makeEnvelope({ publicKey: 'aabbccdd', nodeName: 'Test Node', isNewNode: false }, ['aa', 'bb']),
    ]);

    await processor.process(group, makeClient());

    expect(mockChannelSend).toHaveBeenCalledOnce();
    // resolvePathHashes returns hashes as-is when no DB match; 3-hop path has 3 elements
    const embed = mockChannelSend.mock.calls[0][0].embeds[0];
    const pathField = (embed.data.fields ?? []).find((f: { name: string }) => f.name?.startsWith('Longest Observed Path'));
    expect(pathField.value).toContain('aa');
    expect(pathField.value).toContain('cc');
  });

  it('does not announce when no envelope has isNewNode=true', async () => {
    const group = makeGroup([
      makeEnvelope({ publicKey: 'aabbccdd', nodeName: 'Test Node', isNewNode: false }),
      makeEnvelope({ publicKey: 'aabbccdd', nodeName: 'Test Node', isNewNode: false }),
    ]);

    await processor.process(group, makeClient());

    expect(mockChannelSend).not.toHaveBeenCalled();
  });

  it('marks all envelopes isNewNode=false after announcing to prevent re-announcement', async () => {
    const envelopes = [
      makeEnvelope({ publicKey: 'aabbccdd', nodeName: 'Test Node', isNewNode: true }),
      makeEnvelope({ publicKey: 'aabbccdd', nodeName: 'Test Node', isNewNode: false }),
    ];
    const group = makeGroup(envelopes);

    await processor.process(group, makeClient());

    expect(envelopes.every(se => se.advertMeta!.isNewNode === false)).toBe(true);
  });
});
