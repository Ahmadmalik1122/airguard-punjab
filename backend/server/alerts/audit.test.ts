import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { createApp } from '../app'
import type { AssistantConfig } from '../config'
import { createAlertsRuntime } from './runtime'
import { openAlertsDatabase } from './db'
import { makeAlertsConfig } from './testing'

/**
 * F-13: security-relevant admin actions produce an append-only audit trail that
 * records action/actor/target identifiers but never secrets or email addresses.
 */

const API_CONFIG: AssistantConfig = {
  apiKey: null,
  model: 'gemini-test',
  baseUrl: 'https://gemini.test',
  timeoutMs: 500,
  rateLimitPerMinute: 50,
  dataCacheMs: 60_000,
}

interface AuditRow {
  actor: string
  action: string
  target: string | null
  detail: string | null
}

let server: Server
let url: string
let runtime: ReturnType<typeof createAlertsRuntime>
let db: ReturnType<typeof openAlertsDatabase>

beforeAll(async () => {
  db = openAlertsDatabase(':memory:')
  db.run(
    `INSERT INTO subscribers
       (id, full_name, email, email_verified, coverage_type, selected_division,
        alert_preferences, is_active, consent_accepted_at, created_at, updated_at)
     VALUES ('audit-sub','Audit User','audit@example.com',1,'division','lahore','{}',1,?,?,?)`,
    Date.now(),
    Date.now(),
    Date.now(),
  )
  runtime = createAlertsRuntime({ config: makeAlertsConfig(), inject: { db } })
  const app = createApp({
    config: API_CONFIG,
    loadContext: async () => {
      throw new Error('not used')
    },
    generate: async () => ({ text: 'test', model: API_CONFIG.model }),
    staticDir: null,
    log: () => {},
    alertsRuntime: runtime,
  })
  server = await new Promise<Server>((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance))
  })
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
  db.close()
})

function auditRows(action: string): AuditRow[] {
  return db.all<AuditRow>(
    `SELECT actor, action, target, detail FROM audit_log WHERE action=? ORDER BY id`,
    action,
  )
}

describe('admin audit trail (F-13)', () => {
  it('records failed and successful admin logins without storing the token', async () => {
    const bad = await fetch(`${url}/api/alerts/admin/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'wrong-secret-value' }),
    })
    expect(bad.status).toBe(401)

    const good = await fetch(`${url}/api/alerts/admin/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'test-admin-token' }),
    })
    expect(good.status).toBe(200)

    const failures = auditRows('admin.login.failed')
    expect(failures).toHaveLength(1)
    expect(failures[0]).toMatchObject({ actor: 'anonymous', target: null })
    expect(failures[0].detail).not.toContain('wrong-secret-value')

    expect(auditRows('admin.login')).toHaveLength(1)
  })

  it('records unauthorized admin access attempts', async () => {
    const res = await fetch(`${url}/api/alerts/admin/stats`)
    expect(res.status).toBe(401)
    const rows = auditRows('admin.auth.failed')
    expect(rows.length).toBeGreaterThanOrEqual(1)
    expect(rows.at(-1)).toMatchObject({ actor: 'anonymous' })
    expect(rows.at(-1)?.detail).toContain('no-session')
  })

  it('records a confirmed subscriber deletion with counts but no email address', async () => {
    const res = await fetch(`${url}/api/alerts/admin/subscribers/audit-sub`, {
      method: 'DELETE',
      headers: {
        authorization: 'Bearer test-admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ confirmation: 'DELETE_SUBSCRIBER' }),
    })
    expect(res.status).toBe(200)
    const rows = auditRows('subscriber.delete')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ actor: 'admin-token', target: 'audit-sub' })
    expect(rows[0].detail).not.toContain('audit@example.com')
    expect(JSON.parse(rows[0].detail ?? '{}')).toMatchObject({ subscribers: 1 })
  })
})

describe('audit retention (F-13)', () => {
  it('purges audit rows older than the configured retention', () => {
    const now = Date.now()
    const local = openAlertsDatabase(':memory:')
    local.run(
      `INSERT INTO audit_log (actor, action, target, detail, ip, created_at)
       VALUES ('admin-token','admin.login',NULL,NULL,NULL,?)`,
      now - 2 * 86_400_000,
    )
    local.run(
      `INSERT INTO audit_log (actor, action, target, detail, ip, created_at)
       VALUES ('admin-token','admin.login',NULL,NULL,NULL,?)`,
      now,
    )
    createAlertsRuntime({
      config: makeAlertsConfig({ auditLogRetentionDays: 1 }),
      inject: { db: local },
    })
    expect(
      local.get<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_log`)?.n,
    ).toBe(1)
    local.close()
  })
})
