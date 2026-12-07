import type { PunjabCity } from '../../../shared/types'
import type { Reading } from '../../../shared/types'
import { CITIES } from '../../../shared/data/cities'
import { dominantPollutant, POLLUTANTS } from '../../../shared/lib/aqi'
import type { AirDataset, CitySeries } from '../../../shared/data/dataset'
import { loadSharedDataset } from '../datasetCache'
import type { AlertsConfig } from './config'
import type { AlertsDatabase, AlertEventRow } from './db'
import { randomUUID } from 'node:crypto'

/**
 * Automated air-quality monitoring engine.
 *
 * One run:
 *   1. loads ONE live Open-Meteo/CAMS dataset (same client as the site),
 *   2. validates every division's reading (freshness + numeric sanity;
 *      never substitutes zeros for missing values),
 *   3. applies consecutive-reading confirmation, hysteresis, escalation,
 *      recovery detection and cooldowns,
 *   4. persists alert events with stable fingerprints, so repeated runs
 *      cannot re-alert the same unchanged event.
 *
 * The output is the list of NEW events this run; the digest engine turns
 * those into per-subscriber emails.
 */

export interface MonitorDivisionResult {
  divisionId: string
  valid: boolean
  reason?: string
  newEvent?: AlertEventRow
  escalation?: AlertEventRow
  recovery?: AlertEventRow
}

export interface MonitorRunResult {
  ok: boolean
  note: string
  newEvents: AlertEventRow[]
  staleDivisions: string[]
}

type ReusableDatasetLoader = () => Promise<AirDataset>

export function createDatasetLoader(): ReusableDatasetLoader {
  // The monitor needs several hours of trailing history to confirm readings,
  // close to what the dashboard already requests. It shares the process-wide
  // snapshot cache so the scheduler, dashboard and assistant do not each
  // download the same CAMS grid.
  return loadSharedDataset
}

function dayKey(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10)
}

/** True when the last `n` readings (trailing hours) are all at/above `threshold`. */
function confirmedAbove(history: Reading[], count: number, threshold: number): boolean {
  if (history.length < count) return false
  return history.slice(-count).every((r) => r.aqi >= threshold)
}

function confirmedBelow(history: Reading[], count: number, threshold: number): boolean {
  if (history.length < count) return false
  return history.slice(-count).every((r) => r.aqi < threshold)
}

function pollutantSnapshot(reading: Reading): Record<string, number> {
  const snapshot: Record<string, number> = {}
  for (const p of POLLUTANTS) {
    const value = reading[p.key]
    if (typeof value === 'number' && Number.isFinite(value)) snapshot[p.key] = value
  }
  return snapshot
}

