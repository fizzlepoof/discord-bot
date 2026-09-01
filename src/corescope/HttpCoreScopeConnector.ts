import { CoreScopeConnector } from '@/corescope/CoreScopeConnector';

/**
 * HTTP implementation of CoreScopeConnector. baseUrl is caller-supplied so it
 * can point at a local instance (e.g. "http://localhost:8080") instead of
 * going out over the internet.
 */
export class HttpCoreScopeConnector implements CoreScopeConnector {
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async getHashRegions(): Promise<string[]> {
    return this.get<string[]>('/api/config/hash-regions');
  }

  private async get<T>(path: string): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`CoreScope request failed: GET ${path} -> ${response.status}`);
    }
    return response.json() as Promise<T>;
  }
}
