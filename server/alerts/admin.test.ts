import { describe, expect, it } from 'vitest'
import { createAlertsRuntime } from './runtime'
import { openAlertsDatabase } from './db'
import { makeAlertsConfig, TEST_NOW } from './testing'

/**
 * Admin stats contract: dashboard counters must reflect real rows, the recent
 * email view must surface pending mail first (so an operator can audit the
 * queue), and all 10 Punjab divisions must always be represented.
 */

function seedSubscriber(
  db: ReturnType<typeof openAlertsDatabase>,
  opts: { id: string; coverage: 'division' | 'all'; division?: string; verified?: boolean; active?: boolean },
) {
  db.run(
    `INSERT INTO subscribers
       (id, full_name, email, email_verified, coverage_type, selected_division,
        alert_preferences, is_active, consent_accepted_at, created_at, updated_at)
     VALUES (?,?,?,?,?,?,'{}',?,?,?,?)`,
    opts.id,
    `Subscriber ${opts.id}`,
    `${opts.id}@example.com`,
    opts.verified === false ? 0 : 1,
    opts.coverage,
    opts.division ?? null,
    opts.active === false ? 0 : 1,
    TEST_NOW,
    TEST_NOW,
    TEST_NOW,
  )
}

function notification(
  db: ReturnType<typeof openAlertsDatabase>,
  opts: { id: string; status: string; type?: string; attemptedAt?: number | null; acceptedAt?: number | null },
) {
  db.run(
    `INSERT INTO email_notifications
       (id, subscriber_id, notification_type, provider_message_id, status, attempts,
        attempted_at, accepted_at, payload)
     VALUES (?,?,?,?,?,1,?,?,'{}')`,
    opts.id,
    'sub-1',
    opts.type ?? 'welcome',
    opts.status === 'accepted' ? `msg-${opts.id}` : null,
    opts.status,
    opts.attemptedAt ?? null,
    opts.acceptedAt ?? null,
  )
}

describe('admin stats', () => {
  it('always represents all 10 divisions and counts only verified active subscribers', () => {
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db, { id: 'sub-1', coverage: 'division', division: 'lahore' })
    seedSubscriber(db, { id: 'sub-2', coverage: 'division', division: 'lahore', verified: false })
    seedSubscriber(db, { id: 'sub-3', coverage: 'division', division: 'multan', active: false })
    seedSubscriber(db, { id: 'sub-4', coverage: 'all' })
    seedSubscriber(db, { id: 'sub-5', coverage: 'all', verified: false })

    const runtime = createAlertsRuntime({ config: makeAlertsConfig(), inject: { db } })
    const stats = runtime.adminStats() as {
      subscribers: {
        divisionCounts: Array<{ id: string; verifiedActive: number; unverifiedActive: number }>
        allPunjabVerified: number
        allPunjabCoverage: number
      }
    }

    expect(stats.subscribers.divisionCounts).toHaveLength(10)
    expect(stats.subscribers.divisionCounts.map((d) => d.id)).toEqual(
      expect.arrayContaining([
        'lahore',
        'rawalpindi',
        'gujrat',
        'gujranwala',
        'faisalabad',
        'sargodha',
        'multan',
        'sahiwal',
        'dg-khan',
        'bahawalpur',
      ]),
    )
    expect(stats.subscribers.divisionCounts.find((d) => d.id === 'lahore')).toMatchObject({
      verifiedActive: 1,
      unverifiedActive: 1,
    })
    expect(stats.subscribers.allPunjabVerified).toBe(1)
    expect(stats.subscribers.allPunjabCoverage).toBe(2)
    db.close()
  })

  it('exposes the alert rules actually in force', () => {
    const db = openAlertsDatabase(':memory:')
    const runtime = createAlertsRuntime({ config: makeAlertsConfig(), inject: { db } })
    const stats = runtime.adminStats() as {
      alertRules: {
        warningAqi: number
        criticalAqi: number
        hysteresisAqi: number
        confirmReadings: number
      }
    }
    expect(stats.alertRules).toEqual({
      warningAqi: 151,
      criticalAqi: 201,
      hysteresisAqi: 10,
      confirmReadings: 2,
    })
    db.close()
  })

  it('puts queued and retry rows first in the recent email list', () => {
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db, { id: 'sub-1', coverage: 'all' })
    for (let i = 0; i < 30; i += 1) {
      notification(db, {
        id: `old-${i}`,
        status: 'accepted',
        attemptedAt: TEST_NOW - i * 1_000,
        acceptedAt: TEST_NOW - i * 1_000,
      })
    }
    notification(db, { id: 'pending-queued', status: 'queued', type: 'critical_alert' })
    notification(db, {
      id: 'pending-retry',
      status: 'retry_scheduled',
      type: 'welcome',
      attemptedAt: TEST_NOW - 10 * 60_000,
    })

    const runtime = createAlertsRuntime({ config: makeAlertsConfig(), inject: { db } })
    const stats = runtime.adminStats() as {
      emails: {
        recent: Array<{ id: string; status: string }>
        pendingByType: Array<{ type: string; status: string; n: number }>
        testPending: number
      }
    }

    expect(stats.emails.recent).toHaveLength(20)
    expect(stats.emails.recent.slice(0, 2).map((row) => row.id).sort()).toEqual([
      'pending-queued',
      'pending-retry',
    ])
    // The seeded subscriber uses @example.com, so both pending rows are test
    // addresses that would bounce if the queue were released.
    expect(stats.emails.testPending).toBe(2)
    expect(stats.emails.pendingByType).toEqual(
      expect.arrayContaining([
        { type: 'critical_alert', status: 'queued', n: 1 },
        { type: 'welcome', status: 'retry_scheduled', n: 1 },
      ]),
    )
    db.close()
  })

  it('reports webhook readiness without exposing the secret', () => {
    const db = openAlertsDatabase(':memory:')
    const runtime = createAlertsRuntime({
      config: makeAlertsConfig({
        appBaseUrl: 'https://airguard.example.com',
        brevoWebhookSecret: 'super-secret',
      }),
      inject: { db },
    })
    const stats = runtime.adminStats() as {
      delivery: { webhook: { secretConfigured: boolean; callbackUrl: string; publicHttps: boolean } }
    }
    expect(stats.delivery.webhook).toEqual({
      secretConfigured: true,
      callbackUrl: 'https://airguard.example.com/api/alerts/webhook/brevo',
      publicHttps: true,
    })
    expect(JSON.stringify(stats)).not.toContain('super-secret')
    db.close()
  })
})
