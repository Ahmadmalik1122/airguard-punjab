import { describe, expect, it, vi } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { createApp } from '../app'
import type { AssistantConfig } from '../config'
import { createAlertsRuntime } from './runtime'
import { openAlertsDatabase } from './db'
import type { AlertsDatabase } from './db'
import { createCronRunner } from './cron'
import type { AlertsMonitor } from './monitor'
import type { DigestEngine } from './digests'
import type { AlertsEmailService, QueueStats } from './emailService'
import type { DailyDigestEngine } from './dailyDigest'
import type { AlertsConfig } from './config'
import { makeAlertsConfig, TEST_NOW } from './testing'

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
    config: makeAlertsConfig(),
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
