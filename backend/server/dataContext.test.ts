import { describe, expect, it } from 'vitest'
import {
  buildAirQualityContext,
  createDataContextLoader,
  unavailableAirQualityContext,
} from './dataContext'
import { makeDataset } from './testing/fixture'
import { categoryFor } from '../../shared/lib/aqi'

describe('buildAirQualityContext', () => {
  it('describes every tracked division with live-shaped values', () => {
    const context = buildAirQualityContext(makeDataset())

    expect(context.dataAvailable).toBe(true)
    expect(context.divisions).toHaveLength(10)
    expect(context.divisions.every((division) => division.dataAvailable)).toBe(true)

    const lahore = context.divisions[0]
    expect(lahore.name).toBe('Lahore')
    expect(lahore.current?.aqi).toBe(117)
    expect(lahore.current?.category).toBe(categoryFor(117).label)
    expect(lahore.current?.pollutants['PM2.5']?.subAqi).toBe(117)
    expect(lahore.current?.dominantPollutant).toBeTruthy()

    expect(context.source.provider).toBe('Open-Meteo Air Quality API')
    expect(context.source.note).toContain('NOT ground-station measurements')
    expect(context.source.timezone).toBe('Asia/Karachi')
    expect(context.categoryGuidance).toHaveLength(6)
  })

  it('ranks divisions from worst to best AQI', () => {
    const context = buildAirQualityContext(makeDataset())
    const values = context.ranking.map((entry) => entry.aqi)

    expect(context.ranking[0].name).toBe('Bahawalpur')
    expect(values).toEqual([...values].sort((a, b) => b - a))
  })

  it('summarises the last 24 hours and the forecast', () => {
    const context = buildAirQualityContext(makeDataset())
    const lahore = context.divisions[0]

    expect(lahore.last24h?.windowHours).toBe(24)
    expect(lahore.last24h?.change).toBe(24)
    expect(lahore.last24h?.direction).toBe('worsening')
    expect(lahore.forecast?.next24hPeak?.aqi).toBe(133)
    expect(lahore.forecast?.byDay.length).toBeGreaterThanOrEqual(2)
    expect(lahore.forecast?.next12h).toHaveLength(12)
  })

  it('marks divisions without a series as unavailable instead of inventing values', () => {
    const dataset = makeDataset()
    delete dataset.cities.rawalpindi

    const context = buildAirQualityContext(dataset)
    const rawalpindi = context.divisions.find((division) => division.id === 'rawalpindi')

    expect(rawalpindi?.dataAvailable).toBe(false)
    expect(rawalpindi?.current).toBeUndefined()
    expect(rawalpindi?.dataNote).toMatch(/No hourly air-quality data/)
    expect(context.ranking.some((entry) => entry.name === 'Rawalpindi')).toBe(false)
  })
})

describe('unavailableAirQualityContext', () => {
  it('keeps the division list but exposes no readings', () => {
    const context = unavailableAirQualityContext('Provider unreachable for this request.')

    expect(context.dataAvailable).toBe(false)
    expect(context.dataError).toContain('unreachable')
    expect(context.divisions).toHaveLength(10)
    expect(context.divisions.every((division) => division.current === undefined)).toBe(true)
    expect(context.ranking).toEqual([])
  })
})

describe('createDataContextLoader', () => {
  it('reuses a fresh snapshot and refetches after the TTL', async () => {
    let now = 1_000_000
    let calls = 0
    const load = createDataContextLoader({
      ttlMs: 60_000,
      now: () => now,
      fetchDataset: async () => {
        calls += 1
        return makeDataset()
      },
    })

    await load()
    await load()
    expect(calls).toBe(1)

    now += 61_000
    await load()
    expect(calls).toBe(2)
  })

  it('shares one in-flight fetch between concurrent chats', async () => {
    let calls = 0
    const load = createDataContextLoader({
      ttlMs: 60_000,
      fetchDataset: async () => {
        calls += 1
        return makeDataset()
      },
    })

    await Promise.all([load(), load(), load()])
    expect(calls).toBe(1)
  })

  it('reuses a recent snapshot when a refresh fails, but not indefinitely', async () => {
    let now = 1_000_000
    let fail = false
    const load = createDataContextLoader({
      ttlMs: 60_000,
      staleMs: 600_000,
      now: () => now,
      fetchDataset: async () => {
        if (fail) throw new Error('provider down')
        return makeDataset()
      },
    })

    const first = await load()
    now += 61_000
    fail = true

    const stale = await load()
    expect(stale.source.fetchedAtIso).toBe(first.source.fetchedAtIso)

    now += 600_000
    await expect(load()).rejects.toThrow('provider down')
  })
})
