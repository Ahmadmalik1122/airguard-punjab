import type { PunjabCity, Reading, ForecastPoint } from '../types'

/**
 * Shared in-memory dataset shape served by the service layer. During the
 * live integration it is produced by `src/services/openMeteo.ts`, which maps
 * Open-Meteo (CAMS) responses onto these types.
 */

export interface CitySeries {
  city: PunjabCity
  /** Hourly history, oldest → newest, ending at the current hour. */
  history: Reading[]
  /** Hourly forecast for the next 48 hours. */
  forecast: ForecastPoint[]
}

/** Data provenance for everything the service layer returns. */
export interface DatasetSource {
  /** Always 'live-model': AirGuard never fabricates or silently mocks data. */
  kind: 'live-model'
  provider: string
  /** Name of the atmospheric model behind the values. */
  model: string
  /** Epoch ms when the snapshot was downloaded. */
  fetchedAt: number
}

export interface AirDataset {
  /** Anchor epoch (start of the current hour) for this dataset. */
  anchor: number
  /** Number of times the refresh control has invalidated the cache. */
  cycle: number
  source: DatasetSource
  cities: Record<string, CitySeries>
}
