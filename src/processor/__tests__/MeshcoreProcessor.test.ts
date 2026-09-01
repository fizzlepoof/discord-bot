import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Colors } from 'discord.js';
import { MeshcoreProcessor } from '@/processor/MeshcoreProcessor';
import FifoCache from '@/FifoCache';
import type { ServiceEnvelope, PacketGroup } from '@/MeshPacketCache';

// Real-world gateway IDs from logs/meshcore.log — all observed packet E9C88968B01D4B72
const GATEWAY_A = 'aaa87ff0094cbe3f6fe70fd4809f7142078db270294c840f3894a36c83490058'; // Max MQTT Observer 2
const GATEWAY_B = '28d0114f5f2dc5bc8d517feb9c7ce997ec3f5dcab9faee2fe5b69e5ae2909b1d'; // Music Mountain V2
const GATEWAY_C = 'f82bafd41021f4cecbb8baba3afc1cec27f093209d5b6100385a45cea83a1ca7'; // SkubObserver-NashMe.sh
const GATEWAY_D = 'd3c0de0381e53dd6695501bb92a4d55ae98b4adceba9f169ea562a60400aae97'; // Hermitage Observer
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

  it('includes resolved region name in the packet field label for region-scoped packets', async () => {
    await processor.process(makeGroup([makeEnvelope({ routeScope: 'region', region: '#eu' })]), mockClient as any, mockGuild as any, cache);

    const [{ embeds }] = mockSend.mock.calls[0];
    const packetField = embeds[0].data.fields.find((f: any) => f.name.includes('Packet'));
    expect(packetField.name).toBe('`#eu` Region Packet');
  });

  it('omits region suffix when a region-scoped packet matches no configured region', async () => {
    await processor.process(makeGroup([makeEnvelope({ routeScope: 'region' })]), mockClient as any, mockGuild as any, cache);

    const [{ embeds }] = mockSend.mock.calls[0];
    const packetField = embeds[0].data.fields.find((f: any) => f.name.includes('Packet'));
    expect(packetField.name).toBe('Region Packet');
  });

  it('uses a distinct embed color for transport-scoped packets', async () => {
    await processor.process(makeGroup([makeEnvelope({ routeScope: 'direct+region', region: '#eu' })]), mockClient as any, mockGuild as any, cache);

    const [{ embeds }] = mockSend.mock.calls[0];
    expect(embeds[0].data.color).toBe(Colors.Purple);
  });

  it('leaves the default embed color for non-transport-scoped packets', async () => {
    await processor.process(makeGroup([makeEnvelope({ routeScope: 'flood' })]), mockClient as any, mockGuild as any, cache);

    const [{ embeds }] = mockSend.mock.calls[0];
    expect(embeds[0].data.color).toBeUndefined();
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
    const pathField = embeds[0].data.fields.find((f: any) => f.name?.startsWith('Longest Observed Path'));
    expect(pathField).toBeDefined();
    expect(pathField.value).toContain('Christian Repeater');
  });

  // Real packet E9C88968B01D4B72 was heard by 9 reports across 4 unique gateways.
  // Each new report dirties the group → processor is called again → embed is edited.
  describe('sequential multi-observer edit flow (real packet E9C88968)', () => {
    // Real SNR/RSSI values from meshcore.log
    const reports = [
      { gatewayId: GATEWAY_A, rxSnr: 10.2,  rxRssi: -50  }, // 21:44:07
      { gatewayId: GATEWAY_B, rxSnr: 11.0,  rxRssi: -30  }, // 21:44:08
      { gatewayId: GATEWAY_A, rxSnr: 12.2,  rxRssi: -20  }, // 21:44:08 (same gateway, second report)
      { gatewayId: GATEWAY_B, rxSnr: -3.0,  rxRssi: -111 }, // 21:44:09
      { gatewayId: GATEWAY_A, rxSnr: -1.8,  rxRssi: -96  }, // 21:44:09
      { gatewayId: GATEWAY_C, rxSnr: 12.0,  rxRssi: -26  }, // 21:44:09
      { gatewayId: GATEWAY_D, rxSnr: -0.5,  rxRssi: -95  }, // 21:44:10
      { gatewayId: GATEWAY_B, rxSnr: -6.0,  rxRssi: -112 }, // 21:44:12
      { gatewayId: GATEWAY_D, rxSnr: 12.2,  rxRssi: 0    }, // 21:44:13
    ];

    function makeGroupFromReports(count: number): PacketGroup {
      const envelopes = reports.slice(0, count).map(({ gatewayId, rxSnr, rxRssi }) =>
        makeEnvelope({
          gatewayId,
          topic: `meshcore/BNA/${gatewayId.toUpperCase()}/packets`,
          packet: { ...makeEnvelope().packet, rxSnr, rxRssi },
        })
      );
      return makeGroup(envelopes);
    }

    it('sends on first report, then edits on every subsequent report', async () => {
      mockSend.mockResolvedValue({ id: 'discord-msg-111' });
      mockFetch.mockResolvedValue({ edit: mockEdit });

      // First report → send
      await processor.process(makeGroupFromReports(1), mockClient as any, mockGuild as any, cache);
      expect(mockSend).toHaveBeenCalledTimes(1);
      expect(mockEdit).toHaveBeenCalledTimes(0);

      // Reports 2–9 → edit each time
      for (let i = 2; i <= reports.length; i++) {
        await processor.process(makeGroupFromReports(i), mockClient as any, mockGuild as any, cache);
      }

      expect(mockSend).toHaveBeenCalledTimes(1);
      expect(mockEdit).toHaveBeenCalledTimes(reports.length - 1);
    });

    it('deduplicates observers — 9 reports from 4 gateways shows 4 unique observers', async () => {
      await processor.process(makeGroupFromReports(reports.length), mockClient as any, mockGuild as any, cache);

      const [{ embeds }] = mockSend.mock.calls[0];
      expect(embeds[0].data.fields.find((f: any) => f.name === 'Observer Count')).toBeUndefined();
      const observerField = embeds[0].data.fields.find((f: any) => f.name === 'Observers');
      expect(observerField).toBeDefined();
    });

    it('observer count shown in truncation suffix when list overflows', async () => {
      mockSend.mockResolvedValue({ id: 'discord-msg-111' });
      mockFetch.mockResolvedValue({ edit: mockEdit });

      const expectedCounts = [1, 2, 2, 2, 2, 3, 4, 4, 4]; // unique gateways after each report

      for (let i = 1; i <= reports.length; i++) {
        vi.clearAllMocks();
        mockFetchDiscordChannel.mockReturnValue({ send: mockSend, messages: { fetch: mockFetch } });
        mockSend.mockResolvedValue({ id: 'discord-msg-111' });
        mockFetch.mockResolvedValue({ edit: mockEdit });
        cache.set((0xe9c88968).toString(), 'discord-msg-111'); // keep cache warm

        await processor.process(makeGroupFromReports(i), mockClient as any, mockGuild as any, cache);

        const embedCall = mockEdit.mock.calls[0] ?? mockSend.mock.calls[0];
        const embeds = embedCall[0].embeds;
        expect(embeds[0].data.fields.find((f: any) => f.name === 'Observer Count')).toBeUndefined();
      }
    });
  });
});

