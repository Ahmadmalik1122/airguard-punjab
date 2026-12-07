import type { Request } from 'express'

/**
 * Transport security (F-02).
 *
 * The Node process may run behind a TLS-terminating reverse proxy (Railway).
 * Two controls are required:
 *
 * 1. Trust exactly the known number of proxy hops. `app.set('trust proxy', true)`
 *    trusts any client-supplied `X-Forwarded-*` header, which lets a directly
 *    reachable client spoof its IP (breaking rate limits) or claim HTTPS.
 * 2. Redirect plain HTTP to HTTPS and emit HSTS once the request is known to
 *    be secure. Health checks are exempt so a platform probe over the private
 *    network keeps working.
 *
 * Localhost and non-production requests are never redirected, so `npm run dev`
 * and local verification over HTTP continue to work.
 */

/** 180 days. Increase only after the domain/subdomain set is confirmed. */
export const HSTS_VALUE = 'max-age=15552000; includeSubDomains'

/**
 * Resolve the proxy hop count.
 *
 * - `TRUST_PROXY_HOPS` is the preferred, explicit setting (0–10).
 * - `TRUST_PROXY=1` is accepted for backward compatibility and means exactly
 *   one hop — never Express's blanket `true`.
 * - Default is 0 (trust nothing) so a directly exposed process cannot be
 *   influenced by `X-Forwarded-*` headers. Production preflight requires an
 *   explicit setting.
 */
export function resolveTrustProxyHops(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.TRUST_PROXY_HOPS?.trim()
  if (raw) {
    const parsed = Number.parseInt(raw, 10)
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 10) return parsed
  }
  if (env.TRUST_PROXY === '1' || env.TRUST_PROXY?.toLowerCase() === 'true') return 1
  return 0
}

export function isProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production'
}

/**
 * HTTPS redirects are on by default in production. `ENFORCE_HTTPS=0` exists
 * only for an edge that already redirects and cannot forward the original
 * protocol; it is a documented opt-out, not a development default.
 */
export function shouldEnforceHttps(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!isProduction(env)) return false
  return env.ENFORCE_HTTPS !== '0'
}

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/** Loopback names must never be redirected (local verification, dev). */
export function isLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  return LOCAL_HOSTNAMES.has(host) || host.endsWith('.localhost')
}

/**
 * Redirect target origin. Prefer the configured public origin so a forged
 * `Host` header cannot turn the redirect into an open redirect. If no public
 * origin is available, fall back to a strictly validated host header.
 */
export function resolveRedirectOrigin(
  req: Request,
  publicOrigin: string | null,
): string | null {
  if (publicOrigin) {
    try {
      const parsed = new URL(publicOrigin)
      if (parsed.protocol === 'https:') return parsed.origin
    } catch {
      // Fall through to the validated Host header.
    }
  }
  const host = req.get('host')?.trim() ?? ''
  if (!/^[A-Za-z0-9.\-:[\]]+$/.test(host)) return null
  return `https://${host}`
}

/** Health probes must keep working over the platform's private network. */
export function isHttpsExemptPath(pathname: string): boolean {
  return pathname === '/api/health'
}
