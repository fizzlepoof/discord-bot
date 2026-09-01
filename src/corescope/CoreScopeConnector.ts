/**
 * Interface for talking to a CoreScope instance. Kept separate from the HTTP
 * implementation so other transports (or a test double) can stand in for it.
 */
export interface CoreScopeConnector {
  /**
   * Fetches the configured MeshCore transport-scope region names (e.g. "#eu")
   * from GET /api/config/hash-regions.
   */
  getHashRegions(): Promise<string[]>;
}
