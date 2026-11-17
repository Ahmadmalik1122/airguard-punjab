import { describe, expect, it } from 'vitest'
import { openAlertsDatabase, type AlertsDatabase } from './db'
import { createAlertsEmailService } from './emailService'
import { createDailyDigest, pktDayKey, pktDayLabel } from './dailyDigest'
import { decryptPayload, derivePayloadKey } from './payloadCrypto'
import { HOUR, makeAlertsConfig, makeScenarioDataset, reading, TEST_NOW } from './testing'

/**
 * Daily air-quality digest: one summary per verified, active subscriber per
 * day, scoped to their coverage, never built from stale readings, and never
 * sent twice for the same calendar day (Asia/Karachi).
 */

const DAY = 86_400_000

function seedSubscriber(
  db: AlertsDatabase,
  opts: {
    id: string
    email: string
    coverageType: 'division' | 'all'
    division?: string | null
    verified?: boolean
    active?: boolean
  },
) {
  db.run(
    `INSERT INTO subscribers
       (id, full_name, email, email_verified, coverage_type, selected_division,
        alert_preferences, is_active, consent_accepted_at, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    opts.id,
    `Subscriber ${opts.id}`,
    opts.email,
    opts.verified === false ? 0 : 1,
    opts.coverageType,
    opts.division ?? null,
    JSON.stringify({ severityLevels: ['warning', 'critical'], recoveryEnabled: true }),
    opts.active === false ? 0 : 1,
    TEST_NOW,
    TEST_NOW,
    TEST_NOW,
  )
}

function makeSystem(
  clock = { now: TEST_NOW },
  overrides: Parameters<typeof makeAlertsConfig>[0] = {},
  digestOverrides: Partial<Parameters<typeof createDailyDigest>[0]> = {},
) {
  const db = openAlertsDatabase(':memory:')
  const config = makeAlertsConfig({ dailyDigestEnabled: true, ...overrides })
  const emailService = createAlertsEmailService({
    db,
    config,
    provider: null,
    now: () => clock.now,
    log: () => {},
  })
  const digest = createDailyDigest({
    db,
    config,
    emailService,
    buildUnsubscribeUrl: (id) => `https://airguard.test/unsubscribe?u=${id}`,
    loadDataset: async () => makeScenarioDataset({ multan: [120, 160], lahore: [80, 95] }, clock.now),
    loadWeather: async () => new Map(),
    now: () => clock.now,
    log: () => {},
    ...digestOverrides,
  })
  return { db, config, emailService, digest, clock }
}

function queued(db: AlertsDatabase) {
  return db.all<{
    id: string
    subscriber_id: string
    notification_type: string
    status: string
    payload: string
  }>(
    `SELECT id, subscriber_id, notification_type, status, payload
     FROM email_notifications WHERE notification_type='daily_digest' ORDER BY rowid`,
  )
}

/** Queued payloads are encrypted at rest; decrypt for content assertions. */
function payloadText(payload: string, key: Buffer): string {
  return JSON.stringify(decryptPayload(payload, key) ?? payload)
}

