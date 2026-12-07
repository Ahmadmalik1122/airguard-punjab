import { describe, expect, it } from 'vitest'
import { openAlertsDatabase } from './db'
import { createAlertsEmailService } from './emailService'
import type { EmailProvider } from './providerBrevo'
import { makeAlertsConfig, TEST_NOW } from './testing'

/**
 * F-06: a row claimed as `sending` when the process dies is recoverable, but
 * the queue records the duplicate risk and sends a correlation key so operators
 * can reconcile a possible double delivery.
 */

function seedSubscriber(db: ReturnType<typeof openAlertsDatabase>) {
  db.run(
    `INSERT INTO subscribers
       (id, full_name, email, email_verified, coverage_type, selected_division,
        alert_preferences, is_active, consent_accepted_at, created_at, updated_at)
     VALUES ('sub-1','Test User','sub-1@example.com',1,'division','lahore','{}',1,?,?,?)`,
    TEST_NOW,
    TEST_NOW,
    TEST_NOW,
  )
}

describe('queue crash recovery (F-06)', () => {
  it('requeues a stale sending row with duplicate_risk and a correlation key', async () => {
    let clock = TEST_NOW
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    const sent: { idempotencyKey?: string; to: string }[] = []
    const provider: EmailProvider = {
      async send(payload) {
        sent.push({ idempotencyKey: payload.idempotencyKey, to: payload.to.email })
        return { messageId: 'brevo-recovered-1' }
      },
    }
    const service = createAlertsEmailService({
      db,
      config: makeAlertsConfig(),
      provider,
      now: () => clock,
      log: () => {},
    })

    const { id } = service.enqueue({
      subscriberId: 'sub-1',
      notificationType: 'division_alert',
      template: { subject: 'Test alert', html: '<p>Test</p>', text: 'Test' },
      to: { email: 'sub-1@example.com', name: 'Test User' },
      fromName: 'AirGuard Punjab',
    })

    // Simulate a crash after the row was claimed but before the provider result
    // was recorded, long enough ago to clear the safety window.
    clock += 60_000
    db.run(
      `UPDATE email_notifications SET status='sending', attempted_at=? WHERE id=?`,
      clock - 20 * 60_000,
      id,
    )

    const stats = await service.processQueue({ limit: 5 })
    expect(stats.sending).toBe(0)
    expect(stats.accepted).toBe(1)

    const row = db.get<{
      status: string
      duplicate_risk: number
      provider_message_id: string | null
    }>(
      `SELECT status, duplicate_risk, provider_message_id
       FROM email_notifications WHERE id=?`,
      id,
    )
    expect(row?.status).toBe('accepted')
    expect(row?.duplicate_risk).toBe(1)
    expect(row?.provider_message_id).toBe('brevo-recovered-1')
    expect(sent).toHaveLength(1)
    expect(sent[0].idempotencyKey).toBe(id)
    db.close()
  })

  it('does not requeue a fresh in-flight row', async () => {
    let clock = TEST_NOW
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    let sends = 0
    const service = createAlertsEmailService({
      db,
      config: makeAlertsConfig(),
      provider: {
        async send() {
          sends += 1
          return { messageId: 'should-not-send' }
        },
      },
      now: () => clock,
      log: () => {},
    })
    const { id } = service.enqueue({
      subscriberId: 'sub-1',
      notificationType: 'division_alert',
      template: { subject: 'Test', html: '<p>Test</p>', text: 'Test' },
      to: { email: 'sub-1@example.com', name: 'Test User' },
      fromName: 'AirGuard Punjab',
    })
    clock += 60_000
    db.run(
      `UPDATE email_notifications SET status='sending', attempted_at=? WHERE id=?`,
      clock - 60_000, // one minute old, inside the 15-minute safety window
      id,
    )

    await service.processQueue({ limit: 5 })
    expect(sends).toBe(0)
    expect(
      db.get<{ status: string; duplicate_risk: number }>(
        `SELECT status, duplicate_risk FROM email_notifications WHERE id=?`,
        id,
      ),
    ).toMatchObject({ status: 'sending', duplicate_risk: 0 })
    db.close()
  })
})

describe('atomic queue claim (concurrent passes)', () => {
  it('sends every queued row exactly once when two passes overlap', async () => {
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    const sent: string[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let started = 0
    const provider: EmailProvider = {
      async send(payload) {
        sent.push(payload.idempotencyKey ?? 'missing-key')
        started += 1
        if (started >= 2) release()
        await gate
        return { messageId: `msg-${payload.idempotencyKey}` }
      },
    }
    const service = createAlertsEmailService({
      db,
      config: makeAlertsConfig(),
      provider,
      now: () => TEST_NOW,
      log: () => {},
    })

    for (const subject of ['First', 'Second']) {
      service.enqueue({
        subscriberId: 'sub-1',
        notificationType: 'division_alert',
        template: { subject, html: '<p>Test</p>', text: 'Test' },
        to: { email: 'sub-1@example.com', name: 'Test User' },
        fromName: 'AirGuard Punjab',
      })
    }

    // Pass 1 claims the first row and blocks inside provider.send. Pass 2 then
    // sees the second row (the first is already `sending`) and claims it. The
    // stale snapshot in pass 1 must not let it claim/send row 2 a second time.
    const first = service.processQueue({ limit: 5 })
    await Promise.resolve()
    const second = service.processQueue({ limit: 5 })
    await Promise.all([first, second])

    expect(started).toBe(2)
    expect(sent).toHaveLength(2)
    expect(new Set(sent).size).toBe(2)
    expect(
      db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM email_notifications WHERE status='accepted'`,
      )?.n,
    ).toBe(2)
    db.close()
  })
})
