import { describe, expect, it } from 'vitest'
import { createMonitor } from './monitor'
import { openAlertsDatabase } from './db'
import { makeAlertsConfig, makeScenarioDataset, TEST_NOW } from './testing'
import type { AirDataset } from '../../src/data/dataset'

/**
 * Monitoring engine edge cases — all offline via an injected dataset loader
 * and a fixed clock, so validation/escalation/recovery/dedupe paths are
 * exercised deterministically.
 */

function makeMonitor(
  loadDataset: () => Promise<AirDataset>,
  config = makeAlertsConfig(),
  dbOverride?: ReturnType<typeof openAlertsDatabase>,
) {
  const db = dbOverride ?? openAlertsDatabase(':memory:')
  const monitor = createMonitor({ db, config, loadDataset, now: () => TEST_NOW, log: () => {} })
  return { db, monitor, config }
}

describe('monitoring engine', () => {
  it('detects a valid confirmed threshold event (2 consecutive readings ≥ 151)', async () => {
    // Last two hours are 170 (≥ warning); earlier hours are Moderate.
    const dataset = makeScenarioDataset({ lahore: [80, 90, 170, 170] })
    const { monitor } = makeMonitor(async () => dataset)
    const result = await monitor.runOnce()
    expect(result.ok).toBe(true)
    const lahore = result.newEvents.filter((e) => e.division_id === 'lahore')
    expect(lahore.length).toBe(1)
    expect(lahore[0].event_type).toBe('threshold')
    expect(lahore[0].severity).toBe('warning')
    expect(lahore[0].aqi_value).toBe(170)
    expect(lahore[0].pollutant_readings).toContain('pm25')
  })

  it('requires consecutive confirmation: single spiked reading does NOT alert', async () => {
    const dataset = makeScenarioDataset({ lahore: [80, 190, 80] })
    const { monitor } = makeMonitor(async () => dataset)
    const result = await monitor.runOnce()
    expect(result.newEvents).toEqual([])
  })

  it('skips missing data without inventing readings', async () => {
    const dataset = makeScenarioDataset({})
    dataset.cities.lahore = { ...dataset.cities.multan, history: [] } // empty history = no reading
    const { monitor } = makeMonitor(async () => dataset)
    const result = await monitor.runOnce()
    expect(result.ok).toBe(true)
    expect(result.newEvents).toEqual([])
    expect(result.staleDivisions).toContain('lahore')
  })

  it('skips stale data (older than staleMs)', async () => {
    const staleNow = TEST_NOW - 6 * 3_600_000 // history is anchored to this "now"
    const dataset = makeScenarioDataset({ lahore: [185, 190] }, staleNow)
    const { monitor } = makeMonitor(async () => dataset)
    const result = await monitor.runOnce()
    expect(result.ok).toBe(true)
    expect(result.newEvents).toEqual([])
    expect(result.staleDivisions).toContain('lahore')
  })

  it('treats invalid (future) timestamps as stale and never alerts', async () => {
    const dataset = makeScenarioDataset({ lahore: [185, 190] })
    // Force all timestamps into the future relative to the clock (TEST_NOW).
    for (const reading of dataset.cities.lahore.history) reading.t += 10 * 3_600_000
    const { monitor } = makeMonitor(async () => dataset)
    const result = await monitor.runOnce()
    expect(result.newEvents).toEqual([])
    expect(result.staleDivisions).toContain('lahore')
  })

  it('survives a full API outage (loader throws) and marks the run failed', async () => {
    const { monitor } = makeMonitor(async () => {
      throw new Error('network down')
    })
    const result = await monitor.runOnce()
    expect(result.ok).toBe(false)
    expect(result.note).toMatch(/network down/)
    expect(result.newEvents).toEqual([])
  })

  it('escalates an active warning to critical when readings cross ALERT_CRITICAL_AQI', async () => {
    const db = openAlertsDatabase(':memory:')
    const monitor = createMonitor({
      db,
      config: makeAlertsConfig(),
      loadDataset: async () => makeScenarioDataset({ lahore: [170, 170] }),
      now: () => TEST_NOW,
      log: () => {},
    })
    const first = await monitor.runOnce()
    expect(first.newEvents.map((e) => e.severity)).toEqual(['warning'])

    // Conditions worsen: last two hours ≥ 201 → escalation event, warning resolved.
    const secondMonitor = createMonitor({
      db,
      config: makeAlertsConfig(),
      loadDataset: async () => makeScenarioDataset({ lahore: [170, 210, 220] }),
      now: () => TEST_NOW,
      log: () => {},
    })
    const second = await secondMonitor.runOnce()
    const escalation = second.newEvents.find((e) => e.division_id === 'lahore')
    expect(escalation?.event_type).toBe('escalation')
    expect(escalation?.severity).toBe('critical')
  })

  it('detects recovery only below (warning − hysteresis), with confirmation', async () => {
    // Seed an active warning event directly.
    const db = openAlertsDatabase(':memory:')
    db.run(
      `INSERT INTO alert_events
         (id, division_id, event_type, severity, aqi_value, aqi_standard, pollutant_readings,
          primary_pollutant, data_source, observed_at, detected_at, event_fingerprint, status, recovery_notified_at)
       VALUES ('evt-seed','lahore','threshold','warning',185.0,'us','{}','PM2.5','CAMS',?,?,'fp-seed','active',NULL)`,
      TEST_NOW,
      TEST_NOW,
    )

    // Last two readings are 100 → below 151−10=141 → recovery.
    const better = makeScenarioDataset({ lahore: [185, 120, 100] })
    const { monitor } = makeMonitor(async () => better, makeAlertsConfig({}), db)
    const result = await monitor.runOnce()
    const recovery = result.newEvents.find((e) => e.division_id === 'lahore')
    expect(recovery?.event_type).toBe('recovery')

    // The old event is resolved.
    expect(db.get<{ status: string }>(`SELECT status FROM alert_events WHERE id='evt-seed'`)?.status).toBe('resolved')
  })

  it('does NOT recover when AQI stays inside the hysteresis band', async () => {
    const db = openAlertsDatabase(':memory:')
    db.run(
      `INSERT INTO alert_events
         (id, division_id, event_type, severity, aqi_value, aqi_standard, pollutant_readings,
          primary_pollutant, data_source, observed_at, detected_at, event_fingerprint, status, recovery_notified_at)
       VALUES ('evt-seed2','lahore','threshold','warning',185.0,'us','{}','PM2.5','CAMS',?,?,'fp-seed2','active',NULL)`,
      TEST_NOW,
      TEST_NOW,
    )
    // 145 is ≥ 141 (warning − hysteresis) → no recovery yet.
    const dataset = makeScenarioDataset({ lahore: [185, 145, 145] })
    const { monitor } = makeMonitor(async () => dataset, makeAlertsConfig({}), db)
    const result = await monitor.runOnce()
    expect(result.newEvents).toEqual([])
  })

  it('prevents duplicate events: unchanged conditions never re-alert', async () => {
    const dataset = makeScenarioDataset({ lahore: [170, 170] })
    const { monitor } = makeMonitor(async () => dataset)
    const first = await monitor.runOnce()
    expect(first.newEvents.length).toBe(1)
    const second = await monitor.runOnce()
    expect(second.newEvents).toEqual([])
  })

  it('keeps US AQI standard attribution and CAMS source label on every event', async () => {
    const dataset = makeScenarioDataset({ lahore: [170, 170] })
    const { monitor } = makeMonitor(async () => dataset)
    const result = await monitor.runOnce()
    expect(result.newEvents[0].aqi_standard).toBe('us')
    expect(result.newEvents[0].data_source).toMatch(/CAMS/)
  })
})
