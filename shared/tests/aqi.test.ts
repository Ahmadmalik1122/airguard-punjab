import { describe, expect, it } from 'vitest'
import { overallAqi, subIndex, categoryFor, dominantPollutant, pollutantSubAqi } from '../lib/aqi'
import type { Reading } from '../types'

const reading = (pm25: number, pm10: number, no2 = 30, o3 = 20, so2 = 20, co = 1): Omit<Reading, 't' | 'aqi'> => ({
  pm25,
  pm10,
  no2,
  o3,
  so2,
  co,
})

describe('AQI math (US EPA breakpoints)', () => {
  it('maps clean PM2.5 to the Good band', () => {
    expect(subIndex('pm25', 5)).toBeLessThanOrEqual(50)
    expect(categoryFor(overallAqi(reading(5, 12))).label).toBe('Good')
  })

  it('crosses category boundaries at the documented thresholds', () => {
    // EPA 2024 PM2.5: 9.0 → AQI 50; 35.4 → 100; 55.4 → 150; 125.4 → 200; 225.4 → 300
    expect(subIndex('pm25', 9)).toBe(50)
    expect(subIndex('pm25', 35.4)).toBe(100)
    expect(subIndex('pm25', 55.4)).toBe(150)
    expect(subIndex('pm25', 125.4)).toBe(200)
    expect(subIndex('pm25', 225.4)).toBe(300)
    expect(subIndex('pm25', 9.1)).toBe(51)
  })

  it('resolves values landing exactly on a band lower bound', () => {
    // SO2 36 ppb sits exactly at the start of the 36..75 band → 51, never 500.
    expect(subIndex('so2', 36)).toBe(51)
    expect(subIndex('no2', 54)).toBe(51)
    expect(subIndex('pm10', 56)).toBe(51)
  })

  it('overall AQI is the max pollutant sub-index', () => {
    const aqi = overallAqi(reading(300, 400))
    expect(aqi).toBe(Math.max(subIndex('pm25', 300), subIndex('pm10', 400)))
  })

  it('never exceeds 500 or goes below 0', () => {
    expect(subIndex('pm25', 4000)).toBe(500)
    expect(overallAqi(reading(-5, -5))).toBeGreaterThanOrEqual(0)
  })

  it('identifies the dominant pollutant', () => {
    const d = dominantPollutant({
      ...reading(15, 9),
      t: 0,
      aqi: overallAqi(reading(15, 9)),
    })
    expect(d.key).toBe('pm25')
  })

  it('prefers provider sub-indexes over the instantaneous local calculation', () => {
    const r: Reading = { ...reading(100, 50), t: 0, aqi: 160, subAqi: { pm25: 160 } }
    expect(pollutantSubAqi(r, 'pm25')).toBe(160)
    expect(pollutantSubAqi(r, 'pm10')).toBe(subIndex('pm10', 50))
    expect(dominantPollutant(r).key).toBe('pm25')
  })
})
