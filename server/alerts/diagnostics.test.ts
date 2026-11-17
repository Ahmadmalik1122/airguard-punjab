import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { createApp } from '../app'
import type { AssistantConfig } from '../config'
import { createAlertsRuntime } from './runtime'
import { openAlertsDatabase } from './db'
import { createGmailClient } from './gmail'
import { makeAlertsConfig, TEST_NOW } from './testing'
import type { EmailProvider, ProviderHealth } from './providerBrevo'

/**
 * Delivery diagnostics: test-email lifecycle (single send + reused cooldown),
 * Gmail OAuth token handling/search (mocked Google endpoints), and Brevo
 * webhook authenticity + duplicate handling.
 */

const API_CONFIG: AssistantConfig = {
  apiKey: null,
  model: 'gemini-test',
  baseUrl: 'https://gemini.test',
  timeoutMs: 500,
  rateLimitPerMinute: 50,
  dataCacheMs: 60_000,
}

let clock = TEST_NOW
const now = () => clock

function seedSubscriber(db: ReturnType<typeof openAlertsDatabase>, id = 'sub-1') {
  db.run(
    `INSERT INTO subscribers
       (id, full_name, email, email_verified, coverage_type, selected_division,
        alert_preferences, is_active, consent_accepted_at, created_at, updated_at)
     VALUES (?,?,?,1,'division','lahore','{}',1,?,?,?)`,
    id,
    'Test User',
    `${id}@example.com`,
    TEST_NOW,
    TEST_NOW,
    TEST_NOW,
  )
}

function seedAcceptedEmail(db: ReturnType<typeof openAlertsDatabase>, messageId: string) {
  db.run(
    `INSERT INTO email_notifications
       (id, subscriber_id, notification_type, provider_message_id, status, attempts,
        attempted_at, accepted_at, payload)
     VALUES ('mail-1','sub-1','division_alert',?,'accepted',1,?,?,'{}')`,
    messageId,
    TEST_NOW,
    TEST_NOW,
  )
}

