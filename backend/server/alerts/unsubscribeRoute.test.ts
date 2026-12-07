import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { createApp } from '../app'
import type { AssistantConfig } from '../config'
import { createAlertsRuntime } from './runtime'
import { openAlertsDatabase } from './db'
import type { EmailProvider } from './providerBrevo'
import { makeAlertsConfig, TEST_NOW } from './testing'

/**
 * Unsubscribe must be single-use and must confirm inside the same request:
 * serverless functions freeze once the response is returned, so an enqueued
 * confirmation that is never drained would sit until the next cron tick.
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
const sentTo: string[] = []

beforeAll(async () => {
  db = openAlertsDatabase(':memory:')
  const provider: EmailProvider = {
    async send(payload) {
      sentTo.push(payload.to.email)
      return { messageId: `<test-${sentTo.length}@airguard.test>` }
    },
  }
  runtime = createAlertsRuntime({
    config: makeAlertsConfig({ emailSendPaused: false }),
    inject: { db, provider },
  })
  db.run(
    `INSERT INTO subscribers
       (id, full_name, email, email_verified, coverage_type, selected_division,
        alert_preferences, is_active, consent_accepted_at, created_at, updated_at)
     VALUES ('sub-unsub','Test User','unsub@example.com',1,'division','multan','{}',1,?,?,?)`,
    TEST_NOW,
    TEST_NOW,
    TEST_NOW,
  )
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
  db.close()
})

function unsubscribe(token: string) {
  return fetch(`${url}/api/alerts/unsubscribe`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token }),
  })
}

describe('unsubscribe link lifecycle', () => {
  it('consumes the token, deactivates, and delivers the confirmation in-request', async () => {
    const token = runtime.issueLinkToken('sub-unsub', 'unsubscribe')

    const res = await unsubscribe(token)
    expect(res.status).toBe(200)

    const subscriber = db.get<{ is_active: number }>(`SELECT is_active FROM subscribers WHERE id='sub-unsub'`)
    expect(subscriber?.is_active).toBe(0)

    const row = db.get<{ used_at: number | null }>(
      `SELECT used_at FROM security_tokens WHERE purpose='unsubscribe'`,
    )
    expect(row?.used_at).not.toBeNull()

    const confirm = db.get<{ status: string; provider_message_id: string | null }>(
      `SELECT status, provider_message_id FROM email_notifications WHERE notification_type='unsubscribe_confirm'`,
    )
    expect(confirm?.status).toBe('accepted')
    expect(confirm?.provider_message_id).toBeTruthy()
    expect(sentTo).toContain('unsub@example.com')

    // Re-activating the address must not resurrect the burned link.
    db.run(`UPDATE subscribers SET is_active=1 WHERE id='sub-unsub'`)
    const replay = await unsubscribe(token)
    expect(replay.status).toBe(403)
  })
})
