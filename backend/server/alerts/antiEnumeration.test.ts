import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { createApp } from '../app'
import type { AssistantConfig } from '../config'
import { createAlertsRuntime } from './runtime'
import { openAlertsDatabase } from './db'
import { makeAlertsConfig } from './testing'

/**
 * F-09: signup responses are indistinguishable whether or not an address is
 * already subscribed, and mail generation is throttled per address / per IP.
 * F-10: verification is rate-limited per IP.
 */

const API_CONFIG: AssistantConfig = {
  apiKey: null,
  model: 'gemini-test',
  baseUrl: 'https://gemini.test',
  timeoutMs: 500,
  rateLimitPerMinute: 50,
  dataCacheMs: 60_000,
}

const SUBSCRIBE = {
  fullName: 'Anti Enum',
  email: 'new@example.com',
  coverageType: 'division',
  selectedDivision: 'lahore',
  severityLevels: ['warning'],
  recoveryEnabled: true,
  consent: true,
}

let server: Server
let url: string
let runtime: ReturnType<typeof createAlertsRuntime>
let db: ReturnType<typeof openAlertsDatabase>

beforeAll(async () => {
  db = openAlertsDatabase(':memory:')
  // Seed an already verified + active subscriber to compare against a fresh one.
  db.run(
    `INSERT INTO subscribers
       (id, full_name, email, email_verified, coverage_type, selected_division,
        alert_preferences, is_active, consent_accepted_at, created_at, updated_at)
     VALUES ('active-1','Existing User','active@example.com',1,'division','lahore','{}',1,?,?,?)`,
    Date.now(),
    Date.now(),
    Date.now(),
  )
  runtime = createAlertsRuntime({ config: makeAlertsConfig({ emailSendPaused: true }), inject: { db } })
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

async function subscribe(body: Record<string, unknown>) {
  const res = await fetch(`${url}/api/alerts/subscribe`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { res, body: (await res.json()) as Record<string, unknown> }
}

describe('signup anti-enumeration (F-09)', () => {
  it('returns an identical response for an active subscriber and a new address', async () => {
    const active = await subscribe({ ...SUBSCRIBE, email: 'active@example.com', fullName: 'Existing User' })
    const fresh = await subscribe({ ...SUBSCRIBE, email: 'new@example.com', fullName: 'New User' })

    expect(active.res.status).toBe(202)
    expect(fresh.res.status).toBe(202)
    // The exact body (and therefore the message) must not differ.
    expect(active.body).toEqual(fresh.body)

    // Re-subscribing an active address never queues another onboarding email.
    expect(
      db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM email_notifications
         WHERE notification_type='welcome'
           AND subscriber_id='active-1'`,
      )?.n,
    ).toBe(0)
  })

  it('throttles onboarding mail per address without changing the response', async () => {
    // 5 sends are allowed per address per hour; the 6th is silently suppressed.
    let lastStatus = 0
    let lastBody: Record<string, unknown> = {}
    for (let i = 0; i < 6; i += 1) {
      const result = await subscribe({ ...SUBSCRIBE, email: 'throttled@example.com' })
      lastStatus = result.res.status
      lastBody = result.body
    }
    expect(lastStatus).toBe(202)
    expect(lastBody.ok).toBe(true)
    expect(
      db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM email_notifications en
         JOIN subscribers s ON s.id = en.subscriber_id
         WHERE en.notification_type='welcome' AND s.email='throttled@example.com'`,
      )?.n,
    ).toBe(5)
  })

  it('rate-limits resend-verification per IP while keeping responses generic', async () => {
    for (let i = 0; i < 10; i += 1) {
      const res = await fetch(`${url}/api/alerts/resend-verification`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: `nobody-${i}@example.com` }),
      })
      expect(res.status).toBe(202)
    }
    const limited = await fetch(`${url}/api/alerts/resend-verification`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'nobody-last@example.com' }),
    })
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBeTruthy()
  })
})

describe('manage/unsubscribe rate limiting (F-12)', () => {
  it('limits repeated manage attempts per IP', async () => {
    let sawLimit = false
    for (let i = 0; i < 70; i += 1) {
      const res = await fetch(`${url}/api/alerts/manage?token=nonsense`)
      if (res.status === 429) {
        sawLimit = true
        expect(res.headers.get('retry-after')).toBeTruthy()
        break
      }
      expect(res.status).toBe(403)
    }
    expect(sawLimit).toBe(true)
  })

  it('limits repeated unsubscribe attempts per IP', async () => {
    let sawLimit = false
    for (let i = 0; i < 70; i += 1) {
      const res = await fetch(`${url}/api/alerts/unsubscribe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: 'nonsense' }),
      })
      if (res.status === 429) {
        sawLimit = true
        expect(res.headers.get('retry-after')).toBeTruthy()
        break
      }
      expect(res.status).toBe(403)
    }
    expect(sawLimit).toBe(true)
  })
})

describe('verification rate limiting (F-10)', () => {
  it('limits repeated verification attempts per IP', async () => {
    let sawLimit = false
    for (let i = 0; i < 40; i += 1) {
      const res = await fetch(`${url}/api/alerts/verify?token=definitely-not-a-token`)
      if (res.status === 429) {
        sawLimit = true
        expect(res.headers.get('retry-after')).toBeTruthy()
        break
      }
      expect(res.status).toBe(400)
    }
    expect(sawLimit).toBe(true)
  })
})
