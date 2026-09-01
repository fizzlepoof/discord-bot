import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HttpCoreScopeConnector } from '@/corescope/HttpCoreScopeConnector';

describe('HttpCoreScopeConnector', () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch);
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches hash regions from GET /api/config/hash-regions', async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ['#belgium', '#eu'] });

    const connector = new HttpCoreScopeConnector('http://localhost:8080');
    const regions = await connector.getHashRegions();

    expect(mockFetch).toHaveBeenCalledWith('http://localhost:8080/api/config/hash-regions');
    expect(regions).toEqual(['#belgium', '#eu']);
  });

  it('strips a trailing slash from the base URL', async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => [] });

    const connector = new HttpCoreScopeConnector('http://localhost:8080/');
    await connector.getHashRegions();

    expect(mockFetch).toHaveBeenCalledWith('http://localhost:8080/api/config/hash-regions');
  });

  it('throws when the response is not ok', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });

    const connector = new HttpCoreScopeConnector('http://localhost:8080');

    await expect(connector.getHashRegions()).rejects.toThrow(
      'CoreScope request failed: GET /api/config/hash-regions -> 500'
    );
  });
});
