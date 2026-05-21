import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Meshcore } from '@/mqtt/Meshcore';
import MeshPacketCache from '@/MeshPacketCache';

// Real packets captured from production on 2026-04-29.
// tx direction packet from Christian Repeater — raw is self-encrypted GRP_TXT,
// so parseAdvertName returns null (firmware quirk).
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

// rx advert from Christian Repeater received by itself (hash B768D26DA5076181).
// Decodes to pubkey 1d363a0b...e79, name "Christian | NashMe.sh".
const CHRISTIAN_RX_TOPIC = 'meshcore/BNA/3166FB1657F2D94D6A63CCD7277D69AC95F7B6EBC18F8F9771156E5D9CC0E688/packets';
const CHRISTIAN_RX_PAYLOAD = {
  origin: 'Christian Repeater',
  origin_id: '3166FB1657F2D94D6A63CCD7277D69AC95F7B6EBC18F8F9771156E5D9CC0E688',
  timestamp: '2026-04-29T21:45:41.683Z',
  type: 'PACKET',
  direction: 'rx',
  packet_type: '4',
  route: 'F',
  raw: '11401D363A0B9872729980ED3AC6C64878F433619EE73FB756A67B4075E3689F2E79047CF269B9181724412F1929A03740485CAF3A7686650D074BADA06B227D058639D334B93FFD63B86D49AD3E5244B7006FE72E26BCCE4374B4CF81A62FEB4B76A5D44E0E917B6929020A4AD6FA43687269737469616E207C204E6173684D652E7368',
  SNR: '11',
  RSSI: '-21',
  hash: 'B768D26DA5076181',
};
const CHRISTIAN_PUBKEY = '1d363a0b9872729980ed3ac6c64878f433619ee73fb756a67b4075e3689f2e79';

// Same underlying advert (same hash) reported by Music Mountain V2.
const MUSIC_MTN_RX_TOPIC = 'meshcore/BNA/28D0114F5F2DC5BC8D517FEB9C7CE997EC3F5DCAB9FAEE2FE5B69E5AE2909B1D/packets';
const MUSIC_MTN_RX_PAYLOAD = {
  origin: 'Music Mountain V2',
  origin_id: '28D0114F5F2DC5BC8D517FEB9C7CE997EC3F5DCAB9FAEE2FE5B69E5AE2909B1D',
  timestamp: '2026-04-29T21:45:44.584Z',
  type: 'PACKET',
  direction: 'rx',
  packet_type: '4',
  route: 'F',
  raw: '114131661D363A0B9872729980ED3AC6C64878F433619EE73FB756A67B4075E3689F2E79047CF269B9181724412F1929A03740485CAF3A7686650D074BADA06B227D058639D334B93FFD63B86D49AD3E5244B7006FE72E26BCCE4374B4CF81A62FEB4B76A5D44E0E917B6929020A4AD6FA43687269737469616E207C204E6173684D652E7368',
  SNR: '-3',
  RSSI: '-110',
  hash: 'B768D26DA5076181',
};

