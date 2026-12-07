#!/usr/bin/env node
/**
 * Verify a SQLite backup without touching the live database.
 *
 * Opens the file READ-ONLY, runs `PRAGMA integrity_check`, and prints
 * non-PII row counts so an operator can confirm a backup is usable before a
 * restore drill. Never prints subscriber names, emails, tokens or payloads.
 *
 * Usage:
 *   node scripts/verify-backup.mjs [path-to-backup.db]
 *   npm run backup:verify -- data/backups/<file>.db
 */
import { DatabaseSync } from 'node:sqlite'
import { existsSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const TABLES = [
  'subscribers',
  'email_notifications',
  'digests',
  'security_tokens',
  'provider_events',
  'delivery_tests',
  'audit_log',
]

function latestBackup() {
  const dir = path.join(process.cwd(), 'data', 'backups')
  if (!existsSync(dir)) return null
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.db'))
    .map((name) => ({ name, mtime: statSync(path.join(dir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  return files[0] ? path.join(dir, files[0].name) : null
}

const target = process.argv[2] ? path.resolve(process.argv[2]) : latestBackup()
if (!target) {
  console.error('No backup file found. Pass a path: node scripts/verify-backup.mjs <file.db>')
  process.exit(2)
}
if (!existsSync(target)) {
  console.error(`Backup not found: ${target}`)
  process.exit(2)
}

let db
try {
  // readOnly must be set before any access so SQLite never creates WAL/SHM files
  // next to (or modifies) the backup being verified.
  db = new DatabaseSync(target, { readOnly: true })
  const integrity = db.prepare('PRAGMA integrity_check').all()
  const ok = integrity.length === 1 && integrity[0].integrity_check === 'ok'
  const counts = {}
  for (const table of TABLES) {
    try {
      const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()
      counts[table] = Number(row.n)
    } catch {
      counts[table] = null // table absent in this schema version
    }
  }
  const result = {
    file: path.basename(target),
    bytes: statSync(target).size,
    integrity: ok ? 'ok' : integrity,
    counts,
  }
  console.log(JSON.stringify(result, null, 2))
  if (!ok) process.exit(1)
} catch (error) {
  console.error(`Backup verification failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
} finally {
  db?.close()
}
