import { describe, expect, it } from 'vitest'
import { buildActiveAlerts } from '@/data/alerts'
import { CITIES } from '@shared/data/cities'
import type { AirDataset } from '@shared/data/dataset'
import type { Reading } from '@shared/types'

const HOUR = 3_600_000
const ANCHOR = Date.UTC(2026, 9, 30, 6)
const mk = (t: number, aqi: number): Reading => ({ t, aqi, pm25: 10, pm10: 10, no2: 1, o3: 1, so2: 1, co: 0.1 })

function ds(values: number[]): AirDataset {
  const city = CITIES[0]
  const history = values.map((v, i) => mk(ANCHOR - (values.length - 1 - i) * HOUR, v))
  return {
    anchor: ANCHOR,
    cycle: 0,
    source: { kind: 'live-model', provider: 'test', model: 'test', fetchedAt: ANCHOR },
    cities: { [city.id]: { city, history, forecast: [] } },
  }
}

describe('crossing alerts', () => {
  it('raises an alert when air quality gets worse', () => {
    const alerts = buildActiveAlerts(ds([...Array(30).fill(40), ...Array(5).fill(160)]))
    expect(alerts).toHaveLength(1)
    expect(alerts[0].title).toBe('Lahore worsened to Unhealthy')
  })

  it('does NOT raise an alert when air quality improves', () => {
    expect(buildActiveAlerts(ds([...Array(30).fill(160), ...Array(5).fill(40)]))).toHaveLength(0)
  })

  it('ignores movement inside one category (e.g. 220 → 280 is still Very Unhealthy)', () => {
    expect(buildActiveAlerts(ds([...Array(30).fill(220), ...Array(5).fill(280)]))).toHaveLength(0)
  })

  it('does not treat AQI 49 → 50 as a crossing (both Good)', () => {
    expect(buildActiveAlerts(ds([...Array(30).fill(49), ...Array(5).fill(50)]))).toHaveLength(0)
  })
})
