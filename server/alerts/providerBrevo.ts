/**
 * Email provider adapter for Brevo (transactional email API).
 *
 * Brevo free tier = 300 emails/day; sends require a verified sender
 * (EMAIL_FROM_ADDRESS). Implemented per Brevo docs:
 *   POST https://api.brevo.com/v3/smtp/email  (header `api-key`)
 *
 * The adapter is dependency-injectable (fetch + clock) so tests never hit
 * the network. Failures map to a typed EmailProviderError; retries use
 * exponential backoff but only for transient errors (429/5xx/network).
 */

export interface EmailPayload {
  to: { email: string; name: string }
  subject: string
  html: string
  text: string
  /** Stable queue-row id used for provider-log correlation (not a guarantee). */
  idempotencyKey?: string
}

export interface SentEmail {
  /** Provider message id — acceptance receipt, NOT a delivery confirmation. */
  messageId: string
}

export type EmailProviderErrorCode =
  | 'not-configured'
  | 'auth-failed'
  | 'rate-limit-paused'
  | 'invalid-request'
  | 'transient'
  | 'network'

export class EmailProviderError extends Error {
  readonly code: EmailProviderErrorCode
  readonly status?: number
  readonly retryable: boolean
  readonly retryAfterMs?: number

  constructor(
    code: EmailProviderErrorCode,
    message: string,
    opts: { status?: number; retryable?: boolean; retryAfterMs?: number } = {},
  ) {
    super(message)
    this.name = 'EmailProviderError'
    this.code = code
    this.status = opts.status
    this.retryable = opts.retryable ?? (code === 'transient' || code === 'rate-limit-paused' || code === 'network')
    this.retryAfterMs = opts.retryAfterMs
  }
}

export interface EmailProvider {
  send(payload: EmailPayload, signal?: AbortSignal): Promise<SentEmail>
  /** Optional live provider/account probe (Brevo account + sender verification). */
  health?(): Promise<ProviderHealth>
}

export interface ProviderHealth {
  provider: 'brevo'
  configured: true
  reachable: boolean
  apiKeyValid: boolean | null
  senderVerified: boolean | null
  accountEmail: string | null
  plan: string | null
  checkedAt: number
  error: string | null
}

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email'
const BREVO_ACCOUNT_URL = 'https://api.brevo.com/v3/account'
const BREVO_SENDERS_URL = 'https://api.brevo.com/v3/senders'

interface BrevoResponse {
  messageId?: string
  message?: string
  code?: string
}

