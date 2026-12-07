import { afterEach, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { request as httpRequest } from 'node:http'
import { createApp } from './app'
import type { AssistantConfig } from './config'
import {
  HSTS_VALUE,
  isLocalHostname,
  resolveTrustProxyHops,
} from './transportSecurity'

/**
 * F-02: production transport security.
 *
 * - Plain HTTP is redirected to the configured HTTPS origin.
 * - Health probes and loopback requests are exempt.
 * - HSTS is only emitted for requests proven secure through a trusted proxy.
 * - Trust proxy is a numeric hop count, so a direct client cannot spoof
 *   `X-Forwarded-Proto`/`X-Forwarded-For`.
 */

const API_CONFIG: AssistantConfig = {
  apiKey: null,
  model: 'gemini-test',
  baseUrl: 'https://gemini.test',
  timeoutMs: 500,
  rateLimitPerMinute: 50,
  dataCacheMs: 60_000,
}

const servers: Server[] = []

interface RawResponse {
  status: number
  headers: NodeJS.Dict<string | string[]>
}

/** `fetch` ignores a custom Host header, so use the raw HTTP client. */
function request(
  base: string,
  pathname: string,
  headers: Record<string, string> = {},
): Promise<RawResponse> {
  const parsed = new URL(base)
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: pathname,
        method: 'GET',
        headers,
      },
      (res) => {
        res.resume()
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers }),
        )
      },
    )
    req.on('error', reject)
    req.end()
  })
}

async function startApp(options: Parameters<typeof createApp>[0]) {
  const app = createApp({
    config: API_CONFIG,
    loadContext: async () => {
      throw new Error('not used')
    },
    generate: async () => ({ text: 'test', model: API_CONFIG.model }),
    staticDir: null,
    log: () => {},
    ...options,
  })
  const server = await new Promise<Server>((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance))
  })
  servers.push(server)
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

afterEach(() => {
  while (servers.length > 0) servers.pop()?.close()
})

describe('trust proxy resolution (F-02)', () => {
  it('uses an explicit numeric hop count and never Express blanket true', () => {
    expect(resolveTrustProxyHops({ TRUST_PROXY_HOPS: '2' })).toBe(2)
    expect(resolveTrustProxyHops({ TRUST_PROXY_HOPS: '0' })).toBe(0)
    // Legacy flag maps to exactly one hop.
    expect(resolveTrustProxyHops({ TRUST_PROXY: '1' })).toBe(1)
    // Default trusts nothing so a directly exposed process is not spoofable.
    expect(resolveTrustProxyHops({})).toBe(0)
    // Invalid / out-of-range values must not silently become "trust anything".
    expect(resolveTrustProxyHops({ TRUST_PROXY_HOPS: 'true' })).toBe(0)
    expect(resolveTrustProxyHops({ TRUST_PROXY_HOPS: '99' })).toBe(0)
  })

  it('recognises loopback hostnames', () => {
    expect(isLocalHostname('localhost')).toBe(true)
    expect(isLocalHostname('api.localhost')).toBe(true)
    expect(isLocalHostname('127.0.0.1')).toBe(true)
    expect(isLocalHostname('::1')).toBe(true)
    expect(isLocalHostname('airguard.example.com')).toBe(false)
  })
})

describe('HTTPS enforcement and HSTS (F-02)', () => {
  it('redirects HTTP to the configured public HTTPS origin (308)', async () => {
    const url = await startApp({
      publicOrigin: 'https://airguard.example.com',
      transport: { isProduction: true, enforceHttps: true, trustProxyHops: 0 },
    })
    const res = await request(url, '/api/alerts/admin/stats', {
      host: 'airguard.example.com',
    })
    expect(res.status).toBe(308)
    expect(res.headers.location).toBe(
      'https://airguard.example.com/api/alerts/admin/stats',
    )
  })

  it('does not use a forged Host header as the redirect origin', async () => {
    const url = await startApp({
      publicOrigin: 'https://airguard.example.com',
      transport: { isProduction: true, enforceHttps: true, trustProxyHops: 0 },
    })
    const res = await request(url, '/api/alerts/admin/stats', {
      host: 'evil.example.net',
    })
    expect(res.status).toBe(308)
    expect(res.headers.location).toBe(
      'https://airguard.example.com/api/alerts/admin/stats',
    )
  })

  it('keeps the health probe reachable over HTTP', async () => {
    const url = await startApp({
      publicOrigin: 'https://airguard.example.com',
      transport: { isProduction: true, enforceHttps: true, trustProxyHops: 0 },
    })
    const res = await request(url, '/api/health', { host: 'airguard.example.com' })
    expect(res.status).toBe(200)
  })

  it('keeps loopback requests safe during production verification', async () => {
    const url = await startApp({
      publicOrigin: 'https://airguard.example.com',
      transport: { isProduction: true, enforceHttps: true, trustProxyHops: 0 },
    })
    const res = await request(url, '/api/health', { host: 'localhost' })
    expect(res.status).toBe(200)
  })

  it('does not redirect in development', async () => {
    const url = await startApp({
      transport: { isProduction: false, enforceHttps: false, trustProxyHops: 0 },
    })
    const res = await request(url, '/api/health', { host: 'airguard.example.com' })
    expect(res.status).toBe(200)
  })

  it('emits HSTS only when the proxy reports HTTPS and the hop is trusted', async () => {
    const trusted = await startApp({
      publicOrigin: 'https://airguard.example.com',
      transport: { isProduction: true, enforceHttps: true, trustProxyHops: 1 },
    })
    const secure = await request(trusted, '/api/health', {
      host: 'airguard.example.com',
      'x-forwarded-proto': 'https',
    })
    expect(secure.status).toBe(200)
    expect(secure.headers['strict-transport-security']).toBe(HSTS_VALUE)

    const untrusted = await startApp({
      publicOrigin: 'https://airguard.example.com',
      transport: { isProduction: true, enforceHttps: true, trustProxyHops: 0 },
    })
    const spoofed = await request(untrusted, '/api/health', {
      host: 'airguard.example.com',
      'x-forwarded-proto': 'https',
    })
    expect(spoofed.status).toBe(200)
    expect(spoofed.headers['strict-transport-security']).toBeUndefined()
  })

  it('never emits HSTS over plain HTTP or outside production', async () => {
    const production = await startApp({
      publicOrigin: 'https://airguard.example.com',
      transport: { isProduction: true, enforceHttps: true, trustProxyHops: 0 },
    })
    const plain = await request(production, '/api/health', { host: 'airguard.example.com' })
    expect(plain.headers['strict-transport-security']).toBeUndefined()

    const development = await startApp({
      transport: { isProduction: false, enforceHttps: false, trustProxyHops: 1 },
    })
    const devSecure = await request(development, '/api/health', {
      host: 'airguard.example.com',
      'x-forwarded-proto': 'https',
    })
    expect(devSecure.headers['strict-transport-security']).toBeUndefined()
  })
})