describe('delivery diagnostics', () => {
  it('sends exactly one unique test email, then reuses the record while polling', async () => {
    clock = TEST_NOW
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    const sent: { subject: string; to: string }[] = []
    const provider: EmailProvider = {
      async send(payload) {
        sent.push({ subject: payload.subject, to: payload.to.email })
        return { messageId: 'brevo-test-id-1' }
      },
    }
    const runtime = createAlertsRuntime({
      config: makeAlertsConfig({ provider: 'brevo', emailApiKey: 'test-key' }),
      inject: { db, provider },
    })
    runtime.config.testRecipient = 'inbox@example.com'

    const first = await runtime.diagnostics.sendTestEmail()
    expect(first.reused).toBe(false)
    expect(first.test.status).toBe('accepted')
    expect(first.test.provider_message_id).toBe('brevo-test-id-1')
    expect(first.test.identifier).toMatch(/^AG-/)
    expect(first.test.subject).toContain(first.test.identifier)
    expect(sent).toHaveLength(1)

    // A second click inside the cooldown must NOT send another email.
    clock = TEST_NOW + 10_000
    const second = await runtime.diagnostics.sendTestEmail()
    expect(second.reused).toBe(true)
    expect(second.test.id).toBe(first.test.id)
    expect(sent).toHaveLength(1)

    // Gmail is not connected → honest "unavailable", not a fake success.
    const verified = await runtime.diagnostics.verifyTest(first.test.id)
    expect(verified.status).toBe('gmail_unavailable')

    // A completed Gmail check still cannot bypass the five-minute one-send
    // guard for this recipient.
    clock = TEST_NOW + 2 * 60_000
    const third = await runtime.diagnostics.sendTestEmail()
    expect(third.reused).toBe(true)
    expect(third.test.id).toBe(first.test.id)
    expect(sent).toHaveLength(1)
    db.close()
  })

  it('deduplicates concurrent test requests before the provider call returns', async () => {
    clock = TEST_NOW
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    let releaseProvider!: () => void
    const providerGate = new Promise<void>((resolve) => {
      releaseProvider = resolve
    })
    let sends = 0
    const provider: EmailProvider = {
      async send() {
        sends += 1
        await providerGate
        return { messageId: 'one-concurrent-send' }
      },
    }
    const runtime = createAlertsRuntime({
      config: makeAlertsConfig({
        provider: 'brevo',
        emailApiKey: 'test-key',
        testRecipient: 'inbox@example.com',
      }),
      inject: { db, provider },
    })

    const firstPromise = runtime.diagnostics.sendTestEmail({ recipient: 'inbox@example.com' })
    const duplicate = await runtime.diagnostics.sendTestEmail({ recipient: 'inbox@example.com' })
    expect(duplicate.reused).toBe(true)
    expect(duplicate.test.status).toBe('not_sent')
    expect(sends).toBe(1)

    releaseProvider()
    const first = await firstPromise
    expect(first.reused).toBe(false)
    expect(first.test.status).toBe('accepted')
    expect(sends).toBe(1)
    db.close()
  })

  it('reports api_failed when the provider rejects the test', async () => {
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    const provider: EmailProvider = {
      async send() {
        throw new Error('sender not verified')
      },
    }
    const runtime = createAlertsRuntime({
      config: makeAlertsConfig({
        provider: 'brevo',
        emailApiKey: 'test-key',
        testRecipient: 'inbox@example.com',
      }),
      inject: { db, provider },
    })
    const result = await runtime.diagnostics.sendTestEmail({ recipient: 'inbox@example.com' })
    expect(result.test.status).toBe('api_failed')
    expect(result.test.error_message).toContain('sender not verified')
    db.close()
  })

  it('refuses to send a test email to any recipient other than the approved mailbox (F-05)', async () => {
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    let sends = 0
    const provider: EmailProvider = {
      async send() {
        sends += 1
        return { messageId: 'must-not-send' }
      },
    }
    const runtime = createAlertsRuntime({
      config: makeAlertsConfig({
        provider: 'brevo',
        emailApiKey: 'test-key',
        testRecipient: 'approved@example.com',
      }),
      inject: { db, provider },
    })

    await expect(
      runtime.diagnostics.sendTestEmail({ recipient: 'attacker@example.net' }),
    ).rejects.toMatchObject({ code: 'recipient-not-approved', status: 403 })
    expect(sends).toBe(0)

    // Sending to the approved mailbox (or omitting the recipient) is allowed.
    const ok = await runtime.diagnostics.sendTestEmail({ recipient: 'Approved@Example.com' })
    expect(ok.test.status).toBe('accepted')
    expect(ok.test.recipient).toBe('approved@example.com')
    expect(sends).toBe(1)
    db.close()
  })

  it('refuses to test when Brevo is not configured', async () => {
    const db = openAlertsDatabase(':memory:')
    const runtime = createAlertsRuntime({
      config: makeAlertsConfig({ provider: 'none', emailApiKey: null }),
      inject: { db },
    })
    await expect(runtime.diagnostics.sendTestEmail()).rejects.toMatchObject({
      code: 'provider-not-configured',
      status: 503,
    })
    db.close()
  })

  it('applies Brevo webhook events once and never downgrades delivered', async () => {
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    seedAcceptedEmail(db, 'abc@msgid')
    const runtime = createAlertsRuntime({
      config: makeAlertsConfig({ provider: 'brevo', emailApiKey: 'test-key' }),
      inject: { db, provider: null },
    })

    const delivered = runtime.diagnostics.handleBrevoWebhook({
      event: 'delivered',
      'message-id': '<abc@msgid>',
      email: 'sub-1@example.com',
      ts: Math.floor(TEST_NOW / 1000),
    })
    expect(delivered.processed).toBe(1)
    expect(delivered.updatedEmails).toBe(1)
    expect(
      db.get<{ status: string; delivered_at: number | null }>(
        `SELECT status, delivered_at FROM email_notifications WHERE id='mail-1'`,
      )?.status,
    ).toBe('delivered')

    // Duplicate webhook: recorded but not applied twice.
    const duplicate = runtime.diagnostics.handleBrevoWebhook({
      event: 'delivered',
      'message-id': '<abc@msgid>',
      email: 'sub-1@example.com',
      ts: Math.floor(TEST_NOW / 1000),
    })
    expect(duplicate.duplicates).toBe(1)
    expect(duplicate.updatedEmails).toBe(0)

    // Hard bounce after delivery must not erase the delivery evidence.
    runtime.diagnostics.handleBrevoWebhook({
      event: 'hard_bounce',
      'message-id': '<abc@msgid>',
      ts: Math.floor(TEST_NOW / 1000) + 60,
      reason: 'mailbox full',
    })
    expect(
      db.get<{ status: string; delivered_at: number | null }>(
        `SELECT status, delivered_at FROM email_notifications WHERE id='mail-1'`,
      )?.status,
    ).toBe('delivered')
    expect(runtime.diagnostics.stats().providerEvents).toBe(2)

    // Brevo payloads use snake_case (`invalid_email`) while subscriptions use
    // `invalid`; both must mark the row rejected.
    db.run(
      `INSERT INTO email_notifications
         (id, subscriber_id, notification_type, provider_message_id, status, attempts,
          attempted_at, accepted_at, payload)
       VALUES ('mail-2','sub-1','division_alert','def@msgid','accepted',1,?,?,'{}')`,
      TEST_NOW,
      TEST_NOW,
    )
    const invalid = runtime.diagnostics.handleBrevoWebhook({
      event: 'invalid_email',
      'message-id': '<def@msgid>',
      ts: Math.floor(TEST_NOW / 1000) + 120,
    })
    expect(invalid.updatedEmails).toBe(1)
    expect(
      db.get<{ status: string }>(`SELECT status FROM email_notifications WHERE id='mail-2'`)
        ?.status,
    ).toBe('rejected')
    db.close()
  })

  it('inserts the provider event and applies its status atomically (F-07)', () => {
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    seedAcceptedEmail(db, 'atomic@msgid')
    const runtime = createAlertsRuntime({
      config: makeAlertsConfig({ provider: 'brevo', emailApiKey: 'test-key' }),
      inject: { db, provider: null },
    })

    // Force the status update to fail midway. The event insert must roll back
    // with it so a provider retry can process the same event later.
    db.run(
      `CREATE TRIGGER force_status_failure
       BEFORE UPDATE ON email_notifications
       BEGIN SELECT RAISE(ABORT, 'forced failure'); END`,
    )
    expect(() =>
      runtime.diagnostics.handleBrevoWebhook({
        event: 'delivered',
        'message-id': '<atomic@msgid>',
        ts: Math.floor(TEST_NOW / 1000),
      }),
    ).toThrow(/forced failure/)
    expect(
      db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM provider_events`)?.n,
    ).toBe(0)
    expect(
      db.get<{ status: string }>(`SELECT status FROM email_notifications WHERE id='mail-1'`)
        ?.status,
    ).toBe('accepted')

    // Once the failure is removed, the same event is accepted exactly once.
    db.run(`DROP TRIGGER force_status_failure`)
    const retried = runtime.diagnostics.handleBrevoWebhook({
      event: 'delivered',
      'message-id': '<atomic@msgid>',
      ts: Math.floor(TEST_NOW / 1000),
    })
    expect(retried.processed).toBe(1)
    expect(retried.updatedEmails).toBe(1)
    expect(
      db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM provider_events`)?.n,
    ).toBe(1)
    expect(
      db.get<{ status: string }>(`SELECT status FROM email_notifications WHERE id='mail-1'`)
        ?.status,
    ).toBe('delivered')
    db.close()
  })

  it('suppresses a subscriber after a spam complaint, hard bounce or provider unsubscribe', () => {
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    seedAcceptedEmail(db, 'suppress@msgid')
    // A queued second email must be cancelled when the mailbox complains.
    db.run(
      `INSERT INTO email_notifications
         (id, subscriber_id, notification_type, status, attempts, payload)
       VALUES ('mail-queued','sub-1','division_alert','queued',0,'{}')`,
    )
    const runtime = createAlertsRuntime({
      config: makeAlertsConfig({ provider: 'brevo', emailApiKey: 'test-key' }),
      inject: { db, provider: null },
    })

    const result = runtime.diagnostics.handleBrevoWebhook({
      event: 'spam',
      'message-id': '<suppress@msgid>',
      email: 'sub-1@example.com',
      ts: Math.floor(TEST_NOW / 1000),
    })
    expect(result.processed).toBe(1)
    expect(result.suppressed).toBe(1)
    expect(
      db.get<{ is_active: number }>(`SELECT is_active FROM subscribers WHERE id='sub-1'`)
        ?.is_active,
    ).toBe(0)
    expect(
      db.get<{ status: string }>(
        `SELECT status FROM email_notifications WHERE id='mail-queued'`,
      )?.status,
    ).toBe('canceled')

    // A soft bounce is temporary and must never suppress.
    db.run(`UPDATE subscribers SET is_active=1 WHERE id='sub-1'`)
    const soft = runtime.diagnostics.handleBrevoWebhook({
      event: 'soft_bounce',
      'message-id': '<suppress@msgid>',
      email: 'sub-1@example.com',
      ts: Math.floor(TEST_NOW / 1000) + 60,
    })
    expect(soft.suppressed).toBe(0)
    expect(
      db.get<{ is_active: number }>(`SELECT is_active FROM subscribers WHERE id='sub-1'`)
        ?.is_active,
    ).toBe(1)

    // Brevo-side unsubscribe (link clicked in the provider UI) also suppresses.
    const unsubscribed = runtime.diagnostics.handleBrevoWebhook({
      event: 'unsubscribed',
      'message-id': '<suppress@msgid>',
      email: 'SUB-1@example.com',
      ts: Math.floor(TEST_NOW / 1000) + 120,
    })
    expect(unsubscribed.suppressed).toBe(1)
    expect(
      db.get<{ is_active: number }>(`SELECT is_active FROM subscribers WHERE id='sub-1'`)
        ?.is_active,
    ).toBe(0)

    // Replaying the same complaint is a duplicate: no second side effect.
    const replay = runtime.diagnostics.handleBrevoWebhook({
      event: 'spam',
      'message-id': '<suppress@msgid>',
      email: 'sub-1@example.com',
      ts: Math.floor(TEST_NOW / 1000),
    })
    expect(replay.duplicates).toBe(1)
    expect(replay.suppressed).toBe(0)
    db.close()
  })
})

