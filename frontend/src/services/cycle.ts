/**
 * Cache-invalidation counter for the live data service.
 *
 * The service layer caches the Open-Meteo snapshot in memory. The header
 * "Refresh" control advances this counter, which invalidates the cache and
 * triggers a fresh API request on the next data read. Snapshots also expire
 * on their own after a short TTL.
 */

let cycle = 0

export function getCycle(): number {
  return cycle
}

export function advanceCycle(): void {
  cycle += 1
}
