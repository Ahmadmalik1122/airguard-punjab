import type { AlertsConfig } from './config'
import type { AlertsDatabase } from './db'
import type { AlertsEmailService, QueueStats } from './emailService'
import type { AlertsMonitor } from './monitor'
import type { DailyDigestEngine } from './dailyDigest'
import type { DigestEngine } from './digests'

/**
 * Scheduler trigger for hosts that cannot keep a `setInterval` alive.
 *
 * Vercel functions (and any serverless platform) freeze between requests, so
 * `runtime.startScheduler()` only works on a long-running host. This runner
 * executes exactly one scheduler pass per invocation and is meant to be called
 * by a free external scheduler:
 *
 * - `tick`  — monitor → housekeeping → fan-out → queue drain → retention.
 *              Intended every 5–15 minutes.
 * - `daily` — daily air-quality digest → queue drain. Intended once per day.
 *
 * Safety:
 * - A best-effort database lock prevents two invocations from overlapping.
 *   Even without the lock, the data layer is idempotent: event fingerprints,
 *   digest fingerprints and the queue's atomic claim all prevent duplicates.
 * - Every run is recorded in `cron_runs` so the admin panel can show the last
 *   automatic run.
 */

export type CronJob = 'tick' | 'daily'

export interface CronRunResult {
  ok: boolean
  job: CronJob
  skipped?: 'locked' | 'failed'
  note: string
  monitor?: { ok: boolean; newEvents: number; staleDivisions: number }
  fanout?: { digests: number; individual: number; skipped: number }
  daily?: {
    ok: boolean
    day: string
    enqueued: number
    duplicates: number
    skipped: number
    divisionsWithData: number
  }
  queue?: QueueStats
  durationMs: number
}

export interface CronRunner {
  run(job?: CronJob): Promise<CronRunResult>
}

const LOCK_TTL_MS = 10 * 60_000

export function createCronRunner(options: {
  db: AlertsDatabase
  config: AlertsConfig
  monitor: AlertsMonitor
  digestEngine: DigestEngine
  emailService: AlertsEmailService
  dailyDigest: DailyDigestEngine
  /** Optional retention pass (payload purge + rate-limit sweep). */
  runRetention?: () => void
  now?: () => number
  log?: (m: string) => void
}): CronRunner {
  const db = options.db
  const now = options.now ?? Date.now
  const log = options.log ?? ((m: string) => console.error(m))

  /**
   * Atomic acquire: the UPDATE only fires when the existing lock is stale, so
   * two concurrent invocations cannot both win on the same row.
   */
  function acquire(key: string): boolean {
    const t = now()
    const result = db.run(
      `INSERT INTO job_locks (lock_key, locked_at) VALUES (?,?)
       ON CONFLICT(lock_key) DO UPDATE SET locked_at=excluded.locked_at
       WHERE job_locks.locked_at < ?`,
      key,
      t,
      t - LOCK_TTL_MS,
    )
    return result.changes > 0
  }

  function release(key: string) {
    try {
      db.run(`DELETE FROM job_locks WHERE lock_key=?`, key)
    } catch {
      // The TTL covers a failed release.
    }
  }

  return {
    async run(job: CronJob = 'tick'): Promise<CronRunResult> {
      const startedAt = now()
      const runId = db.run(
        `INSERT INTO cron_runs (job, started_at, status) VALUES (?,?, 'running')`,
        job,
        startedAt,
      ).lastInsertRowid

      const finish = (result: CronRunResult) => {
        const note = result.note.slice(0, 500)
        db.run(
          `UPDATE cron_runs SET finished_at=?, status=?, note=? WHERE id=?`,
          now(),
          result.skipped === 'locked' ? 'skipped' : result.ok ? 'success' : 'failed',
          note,
          runId,
        )
        return result
      }

      const lockKey = `cron:${job}`
      if (!acquire(lockKey)) {
        log(`[alerts] cron ${job} skipped: previous run still in flight`)
        return finish({
          ok: true,
          job,
          skipped: 'locked',
          note: 'another invocation is still running',
          durationMs: 0,
        })
      }

      try {
        if (job === 'daily') {
          const daily = await options.dailyDigest.run()
          const queue = await options.emailService.processQueue({ limit: 100 })
          return finish({
            // A disabled digest is an intentional no-op, not a failure: the run
            // itself succeeded, so it must not show up as a red row in cron_runs.
            ok: daily.ok || !options.config.dailyDigestEnabled,
            job,
            note: daily.note,
            daily: {
              ok: daily.ok,
              day: daily.day,
              enqueued: daily.enqueued,
              duplicates: daily.duplicates,
              skipped: daily.skipped,
              divisionsWithData: daily.divisionsWithData,
            },
            queue,
            durationMs: now() - startedAt,
          })
        }

        const monitor = await options.monitor.runOnce()
        options.monitor.housekeeping()
        const fanout = options.digestEngine.fanout(monitor.newEvents)
        const queue = await options.emailService.processQueue()
        options.runRetention?.()

        return finish({
          ok: monitor.ok,
          job,
          note: monitor.note,
          monitor: {
            ok: monitor.ok,
            newEvents: monitor.newEvents.length,
            staleDivisions: monitor.staleDivisions.length,
          },
          fanout,
          queue,
          durationMs: now() - startedAt,
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'unknown'
        log(`[alerts] cron ${job} failed: ${message}`)
        return finish({
          ok: false,
          job,
          skipped: 'failed',
          note: `cron run failed: ${message}`,
          durationMs: now() - startedAt,
        })
      } finally {
        release(lockKey)
      }
    },
  }
}