describe('gmail oauth client (mocked Google endpoints)', () => {
  const calls: string[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : String(input.url)
    calls.push(url)
    if (url === 'https://oauth2.googleapis.com/token') {
      const body = String(init?.body ?? '')
      if (body.includes('grant_type=refresh_token')) {
        return new Response(JSON.stringify({ access_token: 'fresh-at', expires_in: 3600 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(
        JSON.stringify({
          access_token: 'at-1',
          refresh_token: 'rt-1',
          expires_in: 3600,
          scope: 'https://www.googleapis.com/auth/gmail.readonly',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (url.endsWith('/profile')) {
      return new Response(JSON.stringify({ emailAddress: 'airguard.test@gmail.com' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.includes('/messages?') || url.includes('/messages?')) {
      return new Response(JSON.stringify({ messages: [{ id: 'm-1' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.includes('/messages/m-1')) {
      return new Response(
        JSON.stringify({
          id: 'm-1',
          internalDate: String(TEST_NOW),
          labelIds: ['SPAM'],
          payload: {
            headers: [
              { name: 'Subject', value: 'AirGuard Punjab delivery test [AG-TEST-UNIQUE]' },
              { name: 'From', value: 'alerts@airguard.test' },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (url === 'https://oauth2.googleapis.com/revoke') {
      return new Response('', { status: 200 })
    }
    return new Response('{}', { status: 404 })
  }

  it('stores encrypted tokens, searches Spam by identifier, and revokes on disconnect', async () => {
    clock = TEST_NOW
    const db = openAlertsDatabase(':memory:')
    const config = makeAlertsConfig({
      gmail: {
        enabled: true,
        clientId: 'client-id',
        clientSecret: 'client-secret',
        redirectUri: 'https://airguard.test/api/alerts/gmail/callback',
        encryptionKey: 'test-encryption-key',
      },
    })
    const gmail = createGmailClient({ db, config, now, fetchImpl })

    const url = gmail.oauthUrl()
    expect(url).toContain('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url).toContain('gmail.readonly')
    const state = new URL(url!).searchParams.get('state') ?? ''
    expect(state).toBeTruthy()

    await expect(
      gmail.completeOAuth({ code: 'bad', state: 'tampered.state' }),
    ).rejects.toThrow(/state/i)

    const connected = await gmail.completeOAuth({ code: 'good', state })
    expect(connected.email).toBe('airguard.test@gmail.com')
    expect(gmail.status()).toMatchObject({ connected: true, email: 'airguard.test@gmail.com' })

    // Tokens must never be stored in plaintext.
    const raw = db.get<{ refresh_token_enc: string }>(
      `SELECT refresh_token_enc FROM gmail_credentials WHERE id=1`,
    )
    expect(raw?.refresh_token_enc.startsWith('v1:')).toBe(true)
    expect(raw?.refresh_token_enc.includes('rt-1')).toBe(false)

    const found = await gmail.search('AG-TEST-UNIQUE', { sinceMs: TEST_NOW - 60_000 })
    expect(found).toMatchObject({ found: true, location: 'spam', messageId: 'm-1' })
    expect(gmail.status().lastVerifiedAt).toBe(TEST_NOW)

    const disconnected = await gmail.disconnect()
    expect(disconnected.revoked).toBe(true)
    expect(gmail.status().connected).toBe(false)
    expect(calls.some((call) => call === 'https://oauth2.googleapis.com/revoke')).toBe(true)
    db.close()
  })
})

describe('admin diagnostics endpoints', () => {
  let server: Server
  let url: string
  let runtime: ReturnType<typeof createAlertsRuntime>
  let db: ReturnType<typeof openAlertsDatabase>

  beforeAll(async () => {
    db = openAlertsDatabase(':memory:')
    runtime = createAlertsRuntime({
      config: makeAlertsConfig({
        provider: 'brevo',
        emailApiKey: 'test-key',
        testRecipient: 'inbox@example.com',
      }),
      inject: {
        db,
        provider: {
          async send() {
            return { messageId: 'brevo-http-test' }
          },
          async health(): Promise<ProviderHealth> {
            return {
              provider: 'brevo',
              configured: true,
              reachable: true,
              apiKeyValid: true,
              senderVerified: true,
              accountEmail: 'owner@airguard.test',
              plan: 'free',
              checkedAt: TEST_NOW,
              error: null,
            }
          },
        },
      },
    })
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

  it('requires admin auth plus explicit approval before one test-email send', async () => {
    const denied = await fetch(`${url}/api/alerts/admin/test-email`, { method: 'POST' })
    expect(denied.status).toBe(401)

    const unapproved = await fetch(`${url}/api/alerts/admin/test-email`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer test-admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ recipient: 'inbox@example.com' }),
    })
    expect(unapproved.status).toBe(400)

    const notApproved = await fetch(`${url}/api/alerts/admin/test-email`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer test-admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        recipient: 'someone-else@example.net',
        confirmation: 'SEND_ONE_APPROVED_TEST',
      }),
    })
    expect(notApproved.status).toBe(403)
    const notApprovedBody = (await notApproved.json()) as { error: { code: string } }
    expect(notApprovedBody.error.code).toBe('recipient-not-approved')

    const res = await fetch(`${url}/api/alerts/admin/test-email`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer test-admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        recipient: 'inbox@example.com',
        confirmation: 'SEND_ONE_APPROVED_TEST',
      }),
    })
    expect(res.status).toBe(202)
    const body = (await res.json()) as { test: { status: string; identifier: string } }
    expect(body.test.status).toBe('accepted')
    expect(body.test.identifier).toMatch(/^AG-/)
  })

  it('protects the Brevo webhook with a shared secret and de-duplicates events', async () => {
    const payload = {
      event: 'delivered',
      'message-id': '<unknown@msgid>',
      ts: Math.floor(TEST_NOW / 1000),
    }
    const denied = await fetch(`${url}/api/alerts/webhook/brevo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    expect(denied.status).toBe(401)

    const querySecret = await fetch(
      `${url}/api/alerts/webhook/brevo?token=test-webhook-secret`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      },
    )
    expect(querySecret.status).toBe(401)

    const accepted = await fetch(`${url}/api/alerts/webhook/brevo`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-airguard-webhook-secret': 'test-webhook-secret',
      },
      body: JSON.stringify(payload),
    })
    expect(accepted.status).toBe(200)

    const duplicate = await fetch(`${url}/api/alerts/webhook/brevo`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer test-webhook-secret',
      },
      body: JSON.stringify(payload),
    })
    const body = (await duplicate.json()) as { duplicates: number }
    expect(body.duplicates).toBe(1)
  })

  it('exposes live Brevo/Gemini/Gmail health to authenticated admins only', async () => {
    const denied = await fetch(`${url}/api/alerts/admin/health`)
    expect(denied.status).toBe(401)

    const res = await fetch(`${url}/api/alerts/admin/health`, {
      headers: { authorization: 'Bearer test-admin-token' },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      health: { provider: { senderVerified: boolean }; gmail: { connected: boolean }; assistant: { probe: unknown } }
    }
    expect(body.health.provider.senderVerified).toBe(true)
    expect(body.health.gmail.connected).toBe(false)
    expect(body.health.assistant).toBeTruthy()
  })

  it('handles Gmail OAuth callback outcomes without requiring the admin token', async () => {
    const denied = await fetch(`${url}/api/alerts/gmail/callback?error=access_denied`, {
      redirect: 'manual',
    })
    expect(denied.status).toBe(302)
    expect(denied.headers.get('location')).toBe(
      'https://airguard.test/admin/alerts?gmail=denied',
    )

    const invalid = await fetch(`${url}/api/alerts/gmail/callback`, { redirect: 'manual' })
    expect(invalid.status).toBe(302)
    expect(invalid.headers.get('location')).toBe(
      'https://airguard.test/admin/alerts?gmail=invalid',
    )

    const badState = await fetch(
      `${url}/api/alerts/gmail/callback?code=test-code&state=tampered.state`,
      { redirect: 'manual' },
    )
    expect(badState.status).toBe(302)
    expect(badState.headers.get('location')).toBe(
      'https://airguard.test/admin/alerts?gmail=failed',
    )
  })
})

describe('test-email safety gate and provider error handling', () => {
  it('refuses the admin test action unless ALERT_TEST_SEND_ENABLED is on', async () => {
    clock = TEST_NOW
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    let sends = 0
    const provider: EmailProvider = {
      async send() {
        sends += 1
        return { messageId: 'must-not-send' }
      },
    }
    const runtime = createAlertsRuntime({
      config: makeAlertsConfig({
        provider: 'brevo',
        emailApiKey: 'test-key',
        testRecipient: 'inbox@example.com',
        testSendEnabled: false,
      }),
      inject: { db, provider },
    })

    await expect(runtime.diagnostics.sendTestEmail()).rejects.toMatchObject({
      code: 'test-send-disabled',
      status: 403,
    })
    expect(sends).toBe(0)
    db.close()
  })

  it('redacts recipient addresses from stored provider errors', async () => {
    clock = TEST_NOW
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    const provider: EmailProvider = {
      async send() {
        throw new Error('550 mailbox inbox@example.com rejected by provider')
      },
    }
    const runtime = createAlertsRuntime({
      config: makeAlertsConfig({
        provider: 'brevo',
        emailApiKey: 'test-key',
        testRecipient: 'inbox@example.com',
      }),
      inject: { db, provider },
    })

    const result = await runtime.diagnostics.sendTestEmail()
    expect(result.test.status).toBe('api_failed')
    expect(result.test.error_message).toContain('[redacted-email]')
    expect(result.test.error_message).not.toContain('inbox@example.com')
    db.close()
  })

  it('retries an api_failed test after the short failure cooldown', async () => {
    clock = TEST_NOW
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    let sends = 0
    const provider: EmailProvider = {
      async send() {
        sends += 1
        if (sends === 1) throw new Error('temporary provider outage')
        return { messageId: 'second-attempt' }
      },
    }
    const runtime = createAlertsRuntime({
      config: makeAlertsConfig({
        provider: 'brevo',
        emailApiKey: 'test-key',
        testRecipient: 'inbox@example.com',
      }),
      inject: { db, provider },
    })

    const failed = await runtime.diagnostics.sendTestEmail()
    expect(failed.test.status).toBe('api_failed')

    // Inside the 30 s failure cooldown the failed record is reused.
    const tooSoon = await runtime.diagnostics.sendTestEmail()
    expect(tooSoon.reused).toBe(true)
    expect(sends).toBe(1)

    // After the cooldown a fresh test is allowed and can succeed. Diagnostics
    // uses the wall clock, so age the failed row instead of waiting.
    db.run(
      `UPDATE delivery_tests SET created_at=? WHERE id=?`,
      Date.now() - 31_000,
      failed.test.id,
    )
    const retried = await runtime.diagnostics.sendTestEmail()
    expect(retried.reused).toBe(false)
    expect(retried.test.status).toBe('accepted')
    expect(retried.test.provider_message_id).toBe('second-attempt')
    expect(sends).toBe(2)
    db.close()
  })

  it('matches bracketed delivery-test message ids on a delivered webhook', () => {
    clock = TEST_NOW
    const db = openAlertsDatabase(':memory:')
    db.run(
      `INSERT INTO delivery_tests
         (id, identifier, recipient, subject, provider_message_id, status, created_at, accepted_at)
       VALUES ('dt-bracket','AG-BRACKET','inbox@example.com','Test','<abc@msgid>','accepted',?,?)`,
      TEST_NOW,
      TEST_NOW,
    )
    const runtime = createAlertsRuntime({
      config: makeAlertsConfig({ provider: 'brevo', emailApiKey: 'test-key' }),
      inject: { db, provider: null },
    })

    const result = runtime.diagnostics.handleBrevoWebhook({
      event: 'delivered',
      'message-id': '<abc@msgid>',
      ts: Math.floor(TEST_NOW / 1000) + 60,
    })
    expect(result.processed).toBe(1)
    expect(
      db.get<{ status: string }>(`SELECT status FROM delivery_tests WHERE id='dt-bracket'`)?.status,
    ).toBe('delivered')
    db.close()
  })
})
