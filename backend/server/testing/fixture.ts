import { CITIES } from '../../../shared/data/cities'
import type { AirDataset, CitySeries } from '../../../shared/data/dataset'
import type { ForecastPoint, Reading } from '../../../shared/types'

const HOUR = 3_600_000

/** Deterministic live-shaped dataset used by server tests (no network). */
export const TEST_NOW = Date.UTC(2026, 9, 31, 6)

function reading(t: number, aqi: number, subAqi?: Reading['subAqi']): Reading {
  return {
    t,
    aqi,
    pm25: Math.round((aqi / 3) * 10) / 10,
    pm10: Math.round((aqi / 1.5) * 10) / 10,
    no2: 20,
    o3: 30,
    so2: 4,
    co: 0.4,
    euroAqi: Math.round(aqi / 2),
    ...(subAqi ? { subAqi } : {}),
  }
}

export function makeDataset(now = TEST_NOW): AirDataset {
  const cities: Record<string, CitySeries> = {}

  CITIES.forEach((city, index) => {
    const history: Reading[] = []
    for (let hoursAgo = 47; hoursAgo >= 0; hoursAgo -= 1) {
      const aqi = 70 + index * 10 + (47 - hoursAgo)
      history.push(
        reading(now - hoursAgo * HOUR, aqi, {
          pm25: aqi,
          pm10: Math.round(aqi * 0.6),
          no2: 25,
          o3: 30,
          so2: 5,
          co: 10,
        }),
      )
    }

    const forecast: ForecastPoint[] = Array.from({ length: 48 }, (_, hour) => ({
      t: now + (hour + 1) * HOUR,
      u: 0.1,
      aqi: 110 + index * 5 + hour,
      pm25: 40 + hour,
      pm10: 60 + hour,
      no2: 20,
      o3: 30,
      so2: 4,
      co: 0.4,
      subAqi: { pm25: 110 + hour },
    }))

    cities[city.id] = { city, history, forecast }
  })

  return {
    anchor: now,
    cycle: 0,
    source: {
      kind: 'live-model',
      provider: 'Open-Meteo Air Quality API',
      model: 'CAMS global atmospheric composition model',
      fetchedAt: now + 5 * 60_000,
    },
    cities,
  }
}
