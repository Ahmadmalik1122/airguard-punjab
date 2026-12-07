import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { createApp } from '../app'
import type { AssistantConfig } from '../config'
import { createAlertsRuntime } from './runtime'
import { openAlertsDatabase } from './db'
import { makeAlertsConfig } from './testing'
import { decryptPayload, derivePayloadKey } from './payloadCrypto'

/**
 * Subscription lifecycle over real HTTP:
 * register → verify (incl. expired/reused tokens) → manage/unverified
 * gating → preference updates → unsubscribe.
 */

const API_CONFIG: AssistantConfig = {
  apiKey: null,
  model: 'gemini-test',
  baseUrl: 'https://gemini.test',
  timeoutMs: 500,
  rateLimitPerMinute: 50,
  dataCacheMs: 60_000,
}

let server: Server
let url: string
let runtime: ReturnType<typeof createAlertsRuntime>
const dbsToClose: ReturnType<typeof openAlertsDatabase>[] = []

beforeAll(async () => {
  // Queue remains paused: emails are never sent in these tests. Payloads are
  // encrypted at rest (F-01), so tokens are read by decrypting in-test with the
  // same key the server would use before handing a message to the provider.
  const alertsConfig = makeAlertsConfig({ emailSendPaused: true })
  const db = openAlertsDatabase(':memory:')
  dbsToClose.push(db)
  runtime = createAlertsRuntime({ config: alertsConfig, inject: { db } })
  const app = createApp({
    config: API_CONFIG,
    loadContext: async () => {
      throw new Error('not used in these tests')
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
  for (const db of dbsToClose) db.close()
})

function post(path: string, body: unknown) {
  return fetch(`${url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function get(path: string) {
  return fetch(`${url}${path}`)
}

const VALID_SUBSCRIBE = {
  fullName: 'Ahmad Raza',
  email: 'ahmad@example.com',
  coverageType: 'division',
  selectedDivision: 'lahore',
  severityLevels: ['warning', 'critical'],
  recoveryEnabled: true,
  consent: true,
}

async function subscribeIn(user: Partial<typeof VALID_SUBSCRIBE> = {}) {
  const res = await post('/api/alerts/subscribe', { ...VALID_SUBSCRIBE, ...user })
  return { res, body: (await res.json()) as { ok?: boolean; error?: { message: string; code: string }; message?: string } }
}

/**
 * Reads the newest queued email for a mailbox and decrypts its stored payload.
 * The raw capability links are never stored in readable form (see F-01 test);
 * decryption here mirrors what the queue does at send time.
 */
function tokensFromQueue(
  type: 'welcome' | 'verify',
  mailbox: string,
): { verify: string | null; unsubscribe: string | null } {
  const row = runtime.db.get<{ payload: string }>(
    `SELECT en.payload AS payload FROM email_notifications en
     JOIN subscribers s ON s.id = en.subscriber_id
     WHERE en.notification_type = ? AND s.email = ?
     ORDER BY en.rowid DESC LIMIT 1`,
    type,
    mailbox,
  )
  if (!row) return { verify: null, unsubscribe: null }
  const json = decryptPayload(row.payload, derivePayloadKey(runtime.config)) ?? row.payload
  const verify = json.match(/verify-email\?token=([A-Za-z0-9_-]+)/)?.[1] ?? null
  const unsubscribe = json.match(/unsubscribe\?token=([A-Za-z0-9_-]+)/)?.[1] ?? null
  return { verify, unsubscribe }
}

/** Manage token captured from the successful /verify response. */
let manageToken: string | null = null

describe('subscription lifecycle', () => {
  it('registers a valid subscription and queues a welcome email (unverified)', async () => {
    const { res, body } = await subscribeIn()
    expect(res.status).toBe(202)
    expect(body.message).toMatch(/verification/i)

    const row = runtime.db.get<{ email_verified: number; coverage_type: string; selected_division: string; is_active: number }>(
      `SELECT email_verified, coverage_type, selected_division, is_active FROM subscribers WHERE email='ahmad@example.com'`,
    )
    expect(row?.email_verified).toBe(0)
    expect(row?.coverage_type).toBe('division')
    expect(row?.selected_division).toBe('lahore')
    expect(row?.is_active).toBe(1)

    const queued = runtime.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM email_notifications WHERE notification_type='welcome'`,
    )
    expect(queued?.n).toBe(1)
  })

  it('never stores raw capability links in the queued email payload (F-01)', () => {
    const row = runtime.db.get<{ payload: string }>(
      `SELECT en.payload AS payload FROM email_notifications en
       JOIN subscribers s ON s.id = en.subscriber_id
       WHERE s.email='ahmad@example.com' AND en.notification_type='welcome'`,
    )
    expect(row?.payload.startsWith('enc:v1:')).toBe(true)
    expect(row?.payload).not.toContain('verify-email?token=')
    expect(row?.payload).not.toContain('unsubscribe?token=')
  })

  it('rejects invalid input: bad email, unsupported division, missing consent', async () => {
    const badEmail = await subscribeIn({ email: 'not-an-email' })
    expect(badEmail.res.status).toBe(400)
    expect(badEmail.body.error?.code).toBe('invalid-email')

    const badDivision = await subscribeIn({ email: 'other@example.com', selectedDivision: 'karachi' })
    expect(badDivision.res.status).toBe(400)
    expect(badDivision.body.error?.code).toBe('invalid-division')

    const noConsent = await subscribeIn({ email: 'other@example.com', consent: false })
    expect(noConsent.res.status).toBe(400)
    expect(noConsent.body.error?.code).toBe('consent-required')
  })

  it('GET validates without consuming; POST consumes the token exactly once (F-10)', async () => {
    const { verify } = await tokensFromQueue('welcome', 'ahmad@example.com')
    expect(verify).toBeTruthy()

    // Link scanners may GET repeatedly; that must not activate or burn the token.
    for (let i = 0; i < 2; i += 1) {
      const check = await get(`/api/alerts/verify?token=${verify}`)
      const checkBody = (await check.json()) as { ok: boolean; valid?: boolean }
      expect(check.status).toBe(200)
      expect(checkBody).toMatchObject({ ok: true, valid: true })
    }
    expect(
      runtime.db.get<{ email_verified: number }>(
        `SELECT email_verified FROM subscribers WHERE email='ahmad@example.com'`,
      )?.email_verified,
    ).toBe(0)

    // Explicit confirmation activates the subscriber and hands out a manage token.
    const first = await post('/api/alerts/verify', { token: verify })
    const firstBody = (await first.json()) as {
      ok: boolean
      manageToken?: string
      profile?: { emailVerified: boolean }
    }
    expect(first.status).toBe(200)
    expect(firstBody.ok).toBe(true)
    expect(firstBody.profile?.emailVerified).toBe(true)
    manageToken = firstBody.manageToken ?? null
    expect(manageToken).toBeTruthy()

    expect(
      runtime.db.get<{ email_verified: number }>(
        `SELECT email_verified FROM subscribers WHERE email='ahmad@example.com'`,
      )?.email_verified,
    ).toBe(1)

    // The one-time token is spent: both POST and GET now fail.
    const reused = await post('/api/alerts/verify', { token: verify })
    expect(reused.status).toBe(400)
    const reusedGet = await get(`/api/alerts/verify?token=${verify}`)
    expect(reusedGet.status).toBe(400)
  })

  it('queues exactly one post-verification welcome after a successful verify', () => {
    const rows = runtime.db.all<{ status: string; payload: string }>(
      `SELECT en.status AS status, en.payload AS payload
       FROM email_notifications en
       JOIN subscribers s ON s.id = en.subscriber_id
       WHERE s.email='ahmad@example.com' AND en.notification_type='welcome_verified'
       ORDER BY en.rowid`,
    )
    expect(rows).toHaveLength(1)
    // Sending is paused in this suite, so the job is queued, not sent.
    expect(rows[0].status).toBe('queued')
    // The manage link and unsubscribe link are present (encrypted at rest).
    const json = decryptPayload(rows[0].payload, derivePayloadKey(runtime.config)) ?? ''
    expect(json).toContain('/manage?token=')
    expect(json).toContain('/unsubscribe?token=')
  })

  it('rejects an expired verification token', async () => {
    await subscribeIn({ email: 'late@example.com' })
    const { verify } = await tokensFromQueue('welcome', 'late@example.com')
    // Force-expire the stored token.
    runtime.db.run(
      `UPDATE security_tokens SET expires_at = ? WHERE purpose='verify' AND used_at IS NULL`,
      Date.now() - 1000,
    )
    const res = await get(`/api/alerts/verify?token=${verify}`)
    expect(res.status).toBe(400)
    const body = (await res.json()) as { code: string }
    expect(body.code).toBe('verification-failed')
  })

  it('answers duplicate registrations with the same generic 202 (F-09 anti-enumeration)', async () => {
    const queuedBefore =
      runtime.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM email_notifications
         WHERE notification_type='welcome'
           AND subscriber_id=(SELECT id FROM subscribers WHERE email='ahmad@example.com')`,
      )?.n ?? 0

    const { res, body } = await subscribeIn()
    expect(res.status).toBe(202)
    expect(body.ok).toBe(true)
    expect(body.message).toMatch(/verification email/i)
    expect(body.error).toBeUndefined()

    // An already-active subscriber is not re-mailed or modified.
    const queuedAfter =
      runtime.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM email_notifications
         WHERE notification_type='welcome'
           AND subscriber_id=(SELECT id FROM subscribers WHERE email='ahmad@example.com')`,
      )?.n ?? 0
    expect(queuedAfter).toBe(queuedBefore)
    expect(
      runtime.db.get<{ email_verified: number; is_active: number }>(
        `SELECT email_verified, is_active FROM subscribers WHERE email='ahmad@example.com'`,
      ),
    ).toMatchObject({ email_verified: 1, is_active: 1 })
  })

  it('gates alerts on verification: unverified subscriber never gets email', async () => {
    await subscribeIn({ email: 'ghost@example.com' })
    // Simulate a Lahore qualifying event via the digest engine.
    const db = runtime.db
    const before = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM email_notifications WHERE notification_type IN ('division_alert','critical_alert') AND subscriber_id=(SELECT id FROM subscribers WHERE email='ghost@example.com')`)?.n ?? 0
    runtime.digestEngine.fanout([
      fakeEvent('lahore', 'threshold', 185),
    ])
    const after = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM email_notifications WHERE notification_type IN ('division_alert','critical_alert') AND subscriber_id=(SELECT id FROM subscribers WHERE email='ghost@example.com')`)?.n ?? 0
    expect(after).toBe(before) // ghost is unverified → skipped
  })

  it('shows and updates preferences through the manage token', async () => {
    const getRes = await get(`/api/alerts/manage?token=${manageToken}`)
    expect(getRes.status).toBe(200)

    const patch = await fetch(`${url}/api/alerts/manage`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token: manageToken,
        coverageType: 'all',
        severityLevels: ['critical'],
        recoveryEnabled: false,
      }),
    })
    expect(patch.status).toBe(200)
    const body = (await patch.json()) as { profile: { coverageType: string; preferences: { severityLevels: string[]; recoveryEnabled: boolean } } }
    expect(body.profile.coverageType).toBe('all')
    expect(body.profile.preferences.severityLevels).toEqual(['critical'])
    expect(body.profile.preferences.recoveryEnabled).toBe(false)
  })

  it('rejects manage requests with a bad token', async () => {
    const res = await get('/api/alerts/manage?token=nonsense')
    expect(res.status).toBe(403)
  })

  it('unsubscribes immediately: deactivates, cancels queued email, and confirms', async () => {
    const { unsubscribe: token } = await tokensFromQueue('welcome', 'ahmad@example.com')
    expect(token).toBeTruthy()
    const res = await post('/api/alerts/unsubscribe', { token })
    expect(res.status).toBe(200)

    const row = runtime.db.get<{ is_active: number }>(`SELECT is_active FROM subscribers WHERE email='ahmad@example.com'`)
    expect(row?.is_active).toBe(0)

    const canceled = runtime.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM email_notifications WHERE status='canceled' AND subscriber_id=(SELECT id FROM subscribers WHERE email='ahmad@example.com')`,
    )
    expect(canceled?.n).toBeGreaterThan(0)

    const confirm = runtime.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM email_notifications WHERE notification_type='unsubscribe_confirm'`,
    )
    expect(confirm?.n).toBe(1)

    // After unsubscribing, the same email may subscribe again (fresh state).
    const { res: again, body } = await subscribeIn({ email: 'ahmad@example.com' })
    expect(again.status).toBe(202)
    expect(body.message).toMatch(/verification/i)

    const pending = runtime.db.get<{ is_active: number; email_verified: number }>(
      `SELECT is_active, email_verified FROM subscribers WHERE email='ahmad@example.com'`,
    )
    // Pending is active only so the verification flow can find it. Alert and
    // digest fan-out require email_verified=1, so nothing resumes yet.
    expect(pending).toMatchObject({ is_active: 1, email_verified: 0 })

    // The unsubscribe token from the old consent lifecycle stays burned even
    // though the record is pending again.
    const oldLink = await post('/api/alerts/unsubscribe', { token })
    expect(oldLink.status).toBe(403)
  })

  it('protects the admin stats endpoint behind the bearer token', async () => {
    const denied = await get('/api/alerts/admin/stats')
    expect(denied.status).toBe(401)

    const allowed = await fetch(`${url}/api/alerts/admin/stats`, {
      headers: { Authorization: 'Bearer test-admin-token' },
    })
    expect(allowed.status).toBe(200)
    const body = (await allowed.json()) as { stats: { subscribers: { total: number } } }
    expect(body.stats.subscribers.total).toBeGreaterThanOrEqual(3)
  })

  it('resend-verification is anti-enumeration and rate limited', async () => {
    for (let i = 0; i < 3; i += 1) {
      const res = await post('/api/alerts/resend-verification', { email: 'nosuch@example.com' })
      expect(res.status).toBe(202)
      const body = (await res.json()) as { ok: boolean }
      expect(body.ok).toBe(true)
    }
    const perEmail = await post('/api/alerts/resend-verification', { email: 'late@example.com' })
    expect(perEmail.status).toBe(202)
    const onboarding = runtime.db.all<{
      notification_type: string
      status: string
      error_message: string | null
    }>(
      `SELECT notification_type, status, error_message
       FROM email_notifications
       WHERE subscriber_id=(SELECT id FROM subscribers WHERE email='late@example.com')
         AND notification_type IN ('welcome','verify')
       ORDER BY rowid`,
    )
    expect(onboarding.filter((row) => row.status === 'queued')).toHaveLength(1)
    expect(onboarding.at(-1)).toMatchObject({ notification_type: 'verify', status: 'queued' })
    expect(
      onboarding.some(
        (row) =>
          row.status === 'canceled' &&
          row.error_message === 'superseded by a newer verification email',
      ),
    ).toBe(true)
  })
})

