import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Secure tokens for verification / unsubscribe / manage links.
 *
 * - Tokens are 32 cryptographically random bytes, URL-safe.
 * - Only an HMAC-SHA-256 hash is persisted; a leaked database cannot be used
 *   to build valid links because the HMAC secret stays in the environment.
 * - `safeEqualHash` is a constant-time comparison for lookup-by-hash flows.
 */

export type TokenPurpose = 'verify' | 'unsubscribe' | 'manage'

export interface IssuedToken {
  /** URL-safe raw token — goes into links, never into the database. */
  token: string
  /** HMAC hash — this is what the database stores. */
  tokenHash: string
  expiresAt: number
}

export function hashToken(token: string, secret: string, purpose: TokenPurpose): string {
  return createHmac('sha256', `${purpose}:${secret}`).update(token).digest('hex')
}

export function issueToken(options: {
  secret: string
  purpose: TokenPurpose
  ttlMs: number
  now?: () => number
}): IssuedToken {
  const now = options.now ?? Date.now
  const token = randomBytes(32).toString('base64url')
  return {
    token,
    tokenHash: hashToken(token, options.secret, options.purpose),
    expiresAt: now() + options.ttlMs,
  }
}

export function safeEqualHex(a: string, b: string): boolean {
  const bytesA = Buffer.from(a, 'utf8')
  const bytesB = Buffer.from(b, 'utf8')
  if (bytesA.length !== bytesB.length) return false
  return timingSafeEqual(bytesA, bytesB)
}
