import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MeshtasticProcessor } from '@/processor/MeshtasticProcessor';
import FifoCache from '@/FifoCache';
import type { ServiceEnvelope, PacketGroup } from '@/MeshPacketCache';

// Real-world values from logs/meshtastic.log
const TOPIC = 'msh/US/TN/Middle/2/e/LongFast/!22ea8b83';
const GATEWAY_ID = '!22ea8b83';
const NODE_FROM = 0x22ea8b83;
const GUILD_ID = 'guild-1';
const DISCORD_CHANNEL_ID = 'discord-channel-999';

const {
  mockIsBannedNode, mockIsBalloonNode,
  mockCreateDiscordMessage,
  mockFetchDiscordChannel,
  mockSend, mockFetch, mockReply, mockEdit,
} = vi.hoisted(() => ({
  mockIsBannedNode: vi.fn(),
  mockIsBalloonNode: vi.fn(),
  mockCreateDiscordMessage: vi.fn(),
  mockFetchDiscordChannel: vi.fn(),
  mockSend: vi.fn(),
  mockFetch: vi.fn(),
  mockReply: vi.fn(),
  mockEdit: vi.fn(),
}));

vi.mock('@/MeshRedis', () => ({
  default: { isBannedNode: mockIsBannedNode, isBalloonNode: mockIsBalloonNode },
}));

vi.mock('@/DiscordMessageUtils', () => ({
  createDiscordMessage: mockCreateDiscordMessage,
}));

vi.mock('Config', () => ({
  default: {
    content: {
      discord: { guilds: { 'guild-1': { topics: ['msh/US/TN'] } } },
      meshtastic: { bannedGateways: [] },
    },
    getDiscordChannelForMeshChannel: vi.fn().mockReturnValue('discord-channel-999'),
  },
}));

vi.mock('DiscordUtils', () => ({
  fetchDiscordChannel: mockFetchDiscordChannel,
}));

vi.mock('@/NodeUtils', () => ({
  nodeId2hex: (id: number) => id.toString(16).padStart(8, '0'),
}));

