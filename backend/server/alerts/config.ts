import { intFromEnvServer } from './env'

/**
 * Server-side configuration for the automated email alert system.
 *
 * Every secret (Brevo key, token secrets, admin token) is read from the
 * process environment only — never bundled, never sent to the browser,
 * never logged. All knobs are optional with safe defaults so tests can
 * run with an in-memory database and no external services.
 */

export interface AlertThresholds {
  /** US AQI at or above which a "warning" event opens (USG by default). */
  warningAqi: number
  /** US AQI at or above which an active event escalates to "critical". */
  criticalAqi: number
}

export interface AlertsConfig {
  /** Bearer token required for /api/alerts/admin/* endpoints. null disables them. */
  adminToken: string | null
  /** Email provider id. Only `brevo` is implemented; the adapter keeps this swappable. */
  provider: 'brevo' | 'none'
  /** Brevo API key (server-side only). null = email sending disabled (dev/test). */
  emailApiKey: string | null
  /**
   * Safety pause: the monitor keeps running but `processQueue()` sends nothing.
   * Queued/retry rows are left untouched so they can be released later.
   */
  emailSendPaused: boolean
  /** Verified sender address configured in Brevo. */
  fromAddress: string
  fromName: string
  /** Public base URL used to build verification/unsubscribe links. */
  appBaseUrl: string
  /** HMAC secrets: verification and manage/unsubscribe tokens never leave as raw hashes. */
  verificationSecret: string
  unsubscribeSecret: string
  /** How long email-verification links stay valid. */
  verificationTtlMs: number
  /** How long a manage-preferences link stays valid (reusable until expiry). */
  manageTtlMs: number
  /** How long an unsubscribe link stays valid (shorter than the old 60 days). */
  unsubscribeTtlMs: number
  /** AES-256-GCM key material for queued email payloads. Required in production. */
  payloadEncryptionKey: string
  /** Admin browser-session lifetime after login (absolute). */
  adminSessionTtlMs: number
  /** Admin session idle timeout. */
  adminSessionIdleMs: number
  /** Days to keep terminal notification payloads and provider diagnostics. 0 disables purging. */
  retentionDays: number
  /** Days to keep the admin audit log. 0 disables purging. */
  auditLogRetentionDays: number
  /** SQLite database file. ':memory:' is used by tests. */
  dbFile: string
  /**
   * Remote Turso/libSQL connection. When set, it takes precedence over
   * `dbFile` so alert data persists across serverless invocations.
   * null = local file (development/tests only; production requires Turso).
   */
  turso: { url: string; authToken: string } | null
  monitor: {
    /** How often the scheduler runs. Data is hourly, so 15 min is plenty. */
    intervalMs: number
    /** A reading older than this is stale and must not trigger alerts. */
    staleMs: number
    /** Consecutive hourly readings at/above threshold required to confirm an event. */
    confirmReadings: number
    thresholds: AlertThresholds
    /** AQI margin a division must fall below (below warning - hysteresis) to recover. */
    hysteresisAqi: number
    /** Minimum minutes between notifications for the same division without escalation. */
    cooldownMs: number
    /** Digests and email jobs retry attempts. */
    maxAttempts: number
    /** Provider daily cap (Brevo free tier = 300). Extra sends stay queued. */
    dailyEmailLimit: number
  }
  /** Disables the background loop (used in tests and optional worker mode). */
  schedulerDisabled: boolean
  /**
   * Shared secret for the scheduler-trigger endpoint (`/api/alerts/cron`).
   * Required on hosts without a long-running process (e.g. Vercel), where an
   * external cron calls the endpoint instead of `startScheduler()`.
   * null = the trigger endpoint is disabled.
   */
  cronSecret: string | null
  /**
   * Enables the once-per-day air-quality summary email. Off by default so the
   * feature can be staged without changing existing subscriber behaviour.
   */
  dailyDigestEnabled: boolean
  /** Recipient for the admin "Send & Verify Test Email" action. Defaults to the sender. */
  testRecipient: string
  /**
   * Explicit opt-in for the admin test-email action. Defaults to false so an
   * operator cannot mail a real mailbox merely by unpausing production.
   */
  testSendEnabled: boolean
  /** Shared secret Brevo must present on delivery webhooks. null disables the route. */
  brevoWebhookSecret: string | null
  /** Optional Gmail read-only verification integration. */
  gmail: {
    enabled: boolean
    clientId: string
    clientSecret: string
    redirectUri: string
    /** Key used to encrypt OAuth tokens at rest. Required before tokens can be stored. */
    encryptionKey: string
  }
}

