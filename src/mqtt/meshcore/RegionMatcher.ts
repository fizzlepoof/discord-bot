import { transportCodeMatchesRegion } from '@michaelhart/meshcore-decoder';

/**
 * Resolves which configured region a transport-scoped packet belongs to by
 * replaying MeshCore's transport-code check (TransportKey::calcTransportCode:
 * HMAC-SHA256(region key, payloadType || payload), first 2 bytes LE) against
 * each candidate region name, same approach as CoreScope's matchScope()
 * (cmd/ingestor/main.go). Returns the first matching name, or undefined if
 * none of the configured regions match.
 */
export function matchRegion(
  regionNames: string[],
  payloadType: number,
  payloadRawHex: string,
  transportCode0: number,
): string | undefined {
  return regionNames.find(name => transportCodeMatchesRegion(name, payloadType, payloadRawHex, transportCode0));
}
