import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildRequestUrl, fetchAirDataset, parseHour, parseLocation, type OpenMeteoLocation } from '../services/openMeteo'
import { CITIES } from '../data/cities'

const HOUR = 3_600_000
/** Hour-aligned anchor used by every fixture in this file. */
const ANCHOR = Date.UTC(2026, 9, 30, 6)

/**
 * Builds a 206-hour payload: 201 hours at/before the anchor (history) and
 * 5 hours after it (forecast). Some rows deliberately contain nulls.
 */
function makeFixture(): OpenMeteoLocation {
  const start = ANCHOR - 200 * HOUR
  const count = 206
  const time = Array.from({ length: count }, (_, i) => Math.floor((start + i * HOUR) / 1000))

  const pm2_5 = time.map((_, i) => 30 + i * 0.1)
  const pm10 = time.map((_, i) => 60 + i * 0.2)
  const nitrogen_dioxide = time.map(() => 92)
  const ozone = time.map(() => 40)
  const sulphur_dioxide = time.map(() => 10)
  const carbon_monoxide = time.map(() => 2825)
  const us_aqi = time.map(() => 80)
  const european_aqi = time.map(() => 60)

  // Row 198: every pollutant missing → must be dropped, not turned into zeros.
  for (const arr of [pm2_5, pm10, nitrogen_dioxide, ozone, sulphur_dioxide, carbon_monoxide, us_aqi, european_aqi]) {
    arr[198] = null as never
  }
  // Row 199: PM10 missing but other pollutants present → PM10 becomes 0.
  pm10[199] = null as never
  // Latest history hour: provider AQI + a realistic smog reading.
  pm2_5[200] = 146.7
  pm10[200] = 152.3
  nitrogen_dioxide[200] = 92
  ozone[200] = 15
  sulphur_dioxide[200] = 35.3
  carbon_monoxide[200] = 2825
  us_aqi[200] = 173
  european_aqi[200] = 120.5

  return {
    latitude: 31.5,
    longitude: 74.3,
    utc_offset_seconds: 18000,
    hourly: {
      time,
      pm2_5,
      pm10,
      nitrogen_dioxide,
      ozone,
      sulphur_dioxide,
      carbon_monoxide,
      us_aqi,
      european_aqi,
    },
  }
}

