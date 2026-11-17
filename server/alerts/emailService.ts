import { randomUUID } from 'node:crypto'
import type { AlertsConfig } from './config'
import type { AlertsDatabase, EmailNotificationRow, EmailStatus } from './db'
import { EmailProviderError, type EmailProvider } from './providerBrevo'
import type { EmailTemplate } from './templates'
import {
  decryptPayload,
  derivePayloadKey,
  encryptPayload,
  isEncryptedPayload,
} from './payloadCrypto'
import { redactError } from './redact'

/**
 * Persistent email notification queue.
 *
 * Flow: template → `enqueue()` (status `queued`, rendered payload stored in
 * the row) → `processQueue()` drains bounded batches, records the provider's
 * message id as `accepted`, and retries transient failures with exponential
 * backoff up to `maxAttempts` (status `retry_scheduled` + `next_attempt_at`).
 * Payloads live in the database, so queued jobs survive server restarts.
 *
 * Provider "accepted" is NOT "delivered" — Brevo's send response only proves
 * acceptance. Delivery confirmation requires the Brevo webhook (or a matching
 * Gmail verification test); the queue therefore never claims delivered.
 */

export interface QueueStats {
  queued: number
  retryScheduled: number
  sending: number
  accepted: number
  delivered: number
  bounced: number
  rejected: number
  failed: number
  canceled: number
}

export interface EnqueueArgs {
  subscriberId: string
  notificationType: EmailNotificationRow['notification_type']
  template: EmailTemplate
  to: { email: string; name: string }
  fromName: string
  alertEventId?: string
  digestId?: string
}

export interface AlertsEmailService {
  enqueue(args: EnqueueArgs): { id: string }
  /**
   * Drains queued/retry jobs. `onlyIds` restricts the pass to specific rows
   * (used for onboarding mail so a signup never waits for, or is starved by,
   * a large backlog).
   */
  processQueue(options?: { limit?: number; onlyIds?: string[] }): Promise<QueueStats>
  /** Idempotency helper: has this subscriber already been sent this event? */
  hasNotificationFor(subscriberId: string, alertEventId: string, types?: string[]): boolean
  /** Encrypts payloads written by an older release (raw links may be present). */
  migrateLegacyPayloads(): number
  /** Clears rendered payloads for old terminal rows (retention). */
  purgeTerminalPayloads(olderThanMs: number): number
  stats(): QueueStats
}

/** Delay before the retry following the (n-1)th attempt. 2 min, capped at 1 h. */
export function retryDelayMs(attempts: number): number {
  const base = 2 * 60_000
  return Math.min(base * 2 ** Math.max(0, attempts - 1), 60 * 60_000)
}

interface StoredPayload {
  to: { email: string; name: string }
  subject: string
  html: string
  text: string
  fromName: string
}

const SENT_STATUSES: EmailStatus[] = ['queued', 'retry_scheduled', 'sending', 'accepted', 'delivered']
const PROVIDER_SENT_STATUSES = "'accepted','delivered','bounced','rejected'"
/** A row claimed by a crashed process is recovered after this window. */
const STALE_SENDING_MS = 15 * 60_000

