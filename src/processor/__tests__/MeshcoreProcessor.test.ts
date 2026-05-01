import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MeshcoreProcessor } from '@/processor/MeshcoreProcessor';
import FifoCache from '@/FifoCache';
import type { ServiceEnvelope, PacketGroup } from '@/MeshPacketCache';

// Real-world gateway IDs from logs/meshcore.log
const GATEWAY_A = 'aaa87ff0094cbe3f6fe70fd4809f7142078db270294c840f3894a36c83490058'; // Max MQTT Observer 2
const GATEWAY_B = '28d0114f5f2dc5bc8d517feb9c7ce997ec3f5dcab9faee2fe5b69e5ae2909b1d'; // Music Mountain V2
const CONTENT_HASH = 'e9c88968b01d4b72'; // real packet hash from log
const GUILD_ID = 'guild-1';
const DISCORD_CHANNEL_ID = 'discord-channel-999';

const {
  mockFindFirst, mockFindMany,
  mockFetchDiscordChannel,
  mockSend, mockFetch, mockEdit,
} = vi.hoisted(() => ({
  mockFindFirst: vi.fn(),
  mockFindMany: vi.fn(),
  mockFetchDiscordChannel: vi.fn(),
  mockSend: vi.fn(),
  mockFetch: vi.fn(),
  mockEdit: vi.fn(),
}));

vi.mock('MeshDB', () => ({
  default: { client: { node: { findFirst: mockFindFirst, findMany: mockFindMany } } },
}));

vi.mock('Config', () => ({
  default: {
    content: { discord: { guilds: { 'guild-1': { topics: ['meshcore/BNA'] } } } },
    getDiscordChannelForMeshChannel: vi.fn().mockReturnValue('discord-channel-999'),
  },
}));

vi.mock('DiscordUtils', () => ({
  fetchDiscordChannel: mockFetchDiscordChannel,
}));

