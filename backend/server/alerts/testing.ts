import { CITIES } from '../../../shared/data/cities'
import type { AirDataset, CitySeries } from '../../../shared/data/dataset'
import type { ForecastPoint, Reading } from '../../../shared/types'
import type { AlertsConfig } from './config'

/** Shared builders for offline alert-system tests (no network, :memory: DB). */

export const HOUR = 3_600_000
/** Fixed test clock: 2026-10-31T06:00Z, matching the existing fixture suite. */
export const TEST_NOW = Date.UTC(2026, 9, 31, 6)

export function reading(t: number, aqi: number): Reading {
  return {
    t,
    aqi,
    pm25: Math.round((aqi / 3) * 10) / 10,
    pm10: Math.round((aqi / 1.5) * 10) / 10,
    no2: 20,
    o3: 30,
    so2: 4,
    co: 0.4,
    euroAqi: Math.round(aqi / 2),
  }
}

/** Ascending hourly history ending `now`. */
export function history(values: number[], now = TEST_NOW): Reading[] {
  return values.map((aqi, i) => reading(now - (values.length - 1 - i) * HOUR, aqi))
}

const NO_FORECAST: ForecastPoint[] = []

export function makeScenarioDataset(
  readings: Record<string, number[]>,
  now = TEST_NOW,
): AirDataset {
  const cities: Record<string, CitySeries> = {}
  for (const city of CITIES) {
    const values = readings[city.id] ?? [40, 40]
    cities[city.id] = { city, history: history(values, now), forecast: NO_FORECAST }
  }
  return {
    anchor: now,
    cycle: 0,
    source: {
      kind: 'live-model',
      provider: 'Open-Meteo Air Quality API',
      model: 'CAMS global atmospheric composition model',
      fetchedAt: now + 5 * 60_000,
    },
    cities,
  }
}

/** Baseline alerts config: secrets set, provider off, scheduler off, `:memory:` DB. */
export function makeAlertsConfig(overrides: Partial<AlertsConfig> = {}): AlertsConfig {
  return {
    adminToken: 'test-admin-token',
    provider: 'none',
    emailApiKey: null,
    emailSendPaused: false,
    fromAddress: 'alerts@test.airguard',
    fromName: 'AirGuard Punjab',
    appBaseUrl: 'https://airguard.test',
    verificationSecret: 'test-verification-secret',
    unsubscribeSecret: 'test-unsubscribe-secret',
    verificationTtlMs: 24 * 60 * 60_000,
    manageTtlMs: 14 * 24 * 60 * 60_000,
    unsubscribeTtlMs: 30 * 24 * 60 * 60_000,
    payloadEncryptionKey: 'test-payload-encryption-key-32chars',
    adminSessionTtlMs: 8 * 60 * 60_000,
    adminSessionIdleMs: 30 * 60_000,
    retentionDays: 90,
    auditLogRetentionDays: 365,
    dbFile: ':memory:',
    turso: null,
    schedulerDisabled: true,
    cronSecret: 'test-cron-secret',
    dailyDigestEnabled: false,
    testRecipient: 'alerts@test.airguard',
    testSendEnabled: true,
    brevoWebhookSecret: 'test-webhook-secret',
    gmail: {
      enabled: false,
      clientId: '',
      clientSecret: '',
      redirectUri: 'https://airguard.test/api/alerts/gmail/callback',
      encryptionKey: 'test-gmail-encryption-key',
    },
    monitor: {
      intervalMs: 15 * 60_000,
      staleMs: 3 * 60 * 60_000,
      confirmReadings: 2,
      thresholds: { warningAqi: 151, criticalAqi: 201 },
      hysteresisAqi: 10,
      cooldownMs: 6 * 60 * 60_000,
      maxAttempts: 5,
      dailyEmailLimit: 300,
    },
    ...overrides,
  }
}
