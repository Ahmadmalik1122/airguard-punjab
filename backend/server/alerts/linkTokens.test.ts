import { describe, expect, it } from 'vitest'
import { openAlertsDatabase, type AlertsDatabase } from './db'
import { createAlertsRuntime } from './runtime'
import { makeAlertsConfig, TEST_NOW } from './testing'

/**
 * Regression: serverless instances each keep an in-memory raw-token cache.
 * Issuing a token used to delete the previous unused row, so a second instance
 * minting its own token silently killed the link inside an email that had
 * already been delivered (observed in production: digest/alert links 403).
 */

function seedSubscriber(db: AlertsDatabase, id = 'sub-1') {
  db.run(
    `INSERT INTO subscribers
       (id, full_name, email, email_verified, coverage_type, selected_division,
        alert_preferences, is_active, consent_accepted_at, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    id,
    'Test Subscriber',
    'sub@test.airguard',
    1,
    'division',
    'multan',
    JSON.stringify({ severityLevels: ['warning', 'critical'], recoveryEnabled: true }),
    1,
    TEST_NOW,
    TEST_NOW,
    TEST_NOW,
  )
}

function makeRuntime(db: AlertsDatabase) {
  return createAlertsRuntime({ config: makeAlertsConfig(), inject: { db, provider: null } })
}

describe('unsubscribe/manage link tokens', () => {
  it('keeps a link valid when a cold instance issues its own token', () => {
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    const instanceA = makeRuntime(db)
    const instanceB = makeRuntime(db)

    const tokenA = instanceA.issueLinkToken('sub-1', 'unsubscribe')
    const tokenB = instanceB.issueLinkToken('sub-1', 'unsubscribe')

    expect(tokenA).not.toBe(tokenB)
    expect(instanceA.lookupToken(tokenA, 'unsubscribe')).toEqual({ subscriberId: 'sub-1' })
    expect(instanceB.lookupToken(tokenB, 'unsubscribe')).toEqual({ subscriberId: 'sub-1' })
    expect(instanceA.lookupToken(tokenB, 'unsubscribe')).toEqual({ subscriberId: 'sub-1' })
  })

  it('reuses one token per subscriber and purpose inside one instance', () => {
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    const runtime = makeRuntime(db)

    const first = runtime.issueLinkToken('sub-1', 'unsubscribe')
    const second = runtime.issueLinkToken('sub-1', 'unsubscribe')

    expect(second).toBe(first)
    expect(runtime.lookupToken(first, 'unsubscribe')).toEqual({ subscriberId: 'sub-1' })
    expect(runtime.lookupToken(first, 'manage')).toBeNull()
  })

  it('does not reuse a consumed token from the in-memory cache', () => {
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    const runtime = makeRuntime(db)

    const oldToken = runtime.issueLinkToken('sub-1', 'unsubscribe')
    expect(runtime.consumeLinkToken(oldToken, 'unsubscribe')).toBe(true)

    const freshToken = runtime.issueLinkToken('sub-1', 'unsubscribe')
    expect(freshToken).not.toBe(oldToken)
    expect(runtime.lookupToken(oldToken, 'unsubscribe')).toBeNull()
    expect(runtime.lookupToken(freshToken, 'unsubscribe')).toEqual({ subscriberId: 'sub-1' })
  })

  it('stops honouring a link once its row expires', () => {
    const db = openAlertsDatabase(':memory:')
    seedSubscriber(db)
    const runtime = makeRuntime(db)

    const token = runtime.issueLinkToken('sub-1', 'unsubscribe')
    db.run(`UPDATE security_tokens SET expires_at = ? WHERE purpose='unsubscribe'`, Date.now() - 1)

    expect(runtime.lookupToken(token, 'unsubscribe')).toBeNull()
  })
})
