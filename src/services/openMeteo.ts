import { CITIES } from '@/data/cities'
import { overallAqi } from '@/lib/aqi'
import { serviceError } from '@/services/errors'
import type { AirDataset, CitySeries } from '@/data/dataset'
import type { ForecastPoint, PollutantKey, PunjabCity, Reading } from '@/types'

/**
 * Open-Meteo Air Quality API client.
 *
 * Free for non-commercial use and requires NO API key, so this module is the
 * only place that talks to the provider. It requests all ten Punjab division
 * HQ coordinates in a single call (the API accepts comma-separated
 * coordinates) and maps the response onto the app's existing dataset types.
 *
 * IMPORTANT — what this data is:
 * Open-Meteo serves CAMS (Copernicus Atmosphere Monitoring Service) gridded
 * MODEL output. It is a forecast/analysis product for a grid cell of tens of
 * kilometres, NOT a reading from a physical monitoring station. Every UI
 * surface that shows these values must label them as model data.
 *
 * Units: Open-Meteo returns PM and gases in µg/m³. The app stores gases in
 * ppb (NO2, O3, SO2) and ppm (CO), so we apply the US EPA standard 25 °C
 * molar conversions. US AQI is taken from the provider's own `us_aqi` field
 * when present; otherwise it is derived locally from the converted values.
 */

const ENDPOINT = 'https://air-quality-api.open-meteo.com/v1/air-quality'
const HOUR = 3_600_000
const HISTORY_HOURS = 720 // 30 days of hourly history kept for the trend charts
const FORECAST_HOURS = 48
const REQUEST_TIMEOUT_MS = 20_000

/** μg/m³ → ppb = μg × 24.45 / molecular weight (EPA standard, 25 °C). */
const UG_TO_PPB = {
  no2: 24.45 / 46.0055, // 0.5314
  o3: 24.45 / 47.9982, // 0.5094
  so2: 24.45 / 64.066, // 0.3817
} as const
/** μg/m³ → ppm = μg × 24.45 / (molecular weight × 1000). */
const UG_TO_PPM_CO = 24.45 / (28.010 * 1000) // 0.0008729

const HOURLY_VARIABLES = [
  'pm2_5',
  'pm10',
  'nitrogen_dioxide',
  'ozone',
  'sulphur_dioxide',
  'carbon_monoxide',
  'us_aqi',
  'european_aqi',
] as const

/**
 * Provider per-pollutant US AQI sub-indexes (EPA averaging applied: 24 h for PM, 8 h for CO/O3).
 * Used for the pollutant tiles / dominant pollutant so they agree with the headline `us_aqi`.
 * Requested as an optional extra: if the provider ever rejects them we retry without.
 */
const SUB_AQI_VARIABLES: Record<PollutantKey, string> = {
  pm25: 'us_aqi_pm2_5',
  pm10: 'us_aqi_pm10',
  no2: 'us_aqi_nitrogen_dioxide',
  o3: 'us_aqi_ozone',
  so2: 'us_aqi_sulphur_dioxide',
  co: 'us_aqi_carbon_monoxide',
}

interface HourlyPayload {
  time?: number[]
  pm2_5?: (number | null)[]
  pm10?: (number | null)[]
  nitrogen_dioxide?: (number | null)[]
  ozone?: (number | null)[]
  sulphur_dioxide?: (number | null)[]
  carbon_monoxide?: (number | null)[]
  us_aqi?: (number | null)[]
  european_aqi?: (number | null)[]
  [key: string]: unknown
}

export interface OpenMeteoLocation {
  latitude: number
  longitude: number
  utc_offset_seconds?: number
  hourly?: HourlyPayload
}

