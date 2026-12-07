import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { createApp } from '../app'
import type { AssistantConfig } from '../config'
import { createAlertsRuntime } from './runtime'
import { openAlertsDatabase } from './db'
import { makeAlertsConfig } from './testing'
import {
  ADMIN_CSRF_HEADER,
  ADMIN_SESSION_COOKIE,
  createAdminSessionStore,
  parseCookies,
  safeEqualStrings,
} from './adminSession'

/**
 * F-04: the admin token is exchanged for a short-lived HttpOnly session cookie;
 * cookie-authenticated writes require a CSRF header, and Bearer stays supported.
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
let db: ReturnType<typeof openAlertsDatabase>

beforeAll(async () => {
  db = openAlertsDatabase(':memory:')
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

interface CallOptions {
  method?: string
  json?: unknown
  cookie?: string
  csrf?: string
  bearer?: string
}

async function call(path: string, options: CallOptions = {}) {
  const headers: Record<string, string> = {}
  if (options.json !== undefined) headers['content-type'] = 'application/json'
  if (options.cookie) headers.cookie = options.cookie
  if (options.csrf) headers[ADMIN_CSRF_HEADER] = options.csrf
  if (options.bearer) headers.authorization = `Bearer ${options.bearer}`
  const res = await fetch(`${url}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.json === undefined ? undefined : JSON.stringify(options.json),
  })
  const text = await res.text()
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  const setCookies = res.headers.getSetCookie()
  return { res, body, setCookies }
}

let cookie = ''
let csrf = ''

describe('admin session authentication (F-04)', () => {
  it('rejects the wrong token without setting a session', async () => {
    const bad = await call('/api/alerts/admin/session', {
      method: 'POST',
      json: { token: 'wrong-token' },
    })
    expect(bad.res.status).toBe(401)
    expect(bad.setCookies).toHaveLength(0)
  })

  it('exchanges the admin token for a hardened session cookie', async () => {
    const login = await call('/api/alerts/admin/session', {
      method: 'POST',
      json: { token: 'test-admin-token' },
    })
    expect(login.res.status).toBe(200)
    expect(typeof login.body.csrfToken).toBe('string')
    const setCookie = login.setCookies.find((value) =>
      value.startsWith(`${ADMIN_SESSION_COOKIE}=`),
    )
    expect(setCookie).toBeTruthy()
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=Strict')
    expect(setCookie).toContain('Path=/api/alerts/admin')
    // Local HTTP tests must not require Secure, or the cookie would never be sent.
    expect(setCookie).not.toContain('Secure')

    cookie = setCookie!.split(';')[0]
    csrf = login.body.csrfToken as string
    expect(parseCookies(cookie)[ADMIN_SESSION_COOKIE]).toBeTruthy()
  })

  it('requires the CSRF header for cookie-authenticated requests', async () => {
    const noCsrf = await call('/api/alerts/admin/stats', { cookie })
    expect(noCsrf.res.status).toBe(403)
    expect((noCsrf.body.error as { code: string }).code).toBe('csrf-invalid')

    const wrong = await call('/api/alerts/admin/stats', { cookie, csrf: 'nope' })
    expect(wrong.res.status).toBe(403)

    const valid = await call('/api/alerts/admin/stats', { cookie, csrf })
    expect(valid.res.status).toBe(200)
    expect(valid.body.ok).toBe(true)
  })

  it('restores an existing session and CSRF token after a reload', async () => {
    const status = await call('/api/alerts/admin/session', { cookie })
    expect(status.res.status).toBe(200)
    expect(status.body.authenticated).toBe(true)
    expect(status.body.csrfToken).toBe(csrf)

    const anonymous = await call('/api/alerts/admin/session')
    expect(anonymous.body.authenticated).toBe(false)
  })

  it('keeps Bearer authentication working without a cookie', async () => {
    const res = await call('/api/alerts/admin/stats', { bearer: 'test-admin-token' })
    expect(res.res.status).toBe(200)
    expect(res.body.ok).toBe(true)

    const denied = await call('/api/alerts/admin/stats', { bearer: 'wrong' })
    expect(denied.res.status).toBe(401)
  })

  it('signs out and invalidates the server-side session', async () => {
    const logout = await call('/api/alerts/admin/session', {
      method: 'DELETE',
      cookie,
      csrf,
    })
    expect(logout.res.status).toBe(200)
    expect(logout.setCookies.join(';')).toContain('Max-Age=0')

    const after = await call('/api/alerts/admin/stats', { cookie, csrf })
    expect(after.res.status).toBe(401)
  })
})

describe('admin session store expiry (F-04)', () => {
  it('expires sessions after the idle timeout and refreshes activity', () => {
    let now = 1_000
    const store = createAdminSessionStore({
      ttlMs: 10_000,
      idleMs: 500,
      now: () => now,
    })
    const session = store.create()
    now += 400
    expect(store.get(session.id)).not.toBeNull()
    now += 400 // still within idle because the previous call refreshed it
    expect(store.get(session.id)).not.toBeNull()
    now += 600
    expect(store.get(session.id)).toBeNull()
    expect(store.size()).toBe(0)
  })

  it('enforces the absolute lifetime even with continuous activity', () => {
    let now = 5_000
    const store = createAdminSessionStore({
      ttlMs: 1_000,
      idleMs: 10_000,
      now: () => now,
    })
    const session = store.create()
    now += 600
    expect(store.get(session.id)).not.toBeNull()
    now += 500
    expect(store.get(session.id)).toBeNull()
  })

  it('compares CSRF values in constant time and rejects unequal lengths', () => {
    const value = 'a'.repeat(64)
    expect(safeEqualStrings(value, value)).toBe(true)
    expect(safeEqualStrings(value, `${value}b`)).toBe(false)
    expect(safeEqualStrings('', value)).toBe(false)
  })
})
