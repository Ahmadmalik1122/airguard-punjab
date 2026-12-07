import { fetchAirDataset } from '../../shared/services/openMeteo'
import type { AirDataset } from '../../shared/data/dataset'

/**
 * Process-wide Open-Meteo/CAMS snapshot cache.
 *
 * The dashboard, the AI assistant and the alert monitor all need the same
 * hourly model snapshot. Before this module each of them downloaded the full
 * dataset independently. Now one in-flight request is shared and successful
 * snapshots are reused for a short TTL, which removes redundant upstream
 * traffic without serving the data as "live" beyond its own timestamp.
 *
 * Every consumer keeps its own freshness rules: the monitor still rejects
 * readings older than `ALERT_DATA_STALE_MS`, and the UI shows the snapshot's
 * fetchedAt timestamp.
 */

export type DatasetLoader = () => Promise<AirDataset>

const DEFAULT_TTL_MS = 5 * 60_000
const DEFAULT_GRACE_MS = 10 * 60_000

let cached: { at: number; dataset: AirDataset } | null = null
let inflight: Promise<AirDataset> | null = null

export function createSharedDatasetLoader(options: {
  ttlMs?: number
  /** Reuse a recent snapshot if a refresh fails (never invents data). */
  graceMs?: number
  now?: () => number
  fetchDataset?: () => Promise<AirDataset>
} = {}): DatasetLoader {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS
  const now = options.now ?? Date.now
  const fetchDataset =
    options.fetchDataset ?? (() => fetchAirDataset(0, undefined, { pastDays: 2, historyHours: 48 }))

  return async function load(): Promise<AirDataset> {
    if (cached && now() - cached.at < ttlMs) return cached.dataset
    if (!inflight) {
      inflight = fetchDataset()
        .then((dataset) => {
          cached = { at: now(), dataset }
          return dataset
        })
        .catch((error: unknown) => {
          if (cached && now() - cached.at < graceMs) return cached.dataset
          throw error
        })
        .finally(() => {
          inflight = null
        })
    }
    return inflight
  }
}

/** Shared singleton used by the app, assistant and monitor. */
export const loadSharedDataset: DatasetLoader = createSharedDatasetLoader()
