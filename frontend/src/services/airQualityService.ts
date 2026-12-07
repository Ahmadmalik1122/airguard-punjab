import { CITIES, DEFAULT_CITY_ID, getCity } from '@shared/data/cities'
import { getCycle } from '@/services/cycle'
import { fetchAirDataset } from '@shared/services/openMeteo'
import { serviceError } from '@shared/services/errors'
import { buildActiveAlerts, buildHistoryAlerts } from '@/data/alerts'
import { dominantPollutant, categoryFor, POLLUTANTS, pollutantSubAqi } from '@shared/lib/aqi'
import type { AirDataset, DatasetSource } from '@shared/data/dataset'
import type {
  AppAlert,
  CategoryKey,
  CityCurrent,
  PollutantKey,
  PunjabCity,
  Reading,
  TimeRange,
} from '@shared/types'

/**
 * Data service layer.
 *
 * Presentation components only ever talk to this module. It fetches real
 * air-quality model data from the Open-Meteo Air Quality API (CAMS), caches
 * the snapshot in memory, and maps everything onto the app's existing shapes.
 *
 * There is NO mock fallback: when the API fails, the error propagates so the
 * UI shows an honest error state with a retry control. Refreshing the app
 * (header refresh button) invalidates the snapshot cache via the cycle
 * counter; entries also expire after CACHE_TTL_MS.
 */

export type { AirDataset }
export { serviceError }
export type { ServiceError, ServiceErrorCode } from '@shared/services/errors'

const CACHE_TTL_MS = 20 * 60_000
const HOUR = 3_600_000

let cache: AirDataset | null = null
let inflight: Promise<AirDataset> | null = null

/** Last successfully fetched dataset, if any (used by the alert badge). */
export function peekDataset(): AirDataset | null {
  return cache
}

function isFresh(ds: AirDataset): boolean {
  return ds.cycle === getCycle() && Date.now() - ds.source.fetchedAt < CACHE_TTL_MS
}

/**
 * Returns the cached dataset when fresh, otherwise fetches a new snapshot.
 * Concurrent callers share a single in-flight request. A caller's abort only
 * stops that caller from waiting — the shared request keeps running so the
 * cache is still populated (and so React StrictMode double-mounts work).
 */
async function ensureAirDataset(signal?: AbortSignal): Promise<AirDataset> {
  if (cache && isFresh(cache)) return cache
  if (!inflight) {
    inflight = fetchAirDataset(getCycle())
      .then((ds) => {
        cache = ds
        // Let non-React consumers (e.g. the sidebar alert badge) recompute.
        if (typeof window !== 'undefined') window.dispatchEvent(new Event('ag:dataset'))
        return ds
      })
      .finally(() => {
        inflight = null
      })
  }

  const request = inflight
  if (!signal) return request
  if (signal.aborted) return Promise.reject(signal.reason ?? new Error('Request aborted'))
  return new Promise<AirDataset>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error('Request aborted'))
    signal.addEventListener('abort', onAbort, { once: true })
    request.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

function requireCity(id: string | undefined): PunjabCity {
  const city = id ? getCity(id) : undefined
  if (!city) {
    throw serviceError('unknown-city', `We couldn't find air-quality data for this division.`)
  }
  return city
}

function cityCurrent(ds: AirDataset, city: PunjabCity): CityCurrent {
  const series = ds.cities[city.id]
  const latest = series.history[series.history.length - 1]
  const prev24 = series.history[Math.max(0, series.history.length - 25)]
  const next24 = series.forecast.slice(0, 24)
  const peak =
    next24.length > 0
      ? next24.reduce((a, b) => (b.aqi > a.aqi ? b : a), next24[0])
      : { t: latest.t + HOUR, aqi: latest.aqi }
  return { city, latest, prev24, forecastPeak: peak, updatedAt: ds.source.fetchedAt }
}

export interface TrendPoint {
  t: number
  aqi: number
  pm25: number
  pm10: number
}