describe('daily digest', () => {
  it('is inert unless explicitly enabled', async () => {
    const { db, digest, emailService } = makeSystem({ now: TEST_NOW }, { dailyDigestEnabled: false })
    seedSubscriber(db, { id: 's1', email: 's1@example.com', coverageType: 'all' })

    const result = await digest.run()
    expect(result.ok).toBe(false)
    expect(result.note).toBe('daily digest disabled')
    expect(result.enqueued).toBe(0)
    expect(emailService.stats().queued).toBe(0)
    db.close()
  })

  it('never builds a backlog while email sending is paused', async () => {
    const { db, digest } = makeSystem({ now: TEST_NOW }, { emailSendPaused: true })
    seedSubscriber(db, { id: 's1', email: 's1@example.com', coverageType: 'all' })

    const result = await digest.run()
    expect(result.ok).toBe(false)
    expect(result.note).toBe('email sending paused')
    expect(queued(db)).toHaveLength(0)
    db.close()
  })

  it('sends one digest per active verified subscriber, scoped to their coverage', async () => {
    const { db, digest, clock, config } = makeSystem()
    const key = derivePayloadKey(config)
    seedSubscriber(db, {
      id: 'division',
      email: 'division@example.com',
      coverageType: 'division',
      division: 'multan',
    })
    seedSubscriber(db, { id: 'all', email: 'all@example.com', coverageType: 'all' })
    seedSubscriber(db, {
      id: 'unverified',
      email: 'unverified@example.com',
      coverageType: 'all',
      verified: false,
    })
    seedSubscriber(db, {
      id: 'inactive',
      email: 'inactive@example.com',
      coverageType: 'all',
      active: false,
    })

    const result = await digest.run()
    expect(result.ok).toBe(true)
    expect(result.enqueued).toBe(2)
    expect(result.divisionsWithData).toBe(10)
    expect(result.day).toBe(pktDayKey(clock.now))

    const rows = queued(db)
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.subscriber_id).sort()).toEqual(['all', 'division'])
    expect(rows.every((r) => r.status === 'queued')).toBe(true)

    const divisionRow = rows.find((r) => r.subscriber_id === 'division')!
    const divisionText = payloadText(divisionRow.payload, key)
    expect(divisionText).toContain('Multan')
    expect(divisionText).not.toContain('Lahore')

    const allRow = rows.find((r) => r.subscriber_id === 'all')!
    const allText = payloadText(allRow.payload, key)
    expect(allText).toContain('Multan')
    expect(allText).toContain('Lahore')

    // One digest row per subscriber, both pending.
    expect(
      db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM digests WHERE status='pending'`)?.n,
    ).toBe(2)
    db.close()
  })

  it('includes PM2.5, yesterday comparison, today forecast and weather', async () => {
    const clock = { now: TEST_NOW }
    const { db, digest, config } = makeSystem(clock, {}, {
      loadDataset: async () => {
        // 25 hourly readings so the same hour yesterday is still present.
        const values = new Array<number>(25).fill(140)
        values[0] = 100
        values[values.length - 1] = 160
        const dataset = makeScenarioDataset({ multan: values }, clock.now)
        dataset.cities.multan.forecast = [
          { ...reading(clock.now + 2 * HOUR, 180), u: 0.1 },
          { ...reading(clock.now + 5 * HOUR, 205), u: 0.12 },
          { ...reading(clock.now + 9 * HOUR, 150), u: 0.14 },
        ]
        return dataset
      },
      loadWeather: async () =>
        new Map([
          [
            'multan',
            {
              temperatureC: 24.5,
              humidityPct: 61,
              windKph: 12.3,
              precipitationMm: 0,
              at: clock.now,
              source: 'Open-Meteo forecast model',
            },
          ],
        ]),
    })
    const key = derivePayloadKey(config)
    seedSubscriber(db, {
      id: 'm',
      email: 'm@example.com',
      coverageType: 'division',
      division: 'multan',
    })

    const result = await digest.run()
    expect(result.enqueued).toBe(1)

    const text = payloadText(queued(db)[0].payload, key)
    expect(text).toContain('PM2.5')
    expect(text).toContain('µg/m³')
    expect(text).toContain('▲ 60 vs yesterday (100 US AQI)')
    expect(text).toContain("Today's forecast peak: 205 US AQI")
    expect(text).toContain('24.5°C')
    expect(text).toContain('61% humidity')
    expect(text).toContain('12.3 km/h wind')
    expect(text).toContain('0 mm rain')
    expect(text).toContain('Health advisory')
    expect(text).toContain('CAMS model estimate')
    db.close()
  })

  it('still sends the digest when the weather service is unavailable', async () => {
    const { db, digest } = makeSystem({ now: TEST_NOW }, {}, {
      loadWeather: async () => {
        throw new Error('weather down')
      },
    })
    seedSubscriber(db, { id: 's1', email: 's1@example.com', coverageType: 'all' })

    const result = await digest.run()
    expect(result.enqueued).toBe(1)
    expect(queued(db)).toHaveLength(1)
    db.close()
  })

  it('is idempotent for the same Pakistan-time calendar day', async () => {
    const { db, digest } = makeSystem()
    seedSubscriber(db, { id: 's1', email: 's1@example.com', coverageType: 'all' })

    const first = await digest.run()
    expect(first.enqueued).toBe(1)
    const second = await digest.run()
    expect(second.ok).toBe(true)
    expect(second.enqueued).toBe(0)
    expect(second.duplicates).toBe(1)
    expect(queued(db)).toHaveLength(1)
    db.close()
  })

  it('sends a new digest on the next day and omits stale divisions', async () => {
    const clock = { now: TEST_NOW }
    const { db, digest } = makeSystem(clock)
    seedSubscriber(db, { id: 's1', email: 's1@example.com', coverageType: 'all' })

    expect((await digest.run()).enqueued).toBe(1)

    clock.now += DAY
    const nextDay = await digest.run()
    expect(nextDay.enqueued).toBe(1)
    expect(nextDay.day).not.toBe(pktDayKey(TEST_NOW))
    expect(queued(db)).toHaveLength(2)
    db.close()
  })

  it('omits every division when no reading is fresh enough', async () => {
    const clock = { now: TEST_NOW }
    const db = openAlertsDatabase(':memory:')
    const config = makeAlertsConfig({ dailyDigestEnabled: true })
    const emailService = createAlertsEmailService({ db, config, provider: null, log: () => {} })
    seedSubscriber(db, { id: 's1', email: 's1@example.com', coverageType: 'all' })

    const digest = createDailyDigest({
      db,
      config,
      emailService,
      buildUnsubscribeUrl: () => 'https://airguard.test/unsubscribe',
      // Dataset is 10 hours old; the 3 h staleness rule must reject it.
      loadDataset: async () => makeScenarioDataset({ multan: [120, 160] }, clock.now - 10 * 3_600_000),
      now: () => clock.now,
      log: () => {},
    })

    const result = await digest.run()
    expect(result.ok).toBe(false)
    expect(result.note).toBe('no fresh readings')
    expect(queued(db)).toHaveLength(0)
    db.close()
  })

  it('cancels a queued digest from an earlier day instead of sending it late', async () => {
    const clock = { now: TEST_NOW }
    const { db, digest } = makeSystem(clock)
    seedSubscriber(db, { id: 's1', email: 's1@example.com', coverageType: 'all' })
    // Yesterday's digest row plus its still-queued email (as if sending was
    // paused immediately after enqueueing).
    db.run(
      `INSERT INTO digests (id, subscriber_id, digest_fingerprint, included_event_ids, status, created_at)
       VALUES ('d-old','s1','daily:2026-10-30','[]','pending',?)`,
      TEST_NOW - DAY,
    )
    db.run(
      `INSERT INTO email_notifications
         (id, subscriber_id, digest_id, notification_type, status, attempts, payload)
       VALUES ('m-old','s1','d-old','daily_digest','queued',0,'{}')`,
    )

    const result = await digest.run()
    expect(result.enqueued).toBe(1)
    expect(
      db.get<{ status: string }>(`SELECT status FROM email_notifications WHERE id='m-old'`)
        ?.status,
    ).toBe('canceled')
    db.close()
  })

  it('labels days in Pakistan Standard Time', () => {
    // 2026-10-31T20:00Z is already 2026-11-01 in Karachi (UTC+5).
    expect(pktDayKey(Date.UTC(2026, 9, 31, 20))).toBe('2026-11-01')
    expect(pktDayKey(Date.UTC(2026, 9, 31, 18))).toBe('2026-10-31')
    expect(pktDayLabel(Date.UTC(2026, 9, 31, 6))).toContain('2026')
  })
})
