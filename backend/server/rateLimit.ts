/**
 * Small in-memory sliding-window rate limiter for the assistant endpoint.
 *
 * This is intentionally dependency-free. It is per-process: if the API is
 * deployed as several instances, put a shared limiter (or the platform's own
 * rate limiting) in front of it. Memory use is bounded by sweeping expired
 * keys once per window.
 */

export interface RateLimitDecision {
  allowed: boolean
  remaining: number
  /** Whole seconds until the client may retry (0 when allowed). */
  retryAfterSeconds: number
}

export interface RateLimiter {
  check(key: string): RateLimitDecision
  reset(): void
}

export function createRateLimiter(options: {
  limit: number
  windowMs: number
  now?: () => number
}): RateLimiter {
  const limit = Math.max(1, options.limit)
  const windowMs = Math.max(1_000, options.windowMs)
  const now = options.now ?? Date.now
  const hits = new Map<string, number[]>()
  let lastSweep = now()

  const sweep = (t: number) => {
    if (t - lastSweep < windowMs) return
    lastSweep = t
    for (const [key, times] of hits) {
      const fresh = times.filter((stamp) => t - stamp < windowMs)
      if (fresh.length === 0) hits.delete(key)
      else hits.set(key, fresh)
    }
  }

  return {
    check(key) {
      const t = now()
      sweep(t)
      const recent = (hits.get(key) ?? []).filter((stamp) => t - stamp < windowMs)

      if (recent.length >= limit) {
        const oldest = recent[0]
        const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (t - oldest)) / 1000))
        hits.set(key, recent)
        return { allowed: false, remaining: 0, retryAfterSeconds }
      }

      recent.push(t)
      hits.set(key, recent)
      return { allowed: true, remaining: Math.max(0, limit - recent.length), retryAfterSeconds: 0 }
    },
    reset() {
      hits.clear()
      lastSweep = now()
    },
  }
}
