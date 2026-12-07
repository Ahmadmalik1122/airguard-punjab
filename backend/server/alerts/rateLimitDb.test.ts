import { describe, expect, it } from 'vitest'
import { openAlertsDatabase } from './db'
import { createDbRateLimiter, pruneRateLimits } from './rateLimitDb'
import { TEST_NOW } from './testing'

/**
 * Shared fixed-window limiter. The in-process limiter resets on every
 * serverless cold start; these counters live in the database so the budget is
 * shared by every instance.
 */

describe('database rate limiter', () => {
  it('allows the limit then denies inside the same window', () => {
    const db = openAlertsDatabase(':memory:')
    const clock = { now: TEST_NOW }
    const limiter = createDbRateLimiter({
      db,
      namespace: 'signup-ip',
      limit: 2,
      windowMs: 60_000,
      now: () => clock.now,
    })

    expect(limiter.check('1.2.3.4').allowed).toBe(true)
    expect(limiter.check('1.2.3.4').allowed).toBe(true)
    const denied = limiter.check('1.2.3.4')
    expect(denied.allowed).toBe(false)
    expect(denied.remaining).toBe(0)
    expect(denied.retryAfterSeconds).toBeGreaterThan(0)
    db.close()
  })

  it('resets when the window rolls over', () => {
    const db = openAlertsDatabase(':memory:')
    const clock = { now: TEST_NOW }
    const limiter = createDbRateLimiter({
      db,
      namespace: 'signup-ip',
      limit: 1,
      windowMs: 60_000,
      now: () => clock.now,
    })

    expect(limiter.check('ip').allowed).toBe(true)
    expect(limiter.check('ip').allowed).toBe(false)
    clock.now += 60_000
    expect(limiter.check('ip').allowed).toBe(true)
    db.close()
  })

  it('keeps separate budgets per namespace and per key', () => {
    const db = openAlertsDatabase(':memory:')
    const signup = createDbRateLimiter({ db, namespace: 'signup', limit: 1, windowMs: 60_000, now: () => TEST_NOW })
    const resend = createDbRateLimiter({ db, namespace: 'resend', limit: 1, windowMs: 60_000, now: () => TEST_NOW })

    expect(signup.check('a').allowed).toBe(true)
    expect(signup.check('a').allowed).toBe(false)
    // A different namespace has its own budget…
    expect(resend.check('a').allowed).toBe(true)
    // …and so does a different key in the same namespace.
    expect(signup.check('b').allowed).toBe(true)
    db.close()
  })

  it('clears a namespace on reset', () => {
    const db = openAlertsDatabase(':memory:')
    const limiter = createDbRateLimiter({ db, namespace: 'signup', limit: 1, windowMs: 60_000, now: () => TEST_NOW })
    expect(limiter.check('a').allowed).toBe(true)
    expect(limiter.check('a').allowed).toBe(false)
    limiter.reset()
    expect(limiter.check('a').allowed).toBe(true)
    db.close()
  })

  it('prunes expired windows only', () => {
    const db = openAlertsDatabase(':memory:')
    const old = createDbRateLimiter({ db, namespace: 'signup', limit: 5, windowMs: 60_000, now: () => TEST_NOW - 7_200_000 })
    const current = createDbRateLimiter({ db, namespace: 'signup', limit: 5, windowMs: 60_000, now: () => TEST_NOW })
    old.check('a')
    current.check('a')

    const removed = pruneRateLimits(db, TEST_NOW, 60 * 60_000)
    expect(removed).toBe(1)
    expect(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM rate_limits`)?.n).toBe(1)
    db.close()
  })

  it('fails open when the database is unavailable', () => {
    const db = openAlertsDatabase(':memory:')
    const limiter = createDbRateLimiter({
      db,
      namespace: 'signup',
      limit: 1,
      windowMs: 60_000,
      now: () => TEST_NOW,
    })
    db.close()
    // A transient Turso outage must not block sign-ups; the caller still
    // applies its in-memory limiter.
    expect(limiter.check('a')).toMatchObject({ allowed: true })
  })
})
