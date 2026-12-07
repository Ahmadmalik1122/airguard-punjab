import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import type { AlertsConfig } from './config'
import type { AlertsDatabase } from './db'

/**
 * Optional Gmail inbox verification via the official Google OAuth 2.0 + Gmail
 * API (read-only).
 *
 * Security properties:
 * - Only `gmail.readonly` is requested. No send, delete or modify scope.
 * - No Gmail password or 2FA code is ever requested or stored.
 * - Refresh/access tokens are encrypted at rest (AES-256-GCM) and never leave
 *   the server. The admin API exposes connection *status*, never tokens.
 * - Search uses a unique test identifier and requests metadata only
 *   (Subject/From/To/Date); unrelated message bodies are never downloaded.
 * - Disconnecting revokes the grant at Google and deletes the stored tokens.
 *
 * This module never fabricates a result: every search either finds the unique
 * identifier in a real mailbox (inbox/spam) or reports "not found".
 */

const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
const API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me'

export interface GmailStatus {
  configured: boolean
  connected: boolean
  email: string | null
  scope: string | null
  connectedAt: number | null
  lastVerifiedAt: number | null
  error: string | null
}

export interface GmailSearchResult {
  found: boolean
  location: 'inbox' | 'spam' | null
  messageId: string | null
  subject: string | null
  from: string | null
  receivedAt: number | null
}

export interface GmailClient {
  status(): GmailStatus
  oauthUrl(): string | null
  completeOAuth(input: { code: string; state: string }): Promise<{ ok: true; email: string | null }>
  disconnect(): Promise<{ revoked: boolean }>
  search(identifier: string, options?: { sinceMs?: number; signal?: AbortSignal }): Promise<GmailSearchResult>
}

interface StoredCredentialRow {
  id: number
  email: string | null
  refresh_token_enc: string
  access_token_enc: string | null
  access_expires_at: number | null
  scope: string | null
  connected_at: number
  last_verified_at: number | null
}

interface TokenResponse {
  access_token?: string
  expires_in?: number
  refresh_token?: string
  scope?: string
  token_type?: string
  error?: string
  error_description?: string
}

interface GmailMessageList {
  messages?: { id?: string; threadId?: string }[]
}

