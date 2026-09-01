import { CoreScopeConnector } from '@/corescope/CoreScopeConnector';
import { HttpCoreScopeConnector } from '@/corescope/HttpCoreScopeConnector';
import logger from '@/Logger';

const DEFAULT_HASH_REGIONS_TTL_SECONDS = 60;

class CoreScope implements CoreScopeConnector {
  private connector: CoreScopeConnector | null = null;
  private hashRegionsTtlMs = DEFAULT_HASH_REGIONS_TTL_SECONDS * 1000;
  private cachedHashRegions: string[] | null = null;
  private cachedAt = 0;
  private inFlight: Promise<string[]> | null = null;

  init(baseUrl: string, hashRegionsTtlSeconds: number = DEFAULT_HASH_REGIONS_TTL_SECONDS) {
    this.connector = new HttpCoreScopeConnector(baseUrl);
    this.hashRegionsTtlMs = hashRegionsTtlSeconds * 1000;
    this.cachedHashRegions = null;
    this.cachedAt = 0;
  }

  isInitialized(): boolean {
    return this.connector !== null;
  }

  /**
   * Returns the cached hashRegions list, re-pulling from
   * GET /api/config/hash-regions once it's older than the configured TTL.
   * On a refresh failure, degrades to the last known-good list (or [] if
   * nothing has ever succeeded) instead of throwing, so a transient CoreScope
   * outage doesn't break packet processing.
   */
  async getHashRegions(): Promise<string[]> {
    if (!this.connector) {
      throw new Error('CoreScope not initialized — call init(baseUrl) first');
    }

    const isFresh = this.cachedHashRegions !== null && Date.now() - this.cachedAt < this.hashRegionsTtlMs;
    if (isFresh) {
      return this.cachedHashRegions!;
    }

    if (!this.inFlight) {
      this.inFlight = this.connector.getHashRegions()
        .then(regions => {
          this.cachedHashRegions = regions;
          this.cachedAt = Date.now();
          return regions;
        })
        .catch(err => {
          logger.error(`[corescope] failed to refresh hash regions: ${err instanceof Error ? err.stack : err}`);
          return this.cachedHashRegions ?? [];
        })
        .finally(() => {
          this.inFlight = null;
        });
    }

    return this.inFlight;
  }
}

const coreScope = new CoreScope();
export default coreScope;