describe('Open-Meteo parser', () => {
  it('converts gas concentrations to ppb/ppm and keeps PM in µg/m³', () => {
    const series = parseLocation(CITIES[0], makeFixture(), ANCHOR)
    const latest = series.history[series.history.length - 1]

    // 92 µg/m³ NO2 × 24.45/46.0055 ≈ 48.9 ppb
    expect(latest.no2).toBeCloseTo(48.9, 1)
    // 2825 µg/m³ CO × 24.45/(28.01×1000) ≈ 2.466 ppm
    expect(latest.co).toBeCloseTo(2.466, 3)
    expect(latest.pm25).toBe(146.7)
  })

  it('prefers the provider US AQI and rounds the European AQI', () => {
    const series = parseLocation(CITIES[0], makeFixture(), ANCHOR)
    const latest = series.history[series.history.length - 1]
    expect(latest.aqi).toBe(173)
    expect(latest.euroAqi).toBe(121)
  })

  it('drops all-null hours and zero-fills only partially missing values', () => {
    const series = parseLocation(CITIES[0], makeFixture(), ANCHOR)

    // 201 hours up to the anchor, minus the one all-null hour.
    expect(series.history).toHaveLength(200)
    const partial = series.history.find((r) => r.t === ANCHOR - HOUR)
    expect(partial?.pm10).toBe(0)
    expect(partial?.pm25).toBeGreaterThan(0)
  })

  it('splits history from the 48-hour forecast at the anchor', () => {
    const series = parseLocation(CITIES[0], makeFixture(), ANCHOR)
    expect(series.history[series.history.length - 1].t).toBe(ANCHOR)
    expect(series.forecast.map((f) => f.t)).toEqual([
      ANCHOR + HOUR,
      ANCHOR + 2 * HOUR,
      ANCHOR + 3 * HOUR,
      ANCHOR + 4 * HOUR,
      ANCHOR + 5 * HOUR,
    ])
    // Indicative band widens with the horizon.
    expect(series.forecast[0].u).toBeCloseTo(0.064, 3)
    expect(series.forecast[4].u).toBeCloseTo(0.08, 3)
  })

  it('returns null for an hour where every pollutant is missing', () => {
    expect(
      parseHour(ANCHOR, {
        pm25: null,
        pm10: null,
        no2: null,
        o3: null,
        so2: null,
        co: null,
        usAqi: null,
        euroAqi: null,
      }),
    ).toBeNull()
  })

  it('rejects a location with no hourly series', () => {
    expect(() => parseLocation(CITIES[0], { latitude: 31.5, longitude: 74.3 }, ANCHOR)).toThrow(
      /no hourly data/i,
    )
  })

  it('builds one multi-coordinate request for all ten divisions', () => {
    const url = new URL(buildRequestUrl())
    expect(url.origin + url.pathname).toBe('https://air-quality-api.open-meteo.com/v1/air-quality')
    expect(url.searchParams.get('latitude')?.split(',')).toHaveLength(CITIES.length)
    expect(url.searchParams.get('latitude')?.split(',')).toHaveLength(10)
    expect(url.searchParams.get('longitude')?.split(',')).toHaveLength(10)
    expect(url.searchParams.get('hourly')).toContain('european_aqi')
    expect(url.searchParams.get('hourly')).toContain('us_aqi')
    expect(url.searchParams.get('past_days')).toBe('31')
    expect(new URL(buildRequestUrl(true, 2)).searchParams.get('past_days')).toBe('2')
    expect(new URL(buildRequestUrl(true, 2)).searchParams.get('forecast_days')).toBe('3')
    expect(url.searchParams.get('timezone')).toBe('Asia/Karachi')
    expect(url.searchParams.get('timeformat')).toBe('unixtime')
  })

  it('uses exactly the ten requested division coordinates', () => {
    const expected = [
      [31.5204, 74.3587],
      [33.5651, 73.0169],
      [32.5742, 74.0754],
      [32.1877, 74.1945],
      [31.4504, 73.135],
      [32.0836, 72.6711],
      [30.1575, 71.5249],
      [30.6682, 73.1114],
      [30.0561, 70.6348],
      [29.3956, 71.6836],
    ]
    expect(CITIES.map((c) => [c.lat, c.lng])).toEqual(expected)
  })
})

describe('provider per-pollutant US AQI', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is requested and parsed into Reading.subAqi', () => {
    expect(new URL(buildRequestUrl()).searchParams.get('hourly')).toContain('us_aqi_pm2_5')
    expect(new URL(buildRequestUrl(false)).searchParams.get('hourly')).not.toContain('us_aqi_pm2_5')

    const fx = makeFixture()
    const h = fx.hourly as Record<string, (number | null)[]>
    h.us_aqi_pm2_5 = h.time.map(() => 173)
    h.us_aqi_pm10 = h.time.map(() => 99)
    const latest = parseLocation(CITIES[0], fx, ANCHOR).history.at(-1)!
    expect(latest.subAqi).toEqual({ pm25: 173, pm10: 99 })
  })

  it('retries without the optional sub-indexes when the provider answers HTTP 400', async () => {
    const urls: string[] = []
    const body = CITIES.map(() => makeFixture())
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url)
      return urls.length === 1
        ? new Response('{}', { status: 400 })
        : new Response(JSON.stringify(body), { status: 200 })
    })
    const realNow = Date.now
    Date.now = () => ANCHOR + 1000
    try {
      const ds = await fetchAirDataset(0)
      expect(Object.keys(ds.cities)).toHaveLength(10)
    } finally {
      Date.now = realNow
    }
    expect(urls).toHaveLength(2)
    expect(urls[0]).toContain('us_aqi_pm2_5')
    expect(urls[1]).not.toContain('us_aqi_pm2_5')
  })
})
