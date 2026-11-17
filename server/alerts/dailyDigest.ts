import { randomUUID } from 'node:crypto'
import { CITIES } from '../../src/data/cities'
import type { AirDataset } from '../../src/data/dataset'
import { dominantPollutant } from '../../src/lib/aqi'
import { loadSharedDataset } from '../datasetCache'
import type { AlertsConfig } from './config'
import type { AlertsDatabase, SubscriberRow } from './db'
import type { AlertsEmailService } from './emailService'
import { dailyDigestEmail, type DailyDigestEntry } from './templates'

/**
 * Daily air-quality digest.
 *
 * One summary email per verified, active subscriber per day:
 * - `division` coverage → that division's latest reading only;
 * - `all` coverage      → every division with a fresh reading.
 *
 * Correctness rules:
 * - A division without a fresh, finite reading is omitted. No zeros, no
 *   yesterday's number relabelled as today.
 * - One digest row per subscriber per day (`daily:<YYYY-MM-DD>`), enforced by
 *   the existing `UNIQUE (subscriber_id, digest_fingerprint)` constraint, so
 *   re-running the job (or a retried cron invocation) cannot double-send.
 * - Skipped entirely while `ALERT_EMAIL_SEND_PAUSED` is set: a digest that
 *   arrives three days late is worse than no digest.
 */

const PKT_OFFSET_MS = 5 * 60 * 60_000

/** Calendar day in Pakistan Standard Time (UTC+5, no DST). */
export function pktDayKey(ts: number): string {
  return new Date(ts + PKT_OFFSET_MS).toISOString().slice(0, 10)
}

export function pktDayLabel(ts: number): string {
  return new Date(ts).toLocaleDateString('en-GB', {
    timeZone: 'Asia/Karachi',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export interface DailyDigestResult {
  ok: boolean
  note: string
  day: string
  enqueued: number
  skipped: number
  duplicates: number
  divisionsWithData: number
}

export interface DailyDigestEngine {
  run(): Promise<DailyDigestResult>
}

export function createDailyDigest(options: {
  db: AlertsDatabase
  config: AlertsConfig
  emailService: AlertsEmailService
  buildUnsubscribeUrl: (subscriberId: string) => string
  loadDataset?: () => Promise<AirDataset>
  now?: () => number
  log?: (m: string) => void
}): DailyDigestEngine {
  const db = options.db
  const config = options.config
  const emailService = options.emailService
  const now = options.now ?? Date.now
  const log = options.log ?? ((m: string) => console.error(m))
  const loadDataset = options.loadDataset ?? loadSharedDataset

  return {
    async run(): Promise<DailyDigestResult> {
      const at = now()
      const day = pktDayKey(at)
      const empty = (note: string): DailyDigestResult => ({
        ok: false,
        note,
        day,
        enqueued: 0,
        skipped: 0,
        duplicates: 0,
        divisionsWithData: 0,
      })

      if (!config.dailyDigestEnabled) return empty('daily digest disabled')

      // Never deliver yesterday's summary. A digest queued on an earlier day
      // (for example one created just before sending was paused) is cancelled
      // rather than sent late.
      const superseded = db.run(
        `UPDATE email_notifications
         SET status='canceled', next_attempt_at=NULL,
             error_message='superseded by a newer daily digest'
         WHERE notification_type='daily_digest'
           AND status IN ('queued','retry_scheduled')
           AND digest_id IN (SELECT id FROM digests WHERE digest_fingerprint != ?)`,
        `daily:${day}`,
      ).changes
      if (superseded > 0) {
        log(`[alerts] daily digest: cancelled ${superseded} stale queued digest email(s)`)
      }

      if (config.emailSendPaused) {
        // Never build a backlog of stale summaries; the next unpaused run wins.
        return empty('email sending paused')
      }

      let dataset: AirDataset
      try {
        dataset = await loadDataset()
      } catch (error) {
        const note = `dataset fetch failed: ${error instanceof Error ? error.message : 'unknown'}`
        log(`[alerts] daily digest: ${note}`)
        return empty(note)
      }

      const dataSource = `${dataset.source.provider} — ${dataset.source.model}`
      const fresh = new Map<string, DailyDigestEntry>()
      for (const city of CITIES) {
        const series = dataset.cities[city.id]
        const latest = series?.history[series.history.length - 1]
        if (!latest || !Number.isFinite(latest.aqi)) continue
        const age = at - latest.t
        if (age < 0 || age > config.monitor.staleMs) continue
        fresh.set(city.id, {
          divisionId: city.id,
          divisionName: city.name,
          aqi: latest.aqi,
          observedAt: latest.t,
          primaryPollutant: dominantPollutant(latest).short,
          dataSource,
        })
      }

      if (fresh.size === 0) return empty('no fresh readings')

      const subscribers = db.all<SubscriberRow>(
        `SELECT * FROM subscribers WHERE is_active=1 AND email_verified=1 ORDER BY created_at`,
      )

      const dayLabel = pktDayLabel(at)
      let enqueued = 0
      let skipped = 0
      let duplicates = 0

      for (const subscriber of subscribers) {
        const entries =
          subscriber.coverage_type === 'all'
            ? [...fresh.values()]
            : [fresh.get(subscriber.selected_division ?? '')].filter(
                (entry): entry is DailyDigestEntry => Boolean(entry),
              )
        if (entries.length === 0) {
          skipped += 1
          continue
        }

        // One row per subscriber per day; the unique constraint is the guard.
        const fingerprint = `daily:${day}`
        const existing = db.get<{ id: string; status: string }>(
          `SELECT id, status FROM digests WHERE subscriber_id=? AND digest_fingerprint=?`,
          subscriber.id,
          fingerprint,
        )
        let digestId = existing?.id ?? randomUUID()
        let shouldEnqueue = false

        if (!existing) {
          const inserted = db.run(
            `INSERT INTO digests (id, subscriber_id, digest_fingerprint, included_event_ids, status, created_at)
             VALUES (?,?,?,'[]','pending',?)`,
            digestId,
            subscriber.id,
            fingerprint,
            at,
          )
          shouldEnqueue = inserted.changes > 0
        } else if (existing.status === 'failed') {
          // A permanent failure earlier today may be retried by the next run.
          db.run(`UPDATE digests SET status='pending', sent_at=NULL WHERE id=?`, existing.id)
          digestId = existing.id
          shouldEnqueue = true
        }

        if (!shouldEnqueue) {
          duplicates += 1
          continue
        }

        const unsubscribeUrl = options.buildUnsubscribeUrl(subscriber.id)
        emailService.enqueue({
          subscriberId: subscriber.id,
          notificationType: 'daily_digest',
          template: dailyDigestEmail({
            subscriber: { fullName: subscriber.full_name },
            entries,
            dayLabel,
            ctx: {
              appBaseUrl: config.appBaseUrl,
              fromName: config.fromName,
              unsubscribeUrl,
            },
          }),
          to: { email: subscriber.email, name: subscriber.full_name },
          fromName: config.fromName,
          digestId,
        })
        enqueued += 1
      }

      log(
        `[alerts] daily digest ${day}: ${enqueued} enqueued, ${duplicates} already sent, ${skipped} skipped (no fresh data for their coverage)`,
      )
      return {
        ok: true,
        note: 'ok',
        day,
        enqueued,
        skipped,
        duplicates,
        divisionsWithData: fresh.size,
      }
    },
  }
}