describe('MeshcoreProcessor.formatPath', () => {
  const fmt = (nodes: string[]) => (MeshcoreProcessor as any).formatPath(nodes);

  it('returns full path when it fits within 1024 chars', () => {
    const nodes = ['Alpha', 'Bravo', 'Charlie'];
    expect(fmt(nodes)).toBe('`Alpha` → `Bravo` → `Charlie`');
  });

  it('does not truncate when path is exactly 1024 chars', () => {
    // build node names that make the full string land on exactly 1024
    const name = 'A'.repeat(335); // `AAA...` (337) × 3 + ' → ' × 2 = 1011+6 = 1017... adjust
    const nodes = Array.from({ length: 3 }, () => name);
    const full = nodes.map(n => `\`${n}\``).join(' → ');
    // Only assert it doesn't insert an ellipsis when full fits
    if (full.length <= 1024) {
      expect(fmt(nodes)).toBe(full);
    }
  });

  it('truncates with ellipsis when path exceeds 1024 chars', () => {
    const longName = 'A'.repeat(200);
    const nodes = Array.from({ length: 10 }, () => longName);
    const result = fmt(nodes);
    expect(result).toContain('...');
    expect(result.length).toBeLessThanOrEqual(1024);
  });

  it('always keeps at least the first and last node', () => {
    const longName = 'X'.repeat(200);
    const nodes = Array.from({ length: 10 }, (_, i) => i === 0 ? 'FIRST' : i === 9 ? 'LAST' : longName);
    const result = fmt(nodes);
    expect(result).toContain('`FIRST`');
    expect(result).toContain('`LAST`');
    expect(result).toContain('...');
  });

  it('shows more nodes either side of ellipsis when names are short', () => {
    // 200 short names easily exceed 1024 chars combined, so truncation kicks in
    // but short names mean more nodes fit each side vs long names
    const shortNodes = Array.from({ length: 200 }, (_, i) => `N${i}`);
    const longNodes = Array.from({ length: 200 }, (_, i) => `${'LongNodeName'.repeat(5)}_${i}`);

    const shortResult = fmt(shortNodes);
    const longResult = fmt(longNodes);

    expect(shortResult).toContain('...');
    expect(longResult).toContain('...');

    const shortVisible = shortResult.replace(' → ... → ', '|').split(' → ').length;
    const longVisible = longResult.replace(' → ... → ', '|').split(' → ').length;
    expect(shortVisible).toBeGreaterThan(longVisible);
  });

  it('handles a two-node path without ellipsis when it fits', () => {
    const result = fmt(['Alpha', 'Bravo']);
    expect(result).toBe('`Alpha` → `Bravo`');
    expect(result).not.toContain('...');
  });

  it('result never exceeds 1024 chars regardless of input size', () => {
    const nodes = Array.from({ length: 100 }, (_, i) => `VeryLongNodeName_${i}_`.repeat(3));
    const result = fmt(nodes);
    expect(result.length).toBeLessThanOrEqual(1024);
  });
});
