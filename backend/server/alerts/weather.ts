import { CITIES } from '../../../shared/data/cities'

/**
 * Open-Meteo weather forecast client for the daily digest.
 *
 * The digest already reports CAMS air quality; this module adds the weather
 * context the daily email promises (temperature, humidity, wind, rain). Like
 * the air-quality data it is a gridded MODEL product, not a station reading.
 *
 * Design rules:
 * - One request for all ten division HQ coordinates (the API accepts
 *   comma-separated coordinates and answers in request order).
 * - Never throw into the digest: if the weather API is down the digest is
 *   still sent, just without weather lines.
 * - Cache successful responses briefly so a retried cron run in the same
 *   window does not hammer a free, keyless API.
 */

export interface WeatherSnapshot {
  temperatureC: number | null
  humidityPct: number | null
  windKph: number | null
  precipitationMm: number | null
  /** Epoch ms of the hourly slot these values describe. */
  at: number
  source: string
}

const ENDPOINT = 'https://api.open-meteo.com/v1/forecast'
const REQUEST_TIMEOUT_MS = 15_000
const CACHE_TTL_MS = 30 * 60_000
const SOURCE = 'Open-Meteo forecast model'

const HOURLY_VARIABLES = [
  'temperature_2m',
  'relative_humidity_2m',
  'wind_speed_10m',
  'precipitation',
] as const

interface HourlyWeatherPayload {
  time?: number[]
  temperature_2m?: (number | null)[]
  relative_humidity_2m?: (number | null)[]
  wind_speed_10m?: (number | null)[]
  precipitation?: (number | null)[]
}

interface WeatherLocationPayload {
  hourly?: HourlyWeatherPayload
}

/** Builds the multi-location weather request URL for all ten divisions. */
export function buildWeatherUrl(): string {
  const params = new URLSearchParams({
    latitude: CITIES.map((c) => c.lat).join(','),
    longitude: CITIES.map((c) => c.lng).join(','),
    hourly: HOURLY_VARIABLES.join(','),
    forecast_days: '2',
    timeformat: 'unixtime',
    timezone: 'UTC',
    wind_speed_unit: 'kmh',
  })
  return `${ENDPOINT}?${params.toString()}`
}

function num(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function seriesAt(series: (number | null)[] | undefined, index: number): number | null {
  return Array.isArray(series) ? num(series[index]) : null
}

/**
 * Maps one API response (array of locations, in `CITIES` order) onto a
 * per-division snapshot. Divisions without usable values are omitted rather
 * than reported as zeros. Exported for unit tests.
 */
export function parseWeatherPayloads(
  payloads: unknown[],
  at: number,
): Map<string, WeatherSnapshot> {
  const out = new Map<string, WeatherSnapshot>()

  CITIES.forEach((city, cityIndex) => {
    const hourly = (payloads[cityIndex] as WeatherLocationPayload | undefined)?.hourly
    const times = hourly?.time
    if (!hourly || !Array.isArray(times) || times.length === 0) return

    // Latest hourly slot at or before `at`; fall back to the first slot when
    // the response starts later than the requested instant.
    let index = -1
    for (let i = 0; i < times.length; i += 1) {
      const t = times[i] * 1000
      if (!Number.isFinite(t)) continue
      if (t > at) break
      index = i
    }
    if (index < 0) index = 0

    const slot = times[index] * 1000
    const snapshot: WeatherSnapshot = {
      temperatureC: seriesAt(hourly.temperature_2m, index),
      humidityPct: seriesAt(hourly.relative_humidity_2m, index),
      windKph: seriesAt(hourly.wind_speed_10m, index),
      precipitationMm: seriesAt(hourly.precipitation, index),
      at: Number.isFinite(slot) ? slot : at,
      source: SOURCE,
    }

    const hasAny =
      snapshot.temperatureC !== null ||
      snapshot.humidityPct !== null ||
      snapshot.windKph !== null ||
      snapshot.precipitationMm !== null
    if (hasAny) out.set(city.id, snapshot)
  })

  return out
}

export interface WeatherLoaderOptions {
  fetchImpl?: typeof fetch
  now?: () => number
  ttlMs?: number
  log?: (message: string) => void
}

/**
 * Returns a loader that resolves to the latest weather snapshot per division.
 * It resolves to an empty map on any failure; the digest then simply omits
 * weather lines instead of failing.
 */
export function createWeatherLoader(options: WeatherLoaderOptions = {}): () => Promise<Map<string, WeatherSnapshot>> {
  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? Date.now
  const ttlMs = options.ttlMs ?? CACHE_TTL_MS
  const log = options.log ?? ((message: string) => console.error(message))

  let cached: { at: number; data: Map<string, WeatherSnapshot> } | null = null

  return async () => {
    const at = now()
    if (cached && at - cached.at >= 0 && at - cached.at < ttlMs) return cached.data

    try {
      const response = await fetchImpl(buildWeatherUrl(), {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!response.ok) {
        throw new Error(`weather API responded with status ${response.status}`)
      }
      const json: unknown = await response.json()
      const payloads = Array.isArray(json) ? json : [json]
      const data = parseWeatherPayloads(payloads, at)
      if (data.size === 0) {
        throw new Error('weather API returned no usable hourly values')
      }
      cached = { at, data }
      return data
    } catch (error) {
      log(
        `[alerts] daily digest: weather unavailable (${error instanceof Error ? error.message : 'unknown'})`,
      )
      return new Map<string, WeatherSnapshot>()
    }
  }
}
