import { describe, expect, it } from 'vitest'
import { randomBytes, createHmac } from 'node:crypto'
import {
  assertSecureProductionConfig,
  DEFAULT_THRESHOLDS,
  readAlertsConfig,
  type AlertsConfig,
} from './config'
import { createGmailClient } from './gmail'
import { openAlertsDatabase } from './db'
import { makeAlertsConfig } from './testing'

/**
 * F-11: production startup rejects weak/missing secrets, and Gmail tokens are
 * never encrypted with a deterministic fallback key.
 */

const STRONG = {
  adminToken: 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6',
  verification: 'B1c2D3e4F5g6H7i8J9k0L1m2N3o4P5q6',
  unsubscribe: 'C1d2E3f4G5h6I7j8K9l0M1n2O3p4Q5r6',
  webhook: 'D1e2F3g4H5i6J7k8L9m0N1o2P3q4R5s6',
  payload: 'E1f2G3h4I5j6K7l8M9n0O1p2Q3r4S5t6',
  gmail: 'F1g2H3i4J5k6L7m8N9o0P1q2R3s4T5u6',
  cron: 'G1h2I3j4K5l6M7n8O9p0Q1r2S3t4U5v6',
}

function strongConfig(overrides: Partial<AlertsConfig> = {}): AlertsConfig {
  return makeAlertsConfig({
    adminToken: STRONG.adminToken,
    verificationSecret: STRONG.verification,
    unsubscribeSecret: STRONG.unsubscribe,
    brevoWebhookSecret: STRONG.webhook,
    payloadEncryptionKey: STRONG.payload,
    cronSecret: STRONG.cron,
    appBaseUrl: 'https://airguard.example.com',
    testRecipient: 'approved@example.com',
    gmail: {
      enabled: true,
      clientId: 'client-id',
      clientSecret: 'client-secret',
      redirectUri: 'https://airguard.example.com/api/alerts/gmail/callback',
      encryptionKey: STRONG.gmail,
    },
    ...overrides,
  })
}