interface GmailMessage {
  id?: string
  internalDate?: string
  labelIds?: string[]
  payload?: { headers?: { name?: string; value?: string }[] }
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * F-11: there is no deterministic fallback. Gmail OAuth tokens are only ever
 * encrypted with a dedicated GMAIL_TOKEN_ENCRYPTION_KEY. When it is absent the
 * client refuses to persist tokens instead of silently deriving a key from
 * other secrets (which made rotation unsafe and could yield a public-constant
 * key). Decryption with no key returns null, so status checks stay safe.
 */
function deriveKey(config: AlertsConfig): Buffer | null {
  const material = config.gmail.encryptionKey?.trim()
  if (!material) return null
  return createHash('sha256').update(material).digest()
}

function encrypt(plain: string, key: Buffer | null): string {
  if (!key) {
    throw new Error(
      'GMAIL_TOKEN_ENCRYPTION_KEY is required before Gmail verification can store OAuth tokens.',
    )
  }
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1:${Buffer.concat([iv, ciphertext, tag]).toString('base64')}`
}

function decrypt(encoded: string, key: Buffer | null): string | null {
  try {
    if (!key) return null
    if (!encoded.startsWith('v1:')) return null
    const raw = Buffer.from(encoded.slice(3), 'base64')
    const iv = raw.subarray(0, 12)
    const tag = raw.subarray(raw.length - 16)
    const ciphertext = raw.subarray(12, raw.length - 16)
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

export function createGmailClient(options: {
  db: AlertsDatabase
  config: AlertsConfig
  now?: () => number
  fetchImpl?: typeof fetch
  log?: (message: string) => void
}): GmailClient {
  const db = options.db
  const config = options.config
  const now = options.now ?? Date.now
  const doFetch = options.fetchImpl ?? fetch
  const log = options.log ?? ((message: string) => console.error(message))
  const key = deriveKey(config)

  function getRow(): StoredCredentialRow | undefined {
    return db.get<StoredCredentialRow>(`SELECT * FROM gmail_credentials WHERE id=1`)
  }

  function saveTokens(input: {
    refreshToken: string
    accessToken: string | null
    expiresAt: number | null
    scope: string | null
    email: string | null
  }): void {
    db.run(
      `INSERT INTO gmail_credentials
         (id, email, refresh_token_enc, access_token_enc, access_expires_at, scope, connected_at, last_verified_at)
       VALUES (1,?,?,?,?,?,?,NULL)
       ON CONFLICT(id) DO UPDATE SET
         email=excluded.email,
         refresh_token_enc=excluded.refresh_token_enc,
         access_token_enc=excluded.access_token_enc,
         access_expires_at=excluded.access_expires_at,
         scope=excluded.scope,
         connected_at=excluded.connected_at`,
      input.email,
      encrypt(input.refreshToken, key),
      input.accessToken ? encrypt(input.accessToken, key) : null,
      input.expiresAt,
      input.scope,
      now(),
    )
  }

  function updateAccessToken(accessToken: string, expiresAt: number): void {
    db.run(
      `UPDATE gmail_credentials SET access_token_enc=?, access_expires_at=? WHERE id=1`,
      encrypt(accessToken, key),
      expiresAt,
    )
  }

  /** Signs an OAuth `state` value so the callback can reject CSRF attempts. */
  function createState(): string | null {
    const secret = config.unsubscribeSecret || config.verificationSecret || config.adminToken
    if (!secret) return null
    const payload = base64url(JSON.stringify({ n: base64url(randomBytes(16)), exp: now() + 15 * 60_000 }))
    const signature = base64url(createHmac('sha256', secret).update(payload).digest())
    return `${payload}.${signature}`
  }

  function verifyState(state: string): boolean {
    const secret = config.unsubscribeSecret || config.verificationSecret || config.adminToken
    if (!secret) return false
    const [payload, signature] = state.split('.')
    if (!payload || !signature) return false
    const expected = base64url(createHmac('sha256', secret).update(payload).digest())
    if (!safeEqual(signature, expected)) return false
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64').toString('utf8')) as { exp?: number }
      return typeof parsed.exp === 'number' && parsed.exp > now()
    } catch {
      return false
    }
  }

  async function exchange(params: Record<string, string>): Promise<TokenResponse> {
    const res = await doFetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(params).toString(),
    })
    const text = await res.text()
    let body: TokenResponse = {}
    try {
      body = JSON.parse(text) as TokenResponse
    } catch {
      body = { error: 'invalid_response' }
    }
    if (!res.ok || body.error) {
      throw new Error(
        `Google token endpoint rejected the request (${body.error ?? res.status}). ${body.error_description ?? ''}`.trim(),
      )
    }
    return body
  }

  /** Returns a valid access token, refreshing it when needed. */
  async function accessToken(): Promise<string | null> {
    const row = getRow()
    if (!row) return null

    if (row.access_token_enc && row.access_expires_at && row.access_expires_at > now() + 60_000) {
      const token = decrypt(row.access_token_enc, key)
      if (token) return token
    }

    const refreshToken = decrypt(row.refresh_token_enc, key)
    if (!refreshToken) return null

    try {
      const token = await exchange({
        client_id: config.gmail.clientId,
        client_secret: config.gmail.clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      })
      if (!token.access_token) return null
      updateAccessToken(token.access_token, now() + (token.expires_in ?? 3600) * 1000)
      return token.access_token
    } catch (error) {
      log(`[alerts] gmail token refresh failed: ${error instanceof Error ? error.message : 'unknown'}`)
      return null
    }
  }

  async function authorizedFetch(path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Response> {
    const token = await accessToken()
    if (!token) throw new Error('Gmail is not connected (no usable OAuth token).')
    const response = await doFetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        authorization: `Bearer ${token}`,
        accept: 'application/json',
      },
      signal: init.signal ?? signal,
    })
    if (response.status === 401) {
      // Force one refresh on the next call.
      db.run(`UPDATE gmail_credentials SET access_expires_at=0 WHERE id=1`)
      throw new Error('Gmail rejected the access token (expired or revoked).')
    }
    return response
  }

  return {
    status() {
      const row = getRow()
      // `connected` must mean "a usable token is present", not merely "a row
      // exists". Tokens encrypted under a different (or now missing) key cannot
      // be decrypted, so the UI/admin would otherwise report a dead connection
      // and Gmail verification would fail on every search.
      const usableToken = row ? decrypt(row.refresh_token_enc, key) !== null : false
      const connected = config.gmail.enabled && usableToken
      return {
        configured: config.gmail.enabled,
        connected,
        email: row?.email ?? null,
        scope: row?.scope ?? null,
        connectedAt: row?.connected_at ?? null,
        lastVerifiedAt: row?.last_verified_at ?? null,
        error: !config.gmail.enabled
          ? 'GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET are not configured.'
          : row && !usableToken
            ? 'The stored Gmail credential cannot be decrypted. Set GMAIL_TOKEN_ENCRYPTION_KEY and reconnect Gmail.'
            : null,
      }
    },

    oauthUrl() {
      if (!config.gmail.enabled) return null
      const state = createState()
      if (!state) return null
      const params = new URLSearchParams({
        client_id: config.gmail.clientId,
        redirect_uri: config.gmail.redirectUri,
        response_type: 'code',
        scope: GMAIL_SCOPE,
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: 'true',
        state,
      })
      return `${AUTH_URL}?${params.toString()}`
    },

    async completeOAuth(input) {
      if (!config.gmail.enabled) throw new Error('Gmail verification is not configured.')
      if (!verifyState(input.state)) throw new Error('The OAuth state is invalid or expired. Start again.')
      const tokens = await exchange({
        client_id: config.gmail.clientId,
        client_secret: config.gmail.clientSecret,
        code: input.code,
        grant_type: 'authorization_code',
        redirect_uri: config.gmail.redirectUri,
      })
      if (!tokens.refresh_token) {
        throw new Error(
          'Google did not return a refresh token. Remove AirGuard from your Google account permissions and connect again.',
        )
      }

      // Identify the connected mailbox without reading any message content.
      let email: string | null = null
      try {
        const res = await doFetch(`${API_BASE}/profile`, {
          headers: { authorization: `Bearer ${tokens.access_token ?? ''}`, accept: 'application/json' },
        })
        if (res.ok) {
          const profile = (await res.json()) as { emailAddress?: string }
          email = typeof profile.emailAddress === 'string' ? profile.emailAddress : null
        }
      } catch {
        email = null
      }

      saveTokens({
        refreshToken: tokens.refresh_token,
        accessToken: tokens.access_token ?? null,
        expiresAt: tokens.access_token ? now() + (tokens.expires_in ?? 3600) * 1000 : null,
        scope: tokens.scope ?? GMAIL_SCOPE,
        email,
      })
      log('[alerts] gmail verification account connected')
      return { ok: true as const, email }
    },

    async disconnect() {
      const row = getRow()
      if (!row) return { revoked: false }
      const refreshToken = decrypt(row.refresh_token_enc, key)
      let revoked = false
      if (refreshToken) {
        try {
          const res = await doFetch(REVOKE_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ token: refreshToken }).toString(),
          })
          revoked = res.ok
        } catch {
          revoked = false
        }
      }
      db.run(`DELETE FROM gmail_credentials WHERE id=1`)
      log('[alerts] gmail verification account disconnected')
      return { revoked }
    },

    async search(identifier, searchOptions) {
      const q = `"${identifier.replace(/"/g, '')}"`
      const listRes = await authorizedFetch(
        `/messages?q=${encodeURIComponent(q)}&maxResults=10&includeSpamTrash=true`,
        {},
        searchOptions?.signal,
      )
      if (!listRes.ok) {
        throw new Error(`Gmail search failed (${listRes.status}).`)
      }
      const list = (await listRes.json()) as GmailMessageList
      const messages = (list.messages ?? []).filter((m): m is { id: string } => typeof m.id === 'string')

      const since = searchOptions?.sinceMs ?? 0
      for (const message of messages) {
        const metaRes = await authorizedFetch(
          `/messages/${encodeURIComponent(message.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Date`,
          {},
          searchOptions?.signal,
        )
        if (!metaRes.ok) continue
        const meta = (await metaRes.json()) as GmailMessage
        const headers = new Map(
          (meta.payload?.headers ?? []).map((h) => [String(h.name ?? '').toLowerCase(), String(h.value ?? '')]),
        )
        const subject = headers.get('subject') ?? ''
        const receivedAt = Number.parseInt(meta.internalDate ?? '', 10)
        if (!subject.includes(identifier)) continue
        if (Number.isFinite(receivedAt) && since > 0 && receivedAt < since - 5 * 60_000) continue
        const spam = (meta.labelIds ?? []).includes('SPAM')
        db.run(`UPDATE gmail_credentials SET last_verified_at=? WHERE id=1`, now())
        return {
          found: true,
          location: spam ? 'spam' : 'inbox',
          messageId: message.id,
          subject,
          from: headers.get('from') ?? null,
          receivedAt: Number.isFinite(receivedAt) ? receivedAt : null,
        }
      }

      return {
        found: false,
        location: null,
        messageId: null,
        subject: null,
        from: null,
        receivedAt: null,
      }
    },
  }
}
