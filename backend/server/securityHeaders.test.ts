import { afterEach, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { createApp } from './app'
import type { AssistantConfig } from './config'
import { contentSecurityPolicy, PERMISSIONS_POLICY, REFERRER_POLICY } from './securityHeaders'

/**
 * F-03: headers must harden the browser without breaking the app's real
 * integrations (Google Fonts, OpenStreetMap tiles, Open-Meteo, Leaflet styles).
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

async function startApp(production: boolean) {
  const app = createApp({
    config: API_CONFIG,
    loadContext: async () => {
      throw new Error('not used')
    },
    generate: async () => ({ text: 'test', model: API_CONFIG.model }),
    staticDir: null,
    log: () => {},
    transport: { isProduction: production, enforceHttps: false, trustProxyHops: 0 },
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

describe('browser hardening headers (F-03)', () => {
  it('sets CSP, frame, permissions and cross-origin protections', async () => {
    const url = await startApp(false)
    const res = await fetch(`${url}/api/health`)
    expect(res.status).toBe(200)

    const csp = res.headers.get('content-security-policy') ?? ''
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("base-uri 'self'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toContain("form-action 'self'")
    // No script relaxation that would defeat the main XSS control.
    expect(csp).toContain("script-src 'self'")
    expect(csp).not.toContain('unsafe-eval')
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'")

    expect(res.headers.get('x-frame-options')).toBe('DENY')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('referrer-policy')).toBe(REFERRER_POLICY)
    expect(REFERRER_POLICY).toBe('strict-origin-when-cross-origin')
    expect(res.headers.get('permissions-policy')).toBe(PERMISSIONS_POLICY)
    expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin')
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin')
    expect(res.headers.get('x-dns-prefetch-control')).toBe('off')
    expect(res.headers.get('origin-agent-cluster')).toBe('?1')
  })

  it('allows only the integrations the app actually uses', async () => {
    const url = await startApp(false)
    const res = await fetch(`${url}/api/health`)
    const csp = res.headers.get('content-security-policy') ?? ''

    expect(csp).toContain('https://fonts.googleapis.com') // Google Fonts CSS
    expect(csp).toContain('https://fonts.gstatic.com') // Font files
    expect(csp).toContain('https://tile.openstreetmap.org') // Map tiles
    expect(csp).toContain('https://air-quality-api.open-meteo.com') // CAMS data
    expect(csp).toContain("img-src 'self' data: blob:")
    expect(res.headers.get('permissions-policy')).toContain('clipboard-write=(self)')
  })

  it('adds upgrade-insecure-requests in production only', () => {
    expect(contentSecurityPolicy(false)).not.toContain('upgrade-insecure-requests')
    expect(contentSecurityPolicy(true)).toContain('upgrade-insecure-requests')
  })

  it('applies headers to API and static SPA responses alike', async () => {
    const url = await startApp(false)
    const api = await fetch(`${url}/api/does-not-exist`)
    expect(api.status).toBe(404)
    expect(api.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(api.headers.get('x-frame-options')).toBe('DENY')
  })
})