export function createAlertsEmailService(options: {
  db: AlertsDatabase
  config: AlertsConfig
  provider: EmailProvider | null
  now?: () => number
  log?: (m: string) => void
}): AlertsEmailService {
  const db = options.db
  const config = options.config
  const provider = options.provider
  const now = options.now ?? Date.now
  const log = options.log ?? ((m: string) => console.error(m))
  const payloadKey = derivePayloadKey(config)

  function count(status: EmailStatus): number {
    const row = db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM email_notifications WHERE status=?`,
      status,
    )
    return row?.n ?? 0
  }

  function acceptedToday(): number {
    const dayStart = new Date(now())
    dayStart.setUTCHours(0, 0, 0, 0)
    const row = db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM email_notifications
       WHERE status IN (${PROVIDER_SENT_STATUSES}) AND accepted_at >= ?`,
      dayStart.getTime(),
    )
    return row?.n ?? 0
  }

  function stats(): QueueStats {
    return {
      queued: count('queued'),
      retryScheduled: count('retry_scheduled'),
      sending: count('sending'),
      accepted: count('accepted'),
      delivered: count('delivered'),
      bounced: count('bounced'),
      rejected: count('rejected'),
      failed: count('failed'),
      canceled: count('canceled'),
    }
  }

  return {
    enqueue(args: EnqueueArgs) {
      const id = randomUUID()
      const payload: StoredPayload = {
        to: args.to,
        subject: args.template.subject,
        html: args.template.html,
        text: args.template.text,
        fromName: args.fromName,
      }
      db.run(
        `INSERT INTO email_notifications
           (id, subscriber_id, alert_event_id, digest_id, notification_type,
            provider_message_id, status, attempts, attempted_at, next_attempt_at,
            accepted_at, delivered_at, last_event_at, error_message, payload)
         VALUES (?,?,?,?,?,NULL,'queued',0,NULL,NULL,NULL,NULL,NULL,NULL,?)`,
        id,
        args.subscriberId,
        args.alertEventId ?? null,
        args.digestId ?? null,
        args.notificationType,
        // Rendered emails contain capability URLs. Encrypt the whole payload so
        // a database file/backup leak cannot expose usable tokens (F-01).
        encryptPayload(JSON.stringify(payload), payloadKey),
      )
      return { id }
    },

    migrateLegacyPayloads() {
      const rows = db.all<{ id: string; payload: string }>(
        `SELECT id, payload FROM email_notifications
         WHERE payload != '' AND payload != '{}'`,
      )
      let migrated = 0
      for (const row of rows) {
        if (isEncryptedPayload(row.payload)) continue
        // Only migrate payloads that are valid JSON. Anything else is left for
        // the queue to mark failed rather than silently discarding it.
        try {
          JSON.parse(row.payload)
        } catch {
          continue
        }
        db.run(
          `UPDATE email_notifications SET payload=? WHERE id=?`,
          encryptPayload(row.payload, payloadKey),
          row.id,
        )
        migrated += 1
      }
      if (migrated > 0) {
        log(`[alerts] encrypted ${migrated} legacy email payload(s) at rest`)
      }
      return migrated
    },

    purgeTerminalPayloads(olderThanMs: number) {
      if (olderThanMs <= 0) return 0
      const cutoff = now() - olderThanMs
      const result = db.run(
        `UPDATE email_notifications
         SET payload='{}'
         WHERE payload != '{}'
           AND status IN ('accepted','delivered','bounced','rejected','failed','canceled')
           AND COALESCE(delivered_at, accepted_at, attempted_at, 0) < ?`,
        cutoff,
      )
      return result.changes
    },

    async processQueue(runOptions) {
      const limit = runOptions?.limit ?? 25
      const onlyIds = runOptions?.onlyIds
      if (onlyIds && onlyIds.length === 0) return stats()
      // Crash recovery: a process that died between claiming a row (`sending`)
      // and recording the provider response would otherwise strand it forever.
      // Requeue only rows older than the safety window; provider is not called.
      const recovered = db.run(
        `UPDATE email_notifications
         SET status='queued', attempted_at=NULL, duplicate_risk=1,
             error_message='recovered after a crash; the provider may already have accepted this email'
         WHERE status='sending' AND (attempted_at IS NULL OR attempted_at < ?)`,
        now() - STALE_SENDING_MS,
      )
      if (recovered.changes > 0) {
        log(
          `[alerts] recovered ${recovered.changes} stale 'sending' job(s) as possible duplicates (at-least-once delivery)`,
        )
      }
      if (config.emailSendPaused) {
        log(
          `[alerts] email sending paused (ALERT_EMAIL_SEND_PAUSED); ${count('queued')} queued / ${count('retry_scheduled')} retry jobs left untouched`,
        )
        return stats()
      }
      if (!provider) return stats()

      const t = now()
      const idFilter =
        onlyIds && onlyIds.length > 0 ? ` AND id IN (${onlyIds.map(() => '?').join(',')})` : ''
      const candidates = db.all<EmailNotificationRow>(
        `SELECT * FROM email_notifications
         WHERE status IN ('queued','retry_scheduled')
           AND attempts < ?
           AND (next_attempt_at IS NULL OR next_attempt_at <= ?)${idFilter}
         ORDER BY (attempted_at IS NULL) DESC, next_attempt_at, attempted_at, id
         LIMIT ?`,
        config.monitor.maxAttempts,
        t,
        ...(onlyIds ?? []),
        limit,
      )

      if (candidates.length === 0) return stats()

      const capRemaining = config.monitor.dailyEmailLimit - acceptedToday()
      if (capRemaining <= 0) {
        log(
          `[alerts] daily email limit (${config.monitor.dailyEmailLimit}) reached; ${count('queued')} jobs stay queued for tomorrow`,
        )
        return stats()
      }

      let sent = 0
      for (const row of candidates) {
        if (sent >= capRemaining) break

        let payload: StoredPayload | null = null
        try {
          const decrypted = decryptPayload(row.payload, payloadKey)
          payload = JSON.parse(decrypted ?? row.payload) as StoredPayload
        } catch {
          payload = null
        }
        if (!payload || !payload.to?.email) {
          db.run(
            `UPDATE email_notifications SET status='failed', error_message='stored payload invalid' WHERE id=?`,
            row.id,
          )
          // A digest whose only email can never be rendered must not block its
          // events forever; mark it failed so a later fanout can retry them.
          if (row.digest_id) {
            db.run(`UPDATE digests SET status='failed' WHERE id=?`, row.digest_id)
          }
          continue
        }

        // Atomic claim: only the pass that flips the row out of
        // queued/retry_scheduled may send it. A concurrent pass holds a stale
        // candidate snapshot across `await provider.send`, so an unconditional
        // UPDATE here would let two passes mail the same row.
        const claim = db.run(
          `UPDATE email_notifications
           SET status='sending', attempted_at=?
           WHERE id=? AND status IN ('queued','retry_scheduled') AND attempts < ?`,
          t,
          row.id,
          config.monitor.maxAttempts,
        )
        if (claim.changes === 0) continue
        try {
          const result = await provider.send({
            to: { email: payload.to.email, name: payload.to.name },
            subject: payload.subject,
            html: payload.html,
            text: payload.text,
            // Correlation key for provider-side logs/events. Email APIs do not
            // provide true exactly-once send semantics; see the queue notes.
            idempotencyKey: row.id,
          })
          db.run(
            `UPDATE email_notifications
             SET status='accepted', provider_message_id=?, accepted_at=?, next_attempt_at=NULL,
                 error_message=NULL
             WHERE id=?`,
            result.messageId,
            now(),
            row.id,
          )
          if (row.digest_id) {
            db.run(`UPDATE digests SET status='sent', sent_at=? WHERE id=?`, now(), row.digest_id)
          }
          sent += 1
          // Submission and delivery are different states: this line only
          // records provider acceptance. `delivered` requires a verified Brevo
          // webhook (or a Gmail verification match).
          log(
            `[alerts] email ${row.id} accepted by provider (submission only; delivery not yet confirmed)`,
          )
        } catch (error) {
          const isProviderError = error instanceof EmailProviderError
          const canRetry =
            isProviderError && error.retryable && row.attempts + 1 < config.monitor.maxAttempts
          const message = redactError(error)
          const attempts = row.attempts + 1
          db.run(
            `UPDATE email_notifications
             SET status=?, attempts=?, next_attempt_at=?, error_message=? WHERE id=?`,
            canRetry ? 'retry_scheduled' : 'failed',
            attempts,
            canRetry ? now() + retryDelayMs(attempts) : null,
            message,
            row.id,
          )
          if (!canRetry && row.digest_id) {
            // Permanent failure: release the digest's events for a future
            // fanout instead of leaving them blocked by a `pending` row.
            db.run(`UPDATE digests SET status='failed' WHERE id=?`, row.digest_id)
          }
          if (canRetry) {
            log(
              `[alerts] email ${row.id} attempt ${attempts} failed (retryable, backoff ${Math.round(
                retryDelayMs(attempts) / 60_000,
              )} min): ${message}`,
            )
          } else {
            log(`[alerts] email ${row.id} failed permanently: ${message}`)
          }
          // Auth/config failures are not per-message: stop the batch early.
          if (isProviderError && error.code === 'auth-failed') break
        }
      }

      if (sent === 0) {
        log(`[alerts] queue pass sent 0 of ${candidates.length} candidate jobs (provider down)`)
      }
      return stats()
    },

    hasNotificationFor(subscriberId, alertEventId, types) {
      const typeFilter =
        types && types.length > 0 ? ` AND notification_type IN (${types.map(() => '?').join(',')})` : ''
      const row = db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM email_notifications
         WHERE subscriber_id=? AND alert_event_id=? AND status IN (${SENT_STATUSES.map(() => '?').join(',')})${typeFilter}`,
        subscriberId,
        alertEventId,
        ...SENT_STATUSES,
        ...(types ?? []),
      )
      return (row?.n ?? 0) > 0
    },

    stats,
  }
}