export const DEFAULT_THRESHOLDS: AlertThresholds = {
  // Default: notify from the "Unhealthy" band onward. USG (101–150) is
  // intentionally NOT an automatic emergency; it is opt-in via preferences.
  warningAqi: 151,
  criticalAqi: 201,
}

function boolFromEnv(value: string | undefined): boolean {
  const raw = value?.trim().toLowerCase()
  return raw === '1' || raw === 'true' || raw === 'yes'
}

export function readAlertsConfig(env: NodeJS.ProcessEnv = process.env): AlertsConfig {
  const provider = (env.EMAIL_PROVIDER?.trim().toLowerCase() || 'none') as AlertsConfig['provider']
  return {
    adminToken: env.ADMIN_TOKEN?.trim() || null,
    provider: provider === 'brevo' ? 'brevo' : 'none',
    emailApiKey: env.EMAIL_API_KEY?.trim() || null,
    emailSendPaused: boolFromEnv(env.ALERT_EMAIL_SEND_PAUSED),
    fromAddress: env.EMAIL_FROM_ADDRESS?.trim() || 'no-reply@airguard-punjab.local',
    fromName: env.EMAIL_FROM_NAME?.trim() || 'AirGuard Punjab',
    appBaseUrl: (env.APP_BASE_URL?.trim() || '').replace(/\/+$/, ''),
    verificationSecret: env.EMAIL_VERIFICATION_TOKEN_SECRET?.trim() || '',
    unsubscribeSecret: env.EMAIL_UNSUBSCRIBE_TOKEN_SECRET?.trim() || '',
    verificationTtlMs: intFromEnvServer(env.ALERT_VERIFY_TTL_MS, 24 * 60 * 60_000, 10 * 60_000, 7 * 24 * 60 * 60_000),
    manageTtlMs: intFromEnvServer(
      env.ALERT_MANAGE_TTL_MS,
      14 * 24 * 60 * 60_000,
      60 * 60_000,
      90 * 24 * 60 * 60_000,
    ),
    unsubscribeTtlMs: intFromEnvServer(
      env.ALERT_UNSUBSCRIBE_TTL_MS,
      30 * 24 * 60 * 60_000,
      60 * 60_000,
      90 * 24 * 60 * 60_000,
    ),
    payloadEncryptionKey: env.ALERT_PAYLOAD_ENCRYPTION_KEY?.trim() || '',
    adminSessionTtlMs: intFromEnvServer(
      env.ADMIN_SESSION_TTL_MS,
      8 * 60 * 60_000,
      15 * 60_000,
      24 * 60 * 60_000,
    ),
    adminSessionIdleMs: intFromEnvServer(
      env.ADMIN_SESSION_IDLE_MS,
      30 * 60_000,
      5 * 60_000,
      4 * 60 * 60_000,
    ),
    retentionDays: intFromEnvServer(env.ALERT_RETENTION_DAYS, 90, 0, 3650),
    auditLogRetentionDays: intFromEnvServer(env.ALERT_AUDIT_RETENTION_DAYS, 365, 0, 3650),
    dbFile: env.ALERTS_DB_FILE?.trim() || 'data/airguard-alerts.db',
    turso: (() => {
      const url = env.TURSO_DATABASE_URL?.trim() || ''
      if (!url) return null
      return { url, authToken: env.TURSO_AUTH_TOKEN?.trim() || '' }
    })(),
    monitor: {
      intervalMs: intFromEnvServer(env.ALERT_MONITOR_INTERVAL_MS, 15 * 60_000, 60_000, 24 * 60 * 60_000),
      staleMs: intFromEnvServer(env.ALERT_DATA_STALE_MS, 3 * 60 * 60_000, 20 * 60_000, 48 * 60 * 60_000),
      confirmReadings: intFromEnvServer(env.ALERT_CONFIRM_READINGS, 2, 1, 6),
      thresholds: {
        warningAqi: intFromEnvServer(env.ALERT_WARNING_AQI, DEFAULT_THRESHOLDS.warningAqi, 51, 500),
        criticalAqi: intFromEnvServer(env.ALERT_CRITICAL_AQI, DEFAULT_THRESHOLDS.criticalAqi, 101, 500),
      },
      hysteresisAqi: intFromEnvServer(env.ALERT_HYSTERESIS_AQI, 10, 0, 100),
      cooldownMs: intFromEnvServer(env.ALERT_COOLDOWN_MS, 6 * 60 * 60_000, 5 * 60_000, 7 * 24 * 60 * 60_000),
      maxAttempts: intFromEnvServer(env.ALERT_MAX_ATTEMPTS, 5, 1, 20),
      dailyEmailLimit: intFromEnvServer(env.ALERT_DAILY_EMAIL_LIMIT, 300, 1, 100_000),
    },
    schedulerDisabled: boolFromEnv(env.ALERT_SCHEDULER_DISABLED),
    // `CRON_SECRET` is the name Vercel injects automatically as
    // `Authorization: Bearer <value>` for cron invocations; the ALERT_-prefixed
    // name is accepted for other schedulers.
    cronSecret: env.CRON_SECRET?.trim() || env.ALERT_CRON_SECRET?.trim() || null,
    dailyDigestEnabled: boolFromEnv(env.ALERT_DAILY_DIGEST_ENABLED),
    testRecipient:
      env.ALERT_TEST_RECIPIENT?.trim() ||
      env.EMAIL_FROM_ADDRESS?.trim() ||
      'no-reply@airguard-punjab.local',
    testSendEnabled: boolFromEnv(env.ALERT_TEST_SEND_ENABLED),
    brevoWebhookSecret: env.BREVO_WEBHOOK_SECRET?.trim() || null,
    gmail: {
      enabled: Boolean(env.GMAIL_CLIENT_ID?.trim() && env.GMAIL_CLIENT_SECRET?.trim()),
      clientId: env.GMAIL_CLIENT_ID?.trim() || '',
      clientSecret: env.GMAIL_CLIENT_SECRET?.trim() || '',
      redirectUri:
        env.GMAIL_REDIRECT_URI?.trim() ||
        `${(env.APP_BASE_URL?.trim() || 'http://localhost:8787').replace(/\/+$/, '')}/api/alerts/gmail/callback`,
      encryptionKey: env.GMAIL_TOKEN_ENCRYPTION_KEY?.trim() || '',
    },
  }
}

