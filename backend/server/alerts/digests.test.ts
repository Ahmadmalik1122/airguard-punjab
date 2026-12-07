import { describe, expect, it } from 'vitest'
import { openAlertsDatabase } from './db'
import type { AlertEventRow, SubscriberRow } from './db'
import type { AlertsConfig } from './config'
import { createAlertsEmailService } from './emailService'
import { createDigestEngine } from './digests'
import { EmailProviderError, type EmailProvider } from './providerBrevo'
import { makeAlertsConfig, TEST_NOW } from './testing'

/**
 * Division filtering (backend-enforced) + All-Punjab combined digest rules.
 * Runs against an in-memory database; emails stay queued (no provider).
 */

function makeSystem(
  provider: EmailProvider | null = null,
  clock = { now: TEST_NOW },
  configOverrides: Partial<AlertsConfig> = {},
) {
  // Reset id sequences so every fresh system starts at sub-1 / evt-1.
  subscriberSeq = 0
  eventSeq = 0
  const db = openAlertsDatabase(':memory:')
  const config = makeAlertsConfig({
    provider: provider ? 'brevo' : 'none',
    emailApiKey: provider ? 'test-key' : null,
    ...configOverrides,
  })
  const emailService = createAlertsEmailService({ db, config, provider, now: () => clock.now, log: () => {} })
  const digestEngine = createDigestEngine({
    db,
    config,
    emailService,
    buildUnsubscribeUrl: (id) => `https://airguard.test/unsubscribe?u=${id}`,
    now: () => clock.now,
    log: () => {},
  })
  return { db, config, emailService, digestEngine, clock }
}

let subscriberSeq = 0
let eventSeq = 0

function subscriber(
  db: ReturnType<typeof openAlertsDatabase>,
  opts: {
    email?: string
    coverageType: 'division' | 'all'
    selectedDivision?: string | null
    verified?: boolean
    active?: boolean
    preferences?: { severityLevels: Array<'warning' | 'critical'>; recoveryEnabled: boolean }
  },
): SubscriberRow {
  subscriberSeq += 1
  const id = `sub-${subscriberSeq}`
  const now = TEST_NOW
  const row: SubscriberRow = {
    id,
    full_name: `Subscriber ${subscriberSeq}`,
    email: opts.email ?? `user${subscriberSeq}@example.com`,
    email_verified: opts.verified === false ? 0 : 1,
    verification_token_hash: null,
    verification_expires_at: null,
    coverage_type: opts.coverageType,
    selected_division: opts.selectedDivision ?? null,
    alert_preferences: JSON.stringify(opts.preferences ?? { severityLevels: ['warning', 'critical'], recoveryEnabled: true }),
    is_active: opts.active === false ? 0 : 1,
    consent_accepted_at: now,
    created_at: now,
    updated_at: now,
  }
  db.run(
    `INSERT INTO subscribers
       (id, full_name, email, email_verified, verification_token_hash, verification_expires_at,
        coverage_type, selected_division, alert_preferences, is_active, consent_accepted_at, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    row.id,
    row.full_name,
    row.email,
    row.email_verified,
    row.verification_token_hash,
    row.verification_expires_at,
    row.coverage_type,
    row.selected_division,
    row.alert_preferences,
    row.is_active,
    row.consent_accepted_at,
    row.created_at,
    row.updated_at,
  )
  return row
}

function event(
  db: ReturnType<typeof openAlertsDatabase>,
  opts: { divisionId: string; eventType?: 'threshold' | 'escalation' | 'recovery'; aqi: number },
): AlertEventRow {
  eventSeq += 1
  const eventType = opts.eventType ?? 'threshold'
  const row: AlertEventRow = {
    id: `evt-${eventSeq}`,
    division_id: opts.divisionId,
    event_type: eventType,
    severity: opts.aqi >= 201 ? 'critical' : 'warning',
    aqi_value: opts.aqi,
    aqi_standard: 'us',
    pollutant_readings: JSON.stringify({ pm25: Math.round(opts.aqi / 3) }),
    primary_pollutant: 'PM2.5',
    data_source: 'Open-Meteo — CAMS global model',
    observed_at: TEST_NOW,
    detected_at: TEST_NOW,
    event_fingerprint: `fp-${eventSeq}`,
    status: 'active',
    recovery_notified_at: null,
  }
  db.run(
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

function notifyCount(
  db: ReturnType<typeof openAlertsDatabase>,
  subscriberId: string,
  type?: string,
  status = 'queued',
): number {
  const where = type ? ` AND notification_type = '${type}'` : ''
  return db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM email_notifications WHERE subscriber_id='${subscriberId}' AND status='${status}'${where}`,
  )?.n ?? 0
}

