import { describe, expect, it } from 'vitest'
import { createBrevoProvider } from './providerBrevo'
import { redactError } from './redact'

/**
 * Provider adapter contract (mocked fetch, no network).
 *
 * These tests pin the mapping between Brevo HTTP responses and the queue's
 * retry decisions: only 429/5xx/network may be retried, auth and payload
 * errors are terminal, and a 201 is recorded as acceptance (never delivery).
 */

const PAYLOAD = {
  to: { email: 'inbox@example.com', name: 'Test Inbox' },
  subject: 'AirGuard test',
  html: '<p>test</p>',
  text: 'test',
  idempotencyKey: 'row-1',
}

function makeProvider(fetchImpl: typeof fetch) {
  return createBrevoProvider({
    apiKey: 'test-api-key',
    fromAddress: 'alerts@example.com',
    fromName: 'AirGuard Punjab',
    timeoutMs: 1_000,
    fetchImpl,
    log: () => {},
  })
}

describe('Brevo provider adapter', () => {
  it('records the provider message id and sends the correlation header', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      return new Response(JSON.stringify({ messageId: '<id@brevo>' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch

    const sent = await makeProvider(fetchImpl).send(PAYLOAD)
    expect(sent.messageId).toBe('<id@brevo>')
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.brevo.com/v3/smtp/email')
    const body = JSON.parse(String(calls[0].init?.body)) as {
      sender: { email: string }
      to: { email: string }[]
      headers: Record<string, string>
    }
    expect(body.sender.email).toBe('alerts@example.com')
    expect(body.to[0].email).toBe('inbox@example.com')
    expect(body.headers['X-Mailin-custom']).toBe('airguard-notification:row-1')
  })

  it('maps 400 to a terminal invalid-request error and redacts addresses', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ message: 'Invalid recipient inbox@example.com' }), {
        status: 400,
      })) as typeof fetch

    let error: unknown
    try {
      await makeProvider(fetchImpl).send(PAYLOAD)
    } catch (caught) {
      error = caught
    }
    expect(error).toMatchObject({ code: 'invalid-request', retryable: false, status: 400 })
    expect(redactError(error)).toContain('[redacted-email]')
    expect(redactError(error)).not.toContain('inbox@example.com')
  })

  it('maps 401/403 to a terminal auth-failed error', async () => {
    const fetchImpl = (async () => new Response('{}', { status: 401 })) as typeof fetch
    await expect(makeProvider(fetchImpl).send(PAYLOAD)).rejects.toMatchObject({
      code: 'auth-failed',
      retryable: false,
    })
  })

  it('maps 429 to a retryable rate-limit error with the Retry-After delay', async () => {
    const fetchImpl = (async () =>
      new Response('{}', { status: 429, headers: { 'retry-after': '30' } })) as typeof fetch
    await expect(makeProvider(fetchImpl).send(PAYLOAD)).rejects.toMatchObject({
      code: 'rate-limit-paused',
      retryable: true,
      retryAfterMs: 30_000,
    })
  })

  it('maps 5xx to a retryable transient error', async () => {
    const fetchImpl = (async () => new Response('{}', { status: 503 })) as typeof fetch
    await expect(makeProvider(fetchImpl).send(PAYLOAD)).rejects.toMatchObject({
      code: 'transient',
      retryable: true,
      status: 503,
    })
  })

  it('maps a network failure to a retryable error without leaking the address', async () => {
    const fetchImpl = (async () => {
      throw new Error('getaddrinfo ENOTFOUND inbox@example.com')
    }) as typeof fetch

    let error: unknown
    try {
      await makeProvider(fetchImpl).send(PAYLOAD)
    } catch (caught) {
      error = caught
    }
    expect(error).toMatchObject({ code: 'network', retryable: true })
    expect(redactError(error)).not.toContain('inbox@example.com')
  })

  it('reports account and sender health from the read-only endpoints', async () => {
    const fetchImpl = (async (url: string | URL | Request) => {
      if (String(url).endsWith('/v3/account')) {
        return new Response(JSON.stringify({ email: 'owner@example.com', plan: [{ type: 'free' }] }), {
          status: 200,
        })
      }
      return new Response(
        JSON.stringify({ senders: [{ email: 'alerts@example.com', active: true }] }),
        { status: 200 },
      )
    }) as typeof fetch

    const health = await makeProvider(fetchImpl).health?.()
    expect(health).toMatchObject({
      reachable: true,
      apiKeyValid: true,
      senderVerified: true,
      plan: 'free',
      error: null,
    })
  })
})
