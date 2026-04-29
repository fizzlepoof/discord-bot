import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Meshcore } from '../Meshcore';
import MeshPacketCache from '../../MeshPacketCache';

const { mockUpsert, mockFindFirst, mockCreate, mockDecode, mockCreateKeyStore } = vi.hoisted(() => ({
  mockUpsert: vi.fn(),
  mockFindFirst: vi.fn(),
  mockCreate: vi.fn(),
  mockDecode: vi.fn(),
  mockCreateKeyStore: vi.fn().mockReturnValue({}),
}));

vi.mock('MeshDB', () => ({
  default: { client: { node: { upsert: mockUpsert, findFirst: mockFindFirst, create: mockCreate } } },
}));

vi.mock('Config', () => ({
  default: {
    content: {
      meshcore: { channels: { general: 'aabbccddeeff00112233445566778899' } },
      mqtt: { host: 'mqtt.test.local' },
    },
  },
}));

vi.mock('Logger', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('@michaelhart/meshcore-decoder', () => ({
  MeshCoreDecoder: { decode: mockDecode, createKeyStore: mockCreateKeyStore },
}));

function msg(payload: object): Buffer {
  return Buffer.from(JSON.stringify(payload));
}

const GRP_TXT = {
  type: 'PACKET', packet_type: '5', raw: 'deadbeef',
  origin: 'TestGateway', origin_id: 'aa11bb22cc33', SNR: '5.25', RSSI: '-90',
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
    packetCache = new MeshPacketCache();
    meshcore = new Meshcore(packetCache);
  });

  describe('GRP_TXT', () => {
    it('adds envelope to packet cache when channel key matches', async () => {
      mockDecode.mockReturnValue({
        messageHash: 'ABCD1234EFGH5678',
        pathLength: 2,
        path: ['aa11bb22'],
        payload: {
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
      expect(envelope.contentHash).toBe('abcd1234efgh5678');
      expect(envelope.packet.rxTime).toBe(1700000000);
      expect(envelope.packet.rxSnr).toBe(5.25);
      expect(envelope.packet.rxRssi).toBe(-90);
      expect(envelope.packet.hopStart).toBe(2);
      expect(envelope.packet.decoded.payload.toString()).toBe('TestNode: Hello world');
    });

    it('uses origin as sender when decrypted sender is absent', async () => {
      mockDecode.mockReturnValue({
        messageHash: 'ABCD1234EFGH5678',
        pathLength: 1,
        path: ['aa11'],
        payload: {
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
        messageHash: 'ABCD1234EFGH5678',
        pathLength: 1,
        path: ['aa11bb22'],
        payload: {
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
        messageHash: 'ABCD1234EFGH5678',
        pathLength: 0,
        path: null,
        payload: {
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

    it('does not add to cache when no key matches', async () => {
      mockDecode.mockReturnValue({
        messageHash: 'ABCD1234EFGH5678',
        pathLength: 0,
        path: null,
        payload: { decoded: { channelHash: 'ff' } },
      });

      const spy = vi.spyOn(packetCache, 'add');
      await meshcore.handle('meshcore/test', msg(GRP_TXT));

      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('Advert', () => {
    it('upserts node with name and location from advert', async () => {
      const pubKey = 'deadbeefcafe0123deadbeefcafe0123deadbeefcafe0123deadbeefcafe0123';
      mockDecode.mockReturnValue({
        messageHash: 'ADVERT000',
        pathLength: 1,
        path: ['aa11'],
        payload: {
          decoded: {
            publicKey: pubKey,
            timestamp: 1700000000,
            signature: 'sig',
            appData: {
              flags: 0x90,
              deviceRole: 0,
              hasLocation: true,
              hasName: true,
              location: { latitude: 36.174465, longitude: -86.76796 },
              name: 'TestNode',
            },
          },
        },
      });

      await meshcore.handle('meshcore/test', msg(ADVERT));

      expect(mockUpsert).toHaveBeenCalledOnce();
      expect(mockUpsert).toHaveBeenCalledWith({
        where: { hexId: pubKey },
        update: { longName: 'TestNode' },
        create: { hexId: pubKey, longName: 'TestNode', platform: 'meshcore' },
      });
    });

    it('upserts null name when appData has no name', async () => {
      mockDecode.mockReturnValue({
        messageHash: 'ADVERT001',
        pathLength: 0,
        path: null,
        payload: {
          decoded: {
            publicKey: 'aabbccdd',
            timestamp: 1700000000,
            signature: 'sig',
            appData: { flags: 0, deviceRole: 0, hasLocation: false, hasName: false },
          },
        },
      });

      await meshcore.handle('meshcore/test', msg(ADVERT));

      expect(mockUpsert).toHaveBeenCalledWith(expect.objectContaining({
        update: { longName: null },
        create: expect.objectContaining({ longName: null }),
      }));
    });

    it('does not upsert when decode throws', async () => {
      mockDecode.mockImplementation(() => { throw new Error('bad packet'); });

      await meshcore.handle('meshcore/test', msg(ADVERT));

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
