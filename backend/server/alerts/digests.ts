import { createHash, randomUUID } from 'node:crypto'
import { CITIES } from '../../../shared/data/cities'
import type { AlertsConfig } from './config'
import type { AlertsDatabase, AlertEventRow, SubscriberRow } from './db'
import type { AlertsEmailService } from './emailService'
import {
  digestEmail as digestEmailTemplate,
  divisionAlertEmail as divisionAlertTemplate,
  recoveryEmail as recoveryTemplate,
} from './templates'

/**
 * Subscription fan-out engine.
 *
 * Rules enforced here (backend only, never trusting client input):
 * - `division` subscribers receive ONLY events whose division matches their
 *   stored `selectedDivision`; events from any other division are dropped.
 * - `all` subscribers receive qualifying events from EVERY supported
 *   division, always as ONE combined digest per notification batch — never
 *   one email per division.
 * - Unverified or unsubscribed subscribers are skipped entirely.
 * - No event is emailed twice (per-event notification dedupe, plus a
 *   per-subscriber digest fingerprint unique constraint).
 * - Unsupported division ids can never match `selectedDivision`, because
 *   subscriptions are validated against `CITIES` at write time.
 */

export interface SubscriberPrefs {
  severityLevels: Array<'warning' | 'critical'>
  recoveryEnabled: boolean
}

export const DEFAULT_PREFS: SubscriberPrefs = {
  severityLevels: ['warning', 'critical'],
  recoveryEnabled: true,
}

export function parsePrefs(raw: string): SubscriberPrefs {
  try {
    const parsed = JSON.parse(raw) as Partial<SubscriberPrefs>
    const levels = Array.isArray(parsed.severityLevels)
      ? parsed.severityLevels.filter(
          (l): l is 'warning' | 'critical' => l === 'warning' || l === 'critical',
        )
      : []
    const recovery =
      typeof parsed.recoveryEnabled === 'boolean' ? parsed.recoveryEnabled : DEFAULT_PREFS.recoveryEnabled
    return {
      severityLevels: levels.length > 0 ? levels : [...DEFAULT_PREFS.severityLevels],
      recoveryEnabled: recovery,
    }
  } catch {
    return { ...DEFAULT_PREFS, severityLevels: [...DEFAULT_PREFS.severityLevels] }
  }
}

export function divisionName(cityId: string | null | undefined): string {
  return CITIES.find((c) => c.id === cityId)?.name ?? 'Punjab'
}

export function coverageLabel(row: Pick<SubscriberRow, 'coverage_type' | 'selected_division'>): string {
  return row.coverage_type === 'all' ? 'All Punjab divisions' : divisionName(row.selected_division)
}

function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex')
}

export interface FanoutResult {
  digests: number
  individual: number
  skipped: number
}