export function createBrevoProvider(options: {
  apiKey: string
  fromAddress: string
  fromName: string
  timeoutMs?: number
  /** Injectable for tests. */
  fetchImpl?: typeof fetch
  /** Cap per-minute request bursts; Brevo allows 10 requests/second. */
  log?: (m: string) => void
}): EmailProvider {
  const doFetch = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 30_000
  const log = options.log ?? ((m: string) => console.error(m))

  return {
    async health(): Promise<ProviderHealth> {
      const checkedAt = Date.now()
      const headers = { accept: 'application/json', 'api-key': options.apiKey }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const accountRes = await doFetch(BREVO_ACCOUNT_URL, { headers, signal: controller.signal })
        const accountText = await accountRes.text()
        if (accountRes.status === 401 || accountRes.status === 403) {
          return {
            provider: 'brevo',
            configured: true,
            reachable: true,
            apiKeyValid: false,
            senderVerified: null,
            accountEmail: null,
            plan: null,
            checkedAt,
            error: 'Brevo rejected the API key.',
          }
        }
        if (!accountRes.ok) {
          return {
            provider: 'brevo',
            configured: true,
            reachable: true,
            apiKeyValid: null,
            senderVerified: null,
            accountEmail: null,
            plan: null,
            checkedAt,
            error: `Brevo account endpoint returned ${accountRes.status}.`,
          }
        }
        let account: { email?: string; plan?: unknown } = {}
        try {
          account = JSON.parse(accountText) as typeof account
        } catch {
          account = {}
        }
        let plan: string | null = null
        if (Array.isArray(account.plan) && account.plan.length > 0) {
          const first = account.plan[0] as { type?: unknown }
          plan = typeof first?.type === 'string' ? first.type : null
        } else if (typeof account.plan === 'string') {
          plan = account.plan
        }

        let senderVerified: boolean | null = null
        try {
          const sendersRes = await doFetch(BREVO_SENDERS_URL, { headers, signal: controller.signal })
          if (sendersRes.ok) {
            const body = (await sendersRes.json()) as {
              senders?: { email?: string; active?: boolean }[]
            }
            const match = (body.senders ?? []).find(
              (sender) => sender.email?.toLowerCase() === options.fromAddress.toLowerCase(),
            )
            senderVerified = match ? match.active !== false : false
          }
        } catch {
          senderVerified = null
        }

        return {
          provider: 'brevo',
          configured: true,
          reachable: true,
          apiKeyValid: true,
          senderVerified,
          accountEmail: typeof account.email === 'string' ? account.email : null,
          plan,
          checkedAt,
          error:
            senderVerified === false
              ? `Sender ${options.fromAddress} is not verified in Brevo.`
              : null,
        }
      } catch {
        return {
          provider: 'brevo',
          configured: true,
          reachable: false,
          apiKeyValid: null,
          senderVerified: null,
          accountEmail: null,
          plan: null,
          checkedAt,
          error: 'Could not reach the Brevo API.',
        }
      } finally {
        clearTimeout(timer)
      }
    },

    async send(payload: EmailPayload, signal?: AbortSignal): Promise<SentEmail> {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      if (signal) {
        if (signal.aborted) controller.abort()
        else signal.addEventListener('abort', () => controller.abort(), { once: true })
      }

      let body: string
      try {
        body = JSON.stringify({
          sender: { email: options.fromAddress, name: options.fromName },
          to: [{ email: payload.to.email, name: payload.to.name }],
          subject: payload.subject,
          htmlContent: payload.html,
          textContent: payload.text,
          // Brevo echoes custom headers in Event Log / webhook payloads. This
          // lets an operator reconcile a crash-recovered send; it is NOT a
          // provider-enforced idempotency key.
          ...(payload.idempotencyKey
            ? { headers: { 'X-Mailin-custom': `airguard-notification:${payload.idempotencyKey}` } }
            : {}),
        })
      } finally {
        // timer is cleared after fetch completes below; setTimeout only aborts
        // the request itself, so we must keep the reference alive until then.
      }

      try {
        const res = await doFetch(BREVO_URL, {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'api-key': options.apiKey,
          },
          body,
          signal: controller.signal,
        })
        const text = await res.text()
        let parsed: BrevoResponse = {}
        try {
          parsed = text ? (JSON.parse(text) as BrevoResponse) : {}
        } catch {
          parsed = { message: text.slice(0, 200) }
        }

        if (res.status === 201) {
          const id = parsed.messageId ?? `brevo:${Date.now()}`
          return { messageId: id }
        }

        if (res.status === 401 || (res.status === 403)) {
          throw new EmailProviderError('auth-failed', 'Brevo rejected the API key.', {
            status: res.status,
            retryable: false,
          })
        }
        if (res.status === 429) {
          const retryAfter = Number.parseInt(res.headers.get('retry-after') ?? '', 10)
          throw new EmailProviderError('rate-limit-paused', 'Brevo rate limit reached.', {
            status: res.status,
            retryable: true,
            retryAfterMs: Number.isFinite(retryAfter) ? retryAfter * 1000 : 60_000,
          })
        }
        if (res.status === 400) {
          throw new EmailProviderError('invalid-request', parsed.message ?? 'Brevo rejected the payload.', {
            status: res.status,
            retryable: false,
          })
        }
        throw new EmailProviderError('transient', parsed.message ?? `Brevo error ${res.status}`, {
          status: res.status,
          retryable: true,
        })
      } catch (error) {
        if (error instanceof EmailProviderError) throw error
        if (error instanceof Error && error.name === 'AbortError') {
          throw new EmailProviderError('transient', 'Brevo request timed out.', { retryable: true })
        }
        log(`[alerts] brevo network error: ${error instanceof Error ? error.message : 'unknown'}`)
        throw new EmailProviderError('network', 'Could not reach Brevo.', { retryable: true })
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
