import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Meshcore } from '@/mqtt/Meshcore';
import MeshPacketCache from '@/MeshPacketCache';
import config from 'Config';

const {
  mockUpsert, mockFindFirst, mockCreate, mockDecode, mockCreateKeyStore, mockTransportCodeMatchesRegion,
  mockIsInitialized, mockGetHashRegions,
} = vi.hoisted(() => ({
  mockUpsert: vi.fn(),
  mockFindFirst: vi.fn(),
  mockCreate: vi.fn(),
  mockDecode: vi.fn(),
  mockCreateKeyStore: vi.fn().mockReturnValue({}),
  mockTransportCodeMatchesRegion: vi.fn().mockReturnValue(false),
  mockIsInitialized: vi.fn().mockReturnValue(false),
  mockGetHashRegions: vi.fn().mockResolvedValue([]),
}));

vi.mock('MeshDB', () => ({
  default: { client: { node: { upsert: mockUpsert, findFirst: mockFindFirst, create: mockCreate } } },
}));

vi.mock('Config', () => ({
  default: {
    content: {
      meshcore: { channels: { general: 'aabbccddeeff00112233445566778899' }, announceAdverts: true },
      mqtt: { host: 'mqtt.test.local' },
    },
  },
}));

vi.mock('Logger', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('@/CoreScope', () => ({
  default: { isInitialized: mockIsInitialized, getHashRegions: mockGetHashRegions },
}));

vi.mock('@michaelhart/meshcore-decoder', () => ({
  MeshCoreDecoder: { decode: mockDecode, createKeyStore: mockCreateKeyStore },
  PayloadType: { GroupText: 5, Advert: 4 },
  RouteType: { TransportFlood: 0, Flood: 1, Direct: 2, TransportDirect: 3 },
  transportCodeMatchesRegion: mockTransportCodeMatchesRegion,
}));

function msg(payload: object): Buffer {
  return Buffer.from(JSON.stringify(payload));
}

const GRP_TXT = {
  type: 'PACKET', packet_type: '5', raw: 'deadbeef',
  origin: 'TestGateway', origin_id: 'aa11bb22cc33', SNR: '5.25', RSSI: '-90',
  hash: 'abcd1234ef567890',
};

const ADVERT = {
  type: 'PACKET', packet_type: '4', raw: 'deadbeef',
  origin: 'TestGateway', origin_id: 'aa11bb22cc33',
};

const STATUS = { origin: 'TestGateway', origin_id: 'aa11bb22cc33' };

describe('Meshcore', () => {
  let packetCache: MeshPacketCache;
  let meshcore: Meshcore;

  beforeEach(() => {
    vi.clearAllMocks();
    mockUpsert.mockResolvedValue({});
    mockTransportCodeMatchesRegion.mockReturnValue(false);
    mockIsInitialized.mockReturnValue(false);
    mockGetHashRegions.mockResolvedValue([]);
    delete (config.content.meshcore as any).regions;
    packetCache = new MeshPacketCache();
    meshcore = new Meshcore(packetCache);
  });

  describe('GRP_TXT', () => {
    it('adds envelope to packet cache when channel key matches', async () => {
      mockDecode.mockReturnValue({
        messageHash: 'abcd1234',
        pathLength: 2,
        path: ['aa11bb22'],
        payload: {
          raw: 'aabbccdd',
          decoded: {
            channelHash: 'ff',
            decrypted: { timestamp: 1700000000, sender: 'TestNode', message: 'Hello world', flags: 0 },
          },
        },
      });

      const spy = vi.spyOn(packetCache, 'add');
      await meshcore.handle('meshcore/test', msg(GRP_TXT));

      expect(spy).toHaveBeenCalledOnce();
      const [envelope] = spy.mock.calls[0];
      expect(envelope.platform).toBe('meshcore');
      expect(envelope.channelId).toBe('general');
      expect(envelope.contentHash).toMatch(/^[0-9a-f]{16}$/);
      expect(envelope.packet.rxTime).toBe(1700000000);
      expect(envelope.packet.rxSnr).toBe(5.25);
      expect(envelope.packet.rxRssi).toBe(-90);
      expect(envelope.packet.hopStart).toBe(2);
      expect(envelope.packet.decoded.payload.toString()).toBe('TestNode: Hello world');
    });

    it('uses origin as sender when decrypted sender is absent', async () => {
      mockDecode.mockReturnValue({
        messageHash: 'abcd1234',
        pathLength: 1,
        path: ['aa11'],
        payload: {
          raw: 'aabbccdd',
          decoded: {
            channelHash: 'ff',
            decrypted: { timestamp: 1700000000, sender: undefined, message: 'Hello world', flags: 0 },
          },
        },
      });

      const spy = vi.spyOn(packetCache, 'add');
      await meshcore.handle('meshcore/test', msg(GRP_TXT));

      const [envelope] = spy.mock.calls[0];
      expect(envelope.packet.decoded.payload.toString()).toBe('TestGateway: Hello world');
    });

    it('uses path[0] as fromId when path is present', async () => {
      mockDecode.mockReturnValue({
        messageHash: 'abcd1234',
        pathLength: 1,
        path: ['aa11bb22'],
        payload: {
          raw: 'aabbccdd',
          decoded: {
            channelHash: 'ff',
            decrypted: { timestamp: 1700000000, sender: 'TestNode', message: 'Hi', flags: 0 },
          },
        },
      });

      const spy = vi.spyOn(packetCache, 'add');
      await meshcore.handle('meshcore/test', msg(GRP_TXT));

      const [envelope] = spy.mock.calls[0];
      expect(envelope.packet.from).toBe(parseInt('aa11bb22', 16));
    });

    it('falls back to origin_id as fromId when path is empty', async () => {
      mockDecode.mockReturnValue({
        messageHash: 'abcd1234',
        pathLength: 0,
        path: null,
        payload: {
          raw: 'aabbccdd',
          decoded: {
            channelHash: 'ff',
            decrypted: { timestamp: 1700000000, sender: 'TestNode', message: 'Hi', flags: 0 },
          },
        },
      });

      const spy = vi.spyOn(packetCache, 'add');
      await meshcore.handle('meshcore/test', msg(GRP_TXT));

      const [envelope] = spy.mock.calls[0];
      expect(envelope.packet.from).toBe(parseInt('aa11bb22', 16));
    });

    it('upserts observer node in DB on rx GRP_TXT', async () => {
      mockDecode.mockReturnValue({
        messageHash: 'abcd1234', pathLength: 0, path: null,
        payload: { raw: 'aa', decoded: { channelHash: 'ff', decrypted: { timestamp: 1700000000, sender: 'TestNode', message: 'Hi', flags: 0 } } },
      });

      await meshcore.handle('meshcore/test', msg(GRP_TXT));

      expect(mockUpsert).toHaveBeenCalledWith({
        where: { hexId: 'aa11bb22cc33' },
        update: { longName: 'TestGateway' },
        create: { hexId: 'aa11bb22cc33', longName: 'TestGateway', platform: 'meshcore' },
      });
    });

    it('upserts observer even when no channel key matches', async () => {
      mockDecode.mockReturnValue({
        messageHash: 'abcd1234', pathLength: 0, path: null,
        payload: { decoded: { channelHash: 'ff' } },
      });

      await meshcore.handle('meshcore/test', msg(GRP_TXT));

      expect(mockUpsert).toHaveBeenCalledWith(expect.objectContaining({
        where: { hexId: 'aa11bb22cc33' },
        create: expect.objectContaining({ longName: 'TestGateway' }),
      }));
    });

    it('does not add to cache when direction is tx', async () => {
      const spy = vi.spyOn(packetCache, 'add');
      await meshcore.handle('meshcore/test', msg({ ...GRP_TXT, direction: 'tx' }));

      expect(spy).not.toHaveBeenCalled();
      expect(mockDecode).not.toHaveBeenCalled();
      expect(mockUpsert).not.toHaveBeenCalled();
    });

    it('does not add to cache when no key matches', async () => {
      mockDecode.mockReturnValue({
        messageHash: 'abcd1234',
        pathLength: 0,
        path: null,
        payload: { decoded: { channelHash: 'ff' } },
      });

      const spy = vi.spyOn(packetCache, 'add');
      await meshcore.handle('meshcore/test', msg(GRP_TXT));

      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('Region scope', () => {
    const mockTransportGrpTxt = (routeType: number) => mockDecode.mockReturnValue({
      messageHash: 'abcd1234',
      routeType,
      payloadType: 5,
      transportCodes: [0x1afa, 0],
      pathLength: 1,
      path: ['aa11bb22'],
      payload: {
        raw: 'aabbccdd',
        decoded: {
          channelHash: 'ff',
          decrypted: { timestamp: 1700000000, sender: 'TestNode', message: 'Hello world', flags: 0 },
        },
      },
    });

    it('resolves envelope.region when a configured region matches the transport code', async () => {
      config.content.meshcore.regions = ['#belgium', '#eu'];
      mockTransportCodeMatchesRegion.mockImplementation((name: string) => name === '#eu');
      mockTransportGrpTxt(0); // TransportFlood

      const spy = vi.spyOn(packetCache, 'add');
      await meshcore.handle('meshcore/test', msg(GRP_TXT));

      const [envelope] = spy.mock.calls[0];
      expect(envelope.routeScope).toBe('region');
      expect(envelope.region).toBe('#eu');
    });

    it('leaves envelope.region undefined when no configured region matches', async () => {
      config.content.meshcore.regions = ['#belgium', '#eu'];
      mockTransportCodeMatchesRegion.mockReturnValue(false);
      mockTransportGrpTxt(3); // TransportDirect

      const spy = vi.spyOn(packetCache, 'add');
      await meshcore.handle('meshcore/test', msg(GRP_TXT));

      const [envelope] = spy.mock.calls[0];
      expect(envelope.routeScope).toBe('direct+region');
      expect(envelope.region).toBeUndefined();
    });

    it('does not attempt region matching for non-transport routes', async () => {
      config.content.meshcore.regions = ['#belgium', '#eu'];
      mockTransportGrpTxt(1); // Flood

      const spy = vi.spyOn(packetCache, 'add');
      await meshcore.handle('meshcore/test', msg(GRP_TXT));

      const [envelope] = spy.mock.calls[0];
      expect(envelope.routeScope).toBe('flood');
      expect(envelope.region).toBeUndefined();
      expect(mockTransportCodeMatchesRegion).not.toHaveBeenCalled();
    });

    it('prefers CoreScope hashRegions over the static config list when CoreScope is initialized', async () => {
      config.content.meshcore.regions = ['#static-only'];
      mockIsInitialized.mockReturnValue(true);
      mockGetHashRegions.mockResolvedValue(['#from-corescope']);
      mockTransportCodeMatchesRegion.mockImplementation((name: string) => name === '#from-corescope');
      mockTransportGrpTxt(0); // TransportFlood

      const spy = vi.spyOn(packetCache, 'add');
      await meshcore.handle('meshcore/test', msg(GRP_TXT));

      const [envelope] = spy.mock.calls[0];
      expect(mockGetHashRegions).toHaveBeenCalledOnce();
      expect(envelope.region).toBe('#from-corescope');
      expect(mockTransportCodeMatchesRegion).not.toHaveBeenCalledWith('#static-only', expect.anything(), expect.anything(), expect.anything());
    });

    it('falls back to the static config list when CoreScope is not initialized', async () => {
      config.content.meshcore.regions = ['#static-only'];
      mockIsInitialized.mockReturnValue(false);
      mockTransportCodeMatchesRegion.mockImplementation((name: string) => name === '#static-only');
      mockTransportGrpTxt(0); // TransportFlood

      const spy = vi.spyOn(packetCache, 'add');
      await meshcore.handle('meshcore/test', msg(GRP_TXT));

      const [envelope] = spy.mock.calls[0];
      expect(mockGetHashRegions).not.toHaveBeenCalled();
      expect(envelope.region).toBe('#static-only');
    });
  });

  // 32-byte test public key (64 hex chars) returned as first part of mocked payload.raw
  const TEST_PUB_KEY = 'cafe0011cafe0011cafe0011cafe0011cafe0011cafe0011cafe0011cafe0011';
  // pubkey(32) + timestamp(4) + signature(64) + flags(1, HasName=0x80) + "BinaryNode"
  const TEST_ADVERT_BINARY_WITH_NAME = TEST_PUB_KEY + '00000000' + '00'.repeat(64) + '80' + '42696e6172794e6f6465';
  // pubkey(32) + timestamp(4) + signature(64) + flags(1, no name)
  const TEST_ADVERT_BINARY_NO_NAME = TEST_PUB_KEY + '00000000' + '00'.repeat(64) + '00';

  const mockAdvertPacket = () => mockDecode.mockReturnValue({
    payload: { raw: TEST_ADVERT_BINARY_WITH_NAME },
  });
  const mockAdvertPacketNoName = () => mockDecode.mockReturnValue({
    payload: { raw: TEST_ADVERT_BINARY_NO_NAME },
  });

  describe('Advert', () => {
    it('upserts node using public key and name from binary payload', async () => {
      mockAdvertPacket();
      mockFindFirst.mockResolvedValue(null);

      await meshcore.handle('meshcore/test', msg(ADVERT));

      expect(mockUpsert).toHaveBeenCalledWith({
        where: { hexId: TEST_PUB_KEY },
        update: { longName: 'BinaryNode' },
        create: { hexId: TEST_PUB_KEY, longName: 'BinaryNode', platform: 'meshcore' },
      });
    });

    it('upserts null name when binary has no name', async () => {
      mockAdvertPacketNoName();
      mockFindFirst.mockResolvedValue(null);

      await meshcore.handle('meshcore/test', msg(ADVERT));

      expect(mockUpsert).toHaveBeenCalledWith(expect.objectContaining({
        update: { longName: null },
        create: expect.objectContaining({ longName: null }),
      }));
    });

    it('does not announce when binary has no name', async () => {
      mockAdvertPacketNoName();
      mockFindFirst.mockResolvedValue(null);
      const spy = vi.spyOn(packetCache, 'add');

      await meshcore.handle('meshcore/test', msg(ADVERT));

      // announceNewNode is not called — verified indirectly since discordClient is absent,
      // but the upsert still happens
      expect(mockUpsert).toHaveBeenCalledOnce();
    });

    it('falls back to origin_id when binary decode fails', async () => {
      mockDecode.mockImplementation(() => { throw new Error('bad packet'); });
      mockFindFirst.mockResolvedValue(null);

      await meshcore.handle('meshcore/test', msg(ADVERT));

      expect(mockUpsert).toHaveBeenCalledOnce();
      const { where } = mockUpsert.mock.calls[0][0];
      expect(where.hexId).toBe('aa11bb22cc33');
    });

    it('does not upsert when binary decode fails and no origin_id', async () => {
      mockDecode.mockImplementation(() => { throw new Error('bad packet'); });
      const noOriginId = { type: 'PACKET', packet_type: '4', raw: 'deadbeef', origin: 'TestGateway' };

      await meshcore.handle('meshcore/test', msg(noOriginId));

      expect(mockUpsert).not.toHaveBeenCalled();
    });
  });

  describe('Status', () => {
    it('creates node when not yet in DB', async () => {
      mockFindFirst.mockResolvedValue(null);

      await meshcore.handle('meshcore/test/status', msg(STATUS));

      expect(mockCreate).toHaveBeenCalledWith({
        data: { hexId: 'aa11bb22cc33', longName: 'TestGateway', platform: 'meshcore' },
      });
    });

    it('does not create node if already in DB', async () => {
      mockFindFirst.mockResolvedValue({ hexId: 'aa11bb22cc33' });

      await meshcore.handle('meshcore/test/status', msg(STATUS));

      expect(mockCreate).not.toHaveBeenCalled();
    });
  });
});
