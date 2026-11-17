import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { AlertsConfig } from './config'
import type { AlertsDatabase, DeliveryTestRow, DeliveryTestStatus, EmailStatus } from './db'
import type { EmailProvider, ProviderHealth } from './providerBrevo'
import { testEmail } from './templates'
import type { GmailClient, GmailStatus } from './gmail'
import { redactError } from './redact'

/**
 * Admin delivery diagnostics:
 * - Brevo account / sender health (cached, never throws),
 * - "Send & Verify Test Email" (one unique message per request, never re-sent
 *   while the UI polls the verification endpoint),
 * - Gmail inbox/Spam search for that unique identifier,
 * - Brevo delivery-webhook processing with authenticity + duplicate handling.
 *
 * Nothing here claims delivery from a successful API call: a test stays
 * "accepted" until a provider webhook or a real Gmail match says otherwise.
 */

export interface DeliveryStats {
  providerSent: number
  accepted: number
  delivered: number
  bounced: number
  rejected: number
  failed: number
  queued: number
  retryScheduled: number
  gmailInbox: number
  gmailSpam: number
  gmailNotFound: number
  gmailUnavailable: number
  pendingVerification: number
  testsTotal: number
  providerEvents: number
  providerEventsLastAt: number | null
}

export interface DiagnosticsService {
  providerHealth(): Promise<ProviderHealth | null>
  gmailStatus(): GmailStatus
  gmailOAuthUrl(): string | null
  completeGmailOAuth(input: { code: string; state: string }): Promise<{ ok: true; email: string | null }>
  disconnectGmail(): Promise<{ revoked: boolean }>
  sendTestEmail(input?: { recipient?: string }): Promise<{
    test: DeliveryTestRow
    reused: boolean
    providerConfigured: boolean
  }>
  verifyTest(id: string): Promise<DeliveryTestRow>
  recentTests(limit?: number): DeliveryTestRow[]
  /** Deletes old provider events and completed delivery-test records (PII retention). */
  purgeOldData(olderThanMs: number): { providerEvents: number; deliveryTests: number }
  stats(): DeliveryStats
  handleBrevoWebhook(payload: unknown): {
    received: number
    processed: number
    duplicates: number
    ignored: number
    updatedEmails: number
    /** Subscribers deactivated because the provider reported spam/bounce/unsubscribe. */
    suppressed: number
  }
}

export class DiagnosticsError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, message: string, status = 400) {
    super(message)
    this.name = 'DiagnosticsError'
    this.code = code
    this.status = status
  }
}

// Long enough to cover provider webhook latency and Gmail polling. Every test
// state (including `not_sent` while the first provider call is in flight) is
// reused inside this window, preventing double-click and concurrent-request
// duplicates.
const TEST_COOLDOWN_MS = 5 * 60_000
/** A failed provider call may be retried after this shorter cooldown. */
const TEST_FAILURE_COOLDOWN_MS = 30_000
const GMAIL_PENDING_MS = 2 * 60_000

function eventKey(provider: string, event: Record<string, unknown>): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        provider,
        event.event ?? '',
        event['message-id'] ?? event.messageId ?? '',
        event.email ?? '',
        event.ts ?? '',
        event.reason ?? '',
      ]),
    )
    .digest('hex')
}

