import { Router, type Request, type Response } from 'express'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { CITIES } from '../../../shared/data/cities'
import { createRateLimiter } from '../rateLimit'
import type { AlertsConfig } from './config'
import { coverageLabel, parsePrefs, type SubscriberPrefs } from './digests'
import {
  unsubscribeConfirmEmail,
  verificationEmail,
  welcomeEmail,
  welcomeVerifiedEmail,
} from './templates'
import { DiagnosticsError } from './diagnostics'
import type { AlertsRuntime } from './runtime'
import type { CronJob } from './cron'
import { createDbRateLimiter } from './rateLimitDb'
import {
  ADMIN_CSRF_HEADER,
  ADMIN_SESSION_COOKIE,
  clearSessionCookie,
  createAdminSessionStore,
  parseCookies,
  safeEqualStrings,
  sessionCookie,
} from './adminSession'

/**
 * Public + admin HTTP API for the alert subscription system.
 *
 * Mounted under `/api/alerts`. All validation happens server-side; the
 * client can never widen its coverage beyond what it agreed to.
 * Anti-enumeration: `resend-verification` always answers the same generic
 * response whether or not the email exists.
 */

export interface RegisterAlertsOptions {
  runtime: AlertsRuntime
  /** Assistant config + optional probe, surfaced in the admin health panel. */
  assistant?: {
    configured: boolean
    model: string
    probe: () => Promise<unknown>
  }
}

interface SubscribeBody {
  fullName?: unknown
  email?: unknown
  coverageType?: unknown
  selectedDivision?: unknown
  severityLevels?: unknown
  recoveryEnabled?: unknown
  consent?: unknown
}

type Validation<T> = { ok: true; value: T } | { ok: false; code: string; message: string }

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@.]+(?:\.[^\s@.]+)+$/

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** Constant-time string comparison for shared secrets. */
function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

function validateSubscribe(body: SubscribeBody): Validation<{
  fullName: string
  email: string
  coverageType: 'division' | 'all'
  selectedDivision: string | null
  preferences: SubscriberPrefs
}> {
  const fullName = asString(body.fullName).trim().replace(/\s+/g, ' ')
  const email = asString(body.email).trim().toLowerCase()
  const coverageType = asString(body.coverageType)

  if (fullName.length < 2 || fullName.length > 80) {
    return { ok: false, code: 'invalid-name', message: 'Please enter your full name (2–80 characters).' }
  }
  if (!EMAIL_RE.test(email)) {
    return { ok: false, code: 'invalid-email', message: 'Please enter a valid email address.' }
  }
  if (coverageType !== 'division' && coverageType !== 'all') {
    return { ok: false, code: 'invalid-coverage', message: 'Choose a coverage option: a specific division or all of Punjab.' }
  }

  let selectedDivision: string | null = null
  if (coverageType === 'division') {
    const division = asString(body.selectedDivision)
    // Must be one of the ten supported divisions — anything else is rejected.
    if (!CITIES.some((c) => c.id === division)) {
      return { ok: false, code: 'invalid-division', message: 'Select one of the supported Punjab divisions.' }
    }
    selectedDivision = division
  }

  const severityLevels = Array.isArray(body.severityLevels)
    ? body.severityLevels.filter((l): l is 'warning' | 'critical' => l === 'warning' || l === 'critical')
    : []
  if (severityLevels.length === 0) {
    return { ok: false, code: 'invalid-severity', message: 'Pick at least one alert severity to receive.' }
  }
  const recoveryEnabled = body.recoveryEnabled === undefined ? true : body.recoveryEnabled === true
  if (body.consent !== true) {
    return { ok: false, code: 'consent-required', message: 'Your consent is required before subscribing.' }
  }

  return {
    ok: true,
    value: {
      fullName,
      email,
      coverageType,
      selectedDivision,
      preferences: { severityLevels, recoveryEnabled },
    },
  }
}

