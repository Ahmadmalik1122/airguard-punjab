import 'dotenv/config'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const outputArg = process.argv.find((arg) => arg.startsWith('--output='))
const deploymentSeed = process.argv.includes('--deployment-seed')
if (!outputArg) {
  console.error('Usage: npm run db:export -- --output=/private/path/airguard-alerts.db')
  process.exit(1)
}
if (!/^(1|true|yes)$/i.test((process.env.ALERT_EMAIL_SEND_PAUSED ?? '').trim())) {
  console.error('Refusing export: ALERT_EMAIL_SEND_PAUSED must be enabled.')
  process.exit(1)
}

const sourcePath = path.resolve(process.env.ALERTS_DB_FILE || 'data/airguard-alerts.db')
const outputPath = path.resolve(outputArg.slice('--output='.length))
if (sourcePath === outputPath) {
  console.error('Refusing export: output must differ from the live database.')
  process.exit(1)
}
if (existsSync(outputPath)) {
  console.error('Refusing export: output already exists. Choose a new path; snapshots are never overwritten.')
  process.exit(1)
}
mkdirSync(path.dirname(outputPath), { recursive: true })

const source = new DatabaseSync(sourcePath)
source.exec('PRAGMA busy_timeout=5000;')
source.exec(`VACUUM INTO '${outputPath.replaceAll("'", "''")}'`)
source.close()

const snapshot = new DatabaseSync(outputPath)
if (deploymentSeed) {
  // Production must establish its own OAuth grant against the final HTTPS
  // origin and issue fresh links containing that origin. Local rendered email
  // payloads contain raw local-origin tokens, so notification/token/digest
  // history and diagnostics are intentionally excluded from the deployment
  // copy. Subscriber consent/profile rows and alert-event history remain. The
  // live DB is untouched.
  snapshot.exec(`
    PRAGMA foreign_keys=ON;
    BEGIN IMMEDIATE;
    DELETE FROM email_notifications;
    DELETE FROM digests;
    DELETE FROM security_tokens;
    UPDATE subscribers
      SET verification_token_hash=NULL, verification_expires_at=NULL;
    DELETE FROM subscribers
      WHERE LOWER(SUBSTR(email, INSTR(email, '@') + 1)) IN
            ('example.com','example.org','example.net','airguard.local','test.local');
    DELETE FROM gmail_credentials;
    DELETE FROM delivery_tests;
    DELETE FROM provider_events;
    COMMIT;
    VACUUM;
  `)
}
const integrity = snapshot.prepare('PRAGMA integrity_check').all()
const foreignKeyErrors = snapshot.prepare('PRAGMA foreign_key_check').all()
const summary = {
  subscribers: snapshot.prepare('SELECT COUNT(*) AS n FROM subscribers').get().n,
  activeSubscribers: snapshot
    .prepare(`SELECT COUNT(*) AS n FROM subscribers WHERE is_active=1`)
    .get().n,
  verifiedActiveSubscribers: snapshot
    .prepare(`SELECT COUNT(*) AS n FROM subscribers WHERE is_active=1 AND email_verified=1`)
    .get().n,
  pendingEmails: snapshot
    .prepare(
      `SELECT COUNT(*) AS n FROM email_notifications
       WHERE status IN ('queued','retry_scheduled','sending')`,
    )
    .get().n,
  pendingPlaceholderEmails: snapshot
    .prepare(
      `SELECT COUNT(*) AS n FROM email_notifications en
       JOIN subscribers s ON s.id=en.subscriber_id
       WHERE en.status IN ('queued','retry_scheduled','sending')
         AND LOWER(SUBSTR(s.email, INSTR(s.email, '@') + 1)) IN
             ('example.com','example.org','example.net','airguard.local','test.local')`,
    )
    .get().n,
}
snapshot.close()

if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok' || foreignKeyErrors.length > 0) {
  console.error('Snapshot was created but failed SQLite integrity validation.')
  process.exit(1)
}

console.log('AirGuard SQLite snapshot created and validated.')
console.log(`Output: ${outputPath}`)
console.log(`Integrity: ok; foreign-key errors: 0`)
console.log(
  `Deployment seed: ${
    deploymentSeed ? 'yes (local email/token/OAuth/diagnostic history stripped)' : 'no'
  }`,
)
console.log(
  `Rows: ${summary.subscribers} subscribers, ${summary.activeSubscribers} active, ` +
    `${summary.verifiedActiveSubscribers} verified-active, ${summary.pendingEmails} pending email(s), ` +
    `${summary.pendingPlaceholderEmails} pending placeholder email(s)`,
)
console.log('The snapshot contains private subscriber data. Never commit it to source control.')