describe('division filtering (backend-enforced)', () => {
  it('1. Lahore subscriber receives the Lahore event', () => {
    const { db, digestEngine } = makeSystem()
    subscriber(db, { coverageType: 'division', selectedDivision: 'lahore' })
    const lahore = event(db, { divisionId: 'lahore', aqi: 185 })
    digestEngine.fanout([lahore])
    expect(notifyCount(db, 'sub-1', 'division_alert')).toBe(1)
  })

  it('2. Lahore subscriber does NOT receive a Multan event', () => {
    const { db, digestEngine } = makeSystem()
    subscriber(db, { coverageType: 'division', selectedDivision: 'lahore' })
    const multan = event(db, { divisionId: 'multan', aqi: 185 })
    digestEngine.fanout([multan])
    expect(notifyCount(db, 'sub-1')).toBe(0)
  })

  it('3. Multan subscriber receives the Multan event', () => {
    const { db, digestEngine } = makeSystem()
    subscriber(db, { coverageType: 'division', selectedDivision: 'multan' })
    const multan = event(db, { divisionId: 'multan', aqi: 210 })
    digestEngine.fanout([multan])
    expect(notifyCount(db, 'sub-1', 'critical_alert')).toBe(1)
  })

  it('4. All-Punjab subscriber receives events from every supported division', () => {
    const { db, digestEngine } = makeSystem()
    subscriber(db, { coverageType: 'all' })
    const events = [
      event(db, { divisionId: 'lahore', aqi: 185 }),
      event(db, { divisionId: 'gujranwala', aqi: 190 }),
      event(db, { divisionId: 'dg-khan', aqi: 205 }),
      event(db, { divisionId: 'bahawalpur', aqi: 160 }),
    ]
    digestEngine.fanout(events)
    // One combined digest covering ALL four events.
    const digests = db.all<{ included_event_ids: string }>(`SELECT included_event_ids FROM digests WHERE subscriber_id='sub-1'`)
    expect(digests.length).toBe(1)
    const included = JSON.parse(digests[0].included_event_ids) as string[]
    expect(new Set(included)).toEqual(new Set(events.map((e) => e.id)))
  })

  it('5. Three simultaneous events for an All-Punjab subscriber → ONE email', () => {
    const { db, digestEngine } = makeSystem()
    subscriber(db, { coverageType: 'all' })
    const events = [
      event(db, { divisionId: 'lahore', aqi: 185 }),
      event(db, { divisionId: 'multan', aqi: 220 }),
      event(db, { divisionId: 'sargodha', aqi: 175 }),
    ]
    const result = digestEngine.fanout(events)
    expect(result.digests).toBe(1)
    expect(notifyCount(db, 'sub-1', 'digest')).toBe(1)
    expect(notifyCount(db, 'sub-1', 'division_alert')).toBe(0)
  })

  it('6. Combined digest includes every affected division (subject + card data)', async () => {
    const outbox: { subject: string; html: string }[] = []
    const provider: EmailProvider = {
      async send(payload) {
        outbox.push({ subject: payload.subject, html: payload.html })
        return { messageId: 'digest-test-1' }
      },
    }
    const { db, digestEngine, emailService } = makeSystem(provider)
    subscriber(db, { coverageType: 'all' })
    const events = [
      event(db, { divisionId: 'lahore', aqi: 185 }),
      event(db, { divisionId: 'multan', aqi: 220 }),
      event(db, { divisionId: 'sargodha', aqi: 175 }),
    ]
    digestEngine.fanout(events)
    // The rendered payload is encrypted at rest; assert against the message the
    // provider actually receives instead of the database column.
    const stored = db.get<{ payload: string }>(
      `SELECT payload FROM email_notifications WHERE subscriber_id='sub-1' AND notification_type='digest'`,
    )
    expect(stored?.payload.startsWith('enc:v1:')).toBe(true)
    expect(stored?.payload).not.toContain('unsubscribe?token=')
    await emailService.processQueue({ limit: 10 })
    expect(outbox).toHaveLength(1)
    expect(outbox[0].subject).toMatch(/^Punjab Air Quality Alert — 3 Divisions Affected/)
    for (const name of ['Lahore', 'Multan', 'Sargodha']) {
      expect(outbox[0].html).toContain(name)
    }
    expect(outbox[0].html).toContain('220') // worst AQI present
  })

  it('7. Unsupported division events never notify anyone', () => {
    const { db, digestEngine } = makeSystem()
    subscriber(db, { coverageType: 'division', selectedDivision: 'lahore' })
    subscriber(db, { coverageType: 'all' })
    // An event for a non-configured division id cannot match any selectedDivision
    // (selectedDivision is whitelist-validated at subscribe time) and is not in
    // the All-Punjab set (digest includes only events passed by the monitor,
    // which iterates CITIES only). Simulate a stray row defensively:
    const stray = event(db, { divisionId: 'karachi', aqi: 300 })
    digestEngine.fanout([stray])
    expect(notifyCount(db, 'sub-1')).toBe(0)
    expect(notifyCount(db, 'sub-2')).toBe(0)
  })

  it('8. Unsubscribed and unverified users receive nothing', () => {
    const { db, digestEngine } = makeSystem()
    subscriber(db, { coverageType: 'division', selectedDivision: 'lahore', active: false })
    subscriber(db, { coverageType: 'division', selectedDivision: 'lahore', verified: false })
    subscriber(db, { coverageType: 'all', active: false })
    subscriber(db, { coverageType: 'all', verified: false })
    const lahore = event(db, { divisionId: 'lahore', aqi: 185 })
    digestEngine.fanout([lahore])
    expect(notifyCount(db, 'sub-1')).toBe(0)
    expect(notifyCount(db, 'sub-2')).toBe(0)
    expect(notifyCount(db, 'sub-3')).toBe(0)
    expect(notifyCount(db, 'sub-4')).toBe(0)
  })
})