export interface DashboardData {
  cityId: string
  latest: Reading
  prev24: Reading
  dominant: ReturnType<typeof dominantPollutant>
  trend: TrendPoint[]
  trendRange: TimeRange
  /** Last 25 hourly values for EVERY pollutant (tile sparklines). */
  spark24: Record<string, number[]>
  forecast24: { t: number; aqi: number; pm25: number; lower: number; upper: number }[]
  ranking: CityCurrent[]
  alerts: AppAlert[]
  updatedAt: number
  source: DatasetSource
  cities: { id: string; name: string; division: string }[]
}

const RANGE_HOURS: Record<TimeRange, number> = {
  '24h': 24,
  '7d': 168,
  '14d': 336,
  '30d': 720,
}

export async function getDashboard(
  cityId: string | undefined,
  range: TimeRange,
  signal?: AbortSignal,
): Promise<DashboardData> {
  const city = requireCity(cityId ?? DEFAULT_CITY_ID)
  const ds = await ensureAirDataset(signal)
  const series = ds.cities[city.id]
  const latest = series.history[series.history.length - 1]
  const hours = RANGE_HOURS[range]
  const hist = series.history.slice(-hours - 1)

  const forecast24 = series.forecast.slice(0, 24).map((f) => ({
    t: f.t,
    aqi: f.aqi,
    pm25: f.pm25,
    lower: Math.max(0, Math.round(f.aqi * (1 - f.u))),
    upper: Math.min(500, Math.round(f.aqi * (1 + f.u))),
  }))

  const ranking = CITIES.map((c) => cityCurrent(ds, c)).sort((a, b) => b.latest.aqi - a.latest.aqi)

  const spark24: Record<string, number[]> = {}
  for (const p of POLLUTANTS) spark24[p.key] = series.history.slice(-25).map((r) => r[p.key])

  return {
    cityId: city.id,
    latest,
    prev24: series.history[Math.max(0, series.history.length - 1 - 24)],
    dominant: dominantPollutant(latest),
    trend: hist.map((r) => ({ t: r.t, aqi: r.aqi, pm25: r.pm25, pm10: r.pm10 })),
    trendRange: range,
    spark24,
    forecast24,
    ranking,
    alerts: buildActiveAlerts(ds).slice(0, 3),
    updatedAt: ds.source.fetchedAt,
    source: ds.source,
    cities: CITIES.map((c) => ({ id: c.id, name: c.name, division: c.division })),
  }
}

export interface ForecastBundle {
  cityId: string
  pollutant: string
  unit: string
  history: { t: number; value: number; aqi: number }[]
  forecast: { t: number; value: number; aqi: number; lower: number; upper: number }[]
  historyHours: number
  updatedAt: number
  source: DatasetSource
  /** Latest European AQI for the city, when the provider supplies it. */
  currentEuroAqi?: number
}

export async function getForecastBundle(
  cityId: string | undefined,
  pollutant: string,
  historyHours: number,
  signal?: AbortSignal,
): Promise<ForecastBundle> {
  const city = requireCity(cityId ?? DEFAULT_CITY_ID)
  const ds = await ensureAirDataset(signal)
  const series = ds.cities[city.id]

  const key = (POLLUTANTS.some((p) => p.key === pollutant) ? pollutant : 'aqi') as
    | 'aqi'
    | 'pm25'
    | 'pm10'
    | 'no2'
    | 'o3'
    | 'so2'
    | 'co'
  const unit = key === 'aqi' ? 'US AQI' : POLLUTANTS.find((p) => p.key === key)?.unit ?? ''

  const history = series.history.slice(-historyHours).map((r) => ({
    t: r.t,
    value: r[key],
    aqi: r.aqi,
  }))
  const forecast = series.forecast.map((f) => ({
    t: f.t,
    value: f[key],
    aqi: f.aqi,
    lower: Math.max(0, Math.round(f[key] * (1 - f.u) * 10) / 10),
    upper: Math.round(f[key] * (1 + f.u) * 10) / 10,
  }))

  return {
    cityId: city.id,
    pollutant: key,
    unit,
    history,
    forecast,
    historyHours,
    updatedAt: ds.source.fetchedAt,
    source: ds.source,
    currentEuroAqi: series.history[series.history.length - 1]?.euroAqi,
  }
}

