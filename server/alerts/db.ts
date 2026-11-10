import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'

/**
 * SQLite database for the AirGuard alert system, using Node's built-in
 * `node:sqlite` (no native dependencies).
 *
 * Schema notes:
 * - Verification / unsubscribe tokens are stored ONLY as HMAC-SHA-256 hashes;
 *   raw tokens never touch the database.
 * - Booleans are stored as 0/1 integers (SQLite has no boolean type).
 * - `digest_fingerprint` is unique per subscriber (an All-Punjab subscriber
 *   can only ever receive one digest for a given event set), while two
 *   different subscribers may legitimately receive the same digest content.
 * - Email delivery is tracked with the full provider lifecycle:
 *   queued → sending → accepted → delivered, plus bounced / rejected / failed /
 *   retry_scheduled / canceled. "accepted" is a provider receipt, never a
 *   delivery confirmation; only a verified provider webhook (or a Gmail test
 *   match) upgrades a row to "delivered".
 */

/**
 * Row-shape types. Field names deliberately mirror the SQLite columns
 * (snake_case) because queries `SELECT *` and cast results directly.
 */

export type EmailStatus =
  | 'queued'
  | 'sending'
  | 'accepted'
  | 'delivered'
  | 'bounced'
  | 'rejected'
  | 'failed'
  | 'retry_scheduled'
  | 'canceled'

export type SubscriberRow = {
  id: string
  full_name: string
  email: string
  email_verified: number
  verification_token_hash: string | null
  verification_expires_at: number | null
  coverage_type: 'division' | 'all'
  selected_division: string | null
  alert_preferences: string
  is_active: number
  consent_accepted_at: number
  created_at: number
  updated_at: number
}

export type AlertEventRow = {
  id: string
  division_id: string
  event_type: 'threshold' | 'escalation' | 'recovery'
  severity: 'warning' | 'critical'
  aqi_value: number
  aqi_standard: 'us'
  pollutant_readings: string
  primary_pollutant: string
  data_source: string
  observed_at: number
  detected_at: number
  event_fingerprint: string
  status: 'active' | 'resolved'
  recovery_notified_at: number | null
}

export type EmailNotificationRow = {
  id: string
  subscriber_id: string
  alert_event_id: string | null
  digest_id: string | null
  notification_type: string
  provider_message_id: string | null
  status: EmailStatus
  attempts: number
  attempted_at: number | null
  next_attempt_at: number | null
  accepted_at: number | null
  delivered_at: number | null
  last_event_at: number | null
  error_message: string | null
  /** 1 when a crash-recovered send might already have reached the provider. */
  duplicate_risk: number
  payload: string
}

export type DigestRow = {
  id: string
  subscriber_id: string
  digest_fingerprint: string
  included_event_ids: string
  status: 'pending' | 'sent' | 'failed'
  created_at: number
  sent_at: number | null
}

export type SecurityTokenRow = {
  id: string
  subscriber_id: string
  token_hash: string
  purpose: string
  expires_at: number
  used_at: number | null
  created_at: number
}

export type MonitorRunRow = {
  id: number
  started_at: number
  finished_at: number | null
  status: 'running' | 'success' | 'failed'
  events_detected: number
  note: string | null
}

/**
 * A test-email + Gmail-verification record. One row per "Send & Verify" click,
 * so the admin can see exactly what happened without re-sending while polling.
 */
export type DeliveryTestStatus =
  | 'not_sent'
  | 'api_failed'
  | 'accepted'
  | 'delivered'
  | 'gmail_inbox'
  | 'gmail_spam'
  | 'gmail_not_found'
  | 'gmail_pending'
  | 'gmail_unavailable'

export type DeliveryTestRow = {
  id: string
  identifier: string
  recipient: string
  subject: string
  provider_message_id: string | null
  status: DeliveryTestStatus
  created_at: number
  accepted_at: number | null
  gmail_checked_at: number | null
  gmail_found_at: number | null
  gmail_location: 'inbox' | 'spam' | null
  error_message: string | null
}