/** Minimal valid AlertEventRow-shaped object for fanout tests. */
export function fakeEvent(
  divisionId: string,
  eventType: 'threshold' | 'escalation' | 'recovery',
  aqi: number,
): import('./db').AlertEventRow {
  const now = Date.now()
  const row = {
    id: `evt-${divisionId}-${eventType}-${aqi}-${Math.random().toString(36).slice(2, 8)}`,
    division_id: divisionId,
    event_type: eventType,
    severity: aqi >= 201 ? ('critical' as const) : ('warning' as const),
    aqi_value: aqi,
    aqi_standard: 'us' as const,
    pollutant_readings: JSON.stringify({ pm25: Math.round(aqi / 3) }),
    primary_pollutant: 'PM2.5',
    data_source: 'Open-Meteo — CAMS global model',
    observed_at: now,
    detected_at: now,
    event_fingerprint: `${divisionId}:${eventType}:${now}`,
    status: 'active' as const,
    recovery_notified_at: null,
  }
  // Persist so dedupe/notification JOINs see it.
  runtime.db.run(
    `INSERT OR IGNORE INTO alert_events
       (id, division_id, event_type, severity, aqi_value, aqi_standard, pollutant_readings,
        primary_pollutant, data_source, observed_at, detected_at, event_fingerprint, status, recovery_notified_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    row.id,
    row.division_id,
    row.event_type,
    row.severity,
    row.aqi_value,
    row.aqi_standard,
    row.pollutant_readings,
    row.primary_pollutant,
    row.data_source,
    row.observed_at,
    row.detected_at,
    row.event_fingerprint,
    row.status,
    row.recovery_notified_at,
  )
  return row
}
