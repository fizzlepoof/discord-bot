import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Meshcore } from '@/mqtt/Meshcore';
import MeshPacketCache from '@/MeshPacketCache';

// Real rx advert packets from production log (2026-04-29).
// All three decode successfully with hasLocation=true.
const CHRISTIAN_RX = {
  topic: 'meshcore/BNA/3166FB1657F2D94D6A63CCD7277D69AC95F7B6EBC18F8F9771156E5D9CC0E688/packets',
  payload: {
    origin: 'Christian Repeater',
    origin_id: '3166FB1657F2D94D6A63CCD7277D69AC95F7B6EBC18F8F9771156E5D9CC0E688',
    type: 'PACKET', direction: 'rx', packet_type: '4',
    raw: '11401D363A0B9872729980ED3AC6C64878F433619EE73FB756A67B4075E3689F2E79047CF269B9181724412F1929A03740485CAF3A7686650D074BADA06B227D058639D334B93FFD63B86D49AD3E5244B7006FE72E26BCCE4374B4CF81A62FEB4B76A5D44E0E917B6929020A4AD6FA43687269737469616E207C204E6173684D652E7368',
    hash: 'B768D26DA5076181',
  },
  // Decoded: pubkey=1d363a0b...e79, lat=36.268411, lon=-86.619638
  pubkey: '1d363a0b9872729980ed3ac6c64878f433619ee73fb756a67b4075e3689f2e79',
  latStored: 362684110,
  lonStored: -866196380,
};

const MAX_OBS_RX = {
  topic: 'meshcore/BNA/AAA87FF0094CBE3F6FE70FD4809F7142078DB270294C840F3894A36C83490058/packets',
  payload: {
    origin: 'Max MQTT Observer 2',
    origin_id: 'AAA87FF0094CBE3F6FE70FD4809F7142078DB270294C840F3894A36C83490058',
    type: 'PACKET', direction: 'rx', packet_type: '4',
    raw: '11408BFD0920BAFC4BE5F37721687DF8652842763AA5874DE3FB969B873092ABDDE84183F269B89B04B3E91452E8CD2F18554A051D8CF8982F20EEBCAAF50BA589E5F9DE4B984CB187F540DAC3A731FFE3541D0FF6B41AC51626D1E68834872974225E3178069238532702C0AED3FA313220536F757468207C204E6173684D652E7368',
    hash: '90708A4369FA992D',
  },
  // Decoded: pubkey=8bfd0920...de8, lat=36.13164, lon=-86.790464
  pubkey: '8bfd0920bafc4be5f37721687df8652842763aa5874de3fb969b873092abdde8',
  latStored: 361316400,
  lonStored: -867904640,
};

const SPRINGHILL_RX = {
  topic: 'meshcore/BNA/d4253a333b5a4506a7c8770aa165139582eb5e23fb22f9f3af08865f690961fd/packets',
  payload: {
    origin: 'SpringHill_Observer',
    origin_id: 'd4253a333b5a4506a7c8770aa165139582eb5e23fb22f9f3af08865f690961fd',
    type: 'PACKET', direction: 'rx', packet_type: '4',
    raw: '1141d2631a83da49b87271946dbbe9fa3a2bfb20be7677cd16e3a5994870b2e2e1989b4a4392f2695fba7118f9af2e6cc7026e1a8cac0fcd545c468554d1c5ceb4f9bcd085292395b183e2d17451431f1dd47113d10967394102be38e7e253e89d3a366ba92ab80e929e9321028a44d2fa537072696e672048696c6c204d657368636f7265205265',
    hash: 'ACBCA2E526CAA162',
  },
  // Decoded: pubkey=1a83da49...b4a, lat=35.75491, lon=-86.88319
  pubkey: '1a83da49b87271946dbbe9fa3a2bfb20be7677cd16e3a5994870b2e2e1989b4a',
  latStored: 357549100,
  lonStored: -868831900,
};

// Same Christian Repeater advert, reported by Music Mountain V2.
// Same underlying node → same pubkey, same coords.
const MUSIC_MTN_REPORTS_CHRISTIAN = {
  topic: 'meshcore/BNA/28D0114F5F2DC5BC8D517FEB9C7CE997EC3F5DCAB9FAEE2FE5B69E5AE2909B1D/packets',
  payload: {
    origin: 'Music Mountain V2',
    origin_id: '28D0114F5F2DC5BC8D517FEB9C7CE997EC3F5DCAB9FAEE2FE5B69E5AE2909B1D',
    type: 'PACKET', direction: 'rx', packet_type: '4',
    raw: '114131661D363A0B9872729980ED3AC6C64878F433619EE73FB756A67B4075E3689F2E79047CF269B9181724412F1929A03740485CAF3A7686650D074BADA06B227D058639D334B93FFD63B86D49AD3E5244B7006FE72E26BCCE4374B4CF81A62FEB4B76A5D44E0E917B6929020A4AD6FA43687269737469616E207C204E6173684D652E7368',
    hash: 'B768D26DA5076181',
  },
};

