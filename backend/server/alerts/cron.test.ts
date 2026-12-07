import { describe, expect, it, vi } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { createApp } from '../app'
import type { AssistantConfig } from '../config'
import { createAlertsRuntime } from './runtime'
import { openAlertsDatabase } from './db'
import type { AlertsDatabase } from './db'
import { createCronRunner } from './cron'
import { createMonitor } from './monitor'
import type { AlertsMonitor } from './monitor'
import type { DigestEngine } from './digests'
import type { AlertsEmailService, QueueStats } from './emailService'
import type { DailyDigestEngine } from './dailyDigest'
import type { AlertsConfig } from './config'
import { makeAlertsConfig, makeScenarioDataset, TEST_NOW } from './testing'

/**
 * One-shot scheduler pass used by the external cron trigger on serverless
 * hosts. The monitor/digest/queue collaborators are stubs so these tests prove
 * the orchestration, locking and run logging without network or email.
 */

const EMPTY_QUEUE: QueueStats = {
  queued: 0,
  retryScheduled: 0,
  sending: 0,
  accepted: 0,
  delivered: 0,
  bounced: 0,
  rejected: 0,
  failed: 0,
  canceled: 0,
}

function makeRunner(
  overrides: {
    db?: AlertsDatabase
    monitor?: Partial<AlertsMonitor>
    digestEngine?: Partial<DigestEngine>
    emailService?: Partial<AlertsEmailService>
    dailyDigest?: Partial<DailyDigestEngine>
    config?: Partial<AlertsConfig>
    clock?: { now: number }
  } = {},
) {
  const db = overrides.db ?? openAlertsDatabase(':memory:')
  const clock = overrides.clock ?? { now: TEST_NOW }
  const monitor = {
    runOnce: vi.fn(async () => ({ ok: true, note: 'ok', newEvents: [], staleDivisions: [] })),
    housekeeping: vi.fn(),
    ...overrides.monitor,
  } as unknown as AlertsMonitor
  const digestEngine = {
    fanout: vi.fn(() => ({ digests: 0, individual: 0, skipped: 0 })),
    ...overrides.digestEngine,
  } as unknown as DigestEngine
  const emailService = {
    processQueue: vi.fn(async () => EMPTY_QUEUE),
    ...overrides.emailService,
  } as unknown as AlertsEmailService
  const dailyDigest = {
    run: vi.fn(async () => ({
      ok: true,
      note: 'ok',
      day: '2026-10-31',
      enqueued: 0,
      skipped: 0,
      duplicates: 0,
      divisionsWithData: 10,
    })),
    ...overrides.dailyDigest,
  } as unknown as DailyDigestEngine

  const runner = createCronRunner({
    db,
    config: makeAlertsConfig(overrides.config),
    monitor,
    digestEngine,
    emailService,
    dailyDigest,
    now: () => clock.now,
    log: () => {},
  })
  return { runner, db, clock, monitor, digestEngine, emailService, dailyDigest }
}

function lastRun(db: AlertsDatabase) {
  return db.get<{ job: string; status: string; finished_at: number | null; note: string | null }>(
    `SELECT job, status, finished_at, note FROM cron_runs ORDER BY id DESC LIMIT 1`,
  )
}

