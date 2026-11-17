import { createHash } from 'node:crypto'
import type { RateLimiter } from '../rateLimit'
import type { AlertsDatabase } from './db'

/**
 * Fixed-window rate limiter backed by the alerts database.
 *
 * Why this exists: the in-memory limiter in `server/rateLimit.ts` is per
 * process. On a serverless host every cold start (and every concurrent
 * instance) gets a fresh budget, so "8 signups per IP per 10 minutes" becomes
 * effectively unlimited — and those endpoints send real email. This limiter
 * stores one counter row per (namespace, hashed key, window) in Turso, so the
 * budget is shared by every instance. Keys are hashed so an IP address or email
 * address is never persisted by the limiter.
 *
 * Failure policy: a database error fails OPEN (the caller still applies its
 * in-memory limiter) so a transient Turso hiccup cannot block sign-ups.
 */
export function createDbRateLimiter(options: {
  db: AlertsDatabase
  /** Groups counters so different endpoints never share a budget. */
  namespace: string
  limit: number
  windowMs: number
  now?: () => number
  log?: (m: string) => void
}): RateLimiter {
  const db = options.db
  const limit = Math.max(1, options.limit)
  const windowMs = Math.max(1_000, options.windowMs)
  const now = options.now ?? Date.now
  const log = options.log ?? (() => {})

  return {
    check(key: string) {
      const t = now()
      const windowStart = Math.floor(t / windowMs) * windowMs
      // Hash the caller-supplied key: the bucket key would otherwise persist an
      // IP address or an email address in the database for up to 48 hours.
      const keyHash = createHash('sha256').update(key).digest('hex').slice(0, 32)
      const bucketKey = `${options.namespace}:${keyHash}:${windowStart}`

      try {
        db.run(
          `INSERT INTO rate_limits (bucket_key, window_start, hits) VALUES (?,?,1)
           ON CONFLICT(bucket_key) DO UPDATE SET hits = hits + 1`,
          bucketKey,
          windowStart,
        )
        const row = db.get<{ hits: number }>(
          `SELECT hits FROM rate_limits WHERE bucket_key=?`,
          bucketKey,
        )
        const hits = row?.hits ?? 1
        const retryAfterSeconds = Math.max(1, Math.ceil((windowStart + windowMs - t) / 1000))
        return {
          allowed: hits <= limit,
          remaining: Math.max(0, limit - hits),
          retryAfterSeconds: hits <= limit ? 0 : retryAfterSeconds,
        }
      } catch (error) {
        log(
          `[alerts] shared rate limiter unavailable (${error instanceof Error ? error.message : 'unknown'}); falling back to the in-memory limit`,
        )
        return { allowed: true, remaining: limit, retryAfterSeconds: 0 }
      }
    },

    reset() {
      try {
        db.run(`DELETE FROM rate_limits WHERE bucket_key LIKE ?`, `${options.namespace}:%`)
      } catch {
        // Best effort: counters expire on their own.
      }
    },
  }
}

/** Removes counters from expired windows (called by the scheduler housekeeping). */
export function pruneRateLimits(db: AlertsDatabase, now: number, keepMs: number): number {
  const cutoff = now - Math.max(60_000, keepMs)
  return db.run(`DELETE FROM rate_limits WHERE window_start < ?`, cutoff).changes
}