export function createDigestEngine(options: {
  db: AlertsDatabase
  config: AlertsConfig
  emailService: AlertsEmailService
  buildUnsubscribeUrl: (subscriberId: string) => string
  now?: () => number
  log?: (m: string) => void
}) {
  const db = options.db
  const emailService = options.emailService
  const now = options.now ?? Date.now
  const log = options.log ?? ((m: string) => console.error(m))

  /**
   * True when this subscriber previously queued/accepted/delivered a
   * non-recovery alert covering `divisionId`.
   *
   * Division subscribers are linked directly through `alert_event_id`.
   * All-Punjab subscribers receive their alerts inside a combined digest
   * (`alert_event_id` is NULL), so the digest payload itself must be checked:
   * otherwise recovery emails would be skipped for every All-Punjab subscriber.
   */
  function receivedAlertFor(subscriber: SubscriberRow, divisionId: string): boolean {
    if (subscriber.coverage_type === 'all') {
      const digests = db.all<{ included_event_ids: string }>(
        `SELECT d.included_event_ids
         FROM digests d
         JOIN email_notifications en ON en.digest_id = d.id
         WHERE d.subscriber_id = ?
           AND en.status IN ('queued','sending','accepted','delivered')`,
        subscriber.id,
      )
      if (digests.length === 0) return false
      const divisionEventIds = new Set(
        db
          .all<{ id: string }>(
            `SELECT id FROM alert_events WHERE division_id = ? AND event_type != 'recovery'`,
            divisionId,
          )
          .map((row) => row.id),
      )
      if (divisionEventIds.size === 0) return false
      return digests.some((digest) => {
        try {
          const ids = JSON.parse(digest.included_event_ids) as unknown
          return (
            Array.isArray(ids) && ids.some((id) => typeof id === 'string' && divisionEventIds.has(id))
          )
        } catch {
          return false
        }
      })
    }

    const row = db.get<{ n: number }>(
      `SELECT COUNT(*) AS n
       FROM email_notifications en
       JOIN alert_events ae ON ae.id = en.alert_event_id
       WHERE en.subscriber_id = ?
         AND en.status IN ('queued','sending','accepted','delivered')
         AND ae.division_id = ?
         AND ae.event_type != 'recovery'`,
      subscriber.id,
      divisionId,
    )
    return (row?.n ?? 0) > 0
  }

  /**
   * Event ids already assigned to one of this subscriber's digests. Filtering
   * per event (rather than only relying on the combined fingerprint) prevents
   * an overlapping batch such as [old Lahore, new Multan] from repeating the
   * Lahore card in a second email.
   */
  function previouslyDigestedEventIds(subscriberId: string): Set<string> {
    const seen = new Set<string>()
    const rows = db.all<{ included_event_ids: string }>(
      `SELECT included_event_ids FROM digests WHERE subscriber_id = ? AND status != 'failed'`,
      subscriberId,
    )
    for (const row of rows) {
      try {
        const ids = JSON.parse(row.included_event_ids) as unknown
        if (!Array.isArray(ids)) continue
        for (const id of ids) if (typeof id === 'string') seen.add(id)
      } catch {
        // A malformed historical row cannot safely prove prior coverage.
      }
    }
    return seen
  }

  return {
    fanout(events: AlertEventRow[]): FanoutResult {
      if (events.length === 0) return { digests: 0, individual: 0, skipped: 0 }

      // Defensive: unsupported division ids can never reach subscribers. The
      // monitor only iterates `CITIES`, but events are filtered here too so a
      // stray row can never generate a notification.
      const supported = new Set(CITIES.map((c) => c.id))
      const relevant = events.filter((e) => supported.has(e.division_id))

      const activeSubscribers = db.all<SubscriberRow>(
        `SELECT * FROM subscribers WHERE is_active=1 AND email_verified=1 ORDER BY created_at`,
      )
      let digests = 0
      let individual = 0
      let skipped = 0

      for (const subscriber of activeSubscribers) {
        const prefs = parsePrefs(subscriber.alert_preferences)
        const ctx = {
          appBaseUrl: options.config.appBaseUrl,
          fromName: options.config.fromName,
          unsubscribeUrl: options.buildUnsubscribeUrl(subscriber.id),
        }
        const to = { email: subscriber.email, name: subscriber.full_name }

        if (subscriber.coverage_type === 'division') {
          const mine = relevant.filter(
            (e) => e.division_id === subscriber.selected_division && prefs.severityLevels.includes(e.severity),
          )
          for (const event of mine) {
            const isRecovery = event.event_type === 'recovery'
            if (isRecovery && (!prefs.recoveryEnabled || !receivedAlertFor(subscriber, event.division_id))) {
              skipped += 1
              continue
            }
            if (emailService.hasNotificationFor(subscriber.id, event.id)) {
              skipped += 1
              continue
            }
            emailService.enqueue({
              subscriberId: subscriber.id,
              notificationType: isRecovery ? 'recovery' : event.severity === 'critical' ? 'critical_alert' : 'division_alert',
              template: isRecovery
                ? recoveryTemplate({
                    subscriber: { fullName: subscriber.full_name },
                    event,
                    divisionName: divisionName(event.division_id),
                    ctx,
                  })
                : divisionAlertTemplate({
                    subscriber: { fullName: subscriber.full_name },
                    event,
                    divisionName: divisionName(event.division_id),
                    ctx,
                    critical: event.severity === 'critical',
                  }),
              to,
              fromName: options.config.fromName,
              alertEventId: event.id,
            })
            individual += 1
          }
          continue
        }
        // ---- All Punjab coverage: ONE combined digest per batch ----------
        const alreadyDigested = previouslyDigestedEventIds(subscriber.id)
        const digestEvents = relevant.filter(
          (e) =>
            e.event_type !== 'recovery' &&
            prefs.severityLevels.includes(e.severity) &&
            !alreadyDigested.has(e.id),
        )
        if (digestEvents.length > 0) {
          const fingerprint = sha256(
            digestEvents
              .map((e) => e.id)
              .sort()
              .join('|'),
          )
          const digestId = randomUUID()
          const existing = db.get<{ id: string; status: string }>(
            `SELECT id, status FROM digests WHERE subscriber_id=? AND digest_fingerprint=?`,
            subscriber.id,
            fingerprint,
          )
          let shouldEnqueue = false
          if (!existing) {
            const inserted = db.run(
              `INSERT INTO digests (id, subscriber_id, digest_fingerprint, included_event_ids, status, created_at)
               VALUES (?,?,?,?, 'pending', ?)`,
              digestId,
              subscriber.id,
              fingerprint,
              JSON.stringify(digestEvents.map((e) => e.id)),
              now(),
            )
            shouldEnqueue = inserted.changes > 0
          } else if (existing.status === 'failed') {
            // Recovery: the same event set failed permanently earlier. Reset
            // that digest and enqueue it again instead of letting the unique
            // fingerprint block these events forever.
            db.run(
              `UPDATE digests SET status='pending', sent_at=NULL WHERE id=?`,
              existing.id,
            )
            shouldEnqueue = true
          }
          if (!shouldEnqueue) {
            skipped += 1 // identical digest already delivered or already in flight
          } else {
            emailService.enqueue({
              subscriberId: subscriber.id,
              notificationType: 'digest',
              template: digestEmailTemplate({
                subscriber: { fullName: subscriber.full_name },
                events: digestEvents.map((event) => ({
                  event,
                  divisionName: divisionName(event.division_id),
                })),
                ctx,
              }),
              to,
              fromName: options.config.fromName,
              digestId: existing?.status === 'failed' ? existing.id : digestId,
            })
            digests += 1
          }
        }

        // Recovery emails stay individual (one division card each).
        const recoveries = relevant.filter(
          (e) =>
            e.event_type === 'recovery' &&
            prefs.recoveryEnabled &&
            prefs.severityLevels.includes(e.severity) &&
            receivedAlertFor(subscriber, e.division_id),
        )
        for (const event of recoveries) {
          if (emailService.hasNotificationFor(subscriber.id, event.id)) {
            skipped += 1
            continue
          }
          emailService.enqueue({
            subscriberId: subscriber.id,
            notificationType: 'recovery',
            template: recoveryTemplate({
              subscriber: { fullName: subscriber.full_name },
              event,
              divisionName: divisionName(event.division_id),
              ctx,
            }),
            to,
            fromName: options.config.fromName,
            alertEventId: event.id,
          })
          individual += 1
        }
      }

      log(`[alerts] fanout: ${digests} digest(s), ${individual} individual, ${skipped} skipped`)
      return { digests, individual, skipped }
    },
  }
}

export type DigestEngine = ReturnType<typeof createDigestEngine>