describe('cron runner', () => {
  it('runs one tick: monitor → fan-out → queue drain → retention', async () => {
    const { runner, db, monitor, digestEngine, emailService } = makeRunner()
    const result = await runner.run('tick')

    expect(result.ok).toBe(true)
    expect(result.job).toBe('tick')
    expect(monitor.runOnce).toHaveBeenCalledTimes(1)
    expect(monitor.housekeeping).toHaveBeenCalledTimes(1)
    expect(digestEngine.fanout).toHaveBeenCalledTimes(1)
    expect(emailService.processQueue).toHaveBeenCalledTimes(1)
    expect(lastRun(db)?.status).toBe('success')
    // The lock is released, so a second invocation can run immediately.
    expect(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM job_locks`)?.n).toBe(0)
    db.close()
  })

  it('runs the daily digest job without touching the monitor', async () => {
    const { runner, db, monitor, dailyDigest, emailService } = makeRunner({
      dailyDigest: {
        run: vi.fn(async () => ({
          ok: true,
          note: 'ok',
          day: '2026-10-31',
          enqueued: 2,
          skipped: 0,
          duplicates: 1,
          divisionsWithData: 10,
        })),
      },
    })
    const result = await runner.run('daily')

    expect(result.job).toBe('daily')
    expect(result.daily?.enqueued).toBe(2)
    expect(dailyDigest.run).toHaveBeenCalledTimes(1)
    expect(monitor.runOnce).not.toHaveBeenCalled()
    expect(emailService.processQueue).toHaveBeenCalledTimes(1)
    expect(lastRun(db)?.job).toBe('daily')
    db.close()
  })

  it('logs a disabled daily digest as a successful no-op, not a failure', async () => {
    const { runner, db } = makeRunner({
      config: { dailyDigestEnabled: false },
      dailyDigest: {
        run: vi.fn(async () => ({
          ok: false,
          note: 'daily digest disabled',
          day: '2026-10-31',
          enqueued: 0,
          skipped: 0,
          duplicates: 0,
          divisionsWithData: 0,
        })),
      },
    })

    const result = await runner.run('daily')
    // The digest is off by design; the scheduler pass itself succeeded.
    expect(result.ok).toBe(true)
    expect(result.daily?.ok).toBe(false)
    expect(lastRun(db)?.status).toBe('success')
    db.close()
  })

  it('skips a tick while a fresh lock is held, and logs it as skipped', async () => {
    const { runner, db, clock, monitor } = makeRunner()
    db.run(`INSERT INTO job_locks (lock_key, locked_at) VALUES ('cron:tick', ?)`, clock.now)

    const result = await runner.run('tick')
    expect(result.ok).toBe(true)
    expect(result.skipped).toBe('locked')
    expect(monitor.runOnce).not.toHaveBeenCalled()
    expect(lastRun(db)?.status).toBe('skipped')
    db.close()
  })

  it('takes over a stale lock left by a crashed invocation', async () => {
    const { runner, db, clock, monitor } = makeRunner()
    db.run(
      `INSERT INTO job_locks (lock_key, locked_at) VALUES ('cron:tick', ?)`,
      clock.now - 11 * 60_000,
    )

    const result = await runner.run('tick')
    expect(result.skipped).toBeUndefined()
    expect(monitor.runOnce).toHaveBeenCalledTimes(1)
    db.close()
  })

  it('records a failed run and still releases the lock', async () => {
    const runOnce = vi
      .fn()
      .mockRejectedValueOnce(new Error('dataset unavailable'))
      .mockResolvedValue({ ok: true, note: 'ok', newEvents: [], staleDivisions: [] })
    const { runner, db } = makeRunner({ monitor: { runOnce } })

    const result = await runner.run('tick')
    expect(result.ok).toBe(false)
    expect(result.skipped).toBe('failed')
    expect(result.note).toMatch(/dataset unavailable/)
    expect(lastRun(db)?.status).toBe('failed')
    expect(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM job_locks`)?.n).toBe(0)

    // A later invocation is not blocked by the failure.
    const retry = await runner.run('tick')
    expect(retry.skipped).toBeUndefined()
    db.close()
  })
})

/* ---------------------------- HTTP endpoint ---------------------------- */

const API_CONFIG: AssistantConfig = {
  apiKey: null,
  model: 'gemini-test',
  baseUrl: 'https://gemini.test',
  timeoutMs: 500,
  rateLimitPerMinute: 50,
  dataCacheMs: 60_000,
}

async function boot(config: AlertsConfig) {
  const db = openAlertsDatabase(':memory:')
  const runtime = createAlertsRuntime({ config, inject: { db } })
  const app = createApp({
    config: API_CONFIG,
    loadContext: async () => {
      throw new Error('not used in these tests')
    },
    generate: async () => ({ text: 'test', model: API_CONFIG.model }),
    staticDir: null,
    log: () => {},
    alertsRuntime: runtime,
  })
  const server = await new Promise<Server>((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance))
  })
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { server, url, db, runtime }
}

