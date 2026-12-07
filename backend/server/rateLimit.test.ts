import { describe, expect, it } from 'vitest'
import { createRateLimiter } from './rateLimit'

describe('createRateLimiter', () => {
  it('allows up to the limit then blocks with a retry hint', () => {
    let now = 1_000_000
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => now })

    expect(limiter.check('ip').allowed).toBe(true)
    expect(limiter.check('ip').allowed).toBe(true)

    const blocked = limiter.check('ip')
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0)
    expect(blocked.remaining).toBe(0)

    now += 61_000
    expect(limiter.check('ip').allowed).toBe(true)
  })

  it('keeps separate counters per client key', () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => 5_000 })
    expect(limiter.check('a').allowed).toBe(true)
    expect(limiter.check('b').allowed).toBe(true)
    expect(limiter.check('a').allowed).toBe(false)
  })
})
