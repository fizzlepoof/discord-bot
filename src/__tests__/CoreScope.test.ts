import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import coreScope from '@/CoreScope';

vi.mock('Logger', () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

describe('CoreScope', () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch);
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('throws when getHashRegions is called before init', async () => {
    await expect(coreScope.getHashRegions()).rejects.toThrow(
      'CoreScope not initialized — call init(baseUrl) first'
    );
  });

  it('delegates to an HTTP connector pointed at the configured base URL after init', async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ['#eu'] });

    coreScope.init('http://localhost:8080');
    const regions = await coreScope.getHashRegions();

    expect(mockFetch).toHaveBeenCalledWith('http://localhost:8080/api/config/hash-regions');
    expect(regions).toEqual(['#eu']);
  });

  describe('TTL caching', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(0);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('does not re-fetch before the TTL expires', async () => {
      mockFetch.mockResolvedValue({ ok: true, json: async () => ['#eu'] });
      coreScope.init('http://localhost:8080', 60);

      await coreScope.getHashRegions();
      vi.setSystemTime(30_000);
      const regions = await coreScope.getHashRegions();

      expect(mockFetch).toHaveBeenCalledOnce();
      expect(regions).toEqual(['#eu']);
    });

    it('re-fetches once the TTL has expired', async () => {
      mockFetch.mockResolvedValue({ ok: true, json: async () => ['#eu'] });
      coreScope.init('http://localhost:8080', 60);

      await coreScope.getHashRegions();
      vi.setSystemTime(60_001);
      await coreScope.getHashRegions();

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('de-duplicates concurrent calls into a single in-flight request', async () => {
      let resolveFetch: (value: any) => void;
      mockFetch.mockReturnValue(new Promise(resolve => { resolveFetch = resolve; }));
      coreScope.init('http://localhost:8080', 60);

      const first = coreScope.getHashRegions();
      const second = coreScope.getHashRegions();
      resolveFetch!({ ok: true, json: async () => ['#eu'] });

      expect(await first).toEqual(['#eu']);
      expect(await second).toEqual(['#eu']);
      expect(mockFetch).toHaveBeenCalledOnce();
    });

    it('falls back to the last known-good list when a refresh fails', async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ['#eu'] });
      coreScope.init('http://localhost:8080', 60);
      await coreScope.getHashRegions();

      vi.setSystemTime(60_001);
      mockFetch.mockRejectedValueOnce(new Error('network down'));
      const regions = await coreScope.getHashRegions();

      expect(regions).toEqual(['#eu']);
    });

    it('returns an empty array when the very first fetch fails', async () => {
      mockFetch.mockRejectedValueOnce(new Error('network down'));
      coreScope.init('http://localhost:8080', 60);

      const regions = await coreScope.getHashRegions();

      expect(regions).toEqual([]);
    });
  });
});
