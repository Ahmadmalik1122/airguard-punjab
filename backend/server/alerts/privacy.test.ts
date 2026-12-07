import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { createApp } from '../app'
import type { AssistantConfig } from '../config'
import { createAlertsRuntime } from './runtime'
import { openAlertsDatabase } from './db'
import { makeAlertsConfig } from './testing'

/**
 * F-08: retention purges old rendered payloads / recipient metadata, and the
 * admin can erase a subscriber with all dependent rows in one transaction.
 */

const API_CONFIG: AssistantConfig = {
  apiKey: null,
  model: 'gemini-test',
  baseUrl: 'https://gemini.test',
  timeoutMs: 500,
  rateLimitPerMinute: 50,
  dataCacheMs: 60_000,
}

const DAY = 86_400_000

function seedSubscriber(
  db: ReturnType<typeof openAlertsDatabase>,
  id = 'sub-privacy',
  createdAt = Date.now(),
) {
  db.run(
    `INSERT INTO subscribers
       (id, full_name, email, email_verified, coverage_type, selected_division,
        alert_preferences, is_active, consent_accepted_at, created_at, updated_at)
     VALUES (?,?,?,1,'division','lahore','{}',1,?,?,?)`,
    id,
    'Privacy Test',
    `${id}@example.com`,
    createdAt,
    createdAt,
    createdAt,
  )
}

describe('subscriber erasure endpoint (F-08)', () => {
  let server: Server
  let url: string
  let runtime: ReturnType<typeof createAlertsRuntime>
  let db: ReturnType<typeof openAlertsDatabase>

  beforeAll(async () => {
    db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    db.run(
      `INSERT INTO email_notifications
         (id, subscriber_id, notification_type, status, attempts, payload)
       VALUES ('privacy-mail','sub-privacy','division_alert','queued',0,'{}')`,
    )
    db.run(
      `INSERT INTO digests (id, subscriber_id, digest_fingerprint, status, created_at, included_event_ids)
       VALUES ('privacy-digest','sub-privacy','privacy-fingerprint','pending',?,'[]')`,
      Date.now(),
    )
    db.run(
      `INSERT INTO security_tokens
         (id, subscriber_id, token_hash, purpose, expires_at, used_at, created_at)
       VALUES ('privacy-token','sub-privacy','hash','manage',?,NULL,?)`,
      Date.now() + DAY,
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

  it('requires explicit confirmation and a real subscriber id', async () => {
    const unconfirmed = await fetch(`${url}/api/alerts/admin/subscribers/sub-privacy`, {
      method: 'DELETE',
      headers: {
        authorization: 'Bearer test-admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    })
    expect(unconfirmed.status).toBe(400)

    const missing = await fetch(`${url}/api/alerts/admin/subscribers/nope`, {
      method: 'DELETE',
      headers: {
        authorization: 'Bearer test-admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ confirmation: 'DELETE_SUBSCRIBER' }),
    })
    expect(missing.status).toBe(404)
  })

  it('deletes the subscriber and every dependent row atomically', async () => {
    const res = await fetch(`${url}/api/alerts/admin/subscribers/sub-privacy`, {
      method: 'DELETE',
      headers: {
        authorization: 'Bearer test-admin-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ confirmation: 'DELETE_SUBSCRIBER' }),
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { deleted: Record<string, number> }
    expect(body.deleted).toMatchObject({
      subscribers: 1,
      emailNotifications: 1,
      digests: 1,
      securityTokens: 1,
    })
    for (const table of ['subscribers', 'email_notifications', 'digests', 'security_tokens']) {
      const column = table === 'subscribers' ? 'id' : 'subscriber_id'
      expect(
        db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column}=?`, 'sub-privacy')
          ?.n,
      ).toBe(0)
    }
  })
})

describe('retention at startup (F-08)', () => {
  it('clears old payloads and recipient metadata but keeps pending tests', () => {
    const now = Date.now()
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    db.run(
      `INSERT INTO email_notifications
         (id, subscriber_id, notification_type, status, attempts, accepted_at, payload)
       VALUES ('old-mail','sub-privacy','division_alert','accepted',1,?,'enc:v1:old')`,
      now - 2 * DAY,
    )
    db.run(
      `INSERT INTO provider_events
         (provider, event_key, message_id, event, email, reason, payload, received_at)
       VALUES ('brevo','old-key','m1','delivered','old@example.com',NULL,'{}',?)`,
      now - 2 * DAY,
    )
    db.run(
      `INSERT INTO provider_events
         (provider, event_key, message_id, event, email, reason, payload, received_at)
       VALUES ('brevo','new-key','m2','delivered','new@example.com',NULL,'{}',?)`,
      now,
    )
    db.run(
      `INSERT INTO delivery_tests
         (id, identifier, recipient, subject, provider_message_id, status, created_at)
       VALUES ('old-test','AG-1','old@example.com','s','m1','gmail_inbox',?)`,
      now - 2 * DAY,
    )
    db.run(
      `INSERT INTO delivery_tests
         (id, identifier, recipient, subject, provider_message_id, status, created_at)
       VALUES ('pending-test','AG-2','pending@example.com','s','m2','not_sent',?)`,
      now - 2 * DAY,
    )

    createAlertsRuntime({ config: makeAlertsConfig({ retentionDays: 1 }), inject: { db } })

    expect(
      db.get<{ payload: string }>(`SELECT payload FROM email_notifications WHERE id='old-mail'`)
        ?.payload,
    ).toBe('{}')
    expect(
      db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM provider_events`)?.n,
    ).toBe(1)
    expect(
      db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM delivery_tests WHERE id='old-test'`)?.n,
    ).toBe(0)
    expect(
      db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM delivery_tests WHERE id='pending-test'`)?.n,
    ).toBe(1)
    db.close()
  })
})