vi.mock('Logger', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

function makeEnvelope(overrides: Partial<ServiceEnvelope> = {}): ServiceEnvelope {
  return {
    topic: TOPIC,
    gatewayId: GATEWAY_ID,
    channelId: 'LongFast',
    mqttTime: new Date('2026-04-29T21:44:07Z'),
    mqttServer: 'mqtt.test.local',
    platform: 'meshtastic',
    packet: {
      id: 0xabcd1234,
      from: NODE_FROM,
      to: 0xffffffff,
      channel: 0,
      encrypted: Buffer.alloc(0),
      rxTime: 1745965447,
      rxSnr: 7.5,
      rxRssi: -85,
      hopLimit: 3,
      hopStart: 3,
      wantAck: false,
      decoded: { portnum: 1, payload: Buffer.from('Hello from Nashville!') },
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

const mockGuild = { id: GUILD_ID };
const mockClient = {};
const MOCK_CONTENT = { content: 'mocked discord message' };

describe('MeshtasticProcessor', () => {
  let processor: MeshtasticProcessor;
  let cache: FifoCache<string, string>;
  let mockChannel: any;

  beforeEach(() => {
    vi.clearAllMocks();
    processor = new MeshtasticProcessor();
    cache = new FifoCache();
    mockChannel = { send: mockSend, messages: { fetch: mockFetch } };
    mockFetchDiscordChannel.mockReturnValue(mockChannel);
    mockSend.mockResolvedValue({ id: 'discord-msg-222' });
    mockCreateDiscordMessage.mockResolvedValue(MOCK_CONTENT);
    mockIsBannedNode.mockResolvedValue(false);
    mockIsBalloonNode.mockResolvedValue(false);
  });

  it('sends Discord message for a text packet', async () => {
    await processor.process(makeGroup(), mockClient as any, mockGuild as any, cache);

    expect(mockCreateDiscordMessage).toHaveBeenCalledOnce();
    expect(mockSend).toHaveBeenCalledWith(MOCK_CONTENT);
  });

  it('stores Discord message ID in cache after send', async () => {
    await processor.process(makeGroup(), mockClient as any, mockGuild as any, cache);

    expect(cache.exists((0xabcd1234).toString())).toBe(true);
    expect(cache.get((0xabcd1234).toString())).toBe('discord-msg-222');
  });

  it('edits existing message when packet ID is already in cache', async () => {
    cache.set((0xabcd1234).toString(), 'existing-msg-id');
    mockFetch.mockResolvedValue({ edit: mockEdit });

    await processor.process(makeGroup(), mockClient as any, mockGuild as any, cache);

    expect(mockFetch).toHaveBeenCalledWith('existing-msg-id');
    expect(mockEdit).toHaveBeenCalledWith(MOCK_CONTENT);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('replies to existing message when replyId is in cache', async () => {
    const envelope = makeEnvelope();
    envelope.packet.decoded.replyId = 0x9999;
    cache.set((0x9999).toString(), 'parent-msg-id');
    const mockParent = { reply: mockReply };
    mockFetch.mockResolvedValue(mockParent);
    mockReply.mockResolvedValue({ id: 'reply-msg-id' });

    await processor.process(makeGroup([envelope]), mockClient as any, mockGuild as any, cache);

    expect(mockFetch).toHaveBeenCalledWith('parent-msg-id');
    expect(mockReply).toHaveBeenCalledWith(MOCK_CONTENT);
  });

  it('labels position packet as "Position Packet"', async () => {
    const envelope = makeEnvelope();
    envelope.packet.decoded.portnum = 3;

    await processor.process(makeGroup([envelope]), mockClient as any, mockGuild as any, cache);

    const [packetGroup, text] = mockCreateDiscordMessage.mock.calls[0];
    expect(text).toBe('Position Packet');
  });

  it('skips "seq XXXX" heartbeat messages', async () => {
    const envelope = makeEnvelope();
    envelope.packet.decoded.payload = Buffer.from('seq 6034');

    await processor.process(makeGroup([envelope]), mockClient as any, mockGuild as any, cache);

    expect(mockSend).not.toHaveBeenCalled();
  });

  it('skips non-broadcast messages in production', async () => {
    const originalEnv = process.env.ENVIRONMENT;
    process.env.ENVIRONMENT = 'production';
    const envelope = makeEnvelope();
    envelope.packet.to = 0x12345678; // not broadcast

    await processor.process(makeGroup([envelope]), mockClient as any, mockGuild as any, cache);

    expect(mockSend).not.toHaveBeenCalled();
    process.env.ENVIRONMENT = originalEnv;
  });

  it('skips when guild has no topics configured', async () => {
    const noTopicsGuild = { id: 'unknown-guild' };

    await processor.process(makeGroup(), mockClient as any, noTopicsGuild as any, cache);

    expect(mockSend).not.toHaveBeenCalled();
  });

  it('skips when packet topic does not match any guild topic', async () => {
    const envelope = makeEnvelope({ topic: 'msh/EU/DE/Berlin/2/e/LongFast/!deadbeef' });

    await processor.process(makeGroup([envelope]), mockClient as any, mockGuild as any, cache);

    expect(mockSend).not.toHaveBeenCalled();
  });

  it('skips when no Discord channel configured', async () => {
    mockFetchDiscordChannel.mockReturnValue(null);

    await processor.process(makeGroup(), mockClient as any, mockGuild as any, cache);

    expect(mockSend).not.toHaveBeenCalled();
  });

  it('skips message from a banned gateway', async () => {
    const bannedGateway = '!deadbeef';
    const envelope = makeEnvelope({ gatewayId: bannedGateway });

    // Override config to include banned gateway
    const { default: config } = await import('Config');
    (config as any).content.meshtastic.bannedGateways = [bannedGateway];

    await processor.process(makeGroup([envelope]), mockClient as any, mockGuild as any, cache);

    expect(mockSend).not.toHaveBeenCalled();

    (config as any).content.meshtastic.bannedGateways = [];
  });

  it('skips message from a banned node', async () => {
    mockIsBannedNode.mockResolvedValue(true);

    await processor.process(makeGroup(), mockClient as any, mockGuild as any, cache);

    expect(mockSend).not.toHaveBeenCalled();
  });
});