describe('cron trigger endpoint', () => {
  it('returns 503 while CRON_SECRET is not configured', async () => {
    const { server, url, db } = await boot(makeAlertsConfig({ cronSecret: null }))
    const res = await fetch(`${url}/api/alerts/cron`)
    expect(res.status).toBe(503)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('cron-disabled')
    server.close()
    db.close()
  })

  it('requires the shared secret on GET and POST', async () => {
    const { server, url, db } = await boot(makeAlertsConfig())
    expect((await fetch(`${url}/api/alerts/cron`)).status).toBe(401)
    expect(
      (
        await fetch(`${url}/api/alerts/cron`, {
          headers: { Authorization: 'Bearer wrong-secret' },
        })
      ).status,
    ).toBe(401)
    expect(
      (
        await fetch(`${url}/api/alerts/cron`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ job: 'daily' }),
        })
      ).status,
    ).toBe(401)
    server.close()
    db.close()
  })

  it('rejects an unknown job name', async () => {
    const { server, url, db } = await boot(makeAlertsConfig())
    const res = await fetch(`${url}/api/alerts/cron?job=hourly`, {
      headers: { Authorization: 'Bearer test-cron-secret' },
    })
    expect(res.status).toBe(400)
    server.close()
    db.close()
  })

  it('runs the daily job with a bearer token or the x-cron-secret header', async () => {
    const { server, url, db } = await boot(makeAlertsConfig())
    // Daily digest is off by default: the run is a logged no-op, proving the
    // endpoint is inert until activation.
    const bearer = await fetch(`${url}/api/alerts/cron?job=daily`, {
      headers: { Authorization: 'Bearer test-cron-secret' },
    })
    expect(bearer.status).toBe(200)
    const body = (await bearer.json()) as { ok: boolean; job: string; note: string }
    expect(body.job).toBe('daily')
    expect(body.note).toBe('daily digest disabled')

    const header = await fetch(`${url}/api/alerts/cron`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cron-secret': 'test-cron-secret' },
      body: JSON.stringify({ job: 'daily' }),
    })
    expect(header.status).toBe(200)

    // Path-only alias, used by schedulers that cannot set a query string.
    const alias = await fetch(`${url}/api/alerts/cron/daily`, {
      headers: { Authorization: 'Bearer test-cron-secret' },
    })
    expect(alias.status).toBe(200)
    expect(((await alias.json()) as { job: string }).job).toBe('daily')

    expect(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM cron_runs`)?.n).toBe(3)
    server.close()
    db.close()
  })
})

/* ------------------------- dry-run safety (Option 2) ------------------------- */

describe('dry-run tick with sending paused', () => {
  function seedProductionLikeState(db: AlertsDatabase) {
    const now = TEST_NOW
    for (const [id, email] of [
      ['sub-1', 'first@example.com'],
      ['sub-2', 'second@example.com'],
    ] as const) {
      db.run(
        `INSERT INTO subscribers
           (id, full_name, email, email_verified, verification_token_hash,
            verification_expires_at, coverage_type, selected_division,
            consent_accepted_at, created_at, updated_at)
         VALUES (?,?,?,0,?,?,'division','multan',?,?,?)`,
        id,
        `Subscriber ${id}`,
        email,
        `hash-${id}`,
        now - 52 * 3_600_000,
        now,
        now,
        now,
      )
      // An expired verify token plus a live unsubscribe token, like the real
      // queued welcomes whose verification links have already lapsed.
      db.run(
        `INSERT INTO security_tokens (id, subscriber_id, token_hash, purpose, expires_at, created_at)
         VALUES (?,?,?,'verify',?,?)`,
        `tok-verify-${id}`,
        id,
        `th-verify-${id}`,
        now - 52 * 3_600_000,
        now - 76 * 3_600_000,
      )
      db.run(
        `INSERT INTO security_tokens (id, subscriber_id, token_hash, purpose, expires_at, created_at)
         VALUES (?,?,?,'unsubscribe',?,?)`,
        `tok-unsub-${id}`,
        id,
        `th-unsub-${id}`,
        now + 644 * 3_600_000,
        now - 76 * 3_600_000,
      )
      db.run(
        `INSERT INTO email_notifications
           (id, subscriber_id, notification_type, status, attempts, payload)
         VALUES (?,?,'welcome','queued',0,'{}')`,
        `mail-${id}`,
        id,
      )
    }
  }

  function snapshot(db: AlertsDatabase) {
    const count = (table: string) =>
      db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)?.n ?? -1
    return {
      subscribers: db.all<Record<string, unknown>>(
        `SELECT id, email_verified, verification_token_hash, verification_expires_at, is_active
         FROM subscribers ORDER BY id`,
      ),
      tokens: db.all<Record<string, unknown>>(
        `SELECT id, purpose, expires_at, used_at FROM security_tokens ORDER BY id`,
      ),
      queue: db.all<Record<string, unknown>>(
        `SELECT id, status, attempts, attempted_at, accepted_at
         FROM email_notifications ORDER BY id`,
      ),
      cronRuns: count('cron_runs'),
      locks: count('job_locks'),
      alertEvents: count('alert_events'),
    }
  }

  it('runs once, records the run, and changes nothing a subscriber can see', async () => {
    const db = openAlertsDatabase(':memory:')
    seedProductionLikeState(db)
    const before = snapshot(db)

    const config = makeAlertsConfig({
      emailSendPaused: true,
      dailyDigestEnabled: false,
      provider: 'none',
      emailApiKey: null,
    })
    const monitor = createMonitor({
      db,
      config,
      // A real (offline) monitor run that would raise a Multan warning, proving
      // that even a genuine alert produces no mail for unverified subscribers.
      loadDataset: async () => makeScenarioDataset({ multan: [170, 170] }),
      now: () => TEST_NOW,
      log: () => {},
    })
    const runtime = createAlertsRuntime({
      config,
      log: () => {},
      inject: { db, monitor, provider: null },
    })

    // Two overlapping triggers, as if cron-job.org retried while a run was slow.
    const [a, b] = await Promise.all([runtime.cron.run('tick'), runtime.cron.run('tick')])
    const ran = [a, b].find((r) => r.skipped === undefined)
    const blocked = [a, b].find((r) => r.skipped === 'locked')

    // Exactly one pass executes; the overlap is logged as skipped, not duplicated.
    expect(ran).toBeDefined()
    expect(blocked).toBeDefined()
    expect(ran?.monitor?.newEvents).toBe(1)
    expect(ran?.fanout).toEqual({ digests: 0, individual: 0, skipped: 0 })
    expect(ran?.queue?.queued).toBe(2)

    const after = snapshot(db)
    // Monitoring ran and was recorded.
    expect(after.alertEvents).toBe(before.alertEvents + 1)
    expect(after.cronRuns).toBe(before.cronRuns + 2)
    // The lock is released after both invocations.
    expect(after.locks).toBe(0)
    // Subscribers, tokens and queued mail are byte-for-byte unchanged.
    expect(after.subscribers).toEqual(before.subscribers)
    expect(after.tokens).toEqual(before.tokens)
    expect(after.queue).toEqual(before.queue)
    db.close()
  })
})
