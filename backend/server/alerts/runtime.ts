import { createAlertsEmailService, type AlertsEmailService } from './emailService'
import { createBrevoProvider, type EmailProvider, type ProviderHealth } from './providerBrevo'
import type { AlertsConfig } from './config'
import { openAlertsDatabase, type AlertsDatabase } from './db'
import { createDigestEngine, type DigestEngine } from './digests'
import { createMonitor, type AlertsMonitor } from './monitor'
import { createGmailClient, type GmailClient, type GmailStatus } from './gmail'
import { createDiagnostics, type DiagnosticsService } from './diagnostics'
import { createDailyDigest, type DailyDigestEngine } from './dailyDigest'
import { createCronRunner, type CronRunner } from './cron'
import { pruneRateLimits } from './rateLimitDb'
import { hashToken, issueToken, type TokenPurpose } from './tokens'
import { randomUUID } from 'node:crypto'
import { CITIES } from '../../../shared/data/cities'

/**
 * Wires the alert subsystem together: database, email provider, monitor,
 * digest engine and token service. Every external effect (clock, fetch,
 * dataset loader, provider) is injectable so tests run fully offline.
 */

export interface AlertsRuntime {
  db: AlertsDatabase
  config: AlertsConfig
  emailService: AlertsEmailService
  digestEngine: DigestEngine
  monitor: AlertsMonitor
  dailyDigest: DailyDigestEngine
  /** One-shot scheduler pass for serverless hosts (see server/alerts/cron.ts). */
  cron: CronRunner
  provider: EmailProvider | null
  gmail: GmailClient
  diagnostics: DiagnosticsService

  /** Issues (or reuses) an expiring manage/unsubscribe token's RAW value. */
  issueLinkToken(subscriberId: string, purpose: 'manage' | 'unsubscribe'): string
  /** Issues a one-time verification token; returns the raw value + expiry. */
  issueVerificationToken(subscriberId: string): { token: string; expiresAt: number }
  /**
   * Validates a verify token WITHOUT consuming it. Used by the GET landing
   * request so email link scanners/prefetchers cannot burn the one-time token.
   */
  validateVerifyToken(token: string): { subscriberId: string } | null
  /** Consumes a one-time verify token by hash; returns subscriber id or null. */
  consumeVerifyToken(token: string): { subscriberId: string } | null
  /** Looks up an unexpired, non-used token by raw value (manage/unsubscribe). */
  lookupToken(token: string, purpose: TokenPurpose): { subscriberId: string } | null
  /**
   * Marks a manage/unsubscribe token as used. Unsubscribe links must be
   * single-use: without this, re-subscribing the same address would make every
   * previously delivered unsubscribe link valid again.
   */
  consumeLinkToken(token: string, purpose: 'manage' | 'unsubscribe'): boolean

  schedulerState: { running: boolean; lastAttemptAt: number | null }
  startScheduler(): void
  stopScheduler(): void

  /** Admin dashboard summary (never served without ADMIN_TOKEN auth). */
  adminStats(): unknown
  /** Live provider/Gmail probes (async, cached by the diagnostics service). */
  adminHealth(): Promise<{ provider: ProviderHealth | null; gmail: GmailStatus }>
}

export interface CreateRuntimeOptions {
  config: AlertsConfig
  log?: (m: string) => void
  inject?: {
    db?: AlertsDatabase
    provider?: EmailProvider | null
    emailService?: AlertsEmailService
    digestEngine?: DigestEngine
    monitor?: AlertsMonitor
    dailyDigest?: DailyDigestEngine
  }
}

function defaultProvider(config: AlertsConfig, log: (m: string) => void): EmailProvider | null {
  if (config.provider !== 'brevo' || !config.emailApiKey) return null
  return createBrevoProvider({
    apiKey: config.emailApiKey,
    fromAddress: config.fromAddress,
    fromName: config.fromName,
    log,
  })
}