export type ProviderEventRow = {
  id: number
  provider: string
  event_key: string
  message_id: string | null
  event: string
  email: string | null
  reason: string | null
  payload: string
  received_at: number
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS subscribers (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0,1)),
  verification_token_hash TEXT,
  verification_expires_at INTEGER,
  coverage_type TEXT NOT NULL CHECK (coverage_type IN ('division','all')),
  selected_division TEXT,
  alert_preferences TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  consent_accepted_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subscribers_coverage ON subscribers (coverage_type, is_active, email_verified);

CREATE TABLE IF NOT EXISTS alert_events (
  id TEXT PRIMARY KEY,
  division_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('threshold','escalation','recovery')),
  severity TEXT NOT NULL CHECK (severity IN ('warning','critical')),
  aqi_value REAL NOT NULL,
  aqi_standard TEXT NOT NULL DEFAULT 'us' CHECK (aqi_standard IN ('us','eu')),
  pollutant_readings TEXT NOT NULL DEFAULT '{}',
  primary_pollutant TEXT NOT NULL,
  data_source TEXT NOT NULL,
  observed_at INTEGER NOT NULL,
  detected_at INTEGER NOT NULL,
  event_fingerprint TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','resolved')),
  recovery_notified_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_events_division_status ON alert_events (division_id, status, detected_at);
CREATE INDEX IF NOT EXISTS idx_events_detected ON alert_events (detected_at DESC);

