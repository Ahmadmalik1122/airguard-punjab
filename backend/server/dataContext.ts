import { CITIES } from '../../shared/data/cities'
import { fetchAirDataset } from '../../shared/services/openMeteo'
import {
  AQI_CATEGORIES,
  POLLUTANTS,
  categoryFor,
  dominantPollutant,
  pollutantSubAqi,
} from '../../shared/lib/aqi'
import type { AirDataset, CitySeries } from '../../shared/data/dataset'
import type { PunjabCity } from '../../shared/types'

/**
 * Builds the structured, server-side snapshot that is handed to Gemini.
 *
 * It is derived from the exact same live Open-Meteo/CAMS client the website
 * uses (`src/services/openMeteo.ts`), so the assistant can only describe values
 * that the application itself has retrieved. No values are invented here: when
 * the provider fails, the snapshot is marked unavailable and the prompt tells
 * the model to say so.
 */

const TIMEZONE = 'Asia/Karachi'

const timeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIMEZONE,
  dateStyle: 'medium',
  timeStyle: 'short',
})
const dateKeyFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
const dayLabelFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIMEZONE,
  weekday: 'short',
  month: 'short',
  day: 'numeric',
})

export interface PollutantValue {
  value: number
  unit: string
  /** Provider (or locally derived) US AQI sub-index for this pollutant. */
  subAqi: number
}

export interface DivisionCurrent {
  localTime: string
  aqi: number
  category: string
  categoryRange: string
  dominantPollutant: string
  dominantSubAqi: number
  pollutants: Record<string, PollutantValue>
  europeanAqi: number | null
}

export interface DivisionTrend {
  windowHours: number
  aqiAtWindowStart: number
  change: number
  direction: 'improving' | 'worsening' | 'stable'
  minAqi: number
  maxAqi: number
  averagePm25: number
}

export interface DivisionForecast {
  next24hPeak: { localTime: string; aqi: number; category: string } | null
  next24hRange: { minAqi: number; maxAqi: number } | null
  byDay: { date: string; minAqi: number; maxAqi: number; peakCategory: string }[]
  next12h: { localTime: string; aqi: number }[]
}

export interface DivisionContext {
  id: string
  name: string
  division: string
  coordinates: { lat: number; lng: number }
  dataAvailable: boolean
  dataNote?: string
  current?: DivisionCurrent
  last24h?: DivisionTrend
  forecast?: DivisionForecast
}

export interface AirQualityContext {
  dataAvailable: boolean
  dataError: string | null
  source: {
    kind: string
    provider: string
    model: string
    note: string
    fetchedAtLocal: string | null
    fetchedAtIso: string | null
    anchorLocal: string | null
    timezone: string
  }
  divisions: DivisionContext[]
  ranking: { name: string; aqi: number; category: string }[]
  categoryGuidance: { category: string; range: string; generalAdvice: string }[]
}

const MODEL_NOTE =
  'Open-Meteo serves CAMS gridded MODEL output for the grid cell nearest each division HQ. ' +
  'These are model estimates and forecasts, NOT ground-station measurements.'

function localTime(ms: number): string {
  return timeFormatter.format(new Date(ms))
}

function round(value: number, digits = 1): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function divisionContext(series: CitySeries | undefined, city: PunjabCity): DivisionContext {
  const base: DivisionContext = {
    id: city.id,
    name: city.name,
    division: city.division,
    coordinates: { lat: city.lat, lng: city.lng },
    dataAvailable: false,
  }

  if (!series || series.history.length === 0) {
    return { ...base, dataNote: 'No hourly air-quality data was returned for this division.' }
  }

  const history = series.history
  const latest = history[history.length - 1]
  const category = categoryFor(latest.aqi)
  const dominant = dominantPollutant(latest)

  const pollutants: Record<string, PollutantValue> = {}
  for (const pollutant of POLLUTANTS) {
    pollutants[pollutant.short] = {
      value: latest[pollutant.key],
      unit: pollutant.unit,
      subAqi: pollutantSubAqi(latest, pollutant.key),
    }
  }

  const windowHours = Math.min(24, history.length - 1)
  const prior = history[history.length - 1 - windowHours]
  const windowSlice = history.slice(-Math.max(1, windowHours))
  const aqiValues = windowSlice.map((r) => r.aqi)
  const change = latest.aqi - prior.aqi
  const direction: DivisionTrend['direction'] =
    change >= 5 ? 'worsening' : change <= -5 ? 'improving' : 'stable'

  const next24 = series.forecast.slice(0, 24)
  let forecast: DivisionForecast | null = null
  if (next24.length > 0) {
    const peak = next24.reduce((a, b) => (b.aqi > a.aqi ? b : a), next24[0])
    const byDay = new Map<string, { label: string; min: number; max: number }>()
    for (const point of series.forecast) {
      const key = dateKeyFormatter.format(new Date(point.t))
      const entry = byDay.get(key)
      if (entry) {
        entry.min = Math.min(entry.min, point.aqi)
        entry.max = Math.max(entry.max, point.aqi)
      } else {
        byDay.set(key, {
          label: dayLabelFormatter.format(new Date(point.t)),
          min: point.aqi,
          max: point.aqi,
        })
      }
    }

    forecast = {
      next24hPeak: {
        localTime: localTime(peak.t),
        aqi: peak.aqi,
        category: categoryFor(peak.aqi).label,
      },
      next24hRange: {
        minAqi: Math.min(...next24.map((p) => p.aqi)),
        maxAqi: Math.max(...next24.map((p) => p.aqi)),
      },
      byDay: Array.from(byDay.values()).map((day) => ({
        date: day.label,
        minAqi: day.min,
        maxAqi: day.max,
        peakCategory: categoryFor(day.max).label,
      })),
      next12h: series.forecast.slice(0, 12).map((point) => ({
        localTime: localTime(point.t),
        aqi: point.aqi,
      })),
    }
  }

  return {
    ...base,
    dataAvailable: true,
    current: {
      localTime: localTime(latest.t),
      aqi: latest.aqi,
      category: category.label,
      categoryRange: category.range,
      dominantPollutant: dominant.short,
      dominantSubAqi: dominant.subAqi,
      pollutants,
      europeanAqi: latest.euroAqi ?? null,
    },
    last24h: {
      windowHours,
      aqiAtWindowStart: prior.aqi,
      change,
      direction,
      minAqi: Math.min(...aqiValues),
      maxAqi: Math.max(...aqiValues),
      averagePm25: round(windowSlice.reduce((sum, r) => sum + r.pm25, 0) / windowSlice.length),
    },
    forecast: forecast ?? undefined,
  }
}

