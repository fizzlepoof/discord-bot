import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Meshcore } from '@/mqtt/Meshcore';
import MeshPacketCache from '@/MeshPacketCache';

// Real packet captured from production on 2026-04-29
const TOPIC = 'meshcore/BNA/3166FB1657F2D94D6A63CCD7277D69AC95F7B6EBC18F8F9771156E5D9CC0E688/packets';
const ADVERT_PAYLOAD = {
  origin: 'Christian Repeater',
  origin_id: '3166FB1657F2D94D6A63CCD7277D69AC95F7B6EBC18F8F9771156E5D9CC0E688',
  timestamp: '2026-04-29T16:45:43.835328',
  type: 'PACKET',
  direction: 'tx',
  time: '21:45:40',
  date: '29/4/2026',
  len: '134',
  packet_type: '4',
  route: 'F',
  payload_len: '130',
  raw: '1541EE38117A462392BBF95995BE2105BEBAB5BFAC45DB38A693B900B1C8C720F038D94939B01E092C9A698DF26E5A28AA49599E1BC54D4CAA4D61CCB8499BC37BA4C7A6772A8C5290D4A0BAC80B9B371D50BE2E9A18CD9805667EEC1E220D934E739BD78A42C6061C35636EAE91772A5FC0B6921EA74A0C931509B24101409371EB089FF3CE9D',
};

const { mockNodeFindFirst, mockNodeUpsert, mockChannelSend } = vi.hoisted(() => ({
  mockNodeFindFirst: vi.fn(),
  mockNodeUpsert: vi.fn().mockResolvedValue({}),
  mockChannelSend: vi.fn().mockResolvedValue({}),
}));

vi.mock('MeshDB', () => ({
  default: { client: { node: { findFirst: mockNodeFindFirst, upsert: mockNodeUpsert } } },
}));

vi.mock('Config', () => ({
  default: {
    content: {
      mqtt: { host: 'mqtt.test.local' },
      meshcore: { channels: {}, announceAdverts: true },
    },
    getGuilds: vi.fn().mockReturnValue([{ guildId: 'guild-123' }]),
    getDiscordChannelForMeshChannel: vi.fn().mockReturnValue('channel-456'),
  },
}));

vi.mock('Logger', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('DiscordUtils', () => ({
  fetchDiscordChannel: vi.fn().mockReturnValue({ send: mockChannelSend }),
}));

function makeClient() {
  return {
    guilds: { cache: { get: vi.fn().mockReturnValue({ id: 'guild-123' }) } },
  } as any;
}

function msg() {
  return Buffer.from(JSON.stringify(ADVERT_PAYLOAD));
}

describe('Meshcore advert', () => {
  let meshcore: Meshcore;

  beforeEach(() => {
    vi.clearAllMocks();
    mockNodeUpsert.mockResolvedValue({});
    mockChannelSend.mockResolvedValue({});
    meshcore = new Meshcore(new MeshPacketCache(), makeClient());
  });

  it('decodes the packet and upserts the node with meshcore platform', async () => {
    mockNodeFindFirst.mockResolvedValue(null);

    await meshcore.handle(TOPIC, msg());

    expect(mockNodeUpsert).toHaveBeenCalledOnce();
    const { where, create } = mockNodeUpsert.mock.calls[0][0];
    expect(where.hexId).toMatch(/^[0-9a-f]+$/);
    expect(create.hexId).toBe(where.hexId);
    expect(create.platform).toBe('meshcore');
  });

  it('checks the DB for the node before upserting', async () => {
    mockNodeFindFirst.mockResolvedValue(null);

    await meshcore.handle(TOPIC, msg());

    expect(mockNodeFindFirst).toHaveBeenCalledOnce();
    const { where } = mockNodeFindFirst.mock.calls[0][0];
    expect(where.hexId).toMatch(/^[0-9a-f]+$/);
  });

  it('does not send a Discord announcement when the advert has no parseable name', async () => {
    // This real packet's binary is GRP_TXT format (firmware discrepancy), so
    // parseAdvertName returns null — announcements are suppressed without a name.
    mockNodeFindFirst.mockResolvedValue(null);

    await meshcore.handle(TOPIC, msg());

    expect(mockChannelSend).not.toHaveBeenCalled();
  });

  it('does not send a Discord announcement when the node already exists', async () => {
    mockNodeFindFirst.mockResolvedValue({
      hexId: ADVERT_PAYLOAD.origin_id.toLowerCase(),
      longName: 'Christian Repeater',
      platform: 'meshcore',
    });

    await meshcore.handle(TOPIC, msg());

    expect(mockNodeUpsert).toHaveBeenCalledOnce();
    expect(mockChannelSend).not.toHaveBeenCalled();
  });

  it('does not send a Discord announcement when no Discord client is available', async () => {
    mockNodeFindFirst.mockResolvedValue(null);
    meshcore = new Meshcore(new MeshPacketCache()); // no discordClient

    await meshcore.handle(TOPIC, msg());

    expect(mockNodeUpsert).toHaveBeenCalledOnce();
    expect(mockChannelSend).not.toHaveBeenCalled();
  });
});