CREATE TABLE IF NOT EXISTS email_notifications (
  id TEXT PRIMARY KEY,
  subscriber_id TEXT NOT NULL REFERENCES subscribers(id),
  alert_event_id TEXT REFERENCES alert_events(id),
  digest_id TEXT REFERENCES digests(id),
  notification_type TEXT NOT NULL,
  provider_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','sending','accepted','delivered','bounced','rejected','failed','retry_scheduled','canceled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  attempted_at INTEGER,
  next_attempt_at INTEGER,
  accepted_at INTEGER,
  delivered_at INTEGER,
  last_event_at INTEGER,
  error_message TEXT,
  duplicate_risk INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_notifications_subscriber ON email_notifications (subscriber_id, alert_event_id);
CREATE INDEX IF NOT EXISTS idx_notifications_status ON email_notifications (status, next_attempt_at, attempted_at);
CREATE INDEX IF NOT EXISTS idx_notifications_message ON email_notifications (provider_message_id);
CREATE INDEX IF NOT EXISTS idx_notifications_event ON email_notifications (alert_event_id);

CREATE TABLE IF NOT EXISTS digests (
  id TEXT PRIMARY KEY,
  subscriber_id TEXT NOT NULL REFERENCES subscribers(id),
  digest_fingerprint TEXT NOT NULL,
  included_event_ids TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  created_at INTEGER NOT NULL,
  sent_at INTEGER,
  UNIQUE (subscriber_id, digest_fingerprint)
);
CREATE INDEX IF NOT EXISTS idx_digests_created ON digests (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_digests_subscriber ON digests (subscriber_id, created_at);

CREATE TABLE IF NOT EXISTS security_tokens (
  id TEXT PRIMARY KEY,
  subscriber_id TEXT NOT NULL REFERENCES subscribers(id),
  token_hash TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify','unsubscribe','manage')),
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tokens_subscriber ON security_tokens (subscriber_id, purpose);

CREATE TABLE IF NOT EXISTS monitor_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','success','failed')),
  events_detected INTEGER NOT NULL DEFAULT 0,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_monitor_runs_started ON monitor_runs (started_at DESC);

CREATE TABLE IF NOT EXISTS provider_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  event_key TEXT NOT NULL,
  message_id TEXT,
  event TEXT NOT NULL,
  email TEXT,
  reason TEXT,
  payload TEXT NOT NULL DEFAULT '{}',
  received_at INTEGER NOT NULL,
  UNIQUE (provider, event_key)
);
CREATE INDEX IF NOT EXISTS idx_provider_events_message ON provider_events (provider, message_id);
CREATE INDEX IF NOT EXISTS idx_provider_events_received ON provider_events (received_at DESC);

CREATE TABLE IF NOT EXISTS delivery_tests (
  id TEXT PRIMARY KEY,
  identifier TEXT NOT NULL UNIQUE,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  provider_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'not_sent'
    CHECK (status IN ('not_sent','api_failed','accepted','delivered','gmail_inbox','gmail_spam','gmail_not_found','gmail_pending','gmail_unavailable')),
  created_at INTEGER NOT NULL,
  accepted_at INTEGER,
  gmail_checked_at INTEGER,
  gmail_found_at INTEGER,
  gmail_location TEXT CHECK (gmail_location IN ('inbox','spam')),
  error_message TEXT
);
CREATE INDEX IF NOT EXISTS idx_delivery_tests_created ON delivery_tests (created_at DESC);

CREATE TABLE IF NOT EXISTS gmail_credentials (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  email TEXT,
  refresh_token_enc TEXT NOT NULL,
  access_token_enc TEXT,
  access_expires_at INTEGER,
  scope TEXT,
  connected_at INTEGER NOT NULL,
  last_verified_at INTEGER
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  detail TEXT,
  ip TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log (created_at DESC);
`

/**
 * Rebuilds `email_notifications` when it was created by an older release whose
 * status CHECK did not include the delivery webhook statuses. Existing rows are
 * copied verbatim — no data is deleted.
 */
function migrateEmailStatuses(raw: DatabaseSync, log: (m: string) => void): void {
  const row = raw
    .prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='email_notifications'`)
    .get() as { sql?: string } | undefined
  if (!row?.sql || row.sql.includes('retry_scheduled')) return

  log('[alerts] migrating email_notifications to the extended delivery status model')
  raw.exec('PRAGMA foreign_keys = OFF;')
  try {
    raw.exec('BEGIN IMMEDIATE;')
    raw.exec(`
      CREATE TABLE email_notifications_migrated (
        id TEXT PRIMARY KEY,
        subscriber_id TEXT NOT NULL REFERENCES subscribers(id),
        alert_event_id TEXT REFERENCES alert_events(id),
        digest_id TEXT REFERENCES digests(id),
        notification_type TEXT NOT NULL,
        provider_message_id TEXT,
        status TEXT NOT NULL DEFAULT 'queued'
          CHECK (status IN ('queued','sending','accepted','delivered','bounced','rejected','failed','retry_scheduled','canceled')),
        attempts INTEGER NOT NULL DEFAULT 0,
        attempted_at INTEGER,
        next_attempt_at INTEGER,
        accepted_at INTEGER,
        delivered_at INTEGER,
        last_event_at INTEGER,
        error_message TEXT,
        duplicate_risk INTEGER NOT NULL DEFAULT 0,
        payload TEXT NOT NULL DEFAULT '{}'
      );
      INSERT INTO email_notifications_migrated
        (id, subscriber_id, alert_event_id, digest_id, notification_type, provider_message_id,
         status, attempts, attempted_at, next_attempt_at, accepted_at, delivered_at,
         last_event_at, error_message, duplicate_risk, payload)
      SELECT id, subscriber_id, alert_event_id, digest_id, notification_type, provider_message_id,
             status, attempts, attempted_at, NULL, accepted_at, delivered_at,
             NULL, error_message, 0, payload
      FROM email_notifications;
      DROP TABLE email_notifications;
      ALTER TABLE email_notifications_migrated RENAME TO email_notifications;
      CREATE INDEX IF NOT EXISTS idx_notifications_subscriber ON email_notifications (subscriber_id, alert_event_id);
      CREATE INDEX IF NOT EXISTS idx_notifications_status ON email_notifications (status, next_attempt_at, attempted_at);
      CREATE INDEX IF NOT EXISTS idx_notifications_message ON email_notifications (provider_message_id);
      CREATE INDEX IF NOT EXISTS idx_notifications_event ON email_notifications (alert_event_id);
    `)
    raw.exec('COMMIT;')
  } catch (error) {
    try {
      raw.exec('ROLLBACK;')
    } catch {
      // ignore rollback failure
    }
    throw error
  } finally {
    raw.exec('PRAGMA foreign_keys = ON;')
  }
}

/** Adds a column when an older database file does not have it yet. */
function ensureColumn(raw: DatabaseSync, table: string, column: string, ddl: string): void {
  const columns = raw.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  if (columns.some((c) => c.name === column)) return
  raw.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`)
}

export interface AlertsDatabase {
  raw: DatabaseSync
  close(): void
  get<T>(sql: string, ...params: unknown[]): T | undefined
  all<T>(sql: string, ...params: unknown[]): T[]
  run(sql: string, ...params: unknown[]): { changes: number; lastInsertRowid: number | bigint }
  /** Runs `fn` inside a SQLite transaction; rolls back on throw. */
  transaction<T>(fn: () => T): T
}

/** Opens (and migrates) the alerts database. `dbFile` may be `:memory:` for tests. */
export function openAlertsDatabase(dbFile: string, log: (m: string) => void = () => {}): AlertsDatabase {
  if (dbFile !== ':memory:') {
    const dir = path.dirname(dbFile)
    mkdirSync(dir, { recursive: true })
  }
  const raw = new DatabaseSync(dbFile)
  raw.exec('PRAGMA journal_mode = WAL;')
  raw.exec('PRAGMA foreign_keys = ON;')
  raw.exec('PRAGMA busy_timeout = 5000;')
  // Overwrite deleted/replaced content instead of leaving stale bytes in free
  // pages. This is a defence-in-depth control for PII/token-bearing rows.
  raw.exec('PRAGMA secure_delete = ON;')
  raw.exec(SCHEMA)
  // Column additions for databases created by earlier releases.
  ensureColumn(raw, 'email_notifications', 'next_attempt_at', 'INTEGER')
  ensureColumn(raw, 'email_notifications', 'last_event_at', 'INTEGER')
  ensureColumn(raw, 'email_notifications', 'duplicate_risk', 'INTEGER NOT NULL DEFAULT 0')
  migrateEmailStatuses(raw, log)
  raw.exec(SCHEMA)
  if (dbFile !== ':memory:') {
    // Best effort on Windows (ACLs are managed by the volume); effective on
    // Linux/Railway where the database lives on the persistent volume.
    for (const file of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) {
      if (!existsSync(file)) continue
      try {
        chmodSync(file, 0o600)
      } catch {
        // Non-fatal: report via the caller's log if permissions matter.
      }
    }
  }
  log(`[alerts] database ready (${dbFile})`)
  return {
    raw,
    close() {
      raw.close()
    },
    get<T>(sql: string, ...params: SQLInputValue[]): T | undefined {
      return raw.prepare(sql).get(...params) as T | undefined
    },
    all<T>(sql: string, ...params: SQLInputValue[]): T[] {
      return raw.prepare(sql).all(...params) as T[]
    },
    run(sql: string, ...params: SQLInputValue[]) {
      const info = raw.prepare(sql).run(...params)
      return { changes: Number(info.changes), lastInsertRowid: Number(info.lastInsertRowid) }
    },
    transaction<T>(fn: () => T): T {
      raw.exec('BEGIN IMMEDIATE;')
      try {
        const result = fn()
        raw.exec('COMMIT;')
        return result
      } catch (error) {
        try {
          raw.exec('ROLLBACK;')
        } catch {
          // ignore rollback failure
        }
        throw error
      }
    },
  }
}
