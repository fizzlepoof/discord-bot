import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Meshtastic } from '../Meshtastic';
import MeshPacketCache from '../../MeshPacketCache';

const {
  mockNodeFindFirst, mockNodeCreate, mockNodeUpdate,
  mockSetLastPosition, mockUpdateNodeDB,
  mockDecrypt,
  mockServiceEnvelopeDecode, mockPositionDecode, mockUserDecode,
} = vi.hoisted(() => ({
  mockNodeFindFirst: vi.fn(),
  mockNodeCreate: vi.fn(),
  mockNodeUpdate: vi.fn(),
  mockSetLastPosition: vi.fn(),
  mockUpdateNodeDB: vi.fn(),
  mockDecrypt: vi.fn(),
  mockServiceEnvelopeDecode: vi.fn(),
  mockPositionDecode: vi.fn(),
  mockUserDecode: vi.fn(),
}));

vi.mock('MeshDB', () => ({
  default: {
    client: { node: { findFirst: mockNodeFindFirst, create: mockNodeCreate, update: mockNodeUpdate } },
  },
}));

vi.mock('../../MeshRedis', () => ({
  default: { setLastPosition: mockSetLastPosition, updateNodeDB: mockUpdateNodeDB },
}));

vi.mock('Config', () => ({
  default: { content: { mqtt: { host: 'mqtt.test.local' } } },
}));

vi.mock('Logger', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('../../decrypt', () => ({ decrypt: mockDecrypt }));

vi.mock('../../../index', () => ({
  ServiceEnvelope: { decode: mockServiceEnvelopeDecode },
  Position: { decode: mockPositionDecode },
  User: { decode: mockUserDecode },
}));

function makeEnvelope(overrides: object = {}) {
  return {
    packet: {
      id: 12345,
      from: 0xaabbccdd,
      to: 0xffffffff,
      encrypted: Buffer.alloc(0),
      decoded: { portnum: 1, payload: Buffer.from('TestNode: hello') },
      hopStart: 3,
      ...overrides,
    },
  };
}

describe('Meshtastic', () => {
  let packetCache: MeshPacketCache;
  let meshtastic: Meshtastic;

  beforeEach(() => {
    vi.clearAllMocks();
    packetCache = new MeshPacketCache();
    meshtastic = new Meshtastic(packetCache, true);
    mockNodeFindFirst.mockResolvedValue({ hexId: 'aabbccdd' });
  });

  it('skips /json topics', async () => {
    const spy = vi.spyOn(packetCache, 'add');
    await meshtastic.handle('msh/US/2/json/test', Buffer.from(''));
    expect(spy).not.toHaveBeenCalled();
    expect(mockServiceEnvelopeDecode).not.toHaveBeenCalled();
  });

  it('skips /stat/ topics', async () => {
    const spy = vi.spyOn(packetCache, 'add');
    await meshtastic.handle('msh/US/stat/gateway', Buffer.from(''));
    expect(spy).not.toHaveBeenCalled();
  });

  describe('portnum 1 (text message)', () => {
    it('adds envelope to packet cache', async () => {
      mockServiceEnvelopeDecode.mockReturnValue(makeEnvelope());
      mockNodeFindFirst.mockResolvedValue(null);
      mockNodeCreate.mockResolvedValue({});

      const spy = vi.spyOn(packetCache, 'add');
      await meshtastic.handle('msh/US/2/e/test', Buffer.from('raw'));

      expect(spy).toHaveBeenCalledOnce();
    });

    it('creates a DB node entry if one does not exist', async () => {
      mockServiceEnvelopeDecode.mockReturnValue(makeEnvelope());
      mockNodeFindFirst.mockResolvedValue(null);
      mockNodeCreate.mockResolvedValue({});

      await meshtastic.handle('msh/US/2/e/test', Buffer.from('raw'));

      expect(mockNodeCreate).toHaveBeenCalledWith({
        data: { hexId: 'aabbccdd', platform: 'meshtastic' },
      });
    });

    it('does not create a DB node if one already exists', async () => {
      mockServiceEnvelopeDecode.mockReturnValue(makeEnvelope());
      mockNodeFindFirst.mockResolvedValue({ hexId: 'aabbccdd' });

      await meshtastic.handle('msh/US/2/e/test', Buffer.from('raw'));

      expect(mockNodeCreate).not.toHaveBeenCalled();
    });

    it('decrypts encrypted packets before caching', async () => {
      const decryptedData = { portnum: 1, payload: Buffer.from('decrypted') };
      mockDecrypt.mockReturnValue(decryptedData);
      mockServiceEnvelopeDecode.mockReturnValue(
        makeEnvelope({ encrypted: Buffer.from('ciphertext') })
      );

      await meshtastic.handle('msh/US/2/e/test', Buffer.from('raw'));

      expect(mockDecrypt).toHaveBeenCalledOnce();
    });
  });

  describe('portnum 3 (position)', () => {
    it('stores position in Redis', async () => {
      mockServiceEnvelopeDecode.mockReturnValue(
        makeEnvelope({ decoded: { portnum: 3, payload: Buffer.from('pos') } })
      );
      mockPositionDecode.mockReturnValue({ latitudeI: 361744650, longitudeI: -867679600 });

      await meshtastic.handle('msh/US/2/e/test', Buffer.from('raw'));

      expect(mockSetLastPosition).toHaveBeenCalledWith('aabbccdd', 361744650, -867679600);
    });

    it('skips position when lat and lon are both zero', async () => {
      mockServiceEnvelopeDecode.mockReturnValue(
        makeEnvelope({ decoded: { portnum: 3, payload: Buffer.from('pos') } })
      );
      mockPositionDecode.mockReturnValue({ latitudeI: 0, longitudeI: 0 });

      await meshtastic.handle('msh/US/2/e/test', Buffer.from('raw'));

      expect(mockSetLastPosition).not.toHaveBeenCalled();
    });
  });

  describe('portnum 4 (node info)', () => {
    it('updates node longName in DB and Redis', async () => {
      mockServiceEnvelopeDecode.mockReturnValue(
        makeEnvelope({ decoded: { portnum: 4, payload: Buffer.from('user') }, hopStart: 2 })
      );
      mockUserDecode.mockReturnValue({ longName: 'My Node' });
      mockNodeUpdate.mockResolvedValue({});

      await meshtastic.handle('msh/US/2/e/test', Buffer.from('raw'));

      expect(mockNodeUpdate).toHaveBeenCalledWith({
        data: { longName: 'My Node' },
        where: { hexId: 'aabbccdd' },
      });
      expect(mockUpdateNodeDB).toHaveBeenCalledWith('aabbccdd', 'My Node', { longName: 'My Node' }, 2);
    });

    it('skips node info update when nodeInfoUpdates is disabled', async () => {
      meshtastic = new Meshtastic(packetCache, false);
      mockServiceEnvelopeDecode.mockReturnValue(
        makeEnvelope({ decoded: { portnum: 4, payload: Buffer.from('user') } })
      );

      await meshtastic.handle('msh/US/2/e/test', Buffer.from('raw'));

      expect(mockNodeUpdate).not.toHaveBeenCalled();
    });
  });
});