export function registerAlertRoutes(app: { use: (p: string, r: Router) => void }, options: RegisterAlertsOptions) {
  const runtime = options.runtime
  const router = Router()

  // Endpoints that can send email get their own tight per-IP limiter.
  const signupLimiter = createRateLimiter({ limit: 8, windowMs: 10 * 60_000 })
  const resendLimiter = createRateLimiter({ limit: 3, windowMs: 60 * 60_000 })
  // F-09: additionally cap outbound onboarding mail per address so one client
  // cannot use the API to flood a mailbox. The response stays generic.
  const signupEmailLimiter = createRateLimiter({ limit: 5, windowMs: 60 * 60_000 })
  const resendIpLimiter = createRateLimiter({ limit: 10, windowMs: 60 * 60_000 })
  // F-10: verification attempts are cheap to check but still rate-limited
  // per IP to blunt token-guessing across a large address space.
  const verifyLimiter = createRateLimiter({ limit: 30, windowMs: 60_000 })
  // F-12: manage/unsubscribe tokens are long-lived, so throttle attempts too.
  // These in-process limiters are backed by shared database counters for the
  // email-sending endpoints (see below).
  const linkLimiter = createRateLimiter({ limit: 60, windowMs: 60_000 })

  // Serverless deployments get a fresh in-process limiter on every cold start,
  // so email-sending endpoints also count in the shared database. Both must
  // allow the request; the in-memory one still works if Turso is unavailable.
  const sharedSignupLimiter = createDbRateLimiter({
    db: runtime.db,
    namespace: 'signup-ip',
    limit: 8,
    windowMs: 10 * 60_000,
  })
  const sharedSignupEmailLimiter = createDbRateLimiter({
    db: runtime.db,
    namespace: 'signup-email',
    limit: 5,
    windowMs: 60 * 60_000,
  })
  const sharedResendIpLimiter = createDbRateLimiter({
    db: runtime.db,
    namespace: 'resend-ip',
    limit: 10,
    windowMs: 60 * 60_000,
  })
  const sharedResendEmailLimiter = createDbRateLimiter({
    db: runtime.db,
    namespace: 'resend-email',
    limit: 3,
    windowMs: 60 * 60_000,
  })

  const log = (message: string) => console.error(message)

  const config: AlertsConfig = runtime.config

  // F-04: short-lived server-side admin sessions. The store is memory-only and
  // therefore cleared on restart; operators re-authenticate with ADMIN_TOKEN.
  const adminSessions = createAdminSessionStore({
    ttlMs: config.adminSessionTtlMs,
    idleMs: config.adminSessionIdleMs,
  })
  const adminLoginLimiter = createRateLimiter({ limit: 5, windowMs: 15 * 60_000 })
  const cookieSecure = (req: Request) => req.secure || process.env.NODE_ENV === 'production'

  function appRoot(): string {
    return config.appBaseUrl
  }

  const jsonError = (res: Response, status: number, code: string, message: string, retryAfter?: number) => {
    if (retryAfter !== undefined) res.setHeader('Retry-After', String(retryAfter))
    res.setHeader('Cache-Control', 'no-store')
    res.status(status).json({ error: { code, message } })
  }

  /**
   * F-13: append-only audit trail for security-relevant admin actions. Only
   * identifiers and action names are stored — never tokens, secrets or full
   * email addresses. A logging failure must never break the action itself.
   */
  const audit = (
    req: Request,
    res: Response,
    action: string,
    target?: string | null,
    detail?: Record<string, unknown>,
  ) => {
    try {
      runtime.db.run(
        `INSERT INTO audit_log (actor, action, target, detail, ip, created_at)
         VALUES (?,?,?,?,?,?)`,
        asString(res.locals.auditActor) || 'unknown',
        action,
        target ?? null,
        detail ? JSON.stringify(detail).slice(0, 2_000) : null,
        req.ip ?? null,
        Date.now(),
      )
    } catch {
      // Auditing is best-effort; never fail the underlying operation.
    }
  }

  const subscriberProfile = (id: string) => {
    // Snake_case DB columns are aliased to the camelCase API shape here so the
    // JSON the frontend sees is stable regardless of the storage layout.
    const row = runtime.db.get<{
      id: string
      fullName: string
      email: string
      emailVerified: number
      coverageType: 'division' | 'all'
      selectedDivision: string | null
      alertPreferences: string
      isActive: number
    }>(
      `SELECT id,
              full_name          AS fullName,
              email,
              email_verified     AS emailVerified,
              coverage_type      AS coverageType,
              selected_division  AS selectedDivision,
              alert_preferences  AS alertPreferences,
              is_active          AS isActive
       FROM subscribers WHERE id=?`,
      id,
    )
    if (!row) return null
    return {
      id: row.id,
      fullName: row.fullName,
      email: row.email,
      emailVerified: row.emailVerified === 1,
      coverageType: row.coverageType,
      selectedDivision: row.selectedDivision,
      preferences: parsePrefs(row.alertPreferences),
      isActive: row.isActive === 1,
    }
  }

  /**
   * A fresh verification token invalidates every older token. Cancel the
   * corresponding unsent onboarding messages so a resumed queue cannot deliver
   * stale links or flood one real recipient with duplicate welcome emails.
   */
  function cancelSupersededOnboarding(subscriberId: string): number {
    return runtime.db.run(
      `UPDATE email_notifications
       SET status='canceled', next_attempt_at=NULL,
           error_message='superseded by a newer verification email'
       WHERE subscriber_id=?
         AND notification_type IN ('welcome','verify')
         AND status IN ('queued','retry_scheduled')`,
      subscriberId,
    ).changes
  }

  /**
   * Post-verification welcome ("your alerts are active").
   *
   * Exactly one per subscriber: the notification-type check makes a repeated
   * verify call (or a replayed token that still validates) a no-op. The send is
   * awaited because the serverless function may freeze as soon as the response
   * is written.
   */
  async function sendVerifiedWelcome(subscriberId: string): Promise<void> {
    if (!config.unsubscribeSecret) return
    const already = runtime.db.get<{ id: string }>(
      `SELECT id FROM email_notifications
       WHERE subscriber_id=? AND notification_type='welcome_verified' LIMIT 1`,
      subscriberId,
    )
    if (already) return

    const row = runtime.db.get<{
      full_name: string
      email: string
      coverage_type: 'division' | 'all'
      selected_division: string | null
      alert_preferences: string
      is_active: number
      email_verified: number
    }>(
      `SELECT full_name, email, coverage_type, selected_division, alert_preferences,
              is_active, email_verified
       FROM subscribers WHERE id=?`,
      subscriberId,
    )
    if (!row || row.is_active !== 1 || row.email_verified !== 1) return

    const prefs = parsePrefs(row.alert_preferences)
    const manageToken = runtime.issueLinkToken(subscriberId, 'manage')
    const unsubToken = runtime.issueLinkToken(subscriberId, 'unsubscribe')
    const queued = runtime.emailService.enqueue({
      subscriberId,
      notificationType: 'welcome_verified',
      template: welcomeVerifiedEmail({
        subscriber: {
          fullName: row.full_name,
          coverageLabel: coverageLabel({
            coverage_type: row.coverage_type,
            selected_division: row.selected_division,
          }),
          severityLevels: prefs.severityLevels,
          recoveryEnabled: prefs.recoveryEnabled,
        },
        manageUrl: `${appRoot()}/manage?token=${encodeURIComponent(manageToken)}`,
        ctx: {
          appBaseUrl: appRoot(),
          fromName: config.fromName,
          unsubscribeUrl: `${appRoot()}/unsubscribe?token=${encodeURIComponent(unsubToken)}`,
        },
      }),
      to: { email: row.email, name: row.full_name },
      fromName: config.fromName,
    })
    await runtime.emailService
      .processQueue({ onlyIds: [queued.id], limit: 1 })
      .catch((error) =>
        log(
          `[alerts] verified-welcome send failed: ${error instanceof Error ? error.message : 'unknown'}`,
        ),
      )
  }

  /* --------------------------- delivery webhook --------------------------- */

  /**
   * Brevo transactional delivery events. Brevo must be configured to POST here
   * with the shared BREVO_WEBHOOK_SECRET in a request header. Query-string
   * secrets are deliberately unsupported because URLs are commonly logged.
   * Events are
   * de-duplicated by (provider, event_key); a successful API call alone never
   * upgrades an email to "delivered".
   */
  router.post('/webhook/brevo', (req: Request, res: Response) => {
    if (!config.brevoWebhookSecret) {
      return jsonError(res, 503, 'webhook-disabled', 'BREVO_WEBHOOK_SECRET is not configured.')
    }
    const header =
      asString(req.headers['x-airguard-webhook-secret']) ||
      asString(req.headers['x-brevo-webhook-secret'])
    const bearer = asString(req.headers.authorization).replace(/^Bearer\s+/i, '')
    const supplied = header || bearer
    if (!supplied || !safeEqual(supplied, config.brevoWebhookSecret)) {
      return jsonError(res, 401, 'unauthorized', 'Invalid webhook secret.')
    }

    try {
      const result = runtime.diagnostics.handleBrevoWebhook(req.body)
      res.setHeader('Cache-Control', 'no-store')
      res.json({ ok: true, ...result })
    } catch {
      jsonError(res, 500, 'webhook-failed', 'The delivery event could not be recorded.')
    }
  })

  /* ------------------------------ subscribe ------------------------------ */

  router.post('/subscribe', async (req: Request, res: Response) => {
    const clientKey = req.ip ?? 'unknown'
    const decision = signupLimiter.check(clientKey)
    if (!decision.allowed) {
      return jsonError(res, 429, 'rate-limited', `Too many attempts — try again in ${decision.retryAfterSeconds}s.`, decision.retryAfterSeconds)
    }
    const shared = sharedSignupLimiter.check(clientKey)
    if (!shared.allowed) {
      return jsonError(res, 429, 'rate-limited', `Too many attempts — try again in ${shared.retryAfterSeconds}s.`, shared.retryAfterSeconds)
    }

    const parsed = validateSubscribe((req.body ?? {}) as SubscribeBody)
    if (!parsed.ok) return jsonError(res, 400, parsed.code, parsed.message)

    // Pre-flight: never touch the database when the server can't send links.
    if (!config.verificationSecret || !config.unsubscribeSecret) {
      return jsonError(res, 503, 'alerts-not-configured', 'Email alerts are not configured on this server yet.')
    }

    const input = parsed.value
    const now = Date.now()

    // F-09: every signup outcome returns this same 202 body. Whether the email
    // is new, unverified, or already verified and active is not disclosed, so
    // the endpoint cannot be used to enumerate subscribers.
    const genericResponse = () => {
      res.setHeader('Cache-Control', 'no-store')
      res.status(202).json({
        ok: true,
        message: 'If this address can receive AirGuard alerts, a verification email is on its way.',
      })
    }

    const existing = runtime.db.get<{
      id: string
      emailVerified: number
      isActive: number
    }>(`SELECT id, email_verified AS emailVerified, is_active AS isActive FROM subscribers WHERE email=?`, input.email)

    let subscriberId: string
    let shouldOnboard = true

    if (existing) {
      subscriberId = existing.id
      if (existing.emailVerified === 1 && existing.isActive === 1) {
        // Already active: do not mutate the record and do not send mail. The
        // caller receives the identical generic response as a fresh signup.
        shouldOnboard = false
      } else {
        // Re-subscription is fresh consent, not automatic restoration. A
        // previously unsubscribed/provider-suppressed mailbox must verify
        // again before it can receive alerts or daily reports. Revoke every
        // old capability link so links from old email cannot spring back to
        // life once the pending record becomes active for verification.
        if (existing.isActive === 0 || existing.emailVerified === 1) {
          runtime.db.run(
            `UPDATE security_tokens SET used_at=?
             WHERE subscriber_id=? AND purpose IN ('manage','unsubscribe') AND used_at IS NULL`,
            now,
            subscriberId,
          )
        }
        runtime.db.run(
          `UPDATE subscribers
           SET full_name=?, coverage_type=?, selected_division=?, alert_preferences=?,
                email_verified=0, is_active=1, consent_accepted_at=?, updated_at=?
           WHERE id=?`,
          input.fullName,
          input.coverageType,
          input.selectedDivision,
          JSON.stringify(input.preferences),
          now,
          now,
          subscriberId,
        )
      }
    } else {
      subscriberId = randomUUID()
      runtime.db.run(
        `INSERT INTO subscribers
           (id, full_name, email, email_verified, verification_token_hash, verification_expires_at,
            coverage_type, selected_division, alert_preferences, is_active, consent_accepted_at, created_at, updated_at)
         VALUES (?,?,?,0,NULL,NULL,?,?,?,?,?,?,?)`,
        subscriberId,
        input.fullName,
        input.email,
        input.coverageType,
        input.selectedDivision,
        JSON.stringify(input.preferences),
        1,
        now,
        now,
        now,
      )
    }

    // Suppress outbound mail (but keep the response identical) when this
    // address has exceeded the onboarding throttle. This prevents mailbox
    // flooding without turning the limiter into an oracle.
    const maySend =
      signupEmailLimiter.check(`email:${input.email}`).allowed &&
      sharedSignupEmailLimiter.check(`email:${input.email}`).allowed
    if (shouldOnboard && maySend) {
      const issued = runtime.issueVerificationToken(subscriberId)
      cancelSupersededOnboarding(subscriberId)
      const verifyUrl = `${appRoot()}/verify-email?token=${encodeURIComponent(issued.token)}`
      const unsubToken = runtime.issueLinkToken(subscriberId, 'unsubscribe')
      const ctx = { appBaseUrl: appRoot(), fromName: config.fromName, unsubscribeUrl: `${appRoot()}/unsubscribe?token=${encodeURIComponent(unsubToken)}` }
      const subscriberRow = { fullName: input.fullName, coverageLabel: coverageLabel({ coverage_type: input.coverageType, selected_division: input.selectedDivision }) }
      const queued = runtime.emailService.enqueue({
        subscriberId,
        notificationType: 'welcome',
        template: welcomeEmail({ subscriber: subscriberRow, verifyUrl, ctx }),
        to: { email: input.email, name: input.fullName },
        fromName: config.fromName,
      })
      // Await the send: serverless functions freeze once the response is
      // returned, so a fire-and-forget drain can silently never run.
      await runtime.emailService
        .processQueue({ onlyIds: [queued.id], limit: 1 })
        .catch((error) => log(`[alerts] onboarding send failed: ${error instanceof Error ? error.message : 'unknown'}`))
    }

    genericResponse()
  })

  /* --------------------------- verify & resend --------------------------- */

  /**
   * F-10: GET validates ONLY. Mail clients and security scanners routinely
   * prefetch links; consuming here would activate the subscription before the
   * human ever clicks, or silently burn the token. The browser then POSTs the
   * token after an explicit confirmation.
   */
  router.get('/verify', (req: Request, res: Response) => {
    const decision = verifyLimiter.check(`verify:${req.ip ?? 'unknown'}`)
    if (!decision.allowed) {
      return jsonError(res, 429, 'rate-limited', `Too many verification attempts — try again in ${decision.retryAfterSeconds}s.`, decision.retryAfterSeconds)
    }
    const token = asString(req.query.token)
    if (!token) return jsonError(res, 400, 'invalid-token', 'A verification token is required.')
    const result = runtime.validateVerifyToken(token)
    res.setHeader('Cache-Control', 'no-store')
    if (!result) {
      return res.status(400).json({
        ok: false,
        code: 'verification-failed',
        message: 'This verification link is invalid, already used, or expired. Request a new one from the subscribe form.',
      })
    }
    res.json({ ok: true, valid: true })
  })

  /** F-10: explicit, one-time confirmation that activates the subscription. */
  router.post('/verify', async (req: Request, res: Response) => {
    const decision = verifyLimiter.check(`verify:${req.ip ?? 'unknown'}`)
    if (!decision.allowed) {
      return jsonError(res, 429, 'rate-limited', `Too many verification attempts — try again in ${decision.retryAfterSeconds}s.`, decision.retryAfterSeconds)
    }
    const body = (req.body ?? {}) as { token?: unknown }
    const token = asString(body.token) || asString(req.query.token)
    if (!token) return jsonError(res, 400, 'invalid-token', 'A verification token is required.')
    const result = runtime.consumeVerifyToken(token)
    res.setHeader('Cache-Control', 'no-store')
    if (!result) {
      return res.status(400).json({
        ok: false,
        code: 'verification-failed',
        message: 'This verification link is invalid, already used, or expired. Request a new one from the subscribe form.',
      })
    }
    // Verification succeeded: send the "alerts are active" email (once) before
    // answering, so the function cannot freeze with the job still queued. A
    // failure here must never undo the successful verification.
    try {
      await sendVerifiedWelcome(result.subscriberId)
    } catch (error) {
      log(
        `[alerts] verified-welcome enqueue failed: ${error instanceof Error ? error.message : 'unknown'}`,
      )
    }
    // Verified: hand out a manage token so the UI can deep-link to /manage.
    const manageToken = runtime.issueLinkToken(result.subscriberId, 'manage')
    const profile = subscriberProfile(result.subscriberId)
    res.json({ ok: true, manageUrl: `${appRoot()}/manage?token=${encodeURIComponent(manageToken)}`, manageToken, profile })
  })

  router.post('/resend-verification', async (req: Request, res: Response) => {
    // F-09: a per-IP ceiling applies before any database work. This limits
    // abuse while keeping the per-address response generic.
    const ipDecision = resendIpLimiter.check(`resend:${req.ip ?? 'unknown'}`)
    if (!ipDecision.allowed) {
      return jsonError(res, 429, 'rate-limited', `Too many requests — try again in ${ipDecision.retryAfterSeconds}s.`, ipDecision.retryAfterSeconds)
    }
    const sharedIpDecision = sharedResendIpLimiter.check(`resend:${req.ip ?? 'unknown'}`)
    if (!sharedIpDecision.allowed) {
      return jsonError(res, 429, 'rate-limited', `Too many requests — try again in ${sharedIpDecision.retryAfterSeconds}s.`, sharedIpDecision.retryAfterSeconds)
    }
    const email = asString((req.body ?? {})['email']).trim().toLowerCase()
    if (!EMAIL_RE.test(email)) return jsonError(res, 400, 'invalid-email', 'Please provide a valid email address.')
    const found = runtime.db.get<{ id: string; full_name: string; email_verified: number; is_active: number }>(
      `SELECT id, full_name, email_verified, is_active FROM subscribers WHERE email=?`,
      email,
    )
    res.setHeader('Cache-Control', 'no-store')
    // Generic anti-enumeration response either way.
    const generic = { ok: true, message: 'If a matching pending subscription exists, a fresh verification email has been sent.' }
    if (found && found.email_verified === 0 && found.is_active === 1 && config.verificationSecret) {
      const perEmail = resendLimiter.check(`email:${found.id}`)
      const sharedPerEmail = sharedResendEmailLimiter.check(`email:${found.id}`)
      if (perEmail.allowed && sharedPerEmail.allowed) {
        const issued = runtime.issueVerificationToken(found.id)
        cancelSupersededOnboarding(found.id)
        const verifyUrl = `${appRoot()}/verify-email?token=${encodeURIComponent(issued.token)}`
        const unsubToken = runtime.issueLinkToken(found.id, 'unsubscribe')
        const queued = runtime.emailService.enqueue({
          subscriberId: found.id,
          notificationType: 'verify',
          template: verificationEmail({
            subscriber: { fullName: found.full_name },
            verifyUrl,
            ctx: { appBaseUrl: appRoot(), fromName: config.fromName, unsubscribeUrl: `${appRoot()}/unsubscribe?token=${encodeURIComponent(unsubToken)}` },
          }),
          to: { email, name: found.full_name },
          fromName: config.fromName,
        })
        await runtime.emailService
          .processQueue({ onlyIds: [queued.id], limit: 1 })
          .catch((error) => log(`[alerts] verification resend failed: ${error instanceof Error ? error.message : 'unknown'}`))
      }
    }
    res.status(202).json(generic)
  })

  /* ---------------------------- manage & unsubscribe ---------------------------- */

  const requireManageToken = (token: string) => runtime.lookupToken(token, 'manage')

  router.get('/manage', (req: Request, res: Response) => {
    const decision = linkLimiter.check(`manage:${req.ip ?? 'unknown'}`)
    if (!decision.allowed) {
      return jsonError(res, 429, 'rate-limited', `Too many requests — try again in ${decision.retryAfterSeconds}s.`, decision.retryAfterSeconds)
    }
    const token = asString(req.query.token)
    if (!token) return jsonError(res, 400, 'invalid-token', 'A manage token is required.')
    const found = requireManageToken(token)
    if (!found) return jsonError(res, 403, 'invalid-token', 'This manage link is invalid or has expired. Resubscribe or request a fresh verification email.')
    res.setHeader('Cache-Control', 'no-store')
    res.json({ ok: true, profile: subscriberProfile(found.subscriberId) })
  })

  router.patch('/manage', (req: Request, res: Response) => {
    const decision = linkLimiter.check(`manage:${req.ip ?? 'unknown'}`)
    if (!decision.allowed) {
      return jsonError(res, 429, 'rate-limited', `Too many requests — try again in ${decision.retryAfterSeconds}s.`, decision.retryAfterSeconds)
    }
    const body = (req.body ?? {}) as SubscribeBody & { token?: unknown }
    const token = asString(body.token)
    if (!token) return jsonError(res, 400, 'invalid-token', 'A manage token is required.')
    const found = requireManageToken(token)
    if (!found) return jsonError(res, 403, 'invalid-token', 'This manage link is invalid or has expired.')

    const current = runtime.db.get<{ coverage_type: 'division' | 'all'; selected_division: string | null; alert_preferences: string }>(
      `SELECT coverage_type, selected_division, alert_preferences FROM subscribers WHERE id=?`,
      found.subscriberId,
    )
    if (!current) return jsonError(res, 404, 'not-found', 'Subscription not found.')

    let coverageType = current.coverage_type
    let selectedDivision = current.selected_division
    if (body.coverageType !== undefined) {
      if (body.coverageType !== 'division' && body.coverageType !== 'all') {
        return jsonError(res, 400, 'invalid-coverage', 'Coverage must be "division" or "all".')
      }
      coverageType = body.coverageType
      selectedDivision = coverageType === 'all' ? null : asString(body.selectedDivision)
      if (coverageType === 'division' && !CITIES.some((c) => c.id === selectedDivision)) {
        return jsonError(res, 400, 'invalid-division', 'Select one of the supported Punjab divisions.')
      }
    } else if (body.selectedDivision !== undefined) {
      const division = asString(body.selectedDivision)
      if (!CITIES.some((c) => c.id === division)) {
        return jsonError(res, 400, 'invalid-division', 'Select one of the supported Punjab divisions.')
      }
      selectedDivision = division
    }

    const prefs = parsePrefs(current.alert_preferences)
    if (Array.isArray(body.severityLevels)) {
      const levels = body.severityLevels.filter((l): l is 'warning' | 'critical' => l === 'warning' || l === 'critical')
      if (levels.length === 0) return jsonError(res, 400, 'invalid-severity', 'Pick at least one alert severity.')
      prefs.severityLevels = levels
    }
    if (typeof body.recoveryEnabled === 'boolean') prefs.recoveryEnabled = body.recoveryEnabled

    runtime.db.run(
      `UPDATE subscribers SET coverage_type=?, selected_division=?, alert_preferences=?, updated_at=? WHERE id=?`,
      coverageType,
      selectedDivision,
      JSON.stringify(prefs),
      Date.now(),
      found.subscriberId,
    )
    res.setHeader('Cache-Control', 'no-store')
    res.json({ ok: true, profile: subscriberProfile(found.subscriberId) })
  })

  router.post('/unsubscribe', async (req: Request, res: Response) => {
    const decision = linkLimiter.check(`unsubscribe:${req.ip ?? 'unknown'}`)
    if (!decision.allowed) {
      return jsonError(res, 429, 'rate-limited', `Too many requests — try again in ${decision.retryAfterSeconds}s.`, decision.retryAfterSeconds)
    }
    const body = (req.body ?? {}) as { token?: unknown }
    const token = asString(body.token)
    if (!token) return jsonError(res, 400, 'invalid-token', 'An unsubscribe token is required.')
    const found = runtime.lookupToken(token, 'unsubscribe')
    if (!found) return jsonError(res, 403, 'invalid-token', 'This unsubscribe link is invalid or has expired — use the subscribe form again to manage alerts.')

    // Single use: burn the link before deactivating so a later re-subscribe
    // cannot resurrect every unsubscribe URL ever delivered to this mailbox.
    runtime.consumeLinkToken(token, 'unsubscribe')

    // Immediately stop everything: deactivate, cancel queued notifications.
    runtime.db.run(`UPDATE subscribers SET is_active=0, updated_at=? WHERE id=?`, Date.now(), found.subscriberId)
    runtime.db.run(
      `UPDATE email_notifications SET status='canceled', error_message='subscriber unsubscribed'
       WHERE subscriber_id=? AND status IN ('queued','sending','retry_scheduled')`,
      found.subscriberId,
    )

    const profile = runtime.db.get<{ full_name: string; email: string; coverage_type: 'division' | 'all'; selected_division: string | null }>(
      `SELECT full_name, email, coverage_type, selected_division FROM subscribers WHERE id=?`,
      found.subscriberId,
    )
    const queued = runtime.emailService.enqueue({
      subscriberId: found.subscriberId,
      notificationType: 'unsubscribe_confirm',
      template: unsubscribeConfirmEmail({
        subscriber: { fullName: profile?.full_name ?? 'there', coverageLabel: coverageLabel({ coverage_type: profile?.coverage_type ?? 'all', selected_division: profile?.selected_division ?? null }) },
        ctx: { appBaseUrl: appRoot(), fromName: config.fromName, unsubscribeUrl: `${appRoot()}/unsubscribe?done=1` },
      }),
      to: { email: profile?.email ?? '', name: profile?.full_name ?? '' },
      fromName: config.fromName,
    })
    // Serverless functions freeze once the response is returned, so the
    // confirmation must be sent inside this request — otherwise it sits in the
    // queue until the next scheduler tick.
    await runtime.emailService
      .processQueue({ onlyIds: [queued.id], limit: 1 })
      .catch((error) => log(`[alerts] unsubscribe confirmation send failed: ${error instanceof Error ? error.message : 'unknown'}`))
    res.setHeader('Cache-Control', 'no-store')
    res.json({ ok: true, message: 'You are unsubscribed — no further automated alerts will be sent.' })
  })

  /* ------------------------------ scheduler ------------------------------ */

  /**
   * Scheduler trigger for serverless hosting.
   *
   * Vercel functions freeze between requests, so `startScheduler()` cannot run
   * there. An external scheduler calls this endpoint instead:
   *   GET/POST /api/alerts/cron            → tick  (monitor + fan-out + queue)
   *   GET/POST /api/alerts/cron?job=daily  → daily digest + queue
   *
   * Auth: `Authorization: Bearer $CRON_SECRET` (Vercel sends this automatically
   * for its own cron jobs). A custom `x-cron-secret` header is also accepted for
   * schedulers that cannot set Authorization. Secrets in the query string are
   * deliberately unsupported because URLs end up in logs.
   *
   * Disabled (503) until CRON_SECRET is configured — deploying this code alone
   * starts nothing.
   *
   * `/cron/daily` is a path-only alias for `?job=daily` because some schedulers
   * (including Vercel Cron) are easiest to configure with a plain path.
   */
  const cronHandler = (forcedJob?: CronJob) => async (req: Request, res: Response) => {
    if (!config.cronSecret) {
      return jsonError(res, 503, 'cron-disabled', 'CRON_SECRET is not configured; the scheduler trigger is disabled.')
    }
    const supplied =
      asString(req.headers.authorization).replace(/^Bearer\s+/i, '').trim() ||
      asString(req.headers['x-cron-secret']).trim()
    if (!supplied || !safeEqual(supplied, config.cronSecret)) {
      return jsonError(res, 401, 'unauthorized', 'Invalid cron secret.')
    }

    const body = (req.body ?? {}) as { job?: unknown }
    const requested = forcedJob ?? (asString(req.query.job) || asString(body.job) || 'tick')
    if (requested !== 'tick' && requested !== 'daily') {
      return jsonError(res, 400, 'invalid-job', 'job must be "tick" or "daily".')
    }

    try {
      const result = await runtime.cron.run(requested)
      res.setHeader('Cache-Control', 'no-store')
      res.json(result)
    } catch (error) {
      log(`[alerts] cron endpoint failed: ${error instanceof Error ? error.message : 'unknown'}`)
      jsonError(res, 500, 'cron-failed', 'The scheduler run failed.')
    }
  }
  router.get('/cron', cronHandler())
  router.post('/cron', cronHandler())
  router.get('/cron/daily', cronHandler('daily'))
  router.post('/cron/daily', cronHandler('daily'))

  /* -------------------------------- admin -------------------------------- */

  /**
   * Exchange the long-lived ADMIN_TOKEN for a short-lived session. The token is
   * never stored by the browser; only the HttpOnly session cookie persists.
   */
  router.post('/admin/session', (req: Request, res: Response) => {
    if (!config.adminToken) {
      return jsonError(res, 503, 'admin-not-configured', 'Set ADMIN_TOKEN in the backend environment to use the alert admin dashboard.')
    }
    const decision = adminLoginLimiter.check(`login:${req.ip ?? 'unknown'}`)
    if (!decision.allowed) {
      return jsonError(
        res,
        429,
        'rate-limited',
        `Too many sign-in attempts — try again in ${decision.retryAfterSeconds}s.`,
        decision.retryAfterSeconds,
      )
    }
    const supplied = asString((req.body as { token?: unknown } | undefined)?.token).trim()
    if (!supplied || !safeEqual(supplied, config.adminToken)) {
      res.locals.auditActor = 'anonymous'
      audit(req, res, 'admin.login.failed', null, { reason: 'bad-token' })
      res.setHeader('WWW-Authenticate', 'Bearer realm="airguard-alerts"')
      return jsonError(res, 401, 'unauthorized', 'The admin access token was rejected.')
    }
    const session = adminSessions.create()
    res.locals.auditActor = 'admin-token'
    audit(req, res, 'admin.login')
    res.setHeader(
      'Set-Cookie',
      sessionCookie(session.id, {
        maxAgeSeconds: Math.floor(config.adminSessionTtlMs / 1000),
        secure: cookieSecure(req),
      }),
    )
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      ok: true,
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt,
    })
  })

  /** Session status for page reloads. Returns a CSRF token to authorized browsers. */
  router.get('/admin/session', (req: Request, res: Response) => {
    if (!config.adminToken) {
      return jsonError(res, 503, 'admin-not-configured', 'Set ADMIN_TOKEN in the backend environment to use the alert admin dashboard.')
    }
    const cookies = parseCookies(req.headers.cookie)
    const session = adminSessions.peek(cookies[ADMIN_SESSION_COOKIE])
    res.setHeader('Cache-Control', 'no-store')
    if (!session) {
      res.json({ ok: true, authenticated: false })
      return
    }
    res.json({
      ok: true,
      authenticated: true,
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt,
    })
  })

  /** Sign out: requires the CSRF header so a cross-site request cannot log out. */
  router.delete('/admin/session', (req: Request, res: Response) => {
    const cookies = parseCookies(req.headers.cookie)
    const session = adminSessions.get(cookies[ADMIN_SESSION_COOKIE])
    if (session) {
      const csrf = asString(req.headers[ADMIN_CSRF_HEADER])
      if (!safeEqualStrings(csrf, session.csrfToken)) {
        return jsonError(res, 403, 'csrf-invalid', 'A valid CSRF token is required to sign out.')
      }
      adminSessions.destroy(session.id)
      res.locals.auditActor = 'admin-session'
      audit(req, res, 'admin.logout')
    }
    res.setHeader('Set-Cookie', clearSessionCookie({ secure: cookieSecure(req) }))
    res.setHeader('Cache-Control', 'no-store')
    res.json({ ok: true })
  })

  router.use('/admin', (req: Request, res: Response, next) => {
    if (!config.adminToken) {
      return jsonError(res, 503, 'admin-not-configured', 'Set ADMIN_TOKEN in the backend environment to use the alert admin dashboard.')
    }

    // Backward-compatible header authentication (automation, existing clients).
    const header = req.headers.authorization ?? ''
    const [scheme, token] = header.split(' ')
    if (scheme === 'Bearer' && token) {
      if (!safeEqual(token, config.adminToken)) {
        res.locals.auditActor = 'anonymous'
        audit(req, res, 'admin.auth.failed', null, { path: req.path, reason: 'bad-bearer' })
        res.setHeader('WWW-Authenticate', 'Bearer realm="airguard-alerts"')
        return jsonError(res, 401, 'unauthorized', 'An admin access token is required.')
      }
      res.locals.auditActor = 'admin-token'
      next()
      return
    }

    // Cookie session authentication requires the matching CSRF header.
    const cookies = parseCookies(req.headers.cookie)
    const session = adminSessions.get(cookies[ADMIN_SESSION_COOKIE])
    if (!session) {
      res.locals.auditActor = 'anonymous'
      audit(req, res, 'admin.auth.failed', null, { path: req.path, reason: 'no-session' })
      res.setHeader('WWW-Authenticate', 'Bearer realm="airguard-alerts"')
      return jsonError(res, 401, 'unauthorized', 'An admin session or access token is required.')
    }
    const csrf = asString(req.headers[ADMIN_CSRF_HEADER])
    if (!safeEqualStrings(csrf, session.csrfToken)) {
      res.locals.auditActor = 'admin-session'
      audit(req, res, 'admin.auth.failed', null, { path: req.path, reason: 'bad-csrf' })
      return jsonError(
        res,
        403,
        'csrf-invalid',
        'A valid CSRF token is required for cookie-authenticated requests.',
      )
    }
    res.locals.auditActor = 'admin-session'
    next()
  })

  router.get('/admin/stats', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store')
    res.json({ ok: true, stats: runtime.adminStats() })
  })

  /**
   * F-08: explicit, confirmed subscriber erasure. Dependent rows are removed in
   * one transaction so foreign keys never leave an orphaned PII record.
   */
  router.delete('/admin/subscribers/:id', (req: Request, res: Response) => {
    const confirmation = asString(
      (req.body as { confirmation?: unknown } | undefined)?.confirmation,
    )
    if (confirmation !== 'DELETE_SUBSCRIBER') {
      return jsonError(
        res,
        400,
        'confirmation-required',
        'Subscriber deletion requires confirmation="DELETE_SUBSCRIBER".',
      )
    }
    const id = asString(req.params.id)
    const exists = runtime.db.get<{ id: string }>(
      `SELECT id FROM subscribers WHERE id=?`,
      id,
    )
    if (!exists) return jsonError(res, 404, 'not-found', 'Subscriber not found.')

    const deleted = runtime.db.transaction(() => {
      const securityTokens = runtime.db.run(
        `DELETE FROM security_tokens WHERE subscriber_id=?`,
        id,
      ).changes
      const digests = runtime.db.run(`DELETE FROM digests WHERE subscriber_id=?`, id).changes
      const emailNotifications = runtime.db.run(
        `DELETE FROM email_notifications WHERE subscriber_id=?`,
        id,
      ).changes
      const subscribers = runtime.db.run(`DELETE FROM subscribers WHERE id=?`, id).changes
      return { securityTokens, digests, emailNotifications, subscribers }
    })
    audit(req, res, 'subscriber.delete', id, deleted)
    res.setHeader('Cache-Control', 'no-store')
    res.json({ ok: true, deleted })
  })

  /** Live external probes (Brevo account/sender + Gmail connection + Gemini). */
  router.get('/admin/health', async (_req: Request, res: Response) => {
    try {
      const [health, assistant] = await Promise.all([
        runtime.adminHealth(),
        options.assistant ? assistantProbe() : Promise.resolve(null),
      ])
      res.setHeader('Cache-Control', 'no-store')
      res.json({
        ok: true,
        health: {
          ...health,
          assistant: {
            configured: options.assistant?.configured ?? false,
            model: options.assistant?.model ?? null,
            probe: assistant,
          },
        },
      })
    } catch {
      jsonError(res, 502, 'health-check-failed', 'Could not complete the external health check.')
    }
  })

  const testEmailLimiter = createRateLimiter({ limit: 6, windowMs: 60 * 60_000 })

  // Gemini model/key probe is cached so refreshing the admin panel does not hit
  // Google on every click.
  let assistantProbeCache: { at: number; value: unknown } | null = null
  async function assistantProbe(): Promise<unknown> {
    if (!options.assistant) return null
    if (assistantProbeCache && Date.now() - assistantProbeCache.at < 5 * 60_000) {
      return assistantProbeCache.value
    }
    const value = await options.assistant.probe()
    assistantProbeCache = { at: Date.now(), value }
    return value
  }

  /** Send ONE unique test email. Polling uses the read-only verify endpoint. */
  router.post('/admin/test-email', async (req: Request, res: Response) => {
    const decision = testEmailLimiter.check(req.ip ?? 'admin')
    if (!decision.allowed) {
      return jsonError(res, 429, 'rate-limited', `Too many test emails — try again in ${decision.retryAfterSeconds}s.`, decision.retryAfterSeconds)
    }
    const body = (req.body ?? {}) as { recipient?: unknown; confirmation?: unknown }
    if (asString(body.confirmation) !== 'SEND_ONE_APPROVED_TEST') {
      return jsonError(
        res,
        400,
        'test-approval-required',
        'Explicit approval is required before sending one test email.',
      )
    }
    const recipient = asString(body.recipient).trim() || undefined
    try {
      const result = await runtime.diagnostics.sendTestEmail({ recipient })
      audit(req, res, 'email.test.send', result.test.id, {
        reused: result.reused,
        status: result.test.status,
      })
      res.setHeader('Cache-Control', 'no-store')
      // Always 202: a provider rejection is a recorded diagnostic result, not a
      // transport failure. The client renders `test.status`/`error_message`.
      res.status(202).json({
        ok: result.test.status !== 'api_failed',
        reused: result.reused,
        providerConfigured: result.providerConfigured,
        test: result.test,
      })
    } catch (error) {
      if (error instanceof DiagnosticsError) {
        return jsonError(res, error.status, error.code, error.message)
      }
      jsonError(res, 502, 'test-email-failed', 'The test email could not be processed.')
    }
  })

  /** Read-only Gmail check for an existing test (never sends another email). */
  router.get('/admin/test-email/:id', async (req: Request, res: Response) => {
    try {
      const test = await runtime.diagnostics.verifyTest(asString(req.params.id))
      res.setHeader('Cache-Control', 'no-store')
      res.json({ ok: true, test })
    } catch (error) {
      if (error instanceof DiagnosticsError) {
        return jsonError(res, error.status, error.code, error.message)
      }
      jsonError(res, 502, 'gmail-verification-failed', 'Gmail verification could not be completed.')
    }
  })

  router.get('/admin/gmail/connect', (_req: Request, res: Response) => {
    const url = runtime.diagnostics.gmailOAuthUrl()
    if (!url) {
      return jsonError(
        res,
        503,
        'gmail-not-configured',
        'Set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET and GMAIL_REDIRECT_URI to connect Gmail verification.',
      )
    }
    res.setHeader('Cache-Control', 'no-store')
    res.json({ ok: true, url })
  })

  router.post('/admin/gmail/disconnect', async (req: Request, res: Response) => {
    try {
      const result = await runtime.diagnostics.disconnectGmail()
      audit(req, res, 'gmail.disconnect', null, { revoked: result.revoked })
      res.setHeader('Cache-Control', 'no-store')
      res.json({ ok: true, ...result })
    } catch {
      audit(req, res, 'gmail.disconnect.failed')
      jsonError(res, 502, 'gmail-disconnect-failed', 'Gmail could not be disconnected.')
    }
  })

  /* --------------------- Gmail OAuth callback (public) --------------------- */

  // Google redirects the browser here, so this route cannot require the admin
  // bearer token; it is protected by the HMAC-signed `state` value instead.
  router.get('/gmail/callback', async (req: Request, res: Response) => {
    res.locals.auditActor = 'admin-oauth'
    const code = asString(req.query.code)
    const state = asString(req.query.state)
    const oauthError = asString(req.query.error)
    const target = `${config.appBaseUrl}/admin/alerts`
    if (oauthError) {
      audit(req, res, 'gmail.connect.failed', null, { reason: 'denied' })
      res.redirect(302, `${target}?gmail=denied`)
      return
    }
    if (!code || !state) {
      audit(req, res, 'gmail.connect.failed', null, { reason: 'invalid-request' })
      res.redirect(302, `${target}?gmail=invalid`)
      return
    }
    try {
      await runtime.diagnostics.completeGmailOAuth({ code, state })
      audit(req, res, 'gmail.connect', null, { ok: true })
      res.redirect(302, `${target}?gmail=connected`)
    } catch {
      audit(req, res, 'gmail.connect.failed', null, { reason: 'exchange-failed' })
      res.redirect(302, `${target}?gmail=failed`)
    }
  })

  app.use('/api/alerts', router)
}