// tx packet from Christian Repeater — raw decodes as GRP_TXT (payloadType 5),
// so appData is absent. handleAdvert won't find location data.
const CHRISTIAN_TX_NO_LOCATION = {
  topic: 'meshcore/BNA/3166FB1657F2D94D6A63CCD7277D69AC95F7B6EBC18F8F9771156E5D9CC0E688/packets',
  payload: {
    origin: 'Christian Repeater',
    origin_id: '3166FB1657F2D94D6A63CCD7277D69AC95F7B6EBC18F8F9771156E5D9CC0E688',
    type: 'PACKET', direction: 'tx', packet_type: '4',
    raw: '1541EE38117A462392BBF95995BE2105BEBAB5BFAC45DB38A693B900B1C8C720F038D94939B01E092C9A698DF26E5A28AA49599E1BC54D4CAA4D61CCB8499BC37BA4C7A6772A8C5290D4A0BAC80B9B371D50BE2E9A18CD9805667EEC1E220D934E739BD78A42C6061C35636EAE91772A5FC0B6921EA74A0C931509B24101409371EB089FF3CE9D',
  },
};

const { mockUpsert, mockFindFirst, mockSetLastPosition } = vi.hoisted(() => ({
  mockUpsert: vi.fn().mockResolvedValue({}),
  mockFindFirst: vi.fn().mockResolvedValue(null),
  mockSetLastPosition: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('MeshDB', () => ({
  default: { client: { node: { upsert: mockUpsert, findFirst: mockFindFirst } } },
}));

vi.mock('Config', () => ({
  default: {
    content: {
      mqtt: { host: 'mqtt.test.local' },
      meshcore: { channels: {}, announceAdverts: false },
    },
    getGuilds: vi.fn().mockReturnValue([]),
    getDiscordChannelForMeshChannel: vi.fn().mockReturnValue(null),
  },
}));

vi.mock('Logger', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('@/MeshRedis', () => ({
  default: { setLastPosition: mockSetLastPosition },
}));

function buf(payload: object): Buffer {
  return Buffer.from(JSON.stringify(payload));
}

describe('Meshcore advert position storage', () => {
  let meshcore: Meshcore;

  beforeEach(() => {
    vi.clearAllMocks();
    meshcore = new Meshcore(new MeshPacketCache());
  });

  it('stores Christian Repeater position as integer × 10^7', async () => {
    await meshcore.handle(CHRISTIAN_RX.topic, buf(CHRISTIAN_RX.payload));

    expect(mockSetLastPosition).toHaveBeenCalledOnce();
    const [hexId, lat, lon] = mockSetLastPosition.mock.calls[0];
    expect(hexId).toBe(CHRISTIAN_RX.pubkey);
    expect(lat).toBeCloseTo(CHRISTIAN_RX.latStored, 0);
    expect(lon).toBeCloseTo(CHRISTIAN_RX.lonStored, 0);
  });

  it('stores Max MQTT Observer 2 position as integer × 10^7', async () => {
    await meshcore.handle(MAX_OBS_RX.topic, buf(MAX_OBS_RX.payload));

    expect(mockSetLastPosition).toHaveBeenCalledOnce();
    const [hexId, lat, lon] = mockSetLastPosition.mock.calls[0];
    expect(hexId).toBe(MAX_OBS_RX.pubkey);
    expect(lat).toBeCloseTo(MAX_OBS_RX.latStored, 0);
    expect(lon).toBeCloseTo(MAX_OBS_RX.lonStored, 0);
  });

  it('stores SpringHill_Observer position as integer × 10^7', async () => {
    await meshcore.handle(SPRINGHILL_RX.topic, buf(SPRINGHILL_RX.payload));

    expect(mockSetLastPosition).toHaveBeenCalledOnce();
    const [hexId, lat, lon] = mockSetLastPosition.mock.calls[0];
    expect(hexId).toBe(SPRINGHILL_RX.pubkey);
    expect(lat).toBeCloseTo(SPRINGHILL_RX.latStored, 0);
    expect(lon).toBeCloseTo(SPRINGHILL_RX.lonStored, 0);
  });

  it('refreshes position when the same advert is reported by a second observer', async () => {
    // Christian Repeater's advert arrives via Music Mountain V2 (same underlying node).
    await meshcore.handle(MUSIC_MTN_REPORTS_CHRISTIAN.topic, buf(MUSIC_MTN_REPORTS_CHRISTIAN.payload));

    expect(mockSetLastPosition).toHaveBeenCalledOnce();
    const [hexId, lat, lon] = mockSetLastPosition.mock.calls[0];
    // Should store the same pubkey and coords as the first observer
    expect(hexId).toBe(CHRISTIAN_RX.pubkey);
    expect(lat).toBeCloseTo(CHRISTIAN_RX.latStored, 0);
    expect(lon).toBeCloseTo(CHRISTIAN_RX.lonStored, 0);
  });

  it('does not store position when decoded payload has no location (tx packet raw decodes as GRP_TXT)', async () => {
    // This real tx packet raw decodes to payloadType=5 (GRP_TXT), so appData is absent.
    await meshcore.handle(CHRISTIAN_TX_NO_LOCATION.topic, buf(CHRISTIAN_TX_NO_LOCATION.payload));

    expect(mockSetLastPosition).not.toHaveBeenCalled();
  });

  it('does not store position when binary decode fails and origin_id is used as fallback', async () => {
    const badPayload = { ...CHRISTIAN_RX.payload, raw: 'notvalidhex' };

    await meshcore.handle(CHRISTIAN_RX.topic, buf(badPayload));

    expect(mockSetLastPosition).not.toHaveBeenCalled();
  });
});