describe('production config enforcement (F-11)', () => {
  it('is a no-op outside production', () => {
    expect(() =>
      assertSecureProductionConfig(makeAlertsConfig({ adminToken: 'short' }), {
        NODE_ENV: 'development',
      }),
    ).not.toThrow()
  })

  it('accepts a fully configured production environment', () => {
    expect(() =>
      assertSecureProductionConfig(strongConfig(), { NODE_ENV: 'production' }),
    ).not.toThrow()
  })

  it('rejects short or low-entropy secrets, missing payload key and insecure origins', () => {
    const config = strongConfig({
      adminToken: 'short',
      verificationSecret: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      payloadEncryptionKey: '',
      appBaseUrl: 'http://airguard.example.com',
      testRecipient: 'not-an-email',
    })
    let message = ''
    try {
      assertSecureProductionConfig(config, { NODE_ENV: 'production' })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toMatch(/ADMIN_TOKEN must be at least 32 characters/)
    expect(message).toMatch(/EMAIL_VERIFICATION_TOKEN_SECRET does not contain enough distinct characters/)
    expect(message).toMatch(/ALERT_PAYLOAD_ENCRYPTION_KEY must be at least 32 characters/)
    expect(message).toMatch(/APP_BASE_URL must be a public https:\/\//)
    expect(message).toMatch(/ALERT_TEST_RECIPIENT must be a valid email address/)
  })

  it('requires a dedicated Gmail key when Gmail verification is enabled', () => {
    const base = strongConfig()
    const config = strongConfig({
      gmail: { ...base.gmail, encryptionKey: '' },
    })
    expect(() =>
      assertSecureProductionConfig(config, { NODE_ENV: 'production' }),
    ).toThrow(/GMAIL_TOKEN_ENCRYPTION_KEY must be at least 32 characters/)
  })

  it('validates the cron trigger secret only when it is set', () => {
    expect(() =>
      assertSecureProductionConfig(strongConfig({ cronSecret: null }), { NODE_ENV: 'production' }),
    ).not.toThrow()
    expect(() =>
      assertSecureProductionConfig(strongConfig({ cronSecret: 'too-short' }), {
        NODE_ENV: 'production',
      }),
    ).toThrow(/CRON_SECRET must be at least 32 characters/)
  })

  it('reads the cron secret from CRON_SECRET or ALERT_CRON_SECRET', () => {
    expect(readAlertsConfig({ CRON_SECRET: STRONG.cron } as NodeJS.ProcessEnv).cronSecret).toBe(
      STRONG.cron,
    )
    expect(
      readAlertsConfig({ ALERT_CRON_SECRET: STRONG.cron } as NodeJS.ProcessEnv).cronSecret,
    ).toBe(STRONG.cron)
    expect(readAlertsConfig({} as NodeJS.ProcessEnv).cronSecret).toBeNull()
  })

  it('keeps the daily digest off unless explicitly enabled', () => {
    expect(readAlertsConfig({} as NodeJS.ProcessEnv).dailyDigestEnabled).toBe(false)
    expect(
      readAlertsConfig({ ALERT_DAILY_DIGEST_ENABLED: '1' } as NodeJS.ProcessEnv).dailyDigestEnabled,
    ).toBe(true)
  })

  it('reads Turso settings from the environment', () => {
    const config = readAlertsConfig({
      TURSO_DATABASE_URL: 'libsql://airguard-punjab-example.turso.io',
      TURSO_AUTH_TOKEN: 'test-token',
    } as NodeJS.ProcessEnv)
    expect(config.turso).toEqual({
      url: 'libsql://airguard-punjab-example.turso.io',
      authToken: 'test-token',
    })
    expect(readAlertsConfig({} as NodeJS.ProcessEnv).turso).toBeNull()
  })

  it('reads the Gmail key from the environment without synthesising one', () => {
    const env = {
      GMAIL_CLIENT_ID: 'id',
      GMAIL_CLIENT_SECRET: 'secret',
      GMAIL_TOKEN_ENCRYPTION_KEY: STRONG.gmail,
    } as NodeJS.ProcessEnv
    const config = readAlertsConfig(env)
    expect(config.gmail.encryptionKey).toBe(STRONG.gmail)
    expect(config.gmail.enabled).toBe(true)

    const withoutKey = readAlertsConfig({
      GMAIL_CLIENT_ID: 'id',
      GMAIL_CLIENT_SECRET: 'secret',
    } as NodeJS.ProcessEnv)
    expect(withoutKey.gmail.encryptionKey).toBe('')
  })

  it('keeps the admin test-send gate off unless explicitly enabled', () => {
    expect(readAlertsConfig({} as NodeJS.ProcessEnv).testSendEnabled).toBe(false)
    expect(
      readAlertsConfig({ ALERT_TEST_SEND_ENABLED: '1' } as NodeJS.ProcessEnv).testSendEnabled,
    ).toBe(true)
  })
})

describe('Gmail token encryption key (F-11)', () => {
  function makeState(secret: string): string {
    const b64url = (input: Buffer | string) =>
      Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const payload = b64url(
      JSON.stringify({ n: b64url(randomBytes(16)), exp: Date.now() + 10 * 60_000 }),
    )
    const signature = b64url(createHmac('sha256', secret).update(payload).digest())
    return `${payload}.${signature}`
  }

  it('refuses to store OAuth tokens when no dedicated key is configured', async () => {
    const db = openAlertsDatabase(':memory:')
    const base = strongConfig()
    const config = strongConfig({
      emailSendPaused: true,
      gmail: { ...base.gmail, encryptionKey: '' },
    })
    const client = createGmailClient({
      db,
      config,
      log: () => {},
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : String(input.url)
        if (url.includes('oauth2.googleapis.com/token')) {
          return new Response(
            JSON.stringify({
              refresh_token: 'refresh-token',
              access_token: 'access-token',
              expires_in: 3600,
              scope: 'https://www.googleapis.com/auth/gmail.readonly',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response(JSON.stringify({ emailAddress: 'verify@example.com' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }) as typeof fetch,
    })

    await expect(
      client.completeOAuth({ code: 'auth-code', state: makeState(config.unsubscribeSecret) }),
    ).rejects.toThrow(/GMAIL_TOKEN_ENCRYPTION_KEY is required/)

    // Nothing was persisted with a fallback key.
    expect(
      db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM gmail_credentials`)?.n,
    ).toBe(0)
    db.close()
  })

  it('encrypts and decrypts tokens with the dedicated key', async () => {
    const db = openAlertsDatabase(':memory:')
    const config = strongConfig({ emailSendPaused: true })
    const client = createGmailClient({
      db,
      config,
      log: () => {},
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : String(input.url)
        if (url.includes('oauth2.googleapis.com/token')) {
          return new Response(
            JSON.stringify({
              refresh_token: 'refresh-token',
              access_token: 'access-token',
              expires_in: 3600,
              scope: 'https://www.googleapis.com/auth/gmail.readonly',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response(JSON.stringify({ emailAddress: 'verify@example.com' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }) as typeof fetch,
    })

    await client.completeOAuth({
      code: 'auth-code',
      state: makeState(config.unsubscribeSecret),
    })
    const row = db.get<{ refresh_token_enc: string }>(
      `SELECT refresh_token_enc FROM gmail_credentials WHERE id=1`,
    )
    expect(row?.refresh_token_enc.startsWith('v1:')).toBe(true)
    expect(row?.refresh_token_enc).not.toContain('refresh-token')
    expect(client.status().connected).toBe(true)
    expect(client.status().email).toBe('verify@example.com')
    db.close()
  })

  it('reports disconnected when a stored token cannot be decrypted', async () => {
    const db = openAlertsDatabase(':memory:')
    const base = strongConfig({ emailSendPaused: true })
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : String(input.url)
      if (url.includes('oauth2.googleapis.com/token')) {
        return new Response(
          JSON.stringify({
            refresh_token: 'refresh-token',
            access_token: 'access-token',
            expires_in: 3600,
            scope: 'https://www.googleapis.com/auth/gmail.readonly',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({ emailAddress: 'verify@example.com' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch

    const writer = createGmailClient({ db, config: base, log: () => {}, fetchImpl })
    await writer.completeOAuth({
      code: 'auth-code',
      state: makeState(base.unsubscribeSecret),
    })
    expect(writer.status().connected).toBe(true)

    // A process started with a different (or missing) key cannot read the row.
    // Reporting `connected` from row existence alone would be a false positive.
    const reader = createGmailClient({
      db,
      config: strongConfig({
        emailSendPaused: true,
        gmail: { ...base.gmail, encryptionKey: 'a-different-encryption-key' },
      }),
      log: () => {},
      fetchImpl,
    })
    const status = reader.status()
    expect(status.connected).toBe(false)
    expect(status.error).toMatch(/cannot be decrypted/)
    db.close()
  })

  it('exports thresholds for documentation/config sanity', () => {
    expect(DEFAULT_THRESHOLDS).toEqual({ warningAqi: 151, criticalAqi: 201 })
  })
})