/**
 * Fail closed in production when a security-critical setting is missing or
 * weak. The deployment preflight script performs the same checks, but runtime
 * enforcement is what actually protects a process started with a stale or
 * incomplete environment.
 *
 * The thrown messages only contain variable NAMES, never values.
 */
export function assertSecureProductionConfig(
  config: AlertsConfig,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.NODE_ENV !== 'production') return

  const problems: string[] = []
  const requireSecret = (name: string, value: string | null | undefined) => {
    const v = value?.trim() ?? ''
    if (v.length < 32) {
      problems.push(`${name} must be at least 32 characters in production`)
      return
    }
    // Reject trivially weak values that satisfy a length check.
    if (new Set(v).size < 10) problems.push(`${name} does not contain enough distinct characters`)
  }

  requireSecret('ADMIN_TOKEN', config.adminToken)
  requireSecret('EMAIL_VERIFICATION_TOKEN_SECRET', config.verificationSecret)
  requireSecret('EMAIL_UNSUBSCRIBE_TOKEN_SECRET', config.unsubscribeSecret)
  requireSecret('BREVO_WEBHOOK_SECRET', config.brevoWebhookSecret)
  // Optional, but if a cron trigger is configured it must be unguessable: the
  // endpoint can send real subscriber email.
  if (config.cronSecret) requireSecret('CRON_SECRET', config.cronSecret)
  requireSecret('ALERT_PAYLOAD_ENCRYPTION_KEY', config.payloadEncryptionKey)
  if (config.gmail.enabled) {
    requireSecret('GMAIL_TOKEN_ENCRYPTION_KEY', config.gmail.encryptionKey)
  }
  if (!/^https:\/\//i.test(config.appBaseUrl)) {
    problems.push('APP_BASE_URL must be a public https:// origin in production')
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.testRecipient)) {
    problems.push('ALERT_TEST_RECIPIENT must be a valid email address')
  }
  if (config.turso) {
    if (!/^(libsql|https?):\/\//i.test(config.turso.url)) {
      problems.push('TURSO_DATABASE_URL must be a libsql:// or https:// URL')
    }
    if (!config.turso.authToken.trim()) {
      problems.push('TURSO_AUTH_TOKEN must be set when TURSO_DATABASE_URL is set')
    }
  }

  if (problems.length > 0) {
    throw new Error(`Insecure production configuration:\n- ${problems.join('\n- ')}`)
  }
}

