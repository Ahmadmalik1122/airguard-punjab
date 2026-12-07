/** Core domain types for AirGuard Punjab. */

export type PollutantKey = 'pm25' | 'pm10' | 'no2' | 'o3' | 'so2' | 'co'

export type CategoryKey =
  | 'good'
  | 'moderate'
  | 'usg'
  | 'unhealthy'
  | 'vunhealthy'
  | 'hazardous'

export type TimeRange = '24h' | '7d' | '14d' | '30d'

/** One hourly observation. Concentrations use µg/m³ for PM and ppb/ppm for gases. */
export interface Reading {
  /** Epoch milliseconds, start of the hour. */
  t: number
  aqi: number
  pm25: number
  pm10: number
  no2: number
  o3: number
  so2: number
  co: number
  /** European AQI as provided by the API (optional; shown when available). */
  euroAqi?: number
  /** Provider US AQI sub-index per pollutant (EPA averaging rules applied by the provider). */
  subAqi?: Partial<Record<PollutantKey, number>>
}

/** One hourly forecast point. `u` is a 0..1 relative uncertainty used to build the band. */
export interface ForecastPoint {
  t: number
  u: number
  aqi: number
  pm25: number
  pm10: number
  no2: number
  o3: number
  so2: number
  co: number
  /** European AQI as provided by the API (optional; shown when available). */
  euroAqi?: number
  subAqi?: Partial<Record<PollutantKey, number>>
}

export interface AqiCategoryMeta {
  key: CategoryKey
  label: string
  short: string
  color: string
  /** Inclusive upper bound on the US AQI scale (last is +Infinity). */
  max: number
  range: string
  advice: string
}

export interface PollutantMeta {
  key: PollutantKey
  label: string
  /** Graph/diagram label. */
  short: string
  unit: string
  description: string
}

/** A Punjab division tracked by the app; coordinates mark the division HQ city. */
export interface PunjabCity {
  id: string
  name: string
  division: string
  lat: number
  lng: number
  /** Approximate HQ-city population, rounded (source: 2023 Pakistan census). */
  population: string
}

/** Snapshot for one city used by rankings, map, and summary views. */
export interface CityCurrent {
  city: PunjabCity
  latest: Reading
  /** Reading ~24h ago, used for the trend arrow. */
  prev24: Reading
  /** Highest forecast AQI within the next 24 hours. */
  forecastPeak: { t: number; aqi: number }
  updatedAt: number
}

export type AlertSeverity = 'watch' | 'warning' | 'critical'

export interface AppAlert {
  id: string
  cityId: string
  cityName: string
  severity: AlertSeverity
  pollutant: PollutantKey | 'aqi'
  pollutantLabel: string
  title: string
  message: string
  /** Epoch ms. */
  t: number
  origin: 'threshold' | 'forecast' | 'system'
}

export interface Thresholds {
  aqi: number
  pm25: number
  pm10: number
  scope: 'all' | string
}

export interface NotificationPrefs {
  minSeverity: AlertSeverity
  dailyDigest: boolean
  thresholdPush: boolean
  quietHours: boolean
}

export type ViewOptions = Record<string, never>