export interface CityExplorerData {
  cities: CityCurrent[]
  /** Hours in each AQI category over the trailing 7 days, for the distribution chart. */
  distribution: { cityId: string; cityName: string; good: number; moderate: number; usg: number; unhealthy: number; vunhealthy: number; hazardous: number }[]
  updatedAt: number
  source: DatasetSource
}

export async function getCitiesExplorer(signal?: AbortSignal): Promise<CityExplorerData> {
  const ds = await ensureAirDataset(signal)
  const cities = CITIES.map((c) => cityCurrent(ds, c)).sort((a, b) => b.latest.aqi - a.latest.aqi)

  const distribution = CITIES.map((c) => {
    const week = ds.cities[c.id].history.slice(-168)
    const buckets = { good: 0, moderate: 0, usg: 0, unhealthy: 0, vunhealthy: 0, hazardous: 0 }
    for (const r of week) {
      const key: CategoryKey = categoryFor(r.aqi).key
      if (key === 'usg') buckets.usg += 1
      else if (key === 'good') buckets.good += 1
      else if (key === 'moderate') buckets.moderate += 1
      else if (key === 'unhealthy') buckets.unhealthy += 1
      else if (key === 'vunhealthy') buckets.vunhealthy += 1
      else buckets.hazardous += 1
    }
    return { cityId: c.id, cityName: c.name, ...buckets }
  })

  return { cities, distribution, updatedAt: ds.source.fetchedAt, source: ds.source }
}

export interface CityDetailData {
  city: PunjabCity
  latest: Reading
  prev24: Reading
  dominant: ReturnType<typeof dominantPollutant>
  trend30d: TrendPoint[]
  trend72h: TrendPoint[]
  forecast48: { t: number; aqi: number; pm25: number; lower: number; upper: number }[]
  pollutantAqis: { key: string; label: string; short: string; unit: string; value: number; subAqi: number }[]
  alerts: AppAlert[]
  historyAlerts: AppAlert[]
  updatedAt: number
  source: DatasetSource
  spark24: Record<string, number[]>
}

export async function getCityDetail(
  cityId: string | undefined,
  signal?: AbortSignal,
): Promise<CityDetailData> {
  const city = requireCity(cityId)
  const ds = await ensureAirDataset(signal)
  const series = ds.cities[city.id]
  const hist = series.history
  const latest = hist[hist.length - 1]

  const pollutantAqis = POLLUTANTS.map((p) => ({
    key: p.key as string,
    label: p.label,
    short: p.short,
    unit: p.unit,
    value: latest[p.key],
    subAqi: pollutantSubAqi(latest, p.key as PollutantKey),
  }))

  const alerts = buildActiveAlerts(ds).filter((a) => a.cityId === city.id)
  const historyAlerts = buildHistoryAlerts(ds).filter((a) => a.cityId === city.id)

  const spark24: Record<string, number[]> = {}
  for (const p of POLLUTANTS) {
    spark24[p.key] = hist.slice(-25).map((r) => r[p.key])
  }
  spark24.aqi = hist.slice(-25).map((r) => r.aqi)

  return {
    city,
    latest,
    prev24: hist[hist.length - 25],
    dominant: dominantPollutant(latest),
    trend30d: hist.map((r) => ({ t: r.t, aqi: r.aqi, pm25: r.pm25, pm10: r.pm10 })),
    trend72h: hist.slice(-73).map((r) => ({ t: r.t, aqi: r.aqi, pm25: r.pm25, pm10: r.pm10 })),
    forecast48: series.forecast.map((f) => ({
      t: f.t,
      aqi: f.aqi,
      pm25: f.pm25,
      lower: Math.max(0, Math.round(f.aqi * (1 - f.u))),
      upper: Math.min(500, Math.round(f.aqi * (1 + f.u))),
    })),
    pollutantAqis,
    alerts,
    historyAlerts,
    updatedAt: ds.source.fetchedAt,
    source: ds.source,
    spark24,
  }
}

export async function getHealthGuidance(
  cityId: string | undefined,
  signal?: AbortSignal,
): Promise<{ cityId: string }> {
  const city = requireCity(cityId ?? DEFAULT_CITY_ID)
  await ensureAirDataset(signal)
  return { cityId: city.id }
}
