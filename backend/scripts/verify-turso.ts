import 'dotenv/config'
import { randomUUID } from 'node:crypto'
import { openAlertsDatabase } from '../server/alerts/db'

/**
 * End-to-end check of the Turso backend using the same adapter the server uses.
 *
 * Run from the project root with credentials in `.env` (git-ignored):
 *   npx tsx scripts/verify-turso.ts
 *
 * It never prints the URL's credentials or the auth token, and it removes the
 * temporary subscriber it creates. Exits non-zero on any failed check.
 */

const url = process.env.TURSO_DATABASE_URL?.trim() || ''
const authToken = process.env.TURSO_AUTH_TOKEN?.trim() || ''
if (!url || !authToken) {
  console.error('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN must be set (e.g. in .env).')
  process.exit(1)
}

let failures = 0
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures += 1
}

const log = (message: string) => console.log(message)
const id = `verify-${randomUUID()}`
const now = Date.now()

// First connection: initialize/migrate the schema and write a subscriber.
const first = openAlertsDatabase(':memory:', log, { url, authToken })
const tables = first.all<{ name: string }>(
  `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
)
const required = [
  'subscribers',
  'alert_events',
  'email_notifications',
  'digests',
  'security_tokens',
  'monitor_runs',
  'provider_events',
  'delivery_tests',
  'gmail_credentials',
  'audit_log',
]
const names = tables.map((t) => t.name)
check('schema tables', required.every((t) => names.includes(t)), `${names.length} tables`)
check('readiness query', first.get<{ ready: number }>('SELECT 1 AS ready')?.ready === 1)

first.transaction(() => {
  first.run(
    `INSERT INTO subscribers
       (id, full_name, email, email_verified, verification_token_hash,
        verification_expires_at, coverage_type, selected_division,
        alert_preferences, is_active, consent_accepted_at, created_at, updated_at)
     VALUES (?,?,?,0,NULL,NULL,'division','lahore','{}',1,?,?,?)`,
    id,
    'Turso Verification',
    `${id}@example.invalid`,
    now,
    now,
    now,
  )
})
check(
  'insert + read',
  first.get<{ id: string }>(`SELECT id FROM subscribers WHERE id=?`, id)?.id === id,
)

// Transaction rollback must not persist partial writes.
try {
  first.transaction(() => {
    first.run(`UPDATE subscribers SET full_name='rolled back' WHERE id=?`, id)
    throw new Error('forced rollback')
  })
} catch {
  // expected
}
check(
  'transaction rollback',
  first.get<{ full_name: string }>(`SELECT full_name FROM subscribers WHERE id=?`, id)?.full_name ===
    'Turso Verification',
)
first.close()

// Second, independent connection: proves the row lives on the server rather
// than in a process-local cache (the property /tmp SQLite lacked on Vercel).
const second = openAlertsDatabase(':memory:', () => {}, { url, authToken })
check(
  'persistence across connections',
  second.get<{ id: string }>(`SELECT id FROM subscribers WHERE id=?`, id)?.id === id,
)
const deleted = second.run(`DELETE FROM subscribers WHERE id=?`, id).changes
check('cleanup', deleted === 1)
check(
  'cleanup verified',
  second.get<{ id: string }>(`SELECT id FROM subscribers WHERE id=?`, id) === undefined,
)
second.close()

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`)
  process.exit(1)
}
console.log('\nAll Turso checks passed.')