export function createMonitor(options: {
  db: AlertsDatabase
  config: AlertsConfig
  loadDataset?: ReusableDatasetLoader
  now?: () => number
  log?: (m: string) => void
}) {
  const db = options.db
  const config = options.config
  const now = options.now ?? Date.now
  const log = options.log ?? ((m: string) => console.error(m))
  const loadDataset = options.loadDataset ?? createDatasetLoader()

  const getActiveEvents = (divisionId: string): AlertEventRow[] =>
    db.all<AlertEventRow>(
      `SELECT * FROM alert_events WHERE division_id=? AND status='active' ORDER BY detected_at DESC`,
      divisionId,
    )

  /** Most recent non-recovery event time — drives the cooldown. */
  function lastEventAt(divisionId: string): number | null {
    const row = db.get<{ detected_at: number }>(
      `SELECT MAX(detected_at) AS detected_at FROM alert_events
       WHERE division_id=? AND event_type != 'recovery'`,
      divisionId,
    )
    return row?.detected_at ?? null
  }

  function insertEvent(
    event: Omit<
      AlertEventRow,
      'id' | 'detected_at' | 'status' | 'recovery_notified_at'
    >,
  ): AlertEventRow | null {
    const id = randomUUID()
    const detectedAt = now()
    const changes = db.run(
      `INSERT OR IGNORE INTO alert_events
         (id, division_id, event_type, severity, aqi_value, aqi_standard,
          pollutant_readings, primary_pollutant, data_source, observed_at,
          detected_at, event_fingerprint, status, recovery_notified_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'active',NULL)`,
      id,
      event.division_id,
      event.event_type,
      event.severity,
      event.aqi_value,
      event.aqi_standard,
      event.pollutant_readings,
      event.primary_pollutant,
      event.data_source,
      event.observed_at,
      detectedAt,
      event.event_fingerprint,
    )
    // `INSERT OR IGNORE` silently skips a duplicate fingerprint: the event is
    // already persisted from an earlier run, so nothing new to report.
    if (changes.changes === 0) return null
    return db.get<AlertEventRow>(`SELECT * FROM alert_events WHERE id=?`, id) ?? null
  }

  /** Resolves every active event of a division (escalation or recovery). */
  function resolveActiveEvents(divisionId: string) {
    db.run(
      `UPDATE alert_events SET status='resolved' WHERE division_id=? AND status='active'`,
      divisionId,
    )
  }

  return {
    /** Runs one pass and returns everything needed for the digest engine. */
    async runOnce(): Promise<MonitorRunResult> {
      const startedAt = now()
      const runId = db.run(
        `INSERT INTO monitor_runs (started_at, status) VALUES (?, 'running')`,
        startedAt,
      ).lastInsertRowid

      let dataset: AirDataset
      try {
        dataset = await loadDataset()
      } catch (error) {
        const note = `dataset fetch failed: ${error instanceof Error ? error.message : 'unknown'}`
        db.run(
          `UPDATE monitor_runs SET finished_at=?, status='failed', note=? WHERE id=?`,
          now(),
          note,
          runId,
        )
        log(`[alerts] ${note}`)
        return { ok: false, note, newEvents: [], staleDivisions: CITIES.map((c) => c.id) }
      }

      const newEvents: AlertEventRow[] = []
      const staleDivisions: string[] = []
      const { thresholds, staleMs, confirmReadings, hysteresisAqi, cooldownMs } = config.monitor
      const dataSource = `${dataset.source.provider} — ${dataset.source.model}`

      for (const city of CITIES satisfies PunjabCity[]) {
        const series: CitySeries | undefined = dataset.cities[city.id]
        const latest = series?.history[series.history.length - 1]

        // ---- data validation -------------------------------------------
        if (!series || !latest || !Number.isFinite(latest.aqi)) {
          staleDivisions.push(city.id)
          continue // never invent readings; just skip this division this run
        }
        const dataAge = now() - latest.t
        if (dataAge < 0 || dataAge > staleMs) {
          staleDivisions.push(city.id)
          continue // stale data must not trigger alerts
        }

        const history = series.history
        const dominant = dominantPollutant(latest)
        const fingerprintBase = (type: string, severity: string) =>
          `${city.id}:${type}:${severity}:${dayKey(latest.t)}`

        // ---- escalation / recovery state --------------------------------
        const active = getActiveEvents(city.id)
        const activeCritical = active.some((e) => e.severity === 'critical')

        // Recovery: can only happen when an event is active, needs confirmed
        // readings below (warning - hysteresis), and is itself persisted with
        // a daily-recoverable fingerprint.
        if (active.length > 0 && confirmedBelow(history, confirmReadings, thresholds.warningAqi - hysteresisAqi)) {
          resolveActiveEvents(city.id)
          const recovery = insertEvent({
            division_id: city.id,
            event_type: 'recovery',
            severity: activeCritical ? 'critical' : 'warning',
            aqi_value: latest.aqi,
            aqi_standard: 'us',
            pollutant_readings: JSON.stringify(pollutantSnapshot(latest)),
            primary_pollutant: dominant.short,
            data_source: dataSource,
            observed_at: latest.t,
            event_fingerprint: fingerprintBase('recovery', activeCritical ? 'critical' : 'warning'),
          })
          if (recovery) {
            newEvents.push(recovery)
            continue
          }
        }

        // In cooldown: no new threshold alerts unless severity increases.
        const lastEvent = lastEventAt(city.id)
        const inCooldown = lastEvent !== null && now() - lastEvent < cooldownMs

        // Escalation: existing warning crosses the critical threshold.
        if (
          active.length > 0 &&
          !activeCritical &&
          confirmedAbove(history, confirmReadings, thresholds.criticalAqi)
        ) {
          resolveActiveEvents(city.id)
          const escalation = insertEvent({
            division_id: city.id,
            event_type: 'escalation',
            severity: 'critical',
            aqi_value: latest.aqi,
            aqi_standard: 'us',
            pollutant_readings: JSON.stringify(pollutantSnapshot(latest)),
            primary_pollutant: dominant.short,
            data_source: dataSource,
            observed_at: latest.t,
            event_fingerprint: fingerprintBase('escalation', 'critical'),
          })
          if (escalation) newEvents.push(escalation)
          continue
        }

        // New threshold event: confirmed consecutive readings + no cooldown.
        if (active.length === 0 && !inCooldown) {
          if (confirmedAbove(history, confirmReadings, thresholds.criticalAqi)) {
            const event = insertEvent({
              division_id: city.id,
              event_type: 'threshold',
              severity: 'critical',
              aqi_value: latest.aqi,
              aqi_standard: 'us',
              pollutant_readings: JSON.stringify(pollutantSnapshot(latest)),
              primary_pollutant: dominant.short,
              data_source: dataSource,
              observed_at: latest.t,
              event_fingerprint: fingerprintBase('threshold', 'critical'),
            })
            if (event) newEvents.push(event)
          } else if (confirmedAbove(history, confirmReadings, thresholds.warningAqi)) {
            const event = insertEvent({
              division_id: city.id,
              event_type: 'threshold',
              severity: 'warning',
              aqi_value: latest.aqi,
              aqi_standard: 'us',
              pollutant_readings: JSON.stringify(pollutantSnapshot(latest)),
              primary_pollutant: dominant.short,
              data_source: dataSource,
              observed_at: latest.t,
              event_fingerprint: fingerprintBase('threshold', 'warning'),
            })
            if (event) newEvents.push(event)
          }
        }
      }

      const finishedAt = now()
      db.run(
        `UPDATE monitor_runs SET finished_at=?, status='success', events_detected=?, note=? WHERE id=?`,
        finishedAt,
        newEvents.length,
        staleDivisions.length > 0 ? `stale/no-data: ${staleDivisions.join(',')}` : null,
        runId,
      )
      log(`[alerts] monitor run ${String(runId)} complete: ${newEvents.length} new event(s)`)
      return { ok: true, note: 'ok', newEvents, staleDivisions }
    },

    /**
     * Housekeeping — prune expired security tokens and resolved events older than 30 days.
     *
     * Expired tokens are only pruned while sending is live. When
     * `ALERT_EMAIL_SEND_PAUSED` is set the queue may still hold rendered emails
     * whose links point at those tokens, so pruning them would invalidate a
     * pending link. A paused (dry-run) scheduler must therefore leave the token
     * table alone.
     */
    housekeeping() {
      const cutoff = now() - 30 * 24 * 60 * 60_000
      if (!config.emailSendPaused) {
        db.run(`DELETE FROM security_tokens WHERE expires_at < ?`, now())
      }
      db.run(`DELETE FROM alert_events WHERE status='resolved' AND observed_at < ?`, cutoff)
    },
  }
}

export type AlertsMonitor = ReturnType<typeof createMonitor>