function num(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function round(value: number, digits: number): number {
  const f = 10 ** digits
  return Math.round(value * f) / f
}

/**
 * Converts one API hour into the app's `Reading` shape, or returns null when
 * every pollutant is missing (we never invent a zero reading).
 */
export function parseHour(
  t: number,
  row: {
    pm25: number | null
    pm10: number | null
    no2: number | null
    o3: number | null
    so2: number | null
    co: number | null
    usAqi: number | null
    euroAqi: number | null
    sub?: Partial<Record<PollutantKey, number | null>>
  },
): Reading | null {
  const { pm25, pm10, no2, o3, so2, co, usAqi, euroAqi } = row
  if (pm25 === null && pm10 === null && no2 === null && o3 === null && so2 === null && co === null) {
    return null
  }

  const partial = {
    pm25: round(pm25 ?? 0, 1),
    pm10: round(pm10 ?? 0, 1),
    no2: round((no2 ?? 0) * UG_TO_PPB.no2, 1),
    o3: round((o3 ?? 0) * UG_TO_PPB.o3, 1),
    so2: round((so2 ?? 0) * UG_TO_PPB.so2, 1),
    co: round((co ?? 0) * UG_TO_PPM_CO, 3),
  }

  const reading: Reading = {
    t,
    aqi: Math.round(usAqi ?? overallAqi(partial)),
    ...partial,
  }
  if (euroAqi !== null) reading.euroAqi = Math.round(euroAqi)
  if (row.sub) {
    const subAqi: Partial<Record<PollutantKey, number>> = {}
    for (const key of Object.keys(row.sub) as PollutantKey[]) {
      const v = row.sub[key]
      if (typeof v === 'number' && Number.isFinite(v)) subAqi[key] = Math.round(v)
    }
    if (Object.keys(subAqi).length > 0) reading.subAqi = subAqi
  }
  return reading
}

function seriesAt(hourly: HourlyPayload, key: string, i: number): number | null {
  const arr = hourly[key]
  return Array.isArray(arr) ? num(arr[i] as number | null | undefined) : null
}

function rowAt(hourly: HourlyPayload, i: number) {
  const sub: Partial<Record<PollutantKey, number | null>> = {}
  for (const key of Object.keys(SUB_AQI_VARIABLES) as PollutantKey[]) {
    sub[key] = seriesAt(hourly, SUB_AQI_VARIABLES[key], i)
  }
  return {
    pm25: seriesAt(hourly, 'pm2_5', i),
    pm10: seriesAt(hourly, 'pm10', i),
    no2: seriesAt(hourly, 'nitrogen_dioxide', i),
    o3: seriesAt(hourly, 'ozone', i),
    so2: seriesAt(hourly, 'sulphur_dioxide', i),
    co: seriesAt(hourly, 'carbon_monoxide', i),
    usAqi: seriesAt(hourly, 'us_aqi', i),
    euroAqi: seriesAt(hourly, 'european_aqi', i),
    sub,
  }
}

/**
 * Parses one location's hourly payload into a city series. Exported for unit
 * tests; `fetchAirDataset` calls it for each division.
 */
export function parseLocation(
  city: PunjabCity,
  payload: OpenMeteoLocation,
  anchor: number,
  historyHours = HISTORY_HOURS,
): CitySeries {
  const hourly = payload.hourly
  if (!hourly) {
    throw serviceError('no-data', `The air-quality API returned no hourly data for ${city.name}.`)
  }
  const times = hourly.time
  if (!Array.isArray(times) || times.length === 0) {
    throw serviceError('no-data', `The air-quality API returned no hourly data for ${city.name}.`)
  }

  const series: Reading[] = []
  for (let i = 0; i < times.length; i += 1) {
    const t = times[i] * 1000
    if (t > anchor) break // array is chronological; everything after is forecast
    const reading = parseHour(t, rowAt(hourly, i))
    if (reading) series.push(reading)
  }

  const forecast: ForecastPoint[] = []
  for (let i = 0; i < times.length; i += 1) {
    const t = times[i] * 1000
    if (t <= anchor) continue
    if (forecast.length >= FORECAST_HOURS) break
    const reading = parseHour(t, rowAt(hourly, i))
    if (!reading) continue
    // Indicative spread used for the chart band; grows with the horizon.
    const u = Math.min(0.28, 0.06 + 0.004 * (forecast.length + 1))
    forecast.push({ ...reading, u })
  }

  if (series.length < Math.min(historyHours, HISTORY_HOURS) / 4) {
    throw serviceError(
      'no-data',
      `The air-quality API returned too little history for ${city.name}.`,
    )
  }

  return {
    city,
    history: series.slice(-(historyHours + 1)),
    forecast,
  }
}

/** Builds the multi-location request URL for all tracked divisions. */
export function buildRequestUrl(withSubAqi = true, pastDays = 31): string {
  const lat = CITIES.map((c) => c.lat).join(',')
  const lng = CITIES.map((c) => c.lng).join(',')
  const params = new URLSearchParams({
    latitude: lat,
    longitude: lng,
    hourly: [...HOURLY_VARIABLES, ...(withSubAqi ? Object.values(SUB_AQI_VARIABLES) : [])].join(','),
    past_days: String(pastDays),
    forecast_days: '3',
    timeformat: 'unixtime',
    timezone: 'Asia/Karachi',
  })
  return `${ENDPOINT}?${params.toString()}`
}

export interface FetchDatasetOptions {
  /** Days of history to request (default 31, the app's chart window). */
  pastDays?: number
  /** Hours of hourly history to keep per division (default 720). */
  historyHours?: number
}

/**
 * Fetches a fresh dataset for every division. Throws a `ServiceError` on
 * network failure, timeout, rate limiting, or malformed responses so callers
 * can show a retry-able error state — mock data is never substituted.
 *
 * The assistant backend passes a smaller window (a couple of days) so one chat
 * request downloads far less data while still covering the last 24 hours.
 */
export async function fetchAirDataset(
  cycle: number,
  signal?: AbortSignal,
  options: FetchDatasetOptions = {},
): Promise<AirDataset> {
  const pastDays = options.pastDays ?? 31
  const historyHours = options.historyHours ?? HISTORY_HOURS

  const request = async (url: string): Promise<Response> => {
    try {
      return await fetch(url, {
        signal: signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { Accept: 'application/json' },
      })
    } catch (err) {
      if (signal?.aborted) throw err
      throw serviceError(
        'no-data',
        'Could not reach the Open-Meteo air-quality API. Check your connection and try again.',
      )
    }
  }

  let response = await request(buildRequestUrl(true, pastDays))
  // HTTP 400 = the provider rejected a parameter. The per-pollutant sub-indexes are optional,
  // so retry once with the core variables only rather than failing the whole app.
  if (response.status === 400) response = await request(buildRequestUrl(false, pastDays))

  if (response.status === 429) {
    throw serviceError(
      'rate-limit',
      'Open-Meteo is rate-limiting requests from this device. Please wait a minute and retry.',
    )
  }
  if (!response.ok) {
    throw serviceError(
      'no-data',
      `The Open-Meteo API responded with status ${response.status}. Please retry shortly.`,
    )
  }

  let json: unknown
  try {
    json = await response.json()
  } catch {
    throw serviceError('no-data', 'The Open-Meteo API returned a response that was not valid JSON.')
  }

  const payloads: OpenMeteoLocation[] = Array.isArray(json)
    ? (json as OpenMeteoLocation[])
    : [json as OpenMeteoLocation]

  if (payloads.length !== CITIES.length) {
    throw serviceError(
      'no-data',
      `Expected data for ${CITIES.length} divisions but received ${payloads.length}. Please retry.`,
    )
  }

  const anchor = Math.floor(Date.now() / HOUR) * HOUR
  const cities: Record<string, CitySeries> = {}
  // The API documents that multi-coordinate results follow the request order.
  for (let i = 0; i < CITIES.length; i += 1) {
    const city = CITIES[i]
    cities[city.id] = parseLocation(city, payloads[i], anchor, historyHours)
  }

  return {
    anchor,
    cycle,
    source: {
      kind: 'live-model',
      provider: 'Open-Meteo Air Quality API',
      model: 'CAMS global atmospheric composition model',
      fetchedAt: Date.now(),
    },
    cities,
  }
}
