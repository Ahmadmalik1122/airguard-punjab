import { describe, expect, it, vi } from 'vitest'
import { CITIES } from '../../../shared/data/cities'
import { buildWeatherUrl, createWeatherLoader, parseWeatherPayloads } from './weather'

/** 06:00 PKT on 2026-11-17. */
const AT = Date.UTC(2026, 10, 17, 1)
const HOUR_S = 3_600

function location(
  times: number[],
  temperature: (number | null)[],
  humidity: (number | null)[] = times.map(() => 60),
  wind: (number | null)[] = times.map(() => 10),
  rain: (number | null)[] = times.map(() => 0),
) {
  return {
    hourly: {
      time: times,
      temperature_2m: temperature,
      relative_humidity_2m: humidity,
      wind_speed_10m: wind,
      precipitation: rain,
    },
  }
}

/** One payload per tracked division, in request order. */
function payloadsFor(build: (cityIndex: number) => unknown): unknown[] {
  return CITIES.map((_, index) => build(index))
}

describe('daily digest weather', () => {
  it('builds one multi-location request for all ten divisions', () => {
    const url = buildWeatherUrl()
    expect(url.startsWith('https://api.open-meteo.com/v1/forecast?')).toBe(true)
    expect(url).toContain('temperature_2m')
    expect(url).toContain('relative_humidity_2m')
    expect(url).toContain('wind_speed_10m')
    expect(url).toContain('precipitation')
    expect(url).toContain('timezone=UTC')
    const latitude = new URL(url).searchParams.get('latitude')?.split(',') ?? []
    expect(latitude).toHaveLength(CITIES.length)
  })

  it('reads the latest hourly slot at or before the requested instant', () => {
    const times = [AT / 1000 - 2 * HOUR_S, AT / 1000 - HOUR_S, AT / 1000 + HOUR_S]
    const payloads = payloadsFor(() => location(times, [10, 20, 30], [50, 61, 70]))

    const result = parseWeatherPayloads(payloads, AT)

    expect(result.size).toBe(CITIES.length)
    const lahore = result.get('lahore')!
    expect(lahore.temperatureC).toBe(20)
    expect(lahore.humidityPct).toBe(61)
    expect(lahore.windKph).toBe(10)
    expect(lahore.precipitationMm).toBe(0)
    expect(lahore.at).toBe((AT / 1000 - HOUR_S) * 1000)
    expect(lahore.source).toContain('Open-Meteo')
  })

  it('omits divisions whose hourly values are all missing', () => {
    const times = [AT / 1000]
    const payloads = payloadsFor((index) =>
      index === 0
        ? location(times, [null], [null], [null], [null])
        : location(times, [25]),
    )

    const result = parseWeatherPayloads(payloads, AT)

    expect(result.has('lahore')).toBe(false)
    expect(result.size).toBe(CITIES.length - 1)
  })

  it('caches a successful response for the configured window', async () => {
    const times = [AT / 1000]
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify(payloadsFor(() => location(times, [25]))), { status: 200 }),
    )
    const load = createWeatherLoader({ fetchImpl, now: () => AT, ttlMs: 30 * 60_000, log: () => {} })

    const first = await load()
    const second = await load()

    expect(first.size).toBe(CITIES.length)
    expect(second).toBe(first)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('resolves to an empty map instead of failing the digest', async () => {
    const messages: string[] = []
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 503 }))
    const load = createWeatherLoader({
      fetchImpl,
      now: () => AT,
      log: (message) => messages.push(message),
    })

    const result = await load()

    expect(result.size).toBe(0)
    expect(messages.join(' ')).toContain('weather unavailable')
  })
})
