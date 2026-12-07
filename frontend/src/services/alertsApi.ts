/**
 * Browser client for the AirGuard email-alert subscription API
 * (`/api/alerts/*`). Thin, typed fetch wrapper — the server owns all
 * validation, token security and email logic.
 */

export interface AlertPreferences {
  severityLevels: Array<'warning' | 'critical'>
  recoveryEnabled: boolean
}

export interface SubscriptionProfile {
  id: string
  fullName: string
  email: string
  emailVerified: boolean
  coverageType: 'division' | 'all'
  selectedDivision: string | null
  preferences: AlertPreferences
  isActive: boolean
}

export interface ApiError {
  code: string
  message: string
  status: number
}

export class AlertsApiError extends Error implements ApiError {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status: number) {
    super(message)
    this.name = 'AlertsApiError'
    this.code = code
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has('content-type')) headers.set('Content-Type', 'application/json')
  let res: Response
  try {
    res = await fetch(path, { ...init, headers, credentials: 'same-origin' })
  } catch {
    throw new AlertsApiError('network', 'Could not reach the alert service. Check your connection.', 0)
  }
  const text = await res.text()
  let json: unknown = {}
  try {
    json = text ? JSON.parse(text) : {}
  } catch {
    json = {}
  }
  const body = json as { error?: { code?: string; message?: string }; ok?: boolean; message?: string }
  if (!res.ok) {
    const error = body.error ?? {}
    throw new AlertsApiError(
      error.code ?? 'request-failed',
      error.message ?? `Request failed (${res.status}).`,
      res.status,
    )
  }
  return body as T
}

export interface SubscribeInput {
  fullName: string
  email: string
  coverageType: 'division' | 'all'
  selectedDivision?: string
  severityLevels: Array<'warning' | 'critical'>
  recoveryEnabled: boolean
  consent: boolean
}

