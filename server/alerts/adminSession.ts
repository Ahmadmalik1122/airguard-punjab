import { randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * In-memory admin sessions (F-04).
 *
 * The long-lived ADMIN_TOKEN is exchanged once, over HTTPS, for a short-lived
 * server-side session. The browser receives:
 * - an `HttpOnly`, `SameSite=Strict`, path-scoped session cookie (never readable
 *   by JavaScript), and
 * - a CSRF token in the JSON response, held only in page memory.
 *
 * State is intentionally in memory: a process restart invalidates every
 * session (operators re-enter the token), and nothing sensitive is persisted.
 * Bearer authentication remains supported for automation/backward compatibility.
 */

export const ADMIN_SESSION_COOKIE = 'airguard_admin_session'
export const ADMIN_CSRF_HEADER = 'x-airguard-csrf'
export const ADMIN_SESSION_PATH = '/api/alerts/admin'

export interface AdminSession {
  id: string
  csrfToken: string
  createdAt: number
  lastSeenAt: number
  expiresAt: number
}

export interface AdminSessionStoreOptions {
  /** Absolute lifetime from login. */
  ttlMs: number
  /** Maximum time between authenticated requests. */
  idleMs: number
  now?: () => number
}

export interface AdminSessionStore {
  create(): AdminSession
  /** Validates expiry/idle, refreshes `lastSeenAt`, and returns the session. */
  get(id: string | undefined): AdminSession | null
  /** Read without refreshing (used by the status endpoint only). */
  peek(id: string | undefined): AdminSession | null
  destroy(id: string | undefined): boolean
  size(): number
}

function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('hex')
}

export function safeEqualStrings(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

export function createAdminSessionStore(
  options: AdminSessionStoreOptions,
): AdminSessionStore {
  const now = options.now ?? Date.now
  const sessions = new Map<string, AdminSession>()

  const expired = (session: AdminSession, at: number): boolean =>
    at >= session.expiresAt || at - session.lastSeenAt >= options.idleMs

  function sweep(at: number): void {
    for (const [id, session] of sessions) {
      if (expired(session, at)) sessions.delete(id)
    }
  }

  return {
    create() {
      const at = now()
      sweep(at)
      const session: AdminSession = {
        id: randomToken(),
        csrfToken: randomToken(),
        createdAt: at,
        lastSeenAt: at,
        expiresAt: at + options.ttlMs,
      }
      sessions.set(session.id, session)
      return session
    },

    get(id) {
      if (!id) return null
      const session = sessions.get(id)
      if (!session) return null
      const at = now()
      if (expired(session, at)) {
        sessions.delete(id)
        return null
      }
      session.lastSeenAt = at
      return session
    },

    peek(id) {
      if (!id) return null
      const session = sessions.get(id)
      if (!session) return null
      if (expired(session, now())) {
        sessions.delete(id)
        return null
      }
      return session
    },

    destroy(id) {
      if (!id) return false
      return sessions.delete(id)
    },

    size() {
      return sessions.size
    },
  }
}

/** Minimal cookie parser: name=value pairs separated by `;`. */
export function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {}
  const out: Record<string, string> = {}
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const name = part.slice(0, index).trim()
    if (!name) continue
    const value = part.slice(index + 1).trim()
    try {
      out[name] = decodeURIComponent(value)
    } catch {
      out[name] = value
    }
  }
  return out
}

export function sessionCookie(
  id: string,
  options: { maxAgeSeconds: number; secure: boolean },
): string {
  const parts = [
    `${ADMIN_SESSION_COOKIE}=${id}`,
    `Path=${ADMIN_SESSION_PATH}`,
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`,
  ]
  if (options.secure) parts.push('Secure')
  return parts.join('; ')
}

export function clearSessionCookie(options: { secure: boolean }): string {
  return sessionCookie('', { maxAgeSeconds: 0, secure: options.secure })
}