vi.mock('Logger', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

function makeEnvelope(overrides: Partial<ServiceEnvelope> = {}): ServiceEnvelope {
  return {
    topic: `meshcore/BNA/${GATEWAY_A.toUpperCase()}/packets`,
    gatewayId: GATEWAY_A,
    channelId: 'general',
    contentHash: CONTENT_HASH,
    pathHashes: [],
    mqttTime: new Date('2026-04-29T21:44:08Z'),
    mqttServer: 'mqtt.test.local',
    platform: 'meshcore',
    packet: {
      id: 0xe9c88968,
      from: 0xaaa87ff0,
      to: 0xffffffff,
      channel: 0,
      encrypted: Buffer.alloc(0),
      rxTime: 1745965448,
      rxSnr: 10.2,    // real SNR from log
      rxRssi: -50,    // real RSSI from log
      hopLimit: 0,
      hopStart: 1,
      wantAck: false,
      decoded: { portnum: 1, payload: Buffer.from('TestSender: Hello Nashville mesh!') },
    },
    ...overrides,
  };
}

function makeGroup(envelopes: ServiceEnvelope[] = [makeEnvelope()]): PacketGroup {
  return {
    id: envelopes[0].packet.id,
    time: envelopes[0].mqttTime,
    rxTime: envelopes[0].packet.rxTime,
    dirty: false,
    serviceEnvelopes: envelopes,
  };
}

const mockGuild = { id: GUILD_ID, members: { fetch: vi.fn().mockRejectedValue(new Error('not in guild')) } };
const mockClient = { users: { fetch: vi.fn().mockRejectedValue(new Error('not found')) } };

describe('MeshcoreProcessor', () => {
  let processor: MeshcoreProcessor;
  let cache: FifoCache<string, string>;
  let mockChannel: any;

  beforeEach(() => {
    vi.clearAllMocks();
    processor = new MeshcoreProcessor();
    cache = new FifoCache();
    mockChannel = { send: mockSend, messages: { fetch: mockFetch } };
    mockFetchDiscordChannel.mockReturnValue(mockChannel);
    mockSend.mockResolvedValue({ id: 'discord-msg-111' });
    mockFindFirst.mockResolvedValue(null);
    mockFindMany.mockResolvedValue([]);
  });

  it('sends embed to Discord for a GRP_TXT packet', async () => {
    await processor.process(makeGroup(), mockClient as any, mockGuild as any, cache);

    expect(mockSend).toHaveBeenCalledOnce();
    const [{ embeds }] = mockSend.mock.calls[0];
    expect(embeds).toHaveLength(1);
  });

  it('stores Discord message ID in cache after send', async () => {
    await processor.process(makeGroup(), mockClient as any, mockGuild as any, cache);

    expect(cache.exists((0xe9c88968).toString())).toBe(true);
    expect(cache.get((0xe9c88968).toString())).toBe('discord-msg-111');
  });

  it('edits existing message when packet ID is already in cache', async () => {
    cache.set((0xe9c88968).toString(), 'existing-msg-id');
    mockFetch.mockResolvedValue({ edit: mockEdit });

    await processor.process(makeGroup(), mockClient as any, mockGuild as any, cache);

    expect(mockFetch).toHaveBeenCalledWith('existing-msg-id');
    expect(mockEdit).toHaveBeenCalledOnce();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('skips when guild has no topics configured', async () => {
    const noTopicsGuild = { id: 'no-topics-guild', members: { fetch: vi.fn() } };

    await processor.process(makeGroup(), mockClient as any, noTopicsGuild as any, cache);

    expect(mockSend).not.toHaveBeenCalled();
  });

  it('skips when packet topic does not match any guild topic', async () => {
    const envelope = makeEnvelope({ topic: 'meshcore/OTHER/abc/packets' });

    await processor.process(makeGroup([envelope]), mockClient as any, mockGuild as any, cache);

    expect(mockSend).not.toHaveBeenCalled();
  });

  it('skips when no Discord channel is configured for the channel ID', async () => {
    mockFetchDiscordChannel.mockReturnValue(null);

    await processor.process(makeGroup(), mockClient as any, mockGuild as any, cache);

    expect(mockSend).not.toHaveBeenCalled();
  });

  it('uses gateway ID as sender when payload has no colon separator', async () => {
    const envelope = makeEnvelope();
    envelope.packet.decoded.payload = Buffer.from('No colon in this message');

    await processor.process(makeGroup([envelope]), mockClient as any, mockGuild as any, cache);

    expect(mockSend).toHaveBeenCalledOnce();
    const [{ embeds }] = mockSend.mock.calls[0];
    // embed author.name should be the gatewayId when no "sender: msg" format
    expect(embeds[0].data.author.name).toBe(GATEWAY_A);
  });

  it('includes observers from all reporting gateways', async () => {
    // Two observers both heard the same packet — real scenario from the log
    const envA = makeEnvelope({ gatewayId: GATEWAY_A, packet: { ...makeEnvelope().packet, rxSnr: 10.2, rxRssi: -50 } });
    const envB = makeEnvelope({ gatewayId: GATEWAY_B, packet: { ...makeEnvelope().packet, rxSnr: 2.0, rxRssi: -104 } });
    envB.topic = `meshcore/BNA/${GATEWAY_B.toUpperCase()}/packets`;

    await processor.process(makeGroup([envA, envB]), mockClient as any, mockGuild as any, cache);

    expect(mockSend).toHaveBeenCalledOnce();
    const [{ embeds }] = mockSend.mock.calls[0];
    const observerField = embeds[0].data.fields.find((f: any) => f.name === 'Observers');
    expect(observerField).toBeDefined();
    expect(observerField.value).toContain(GATEWAY_A.slice(0, 4));
    expect(observerField.value).toContain(GATEWAY_B.slice(0, 4));
  });

  it('resolves path hash to node name when DB match exists', async () => {
    const envelope = makeEnvelope({ pathHashes: ['3166fb16'] });
    mockFindMany.mockResolvedValue([{ hexId: '3166fb1657f2d94d', longName: 'Christian Repeater' }]);

    await processor.process(makeGroup([envelope]), mockClient as any, mockGuild as any, cache);

    const [{ embeds }] = mockSend.mock.calls[0];
    const pathField = embeds[0].data.fields.find((f: any) => f.name === 'Path');
    expect(pathField).toBeDefined();
    expect(pathField.value).toContain('Christian Repeater');
  });
});