export function subscribe(input: SubscribeInput): Promise<{ ok: true; message: string }> {
  return request('/api/alerts/subscribe', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export function resendVerification(email: string): Promise<{ ok: true; message: string }> {
  return request('/api/alerts/resend-verification', {
    method: 'POST',
    body: JSON.stringify({ email }),
  })
}

/**
 * F-10: validation does not consume the one-time token. This keeps email
 * link prefetchers/scanners from activating the subscription prematurely.
 */
export function validateVerifyEmail(token: string): Promise<{ ok: true; valid: true }> {
  return request(`/api/alerts/verify?token=${encodeURIComponent(token)}`)
}

/** Explicit confirmation: consumes the token and activates the subscription. */
export function confirmVerifyEmail(token: string): Promise<{
  ok: true
  message?: string
  manageUrl?: string
  manageToken?: string
  profile?: SubscriptionProfile
}> {
  return request('/api/alerts/verify', {
    method: 'POST',
    body: JSON.stringify({ token }),
  })
}

export function fetchManage(token: string): Promise<{ ok: true; profile: SubscriptionProfile | null }> {
  return request(`/api/alerts/manage?token=${encodeURIComponent(token)}`)
}

export function updateSubscription(
  token: string,
  patch: {
    coverageType?: 'division' | 'all'
    selectedDivision?: string | null
    severityLevels?: Array<'warning' | 'critical'>
    recoveryEnabled?: boolean
  },
): Promise<{ ok: true; profile: SubscriptionProfile | null }> {
  return request('/api/alerts/manage', {
    method: 'PATCH',
    body: JSON.stringify({ token, ...patch }),
  })
}

export function unsubscribe(token: string): Promise<{ ok: true; message: string }> {
  return request('/api/alerts/unsubscribe', {
    method: 'POST',
    body: JSON.stringify({ token }),
  })
}

export interface AdminStats {
  scheduler: {
    running: boolean
    disabled: boolean
    intervalMs: number
    lastAttemptAt: number | null
    inFlight: boolean
    nextRunAt: number | null
    providerConfigured: boolean
    lastRun: { started_at: number; finished_at: number | null; status: string; events_detected: number; note: string | null } | null
  }
  subscribers: {
    total: number
    verified: number
    active: number
    unverified: number
    unsubscribed: number
    divisionCoverage: number
    divisionVerified: number
    allPunjabCoverage: number
    allPunjabVerified: number
    divisionCounts: { id: string; name: string; verifiedActive: number; unverifiedActive: number; active: number }[]
  }
  alertRules: {
    warningAqi: number
    criticalAqi: number
    hysteresisAqi: number
    confirmReadings: number
  }
  eventSummary: {
    total: number
    active: number
    threshold: number
    escalation: number
    recovery: number
  }
  events: Array<{
    id: string
    division_id: string
    event_type: string
    severity: string
    aqi_value: number
    aqi_standard: string
    primary_pollutant: string
    data_source: string
    observed_at: number
    detected_at: number
    status: string
  }>
  digests: Array<{ id: string; subscriber_id: string; status: string; created_at: number; sent_at: number | null; included_event_ids: string }>
  emails: {
    paused: boolean
    queued: number
    retryScheduled: number
    sending: number
    accepted: number
    delivered: number
    bounced: number
    rejected: number
    failed: number
    canceled: number
    testPending: number
    pendingByType: Array<{ type: string; status: string; n: number }>
    recent: Array<{
      id: string
      notification_type: string
      status: string
      provider_message_id: string | null
      attempts: number
      next_attempt_at: number | null
      attempted_at: number | null
      accepted_at: number | null
      delivered_at: number | null
      error_message: string | null
      duplicate_risk: number
      email: string
      subscriber_active: number
      subscriber_verified: number
    }>
  }
  delivery: {
    diagnostics: {
      providerSent: number
      accepted: number
      delivered: number
      bounced: number
      rejected: number
      failed: number
      queued: number
      retryScheduled: number
      gmailInbox: number
      gmailSpam: number
      gmailNotFound: number
      gmailUnavailable: number
      pendingVerification: number
      testsTotal: number
      providerEvents: number
      providerEventsLastAt: number | null
    }
    recentTests: DeliveryTest[]
    providerConfigured: boolean
    gmail: GmailStatus
    webhook: {
      secretConfigured: boolean
      callbackUrl: string
      publicHttps: boolean
    }
  }
}

export interface DeliveryTest {
  id: string
  identifier: string
  recipient: string
  subject: string
  provider_message_id: string | null
  status:
    | 'not_sent'
    | 'api_failed'
    | 'accepted'
    | 'delivered'
    | 'gmail_inbox'
    | 'gmail_spam'
    | 'gmail_not_found'
    | 'gmail_pending'
    | 'gmail_unavailable'
  created_at: number
  accepted_at: number | null
  gmail_checked_at: number | null
  gmail_found_at: number | null
  gmail_location: 'inbox' | 'spam' | null
  error_message: string | null
}

export interface GmailStatus {
  configured: boolean
  connected: boolean
  email: string | null
  scope: string | null
  connectedAt: number | null
  lastVerifiedAt: number | null
  error: string | null
}

export interface ProviderHealth {
  provider: string
  configured: boolean
  reachable: boolean
  apiKeyValid: boolean | null
  senderVerified: boolean | null
  accountEmail: string | null
  plan: string | null
  checkedAt: number
  error: string | null
}

export interface AssistantHealth {
  configured: boolean
  model: string | null
  probe: {
    configured: boolean
    reachable: boolean
    model: string
    modelAvailable: boolean | null
    latencyMs: number | null
    error: string | null
    checkedAt: number
  } | null
}

export interface AdminHealth {
  provider: ProviderHealth | null
  gmail: GmailStatus
  assistant: AssistantHealth
}

/**
 * Admin authentication (F-04).
 *
 * The operator's ADMIN_TOKEN is exchanged for an HttpOnly, SameSite=Strict
 * session cookie. The token itself is never persisted by the browser. Only the
 * CSRF token below lives in page memory; a reload calls `checkAdminSession()`
 * to recover it from the existing cookie.
 */
let csrfToken: string | null = null

function adminHeaders(): HeadersInit {
  return csrfToken ? { 'x-airguard-csrf': csrfToken } : {}
}

export async function loginAdmin(token: string): Promise<void> {
  const res = await request<{ ok: true; csrfToken: string }>('/api/alerts/admin/session', {
    method: 'POST',
    body: JSON.stringify({ token }),
  })
  csrfToken = res.csrfToken
}

/** Restores the in-memory CSRF token after a page reload. */
export async function checkAdminSession(): Promise<boolean> {
  const res = await request<{ ok: true; authenticated: boolean; csrfToken?: string }>(
    '/api/alerts/admin/session',
  )
  csrfToken = res.authenticated ? res.csrfToken ?? null : null
  return res.authenticated
}

export async function logoutAdmin(): Promise<void> {
  try {
    await request('/api/alerts/admin/session', {
      method: 'DELETE',
      headers: adminHeaders(),
    })
  } finally {
    csrfToken = null
  }
}

export function fetchAdminStats(): Promise<{ ok: true; stats: AdminStats }> {
  return request('/api/alerts/admin/stats', {
    headers: adminHeaders(),
  })
}

export function fetchAdminHealth(): Promise<{ ok: true; health: AdminHealth }> {
  return request('/api/alerts/admin/health', {
    headers: adminHeaders(),
  })
}

export function sendTestEmail(
  recipient: string,
): Promise<{ ok: boolean; reused: boolean; providerConfigured: boolean; test: DeliveryTest }> {
  return request('/api/alerts/admin/test-email', {
    method: 'POST',
    headers: adminHeaders(),
    body: JSON.stringify({ recipient, confirmation: 'SEND_ONE_APPROVED_TEST' }),
  })
}

export function verifyTestEmail(id: string): Promise<{ ok: true; test: DeliveryTest }> {
  return request(`/api/alerts/admin/test-email/${encodeURIComponent(id)}`, {
    headers: adminHeaders(),
  })
}

export function fetchGmailConnectUrl(): Promise<{ ok: true; url: string }> {
  return request('/api/alerts/admin/gmail/connect', {
    headers: adminHeaders(),
  })
}

export function disconnectGmail(): Promise<{ ok: true; revoked: boolean }> {
  return request('/api/alerts/admin/gmail/disconnect', {
    method: 'POST',
    headers: adminHeaders(),
  })
}