describe('combined digest scenarios', () => {
  it('Scenario A: three simultaneous events → ONE combined email with all three divisions', () => {
    const { db, digestEngine } = makeSystem()
    subscriber(db, { coverageType: 'all' })
    subscriber(db, { coverageType: 'division', selectedDivision: 'sargodha' })
    const events = [
      event(db, { divisionId: 'lahore', aqi: 185 }),
      event(db, { divisionId: 'multan', aqi: 220 }),
      event(db, { divisionId: 'sargodha', aqi: 175 }),
    ]
    const result = digestEngine.fanout(events)
    // All-Punjab subscriber: 1 digest. Division subscriber: 1 individual alert.
    expect(result.digests).toBe(1)
    expect(result.individual).toBe(1)
    expect(notifyCount(db, 'sub-1', 'digest')).toBe(1)
    expect(notifyCount(db, 'sub-2', 'division_alert')).toBe(1)
  })

  it('Scenario B: already-alerted Lahore + new Multan → follow-up digest contains only the new event', () => {
    const { db, digestEngine, clock } = makeSystem()
    subscriber(db, { coverageType: 'all' })
    const lahore = event(db, { divisionId: 'lahore', aqi: 185 })
    digestEngine.fanout([lahore])
    expect(notifyCount(db, 'sub-1', 'digest')).toBe(1)

    // Later overlapping batch (clock advances so the two digests are ordered):
    // the caller passes Lahore again alongside new Multan. Per-event digest
    // dedupe must remove Lahore from the follow-up email.
    clock.now = TEST_NOW + 60 * 60_000
    const multan = event(db, { divisionId: 'multan', aqi: 205 })
    digestEngine.fanout([lahore, multan])

    const digests = db.all<{ included_event_ids: string }>(
      `SELECT included_event_ids FROM digests WHERE subscriber_id='sub-1' ORDER BY created_at`,
    )
    expect(digests.length).toBe(2)
    expect(JSON.parse(digests[1].included_event_ids)).toEqual([multan.id])
  })

  it('Scenario C: escalation produces a new notification, unchanged events are never resent', () => {
    const { db, digestEngine } = makeSystem()
    subscriber(db, { coverageType: 'all' })
    subscriber(db, { coverageType: 'division', selectedDivision: 'lahore' })
    const warning = event(db, { divisionId: 'lahore', aqi: 185 })
    digestEngine.fanout([warning])

    // Escalation: the monitor creates a NEW event row (warning resolved).
    const escalation = event(db, { divisionId: 'lahore', eventType: 'escalation', aqi: 240 })
    digestEngine.fanout([escalation])

    // Re-playing the SAME batch again must not duplicate anything.
    const before = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM email_notifications`)?.n ?? 0
    digestEngine.fanout([escalation])
    const after = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM email_notifications`)?.n ?? 0
    expect(after).toBe(before)

    // All-Punjab subscriber: two digests (initial + escalation batch).
    // Division subscriber: initial warning alert + critical escalation alert.
    expect(notifyCount(db, 'sub-1', 'digest')).toBe(2)
    expect(notifyCount(db, 'sub-2', 'division_alert')).toBe(1)
    expect(notifyCount(db, 'sub-2', 'critical_alert')).toBe(1)
  })

  it('Scenario D: provider failure retries without creating duplicate notifications', async () => {
    let calls = 0
    const flakyProvider: EmailProvider = {
      send: async () => {
        calls += 1
        if (calls === 1) throw new EmailProviderError('transient', 'simulated outage', { retryable: true })
        return { messageId: 'brevo-test-1' }
      },
    }
    const { db, emailService, digestEngine, clock } = makeSystem(flakyProvider)
    subscriber(db, { coverageType: 'all' })
    const lahore = event(db, { divisionId: 'lahore', aqi: 185 })
    digestEngine.fanout([lahore])

    const row = () => db.get<{ id: string; status: string; attempts: number }>(`SELECT id, status, attempts FROM email_notifications WHERE notification_type='digest'`)
    expect(notifyCount(db, 'sub-1', 'digest')).toBe(1)

    // Attempt 1 fails → row is rescheduled with attempts=1 (persistent retry state).
    await emailService.processQueue({ limit: 10 })
    expect(row()?.attempts).toBe(1)
    expect(row()?.status).toBe('retry_scheduled')

    // Backoff window elapses; retry succeeds. STILL the same single row.
    clock.now = TEST_NOW + 3 * 60_000 // past retryDelayMs(1) = 2 min
    await emailService.processQueue({ limit: 10 })
    expect(row()?.status).toBe('accepted')
    expect(row()?.attempts).toBe(1)
    expect(notifyCount(db, 'sub-1', 'digest', 'accepted')).toBe(1)
    expect(calls).toBe(2)

    // Digest marked sent exactly once.
    expect(db.get<{ status: string; sent_at: number | null }>(`SELECT status, sent_at FROM digests WHERE subscriber_id='sub-1'`)?.status).toBe('sent')
  })

  it('Scenario E: ALERT_EMAIL_SEND_PAUSED sends nothing and leaves rows queued', async () => {
    let calls = 0
    const provider: EmailProvider = {
      send: async () => {
        calls += 1
        return { messageId: 'should-not-be-sent' }
      },
    }
    const { db, emailService, digestEngine } = makeSystem(provider, { now: TEST_NOW }, { emailSendPaused: true })
    subscriber(db, { coverageType: 'all' })
    digestEngine.fanout([event(db, { divisionId: 'lahore', aqi: 185 })])

    const row = () =>
      db.get<{ status: string; attempts: number; provider_message_id: string | null }>(
        `SELECT status, attempts, provider_message_id FROM email_notifications WHERE notification_type='digest'`,
      )

    const stats = await emailService.processQueue({ limit: 10 })
    expect(calls).toBe(0)
    expect(stats.queued).toBe(1)
    expect(stats.retryScheduled).toBe(0)
    expect(stats.accepted).toBe(0)
    expect(row()).toMatchObject({ status: 'queued', attempts: 0, provider_message_id: null })
  })

  it('Scenario F: a stale sending row is recovered after a crash instead of being stranded', async () => {
    let calls = 0
    const provider: EmailProvider = {
      send: async () => {
        calls += 1
        return { messageId: 'recovered-1' }
      },
    }
    const { db, emailService, digestEngine, clock } = makeSystem(provider)
    subscriber(db, { coverageType: 'all' })
    digestEngine.fanout([event(db, { divisionId: 'lahore', aqi: 185 })])

    // Simulate a process that claimed the row and died before recording the result.
    db.run(
      `UPDATE email_notifications SET status='sending', attempted_at=? WHERE notification_type='digest'`,
      clock.now,
    )
    expect(calls).toBe(0)

    clock.now += 16 * 60_000 // past the stale-claim safety window
    const stats = await emailService.processQueue({ limit: 10 })

    expect(calls).toBe(1)
    expect(stats.accepted).toBe(1)
    expect(stats.sending).toBe(0)
    const row = db.get<{ status: string; provider_message_id: string | null }>(
      `SELECT status, provider_message_id FROM email_notifications WHERE notification_type='digest'`,
    )
    expect(row).toMatchObject({ status: 'accepted', provider_message_id: 'recovered-1' })
  })

  it('Scenario G: All-Punjab recovery follows a division covered by a combined digest', () => {
    const { db, digestEngine } = makeSystem()
    subscriber(db, { coverageType: 'all' })
    const alert = event(db, { divisionId: 'lahore', aqi: 185 })
    digestEngine.fanout([alert])
    expect(notifyCount(db, 'sub-1', 'digest')).toBe(1)

    // Recovery is individual, never folded into the combined digest. It must
    // still be sent because the digest covered this division.
    const recovery = event(db, { divisionId: 'lahore', eventType: 'recovery', aqi: 120 })
    digestEngine.fanout([recovery])
    expect(notifyCount(db, 'sub-1', 'recovery')).toBe(1)
  })

  it('Scenario H: a delivered alert still authorises a later recovery email', () => {
    const { db, digestEngine } = makeSystem()
    subscriber(db, { coverageType: 'division', selectedDivision: 'lahore' })
    const alert = event(db, { divisionId: 'lahore', aqi: 185 })
    digestEngine.fanout([alert])
    db.run(
      `UPDATE email_notifications SET status='delivered' WHERE subscriber_id='sub-1' AND notification_type='division_alert'`,
    )

    const recovery = event(db, { divisionId: 'lahore', eventType: 'recovery', aqi: 110 })
    digestEngine.fanout([recovery])
    expect(notifyCount(db, 'sub-1', 'recovery')).toBe(1)
  })

  it('Scenario I: a permanently failed digest is retried by the next fanout', async () => {
    let fail = true
    const provider: EmailProvider = {
      send: async () => {
        if (fail) {
          throw new EmailProviderError('invalid-request', 'provider rejected the digest', {
            retryable: false,
          })
        }
        return { messageId: 'digest-recovered' }
      },
    }
    const { db, emailService, digestEngine } = makeSystem(provider)
    subscriber(db, { coverageType: 'all' })
    const lahore = event(db, { divisionId: 'lahore', aqi: 185 })
    digestEngine.fanout([lahore])

    // Permanent failure: the digest row must be marked failed, not left pending.
    await emailService.processQueue({ limit: 10 })
    expect(notifyCount(db, 'sub-1', 'digest', 'failed')).toBe(1)
    expect(
      db.get<{ status: string }>(`SELECT status FROM digests WHERE subscriber_id='sub-1'`)?.status,
    ).toBe('failed')

    // The next monitoring cycle sees the same event again. It must not be
    // blocked forever by the unique fingerprint of the failed digest.
    fail = false
    digestEngine.fanout([lahore])
    expect(notifyCount(db, 'sub-1', 'digest', 'queued')).toBe(1)

    await emailService.processQueue({ limit: 10 })
    expect(notifyCount(db, 'sub-1', 'digest', 'accepted')).toBe(1)
    expect(
      db.get<{ status: string }>(`SELECT status FROM digests WHERE subscriber_id='sub-1'`)?.status,
    ).toBe('sent')
  })
})