function purposeSecret(config: AlertsConfig, purpose: TokenPurpose): string {
  return purpose === 'verify' ? config.verificationSecret : config.unsubscribeSecret
}

export function createAlertsRuntime(options: CreateRuntimeOptions, log: (m: string) => void = () => {}): AlertsRuntime {
  const config = options.config
  const inject = options.inject ?? {}
  const db = inject.db ?? openAlertsDatabase(config.dbFile, log, config.turso)
  const provider = inject.provider !== undefined ? inject.provider : defaultProvider(config, log)

  const schedulerState = { running: false, lastAttemptAt: null as number | null }
  // In-memory cache of RAW link tokens so multiple emails for the same
  // subscriber reuse one expiring token instead of adding a row per email.
  // Cached tokens are never invalidated by another send: every issued link is
  // inserted alongside the previous ones (see issueLinkToken), because another
  // serverless instance with a cold cache may mint its own token at any time
  // and deleting the old row would silently kill links already in inboxes.
  const linkTokenCache = new Map<string, { raw: string; expiresAt: number }>()
  let timer: ReturnType<typeof setInterval> | null = null
  let runInFlight = false

  const emailService =
    inject.emailService ??
    createAlertsEmailService({ db, config, provider, log })

  // F-01: legacy rows may contain plaintext capability URLs. Encrypt them
  // before any queue processing so a backup/database read cannot expose tokens.
  if (!inject.emailService) emailService.migrateLegacyPayloads()

  const digestEngine =
    inject.digestEngine ??
    createDigestEngine({
      db,
      config,
      emailService,
      buildUnsubscribeUrl: (subscriberId) => {
        const token = runtime.issueLinkToken(subscriberId, 'unsubscribe')
        return `${config.appBaseUrl}/unsubscribe?token=${encodeURIComponent(token)}`
      },
      log,
    })

  const monitor =
    inject.monitor ??
    createMonitor({
      db,
      config,
      log,
    })

  const dailyDigest =
    inject.dailyDigest ??
    createDailyDigest({
      db,
      config,
      emailService,
      buildUnsubscribeUrl: (subscriberId) => {
        const token = runtime.issueLinkToken(subscriberId, 'unsubscribe')
        return `${config.appBaseUrl}/unsubscribe?token=${encodeURIComponent(token)}`
      },
      log,
    })

  const gmail = createGmailClient({ db, config, log })
  const diagnostics = createDiagnostics({ db, config, provider, gmail, log })

  // F-08: retention. Purge rendered payloads once terminal rows are old enough
  // and remove old provider/test metadata that contains recipient addresses.
  const retentionMs = config.retentionDays * 86_400_000
  const auditRetentionMs = config.auditLogRetentionDays * 86_400_000
  const runRetention = () => {
    if (retentionMs > 0) {
      emailService.purgeTerminalPayloads(retentionMs)
      diagnostics.purgeOldData(retentionMs)
    }
    // F-13: bound the audit trail so failed-auth noise cannot grow unbounded.
    if (auditRetentionMs > 0) {
      db.run(`DELETE FROM audit_log WHERE created_at < ?`, Date.now() - auditRetentionMs)
    }
    // Shared rate-limit counters only matter for the current window.
    pruneRateLimits(db, Date.now(), 48 * 60 * 60_000)
  }
  runRetention()

  const cron = createCronRunner({
    db,
    config,
    monitor,
    digestEngine,
    emailService,
    dailyDigest,
    runRetention,
    log,
  })

  const runtime: AlertsRuntime = {
    db,
    config,
    emailService,
    digestEngine,
    monitor,
    dailyDigest,
    cron,
    provider,
    gmail,
    diagnostics,

    issueLinkToken(subscriberId: string, purpose: 'manage' | 'unsubscribe'): string {
      const cacheKey = `${subscriberId}:${purpose}`
      const cached = linkTokenCache.get(cacheKey)
      const ttl = config.unsubscribeTtlMs
      if (cached && cached.expiresAt > Date.now() + 60_000) {
        // A route may have consumed/revoked this token since it entered the
        // cache. Confirm its row is still live before placing it in another
        // email; otherwise re-subscription could receive a dead link.
        const cachedHash = hashToken(cached.raw, purposeSecret(config, purpose), purpose)
        const live = db.get<{ live: number }>(
          `SELECT 1 AS live FROM security_tokens
           WHERE token_hash=? AND purpose=? AND used_at IS NULL AND expires_at>?`,
          cachedHash,
          purpose,
          Date.now(),
        )
        if (live?.live === 1) return cached.raw
        linkTokenCache.delete(cacheKey)
      }
      const issued = issueToken({ secret: purposeSecret(config, purpose), purpose, ttlMs: ttl })
      const now = Date.now()
      // Do NOT delete previously issued tokens here. Another instance (or a
      // cold-started function) can issue its own token at any moment; deleting
      // unused rows would make links in already-delivered email silently
      // invalid. Each token expires on its own and housekeeping purges the
      // expired rows, so the table stays bounded.
      db.run(
        `INSERT INTO security_tokens (id, subscriber_id, token_hash, purpose, expires_at, used_at, created_at)
         VALUES (?,?,?,?,?,NULL,?)`,
        randomUUID(),
        subscriberId,
        issued.tokenHash,
        purpose,
        issued.expiresAt,
        now,
      )
      linkTokenCache.set(cacheKey, { raw: issued.token, expiresAt: issued.expiresAt })
      return issued.token
    },

    issueVerificationToken(subscriberId: string): { token: string; expiresAt: number } {
      const issued = issueToken({
        secret: purposeSecret(config, 'verify'),
        purpose: 'verify',
        ttlMs: config.verificationTtlMs,
      })
      db.run(
        `DELETE FROM security_tokens WHERE subscriber_id=? AND purpose='verify' AND used_at IS NULL`,
        subscriberId,
      )
      db.run(
        `INSERT INTO security_tokens (id, subscriber_id, token_hash, purpose, expires_at, used_at, created_at)
         VALUES (?,?,?,'verify',?,NULL,?)`,
        randomUUID(),
        subscriberId,
        issued.tokenHash,
        issued.expiresAt,
        Date.now(),
      )
      return { token: issued.token, expiresAt: issued.expiresAt }
    },

    validateVerifyToken(token: string) {
      if (!config.verificationSecret) return null
      const hash = hashToken(token, config.verificationSecret, 'verify')
      const row = db.get<{ subscriber_id: string; expires_at: number }>(
        `SELECT subscriber_id, expires_at FROM security_tokens
         WHERE token_hash=? AND purpose='verify' AND used_at IS NULL`,
        hash,
      )
      if (!row) return null
      if (row.expires_at < Date.now()) return null
      const subscriber = db.get<{ is_active: number; email_verified: number }>(
        `SELECT is_active, email_verified FROM subscribers WHERE id=?`,
        row.subscriber_id,
      )
      if (!subscriber?.is_active) return null
      // Already verified means the link has been used (or the account was
      // verified elsewhere); treat it as no longer valid for confirmation.
      if (subscriber.email_verified === 1) return null
      return { subscriberId: row.subscriber_id }
    },

    consumeVerifyToken(token: string) {
      if (!config.verificationSecret) return null
      const hash = hashToken(token, config.verificationSecret, 'verify')
      const row = db.get<{ id: string; subscriber_id: string; expires_at: number }>(
        `SELECT id, subscriber_id, expires_at FROM security_tokens
         WHERE token_hash=? AND purpose='verify' AND used_at IS NULL`,
        hash,
      )
      if (!row) return null
      if (row.expires_at < Date.now()) {
        db.run(`UPDATE security_tokens SET used_at=? WHERE id=?`, Date.now(), row.id)
        return null
      }
      db.run(`UPDATE security_tokens SET used_at=? WHERE id=?`, Date.now(), row.id)
      // Activates the subscriber + clears pending verification state.
      db.run(
        `UPDATE subscribers
         SET email_verified=1, verification_token_hash=NULL, verification_expires_at=NULL, updated_at=?
         WHERE id=? AND is_active=1`,
        Date.now(),
        row.subscriber_id,
      )
      return { subscriberId: row.subscriber_id }
    },

    lookupToken(token: string, purpose: TokenPurpose) {
      const secret = config.unsubscribeSecret
      if (!secret) return null
      const hash = hashToken(token, secret, purpose as 'unsubscribe' | 'manage')
      const row = db.get<{ subscriber_id: string; expires_at: number }>(
        `SELECT subscriber_id, expires_at FROM security_tokens
         WHERE token_hash=? AND purpose=? AND used_at IS NULL`,
        hash,
        purpose,
      )
      if (!row) return null
      if (row.expires_at < Date.now()) return null
      const subscriber = db.get<{ is_active: number }>(
        `SELECT is_active FROM subscribers WHERE id=?`,
        row.subscriber_id,
      )
      if (!subscriber?.is_active) return null
      return { subscriberId: row.subscriber_id }
    },

    consumeLinkToken(token: string, purpose: 'manage' | 'unsubscribe') {
      const secret = config.unsubscribeSecret
      if (!secret) return false
      const hash = hashToken(token, secret, purpose)
      const result = db.run(
        `UPDATE security_tokens SET used_at=?
         WHERE token_hash=? AND purpose=? AND used_at IS NULL`,
        Date.now(),
        hash,
        purpose,
      )
      return result.changes > 0
    },

    schedulerState,
    startScheduler() {
      if (config.schedulerDisabled || schedulerState.running) return
      schedulerState.running = true
      const tick = async () => {
        if (runInFlight) return // no overlapping jobs
        runInFlight = true
        schedulerState.lastAttemptAt = Date.now()
        try {
          const result = await monitor.runOnce()
          monitor.housekeeping()
          digestEngine.fanout(result.newEvents)
          await emailService.processQueue()
          runRetention()
        } catch (error) {
          log(`[alerts] scheduler tick failed: ${error instanceof Error ? error.message : 'unknown'}`)
        } finally {
          runInFlight = false
        }
      }
      timer = setInterval(() => void tick(), config.monitor.intervalMs)
      // Kick off immediately so the first run doesn't wait a full interval.
      void tick()
      log(`[alerts] scheduler started (every ${Math.round(config.monitor.intervalMs / 60_000)} min)`)
    },
    stopScheduler() {
      if (timer) clearInterval(timer)
      timer = null
      schedulerState.running = false
    },

    async adminHealth() {
      const [provider, gmailState] = await Promise.all([
        diagnostics.providerHealth(),
        Promise.resolve(diagnostics.gmailStatus()),
      ])
      return { provider, gmail: gmailState }
    },

    adminStats() {
      const counts = (sql: string, ...params: unknown[]) => {
        const row = db.get<{ n: number }>(sql, ...params)
        return row?.n ?? 0
      }
      const lastRun = db.get<{
        started_at: number
        finished_at: number | null
        status: string
        events_detected: number
        note: string | null
      }>(
        `SELECT started_at, finished_at, status, events_detected, note FROM monitor_runs ORDER BY started_at DESC LIMIT 1`,
      )
      const divisionRows = db.all<{
        divisionId: string | null
        verifiedActive: number
        unverifiedActive: number
        active: number
      }>(
        `SELECT selected_division AS divisionId,
                SUM(CASE WHEN email_verified=1 THEN 1 ELSE 0 END) AS verifiedActive,
                SUM(CASE WHEN email_verified=0 THEN 1 ELSE 0 END) AS unverifiedActive,
                COUNT(*) AS active
         FROM subscribers
         WHERE coverage_type='division' AND is_active=1
         GROUP BY selected_division`,
      )
      const divisionMap = new Map(divisionRows.map((row) => [row.divisionId ?? '', row]))
      const divisionCounts = CITIES.map((city) => {
        const row = divisionMap.get(city.id)
        return {
          id: city.id,
          name: city.name,
          verifiedActive: row?.verifiedActive ?? 0,
          unverifiedActive: row?.unverifiedActive ?? 0,
          active: row?.active ?? 0,
        }
      })

      return {
        scheduler: {
          running: schedulerState.running,
          disabled: config.schedulerDisabled,
          intervalMs: config.monitor.intervalMs,
          lastAttemptAt: schedulerState.lastAttemptAt,
          inFlight: runInFlight,
          nextRunAt: schedulerState.lastAttemptAt
            ? schedulerState.lastAttemptAt + config.monitor.intervalMs
            : lastRun?.finished_at
              ? lastRun.finished_at + config.monitor.intervalMs
              : null,
          providerConfigured: Boolean(provider),
          lastRun,
        },
        cron: {
          secretConfigured: Boolean(config.cronSecret),
          dailyDigestEnabled: config.dailyDigestEnabled,
          lastRun: db.get<{
            job: string
            started_at: number
            finished_at: number | null
            status: string
            note: string | null
          }>(
            `SELECT job, started_at, finished_at, status, note
             FROM cron_runs ORDER BY started_at DESC LIMIT 1`,
          ),
          recent: db.all<{
            job: string
            started_at: number
            finished_at: number | null
            status: string
            note: string | null
          }>(
            `SELECT job, started_at, finished_at, status, note
             FROM cron_runs ORDER BY started_at DESC LIMIT 10`,
          ),
          dailyDigests: counts(
            `SELECT COUNT(*) AS n FROM email_notifications WHERE notification_type='daily_digest'`,
          ),
        },
        subscribers: {
          total: counts(`SELECT COUNT(*) AS n FROM subscribers`),
          verified: counts(
            `SELECT COUNT(*) AS n FROM subscribers WHERE email_verified=1 AND is_active=1`,
          ),
          active: counts(`SELECT COUNT(*) AS n FROM subscribers WHERE is_active=1`),
          unverified: counts(
            `SELECT COUNT(*) AS n FROM subscribers WHERE email_verified=0 AND is_active=1`,
          ),
          unsubscribed: counts(`SELECT COUNT(*) AS n FROM subscribers WHERE is_active=0`),
          divisionCoverage: counts(
            `SELECT COUNT(*) AS n FROM subscribers WHERE coverage_type='division'`,
          ),
          divisionVerified: counts(
            `SELECT COUNT(*) AS n FROM subscribers
             WHERE coverage_type='division' AND email_verified=1 AND is_active=1`,
          ),
          allPunjabCoverage: counts(
            `SELECT COUNT(*) AS n FROM subscribers WHERE coverage_type='all'`,
          ),
          allPunjabVerified: counts(
            `SELECT COUNT(*) AS n FROM subscribers
             WHERE coverage_type='all' AND email_verified=1 AND is_active=1`,
          ),
          divisionCounts,
        },
        alertRules: {
          warningAqi: config.monitor.thresholds.warningAqi,
          criticalAqi: config.monitor.thresholds.criticalAqi,
          hysteresisAqi: config.monitor.hysteresisAqi,
          confirmReadings: config.monitor.confirmReadings,
        },
        eventSummary: {
          total: counts(`SELECT COUNT(*) AS n FROM alert_events`),
          active: counts(`SELECT COUNT(*) AS n FROM alert_events WHERE status='active'`),
          threshold: counts(`SELECT COUNT(*) AS n FROM alert_events WHERE event_type='threshold'`),
          escalation: counts(
            `SELECT COUNT(*) AS n FROM alert_events WHERE event_type='escalation'`,
          ),
          recovery: counts(`SELECT COUNT(*) AS n FROM alert_events WHERE event_type='recovery'`),
        },
        events: db.all(
          `SELECT id, division_id, event_type, severity, aqi_value, aqi_standard, primary_pollutant,
                  data_source, observed_at, detected_at, status
           FROM alert_events ORDER BY detected_at DESC LIMIT 20`,
        ),
        digests: db.all(
          `SELECT id, subscriber_id, status, created_at, sent_at, included_event_ids
           FROM digests ORDER BY created_at DESC LIMIT 10`,
        ),
        emails: {
          paused: config.emailSendPaused,
          queued: counts(`SELECT COUNT(*) AS n FROM email_notifications WHERE status='queued'`),
          retryScheduled: counts(
            `SELECT COUNT(*) AS n FROM email_notifications WHERE status='retry_scheduled'`,
          ),
          sending: counts(`SELECT COUNT(*) AS n FROM email_notifications WHERE status='sending'`),
          accepted: counts(`SELECT COUNT(*) AS n FROM email_notifications WHERE status='accepted'`),
          delivered: counts(`SELECT COUNT(*) AS n FROM email_notifications WHERE status='delivered'`),
          bounced: counts(`SELECT COUNT(*) AS n FROM email_notifications WHERE status='bounced'`),
          rejected: counts(`SELECT COUNT(*) AS n FROM email_notifications WHERE status='rejected'`),
          failed: counts(`SELECT COUNT(*) AS n FROM email_notifications WHERE status='failed'`),
          canceled: counts(`SELECT COUNT(*) AS n FROM email_notifications WHERE status='canceled'`),
          testPending: counts(
            `SELECT COUNT(*) AS n FROM email_notifications en
             JOIN subscribers s ON s.id = en.subscriber_id
             WHERE en.status IN ('queued','retry_scheduled','sending')
               AND (
                 LOWER(s.email) LIKE '%@example.com' OR
                 LOWER(s.email) LIKE '%@example.org' OR
                 LOWER(s.email) LIKE '%@example.net' OR
                 LOWER(s.email) LIKE '%@test.local' OR
                 LOWER(s.email) LIKE '%@airguard.local' OR
                 LOWER(s.email) LIKE '%@localhost'
               )`,
          ),
          pendingByType: db.all<{ type: string; status: string; n: number }>(
            `SELECT notification_type AS type, status, COUNT(*) AS n
             FROM email_notifications
             WHERE status IN ('queued','retry_scheduled','sending')
             GROUP BY notification_type, status
             ORDER BY notification_type, status`,
          ),
          recent: db.all(
            `SELECT en.id, en.notification_type, en.status, en.provider_message_id, en.attempts,
                    en.next_attempt_at, en.attempted_at, en.accepted_at, en.delivered_at,
                    en.error_message, en.duplicate_risk, s.email,
                    s.is_active AS subscriber_active, s.email_verified AS subscriber_verified
             FROM email_notifications en JOIN subscribers s ON s.id = en.subscriber_id
             ORDER BY CASE en.status
                        WHEN 'queued' THEN 0
                        WHEN 'retry_scheduled' THEN 0
                        WHEN 'sending' THEN 0
                        ELSE 1
                      END,
                      COALESCE(en.attempted_at, en.accepted_at) DESC,
                      en.rowid DESC
             LIMIT 20`,
          ),
        },
        delivery: {
          diagnostics: diagnostics.stats(),
          recentTests: diagnostics.recentTests(8),
          providerConfigured: Boolean(provider),
          gmail: diagnostics.gmailStatus(),
          webhook: {
            secretConfigured: Boolean(config.brevoWebhookSecret),
            callbackUrl: `${config.appBaseUrl}/api/alerts/webhook/brevo`,
            publicHttps: /^https:\/\//i.test(config.appBaseUrl),
          },
        },
      }
    },
  }

  return runtime
}

export { hashToken, issueToken }