// rx advert from Max MQTT Observer 2 (hash 90708A4369FA992D).
// Decodes to pubkey 8bfd0920...de8, name "12 South | NashMe.sh".
const MAX_OBS_RX_TOPIC = 'meshcore/BNA/AAA87FF0094CBE3F6FE70FD4809F7142078DB270294C840F3894A36C83490058/packets';
const MAX_OBS_RX_PAYLOAD = {
  origin: 'Max MQTT Observer 2',
  origin_id: 'AAA87FF0094CBE3F6FE70FD4809F7142078DB270294C840F3894A36C83490058',
  timestamp: '2026-04-29T22:16:23.889Z',
  type: 'PACKET',
  direction: 'rx',
  packet_type: '4',
  route: 'F',
  raw: '11408BFD0920BAFC4BE5F37721687DF8652842763AA5874DE3FB969B873092ABDDE84183F269B89B04B3E91452E8CD2F18554A051D8CF8982F20EEBCAAF50BA589E5F9DE4B984CB187F540DAC3A731FFE3541D0FF6B41AC51626D1E68834872974225E3178069238532702C0AED3FA313220536F757468207C204E6173684D652E7368',
  SNR: '-2.0',
  RSSI: '-94',
  hash: '90708A4369FA992D',
};
const MAX_OBS_PUBKEY = '8bfd0920bafc4be5f37721687df8652842763aa5874de3fb969b873092abdde8';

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

  // Real rx advert packets from the production log (2026-04-29).
  // These have parseable names in the binary payload, unlike the tx packet above.
  describe('rx adverts with parseable names', () => {
    it('upserts correct public key and name from Christian Repeater rx advert', async () => {
      mockNodeFindFirst.mockResolvedValue(null);

      await meshcore.handle(CHRISTIAN_RX_TOPIC, Buffer.from(JSON.stringify(CHRISTIAN_RX_PAYLOAD)));

      expect(mockNodeUpsert).toHaveBeenCalledOnce();
      const { where, update, create } = mockNodeUpsert.mock.calls[0][0];
      expect(where.hexId).toBe(CHRISTIAN_PUBKEY);
      expect(update.longName).toBe('Christian | NashMe.sh');
      expect(create.hexId).toBe(CHRISTIAN_PUBKEY);
      expect(create.longName).toBe('Christian | NashMe.sh');
      expect(create.platform).toBe('meshcore');
    });

    it('adds new node advert to cache for deferred announcement (Christian Repeater)', async () => {
      mockNodeFindFirst.mockResolvedValue(null);
      const cache = new MeshPacketCache();
      meshcore = new Meshcore(cache, makeClient());

      await meshcore.handle(CHRISTIAN_RX_TOPIC, Buffer.from(JSON.stringify(CHRISTIAN_RX_PAYLOAD)));

      const packetId = parseInt(CHRISTIAN_RX_PAYLOAD.hash.slice(0, 8), 16);
      expect(cache.exists(packetId)).toBe(true);
      expect(mockChannelSend).not.toHaveBeenCalled();
    });

    it('also caches second observer of the same advert for path accumulation (Music Mountain V2)', async () => {
      // Simulate: Christian's advert already in DB (upserted by first observer)
      // but the advert is still pending in the cache.
      mockNodeFindFirst.mockResolvedValue({
        hexId: CHRISTIAN_PUBKEY,
        longName: 'Christian | NashMe.sh',
        platform: 'meshcore',
      });

      const cache = new MeshPacketCache();
      // Pre-seed the cache as if the first observer already added the envelope.
      const packetId = parseInt(CHRISTIAN_RX_PAYLOAD.hash.slice(0, 8), 16);
      cache.add(
        { packet: { id: packetId } as any, mqttTime: new Date(), channelId: '', gatewayId: '', topic: '', mqttServer: '', platform: 'meshcore', packetType: 'advert' },
        CHRISTIAN_RX_TOPIC,
        'mqtt.test.local',
      );
      meshcore = new Meshcore(cache, makeClient());

      await meshcore.handle(MUSIC_MTN_RX_TOPIC, Buffer.from(JSON.stringify(MUSIC_MTN_RX_PAYLOAD)));

      // Group should now have two envelopes
      const groups = cache.getDirtyPacketGroups();
      expect(groups).toHaveLength(1);
      expect(groups[0].serviceEnvelopes).toHaveLength(2);
      expect(mockChannelSend).not.toHaveBeenCalled();
    });

    it('does not cache a second observer when advert is not pending', async () => {
      // Node exists in DB and no entry in cache → skip (nothing to accumulate)
      mockNodeFindFirst.mockResolvedValue({
        hexId: CHRISTIAN_PUBKEY,
        longName: 'Christian | NashMe.sh',
        platform: 'meshcore',
      });
      const cache = new MeshPacketCache();
      meshcore = new Meshcore(cache, makeClient());

      await meshcore.handle(MUSIC_MTN_RX_TOPIC, Buffer.from(JSON.stringify(MUSIC_MTN_RX_PAYLOAD)));

      expect(mockNodeUpsert).toHaveBeenCalledOnce();
      expect(cache.size()).toBe(0);
      expect(mockChannelSend).not.toHaveBeenCalled();
    });

    it('upserts correct public key and name from Max MQTT Observer 2 rx advert', async () => {
      mockNodeFindFirst.mockResolvedValue(null);

      await meshcore.handle(MAX_OBS_RX_TOPIC, Buffer.from(JSON.stringify(MAX_OBS_RX_PAYLOAD)));

      expect(mockNodeUpsert).toHaveBeenCalledOnce();
      const { where, update } = mockNodeUpsert.mock.calls[0][0];
      expect(where.hexId).toBe(MAX_OBS_PUBKEY);
      expect(update.longName).toBe('12 South | NashMe.sh');
    });

    it('adds Max MQTT Observer 2 advert to cache for deferred announcement', async () => {
      mockNodeFindFirst.mockResolvedValue(null);
      const cache = new MeshPacketCache();
      meshcore = new Meshcore(cache, makeClient());

      await meshcore.handle(MAX_OBS_RX_TOPIC, Buffer.from(JSON.stringify(MAX_OBS_RX_PAYLOAD)));

      const packetId = parseInt(MAX_OBS_RX_PAYLOAD.hash.slice(0, 8), 16);
      expect(cache.exists(packetId)).toBe(true);
      expect(mockChannelSend).not.toHaveBeenCalled();
    });
  });
});