function normalizeMessageId(value: string): string {
  return value.trim().replace(/^<|>$/g, '')
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function createDiagnostics(options: {
  db: AlertsDatabase
  config: AlertsConfig
  provider: EmailProvider | null
  gmail: GmailClient
  now?: () => number
  log?: (message: string) => void
}): DiagnosticsService {
  const db = options.db
  const config = options.config
  const provider = options.provider
  const gmail = options.gmail
  const now = options.now ?? Date.now
  const log = options.log ?? ((message: string) => console.error(message))

  let healthCache: { at: number; value: ProviderHealth | null } | null = null

  function getTest(id: string): DeliveryTestRow | undefined {
    return db.get<DeliveryTestRow>(`SELECT * FROM delivery_tests WHERE id=?`, id)
  }

  function count(sql: string): number {
    return db.get<{ n: number }>(sql)?.n ?? 0
  }

  function updateEmailStatusByMessageId(messageId: string, status: EmailStatus, eventAt: number): number {
    const normalized = normalizeMessageId(messageId)
    const row = db.get<{ id: string; status: EmailStatus }>(
      `SELECT id, status FROM email_notifications
       WHERE provider_message_id=? OR provider_message_id=? OR provider_message_id=?
       LIMIT 1`,
      messageId,
      normalized,
      `<${normalized}>`,
    )
    if (!row) return 0
    // Delivery is terminal evidence: a later bounce/webhook must not erase it.
    if (row.status === 'delivered' && status !== 'delivered') return 0
    const result = db.run(
      `UPDATE email_notifications
       SET status=?, last_event_at=?,
           delivered_at=CASE WHEN ?='delivered' THEN ? ELSE delivered_at END
       WHERE id=?`,
      status,
      eventAt,
      status,
      eventAt,
      row.id,
    )
    if (result.changes > 0 && status === 'delivered') {
      log(`[alerts] delivery confirmed by provider webhook for email ${row.id}`)
    }
    return result.changes
  }

  /**
   * Provider-reported suppression.
   *
   * A spam complaint, a hard bounce or a Brevo-side unsubscribe means the
   * mailbox must never receive another automated alert. Previously those events
   * were only recorded in `provider_events`, so a complained address kept its
   * subscription and kept receiving mail — the fastest route to a damaged
   * sender reputation (and, with a free shared-IP sender, to delivery failures
   * for every other subscriber).
   *
   * Deactivation is idempotent and never deletes anything: the subscriber row
   * stays for audit, queued mail is cancelled, and a future explicit
   * re-subscribe (with fresh verification) can reactivate it.
   */
  function suppressSubscriber(subscriberId: string, reason: string, at: number): number {
    const deactivated = db.run(
      `UPDATE subscribers SET is_active=0, updated_at=? WHERE id=? AND is_active=1`,
      at,
      subscriberId,
    ).changes
    const canceled = db.run(
      `UPDATE email_notifications
       SET status='canceled', next_attempt_at=NULL, error_message=?
       WHERE subscriber_id=? AND status IN ('queued','sending','retry_scheduled')`,
      `suppressed by provider event: ${reason}`,
      subscriberId,
    ).changes
    if (deactivated > 0 || canceled > 0) {
      log(
        `[alerts] subscriber suppressed after provider event "${reason}" (deactivated=${deactivated}, canceled=${canceled})`,
      )
    }
    return deactivated
  }

  async function searchGmail(test: DeliveryTestRow): Promise<{
    found: boolean
    location: 'inbox' | 'spam' | null
    unavailable: boolean
  }> {
    if (!gmail.status().connected) {
      return { found: false, location: null, unavailable: true }
    }
    try {
      const result = await gmail.search(test.identifier, { sinceMs: test.created_at })
      return { found: result.found, location: result.location, unavailable: false }
    } catch (error) {
      log(
        `[alerts] gmail verification failed: ${redactError(error)}`,
      )
      return { found: false, location: null, unavailable: true }
    }
  }

  return {
    async providerHealth() {
      if (healthCache && now() - healthCache.at < 60_000) return healthCache.value
      if (!provider?.health) {
        healthCache = { at: now(), value: null }
        return null
      }
      const value = await provider.health()
      healthCache = { at: now(), value }
      return value
    },

    gmailStatus() {
      return gmail.status()
    },

    gmailOAuthUrl() {
      return gmail.oauthUrl()
    },

    completeGmailOAuth(input) {
      return gmail.completeOAuth(input)
    },

    disconnectGmail() {
      return gmail.disconnect()
    },

    async sendTestEmail(input) {
      if (!provider) {
        throw new DiagnosticsError(
          'provider-not-configured',
          'Brevo is not configured. Set EMAIL_PROVIDER=brevo, EMAIL_API_KEY and a verified EMAIL_FROM_ADDRESS.',
          503,
        )
      }

      // Explicit, default-off opt-in. The global queue pause does not cover the
      // admin test path (unpausing just to test would release real mail), so
      // this separate gate is what prevents an accidental live send.
      if (!config.testSendEnabled) {
        throw new DiagnosticsError(
          'test-send-disabled',
          'Test email sending is disabled. Set ALERT_TEST_SEND_ENABLED=1 in the server environment to enable the admin test action.',
          403,
        )
      }

      // F-05: the admin API cannot mail an arbitrary address. Only the single
      // recipient explicitly approved in ALERT_TEST_RECIPIENT is allowed.
      const approvedRecipient = config.testRecipient.trim().toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(approvedRecipient)) {
        throw new DiagnosticsError(
          'test-recipient-not-configured',
          'ALERT_TEST_RECIPIENT must be set to a valid, approved test mailbox before sending.',
          503,
        )
      }
      const requested = input?.recipient?.trim().toLowerCase()
      if (requested && requested !== approvedRecipient) {
        throw new DiagnosticsError(
          'recipient-not-approved',
          'Test emails may only be sent to the pre-approved ALERT_TEST_RECIPIENT mailbox.',
          403,
        )
      }
      const recipient = approvedRecipient

      // Guard: never send a second test while a recent one exists for this
      // recipient. Including every status is important: a concurrent request
      // can observe `not_sent` while the first provider call is still in flight,
      // and Gmail verification can already have changed the status to inbox,
      // spam, unavailable or not-found.
      const previous = db.get<DeliveryTestRow>(
        `SELECT * FROM delivery_tests
         WHERE recipient=? AND created_at >= ? AND status != 'api_failed'
         ORDER BY created_at DESC LIMIT 1`,
        recipient,
        now() - TEST_COOLDOWN_MS,
      )
      if (previous) {
        return { test: previous, reused: true, providerConfigured: true }
      }
      // A failed provider call should be retryable, but not in a tight loop.
      const recentFailure = db.get<DeliveryTestRow>(
        `SELECT * FROM delivery_tests
         WHERE recipient=? AND status='api_failed' AND created_at >= ?
         ORDER BY created_at DESC LIMIT 1`,
        recipient,
        now() - TEST_FAILURE_COOLDOWN_MS,
      )
      if (recentFailure) {
        return { test: recentFailure, reused: true, providerConfigured: true }
      }

      const identifier = `AG-${now().toString(36).toUpperCase()}-${randomBytes(4).toString('hex').toUpperCase()}`
      const id = randomUUID()
      const template = testEmail({
        identifier,
        recipient,
        sentAt: now(),
        ctx: {
          appBaseUrl: config.appBaseUrl,
          fromName: config.fromName,
          unsubscribeUrl: `${config.appBaseUrl}/alerts`,
        },
      })

      db.run(
        `INSERT INTO delivery_tests
           (id, identifier, recipient, subject, provider_message_id, status, created_at,
            accepted_at, gmail_checked_at, gmail_found_at, gmail_location, error_message)
         VALUES (?,?,?,?,NULL,'not_sent',?,NULL,NULL,NULL,NULL,NULL)`,
        id,
        identifier,
        recipient,
        template.subject,
        now(),
      )

      try {
        const sent = await provider.send({
          to: { email: recipient, name: 'AirGuard test inbox' },
          subject: template.subject,
          html: template.html,
          text: template.text,
        })
        db.run(
          `UPDATE delivery_tests
           SET status='accepted', provider_message_id=?, accepted_at=?, error_message=NULL
           WHERE id=?`,
          sent.messageId,
          now(),
          id,
        )
        const test = getTest(id)
        if (!test) throw new Error('test record disappeared')
        return { test, reused: false, providerConfigured: true }
      } catch (error) {
        const message = redactError(error, 400)
        db.run(
          `UPDATE delivery_tests SET status='api_failed', error_message=? WHERE id=?`,
          message,
          id,
        )
        const test = getTest(id)
        if (!test) throw new Error('test record disappeared')
        return { test, reused: false, providerConfigured: true }
      }
    },

    async verifyTest(id) {
      const test = getTest(id)
      if (!test) throw new DiagnosticsError('not-found', 'Test email record not found.', 404)
      if (test.status === 'api_failed' || test.status === 'not_sent') return test

      const result = await searchGmail(test)
      const checkedAt = now()

      if (result.unavailable) {
        db.run(
          `UPDATE delivery_tests SET status='gmail_unavailable', gmail_checked_at=? WHERE id=?`,
          checkedAt,
          id,
        )
        return getTest(id) ?? test
      }

      if (result.found) {
        const status: DeliveryTestStatus = result.location === 'spam' ? 'gmail_spam' : 'gmail_inbox'
        db.run(
          `UPDATE delivery_tests
           SET status=?, gmail_checked_at=?, gmail_found_at=?, gmail_location=?
           WHERE id=?`,
          status,
          checkedAt,
          checkedAt,
          result.location,
          id,
        )
        return getTest(id) ?? test
      }

      const age = checkedAt - (test.accepted_at ?? test.created_at)
      const status: DeliveryTestStatus = age < GMAIL_PENDING_MS ? 'gmail_pending' : 'gmail_not_found'
      db.run(
        `UPDATE delivery_tests SET status=?, gmail_checked_at=? WHERE id=?`,
        status,
        checkedAt,
        id,
      )
      return getTest(id) ?? test
    },

    recentTests(limit = 10) {
      return db.all<DeliveryTestRow>(
        `SELECT * FROM delivery_tests ORDER BY created_at DESC LIMIT ?`,
        limit,
      )
    },

    purgeOldData(olderThanMs) {
      if (olderThanMs <= 0) return { providerEvents: 0, deliveryTests: 0 }
      const cutoff = now() - olderThanMs
      // Provider event payloads include recipient addresses. Completed test
      // records include the test mailbox. Neither is needed for long.
      const providerEvents = db.run(
        `DELETE FROM provider_events WHERE received_at < ?`,
        cutoff,
      ).changes
      const deliveryTests = db.run(
        `DELETE FROM delivery_tests
         WHERE created_at < ?
           AND status IN ('delivered','gmail_inbox','gmail_spam','gmail_not_found','gmail_unavailable','api_failed')`,
        cutoff,
      ).changes
      return { providerEvents, deliveryTests }
    },

    stats() {
      return {
        providerSent: count(
          `SELECT COUNT(*) AS n FROM email_notifications WHERE status IN ('accepted','delivered','bounced','rejected')`,
        ),
        accepted: count(`SELECT COUNT(*) AS n FROM email_notifications WHERE status='accepted'`),
        delivered: count(`SELECT COUNT(*) AS n FROM email_notifications WHERE status='delivered'`),
        bounced: count(`SELECT COUNT(*) AS n FROM email_notifications WHERE status='bounced'`),
        rejected: count(`SELECT COUNT(*) AS n FROM email_notifications WHERE status='rejected'`),
        failed: count(`SELECT COUNT(*) AS n FROM email_notifications WHERE status='failed'`),
        queued: count(`SELECT COUNT(*) AS n FROM email_notifications WHERE status='queued'`),
        retryScheduled: count(
          `SELECT COUNT(*) AS n FROM email_notifications WHERE status='retry_scheduled'`,
        ),
        gmailInbox: count(`SELECT COUNT(*) AS n FROM delivery_tests WHERE status='gmail_inbox'`),
        gmailSpam: count(`SELECT COUNT(*) AS n FROM delivery_tests WHERE status='gmail_spam'`),
        gmailNotFound: count(`SELECT COUNT(*) AS n FROM delivery_tests WHERE status='gmail_not_found'`),
        gmailUnavailable: count(
          `SELECT COUNT(*) AS n FROM delivery_tests WHERE status='gmail_unavailable'`,
        ),
        pendingVerification: count(
          `SELECT COUNT(*) AS n FROM delivery_tests WHERE status IN ('accepted','delivered','gmail_pending')`,
        ),
        testsTotal: count(`SELECT COUNT(*) AS n FROM delivery_tests`),
        providerEvents: count(`SELECT COUNT(*) AS n FROM provider_events`),
        providerEventsLastAt:
          db.get<{ t: number | null }>(`SELECT MAX(received_at) AS t FROM provider_events`)?.t ?? null,
      }
    },

    handleBrevoWebhook(payload) {
      const rawEvents: unknown[] = Array.isArray(payload)
        ? payload
        : Array.isArray((asRecord(payload) ?? {})['events'])
          ? ((payload as { events: unknown[] }).events)
          : [payload]

      let processed = 0
      let duplicates = 0
      let ignored = 0
      let updatedEmails = 0
      let suppressed = 0

      // Events that mean "stop emailing this mailbox". `soft_bounce` and
      // `deferred` are deliberately excluded: they are temporary.
      const SUPPRESSING_EVENTS = new Set([
        'spam',
        'complaint',
        'unsubscribed',
        'hard_bounce',
        'hardbounce',
        'bounce',
        'blocked',
        'invalid',
        'invalid_email',
        'invalidemail',
      ])

      for (const raw of rawEvents) {
        const event = asRecord(raw)
        if (!event) {
          ignored += 1
          continue
        }
        const type = String(event.event ?? '').toLowerCase()
        const messageIdRaw = event['message-id'] ?? event.messageId
        const messageId = typeof messageIdRaw === 'string' ? normalizeMessageId(messageIdRaw) : null
        const key = eventKey('brevo', event)
        const receivedAt = now()

        // F-07: record the provider event and apply every derived status change
        // in one SQLite transaction. If the update fails, the event row rolls
        // back too, so Brevo's retry can process it again instead of losing it.
        const outcome = db.transaction(():
          | { kind: 'duplicate' | 'ignored'; updated: 0; suppressed: 0 }
          | { kind: 'processed'; updated: number; suppressed: number } => {
          const inserted = db.run(
            `INSERT OR IGNORE INTO provider_events
               (provider, event_key, message_id, event, email, reason, payload, received_at)
             VALUES ('brevo',?,?,?,?,?,?,?)`,
            key,
            messageId,
            type || 'unknown',
            typeof event.email === 'string' ? event.email : null,
            typeof event.reason === 'string' ? event.reason : null,
            JSON.stringify(event).slice(0, 4_000),
            receivedAt,
          )
          if (inserted.changes === 0) return { kind: 'duplicate', updated: 0, suppressed: 0 }
          if (!messageId) return { kind: 'ignored', updated: 0, suppressed: 0 }

          let status: EmailStatus | null = null
          if (type === 'delivered') status = 'delivered'
          else if (type === 'hard_bounce' || type === 'hardbounce' || type === 'bounce')
            status = 'bounced'
          else if (
            type === 'blocked' ||
            type === 'invalid' ||
            type === 'invalid_email' ||
            type === 'invalidemail' ||
            type === 'error'
          )
            status = 'rejected'
          // opened / clicked / spam / deferred / soft_bounce: recorded, no status downgrade.

          const eventAt = typeof event.ts === 'number' ? event.ts * 1_000 : receivedAt
          let updated = 0
          if (status) {
            updated = updateEmailStatusByMessageId(messageId, status, eventAt)
            if (status === 'delivered') {
              // Stored test message ids keep Brevo's angle brackets; the webhook
              // value is normalized. Match both forms (and the raw event value).
              db.run(
                `UPDATE delivery_tests
                 SET status=CASE WHEN status IN ('gmail_inbox','gmail_spam') THEN status ELSE 'delivered' END
                 WHERE provider_message_id IN (?, ?, ?)`,
                messageId,
                `<${messageId}>`,
                String(event['message-id'] ?? event.messageId ?? ''),
              )
            }
          }

          // Spam complaints, hard bounces and provider unsubscribes deactivate
          // the matching subscriber immediately (see suppressSubscriber()).
          let suppressedRows = 0
          if (SUPPRESSING_EVENTS.has(type)) {
            const address = typeof event.email === 'string' ? event.email.trim().toLowerCase() : ''
            if (address) {
              const subscriber = db.get<{ id: string }>(
                `SELECT id FROM subscribers WHERE lower(email)=? LIMIT 1`,
                address,
              )
              if (subscriber) suppressedRows = suppressSubscriber(subscriber.id, type, receivedAt)
            }
          }

          return { kind: 'processed', updated, suppressed: suppressedRows }
        })

        if (outcome.kind === 'duplicate') duplicates += 1
        else {
          processed += 1
          if (outcome.kind === 'ignored') ignored += 1
          updatedEmails += outcome.updated
          suppressed += outcome.suppressed
        }
      }

      log(
        `[alerts] brevo webhook: ${processed} processed, ${duplicates} duplicate(s), ${updatedEmails} email row(s) updated, ${suppressed} subscriber(s) suppressed`,
      )
      return {
        received: rawEvents.length,
        processed,
        duplicates,
        ignored,
        updatedEmails,
        suppressed,
      }
    },
  }
}