export function buildAirQualityContext(dataset: AirDataset): AirQualityContext {
  const divisions = CITIES.map((city) => divisionContext(dataset.cities[city.id], city))
  const ranking = divisions
    .filter((d): d is DivisionContext & { current: DivisionCurrent } => d.dataAvailable && !!d.current)
    .map((d) => ({ name: d.name, aqi: d.current.aqi, category: d.current.category }))
    .sort((a, b) => b.aqi - a.aqi)

  return {
    dataAvailable: true,
    dataError: null,
    source: {
      kind: dataset.source.kind,
      provider: dataset.source.provider,
      model: dataset.source.model,
      note: MODEL_NOTE,
      fetchedAtLocal: localTime(dataset.source.fetchedAt),
      fetchedAtIso: new Date(dataset.source.fetchedAt).toISOString(),
      anchorLocal: localTime(dataset.anchor),
      timezone: TIMEZONE,
    },
    divisions,
    ranking,
    categoryGuidance: AQI_CATEGORIES.map((category) => ({
      category: category.label,
      range: category.range,
      generalAdvice: category.advice,
    })),
  }
}

/** Honest snapshot used when the live provider cannot be reached. */
export function unavailableAirQualityContext(reason: string): AirQualityContext {
  return {
    dataAvailable: false,
    dataError: reason,
    source: {
      kind: 'live-model',
      provider: 'Open-Meteo Air Quality API',
      model: 'CAMS global atmospheric composition model',
      note: MODEL_NOTE,
      fetchedAtLocal: null,
      fetchedAtIso: null,
      anchorLocal: null,
      timezone: TIMEZONE,
    },
    divisions: CITIES.map((city) => ({
      id: city.id,
      name: city.name,
      division: city.division,
      coordinates: { lat: city.lat, lng: city.lng },
      dataAvailable: false,
      dataNote: 'No live air-quality data is available for this request.',
    })),
    ranking: [],
    categoryGuidance: AQI_CATEGORIES.map((category) => ({
      category: category.label,
      range: category.range,
      generalAdvice: category.advice,
    })),
  }
}

export type DataContextLoader = () => Promise<AirQualityContext>

/**
 * Cached loader shared by assistant requests. A single in-flight Open-Meteo
 * fetch is reused by concurrent chats, and successful snapshots are cached for
 * a few minutes so a conversation does not re-download the dataset per message.
 *
 * The assistant only needs a short window, so it requests two days of hourly
 * history instead of the dashboard's 31 days — far less data to download.
 * If a refresh fails, a recent successful snapshot (up to `staleMs`) is reused
 * and keeps its original timestamp; after that the caller gets an explicit
 * unavailable context rather than stale or invented values.
 */
export function createDataContextLoader(options: {
  ttlMs: number
  staleMs?: number
  now?: () => number
  fetchDataset?: () => Promise<AirDataset>
}): DataContextLoader {
  const now = options.now ?? Date.now
  const staleMs = options.staleMs ?? 30 * 60_000
  const fetchDataset =
    options.fetchDataset ?? (() => fetchAirDataset(0, undefined, { pastDays: 2, historyHours: 48 }))
  let cache: { at: number; value: AirQualityContext } | null = null
  let inflight: Promise<AirQualityContext> | null = null

  return async function load(): Promise<AirQualityContext> {
    if (cache && now() - cache.at < options.ttlMs) return cache.value
    if (!inflight) {
      inflight = fetchDataset()
        .then((dataset) => {
          const value = buildAirQualityContext(dataset)
          cache = { at: now(), value }
          return value
        })
        .catch((error: unknown) => {
          if (cache && now() - cache.at < staleMs) return cache.value
          throw error
        })
        .finally(() => {
          inflight = null
        })
    }
    return inflight
  }
}
