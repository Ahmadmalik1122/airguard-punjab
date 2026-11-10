import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Eye,
  EyeOff,
  LogOut,
  Mail,
  MailCheck,
  RefreshCw,
  Send,
  ServerCog,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { CITIES } from '@/data/cities'
import {
  AlertsApiError,
  checkAdminSession,
  disconnectGmail,
  fetchAdminHealth,
  fetchAdminStats,
  fetchGmailConnectUrl,
  loginAdmin,
  logoutAdmin,
  sendTestEmail,
  verifyTestEmail,
  type AdminHealth,
  type AdminStats,
  type DeliveryTest,
  type GmailStatus,
} from '@/services/alertsApi'

/** Background refresh cadence for the dashboard. Manual refresh always works. */
const AUTO_REFRESH_MS = 30_000
const POLL_INTERVAL_MS = 4_000
const POLL_ATTEMPTS = 10

type LoadError = { kind: 'auth' | 'transient'; message: string; at: number }
type EmailRow = AdminStats['emails']['recent'][number]

const DIVISION_NAMES = new Map(CITIES.map((city) => [city.id, city.name]))

const TEST_STATUS_LABEL: Record<DeliveryTest['status'], string> = {
  not_sent: 'Not sent',
  api_failed: 'API request failed',
  accepted: 'Accepted by Brevo',
  delivered: 'Delivered (Brevo webhook)',
  gmail_inbox: 'Found in Gmail Inbox',
  gmail_spam: 'Found in Gmail Spam',
  gmail_not_found: 'Not found in Gmail',
  gmail_pending: 'Gmail verification pending',
  gmail_unavailable: 'Gmail connection unavailable',
}

const EMAIL_STATUS_LABEL: Record<string, string> = {
  queued: 'Queued',
  retry_scheduled: 'Retry scheduled',
  sending: 'Sending',
  accepted: 'Accepted by provider',
  delivered: 'Delivered',
  bounced: 'Bounced',
  rejected: 'Rejected',
  failed: 'Failed',
  canceled: 'Canceled',
}

const TEST_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.local',
  'airguard.local',
  'localhost',
])

function divisionLabel(id: string): string {
  return DIVISION_NAMES.get(id) ?? id
}

function formatTime(value: number | null | undefined): string {
  if (!value) return '—'
  return new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })
}

function formatRelative(value: number | null | undefined): string {
  if (!value) return '—'
  const minutes = Math.max(0, Math.round((Date.now() - value) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return `${Math.round(hours / 24)} d ago`
}

/** Mask a recipient so the dashboard never exposes full addresses by default. */
function maskEmail(email: string): string {
  const at = email.lastIndexOf('@')
  if (at <= 0) return '***'
  return `${email.slice(0, 1)}***@${email.slice(at + 1)}`
}

function isTestAddress(email: string): boolean {
  const [local = '', domain = ''] = email.toLowerCase().split('@')
  return TEST_DOMAINS.has(domain) || /(^|[+._-])test([+._-]|$)/.test(local)
}

function emailStatusTone(status: string): BadgeTone {
  if (status === 'delivered') return 'good'
  if (status === 'accepted') return 'info'
  if (status === 'queued' || status === 'retry_scheduled' || status === 'sending') return 'warn'
  if (status === 'bounced' || status === 'rejected' || status === 'failed') return 'bad'
  return 'neutral'
}

/**
 * Protected admin alerts dashboard (/admin/alerts).
 *
 * The operator exchanges ADMIN_TOKEN for a short-lived HttpOnly session cookie;
 * the token is never written to localStorage or any persistent browser storage.
 * A CSRF token is kept in page memory and sent as a custom header. Recipient
 * addresses are masked until an authenticated operator explicitly reveals them.
 */
export function AdminAlertsPage() {
  const [authenticated, setAuthenticated] = useState(false)
  const [authChecked, setAuthChecked] = useState(false)
  const [tokenInput, setTokenInput] = useState('')
  const [stats, setStats] = useState<AdminStats | null>(null)
  const [health, setHealth] = useState<AdminHealth | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<LoadError | null>(null)
  const [lastUpdated, setLastUpdated] = useState<number | null>(null)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [revealEmails, setRevealEmails] = useState(false)

  const [recipient, setRecipient] = useState('')
  const [testApproved, setTestApproved] = useState(false)
  const [test, setTest] = useState<DeliveryTest | null>(null)
  const [testBusy, setTestBusy] = useState(false)
  const [testNote, setTestNote] = useState('')
  const [testError, setTestError] = useState('')
  const [polling, setPolling] = useState(false)

  const [gmailNotice, setGmailNotice] = useState(() => {
    const value = new URLSearchParams(window.location.search).get('gmail')
    if (!value) return ''
    if (value === 'connected') return 'Gmail verification account connected.'
    if (value === 'denied') return 'Gmail access was denied. Nothing was connected.'
    return 'Gmail connection failed. Check the OAuth settings and try again.'
  })

  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const load = useCallback(async (options: { silent?: boolean } = {}) => {
    setLoading(true)
    try {
      const [statsRes, healthRes] = await Promise.all([
        fetchAdminStats(),
        fetchAdminHealth().catch(() => null),
      ])
      if (!aliveRef.current) return
      setStats(statsRes.stats)
      setHealth(healthRes?.health ?? null)
      setError(null)
      setLastUpdated(Date.now())
    } catch (e) {
      if (!aliveRef.current) return
      const authFailure =
        e instanceof AlertsApiError &&
        (e.status === 401 ||
          e.status === 403 ||
          e.status === 503 ||
          e.code === 'unauthorized' ||
          e.code === 'csrf-invalid' ||
          e.code === 'admin-not-configured')
      if (authFailure) setAuthenticated(false)
      setError({
        kind: authFailure ? 'auth' : 'transient',
        message: e instanceof Error ? e.message : 'Could not load admin data.',
        at: Date.now(),
      })
      if (!options.silent) setLoading(false)
    } finally {
      if (aliveRef.current) setLoading(false)
    }
  }, [])

  const hasData = stats !== null

  // Restore an existing cookie session after a reload. The CSRF token lives
  // only in page memory, so this also recovers it from the server.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const ok = await checkAdminSession()
        if (cancelled) return
        setAuthenticated(ok)
        setAuthChecked(true)
        if (ok) void load()
      } catch {
        if (!cancelled) setAuthChecked(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [load])

  // Background refresh: only after a successful load, and pausing when hidden
  // is unnecessary because setInterval is cheap; instead we refresh on return.
  useEffect(() => {
    if (!authenticated || !hasData || !autoRefresh) return
    const id = window.setInterval(() => void load({ silent: true }), AUTO_REFRESH_MS)
    return () => window.clearInterval(id)
  }, [authenticated, autoRefresh, hasData, load])

  useEffect(() => {
    if (!authenticated || !autoRefresh) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load({ silent: true })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [authenticated, autoRefresh, load])

  async function submitToken(event: React.FormEvent) {
    event.preventDefault()
    const next = tokenInput.trim()
    if (!next) return
    setError(null)
    setLoading(true)
    try {
      await loginAdmin(next)
      // The token itself is never stored: only the server session remains.
      setTokenInput('')
      setAuthenticated(true)
      await load()
    } catch (e) {
      setError({
        kind: 'auth',
        message: e instanceof Error ? e.message : 'The admin access token was rejected.',
        at: Date.now(),
      })
      setLoading(false)
    }
  }

  const signOut = useCallback(async () => {
    try {
      await logoutAdmin()
    } catch {
      // Even if the request fails, drop all local state.
    }
    setAuthenticated(false)
    setTokenInput('')
    setStats(null)
    setHealth(null)
    setError(null)
    setLastUpdated(null)
  }, [])

  const runTest = useCallback(async () => {
    if (testBusy || polling) return
    setTestBusy(true)
    setTestError('')
    setTestNote('')
    try {
      const sent = await sendTestEmail(recipient.trim())
      if (!aliveRef.current) return
      setTestApproved(false)
      setTest(sent.test)
      if (sent.reused) {
        setTestNote(
          'A recent test already exists for this recipient — showing that record instead of sending another email.',
        )
      }
      if (!sent.ok || sent.test.status === 'api_failed') {
        setTestError(sent.test.error_message ?? 'The provider rejected the test email.')
        setTestBusy(false)
        return
      }
      setTestBusy(false)
      // Poll the READ-ONLY verification endpoint. This never sends again.
      setPolling(true)
      let current = sent.test
      for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
        if (!aliveRef.current) return
        try {
          const verified = await verifyTestEmail(sent.test.id)
          current = verified.test
          if (aliveRef.current) setTest(verified.test)
          if (
            current.status === 'gmail_inbox' ||
            current.status === 'gmail_spam' ||
            current.status === 'gmail_not_found' ||
            current.status === 'gmail_unavailable'
          ) {
            break
          }
        } catch (e) {
          if (aliveRef.current) {
            setTestError(e instanceof Error ? e.message : 'Gmail verification failed.')
          }
          break
        }
      }
      if (aliveRef.current) {
        setPolling(false)
        void load({ silent: true })
      }
    } catch (e) {
      if (!aliveRef.current) return
      setTestError(e instanceof Error ? e.message : 'The test email could not be sent.')
      setTestBusy(false)
      setPolling(false)
    }
  }, [load, polling, recipient, testBusy])

  const connectGmail = useCallback(async () => {
    setTestError('')
    try {
      const res = await fetchGmailConnectUrl()
      window.location.href = res.url
    } catch (e) {
      setGmailNotice(e instanceof Error ? e.message : 'Could not start Gmail OAuth.')
    }
  }, [])

  const removeGmail = useCallback(async () => {
    try {
      await disconnectGmail()
      setGmailNotice('Gmail verification disconnected. Brevo email sending is unaffected.')
      await load({ silent: true })
    } catch (e) {
      setGmailNotice(e instanceof Error ? e.message : 'Could not disconnect Gmail.')
    }
  }, [load])

  /* ------------------------------ access gate ------------------------------ */

  if (!authChecked) {
    return <DashboardSkeleton />
  }

  if (!authenticated) {
    return (
      <AccessPanel
        description="Enter the ADMIN_TOKEN configured in the backend environment. It is exchanged for a short-lived secure session and is never stored in the browser. Subscriber emails and token data are never exposed without it."
        error={error?.kind === 'auth' ? error.message : ''}
        busy={loading}
        tokenInput={tokenInput}
        onTokenInput={setTokenInput}
        onSubmit={submitToken}
      />
    )
  }

  if (!stats) {
    if (error && error.kind === 'transient') {
      return (
        <div className="mx-auto max-w-lg py-10">
          <Card>
            <CardContent className="space-y-3 p-6 text-center">
              <span className="mx-auto flex size-11 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--ag-unhealthy)_12%,transparent)]">
                <XCircle aria-hidden="true" className="size-5 text-unhealthy" />
              </span>
              <h1 className="text-[16px] font-bold text-ink">Alerts API is unreachable</h1>
              <p className="text-[12.5px] leading-relaxed text-muted">{error.message}</p>
              <p className="text-[11.5px] text-faint">
                The admin session is still valid. Retry, or use a different token.
              </p>
              <div className="flex justify-center gap-2">
                <Button variant="primary" onClick={() => void load()} disabled={loading}>
                  <RefreshCw aria-hidden="true" className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
                  {loading ? 'Retrying…' : 'Retry'}
                </Button>
                <Button variant="ghost" onClick={signOut}>
                  Use a different token
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )
    }
    if (error && error.kind === 'auth') {
      return (
        <AccessPanel
          description="The admin session expired or was rejected. Enter the current ADMIN_TOKEN from the backend environment."
          error={error.message}
          busy={loading}
          tokenInput={tokenInput}
          onTokenInput={setTokenInput}
          onSubmit={submitToken}
          onSignOut={signOut}
        />
      )
    }
    return <DashboardSkeleton />
  }

  const { scheduler, subscribers, events, digests, emails, delivery, alertRules, eventSummary } =
    stats
  const provider = health?.provider ?? null
  const gmail = health?.gmail ?? delivery.gmail
  const assistant = health?.assistant ?? null
  const pendingCount = emails.queued + emails.retryScheduled + emails.sending
  const testRecipientMatches = Boolean(
    gmail.connected &&
      gmail.email &&
      recipient.trim().toLowerCase() === gmail.email.toLowerCase(),
  )
  const deliveryTestReady = Boolean(
    delivery.providerConfigured &&
      delivery.webhook.secretConfigured &&
      delivery.webhook.publicHttps &&
      gmail.connected &&
      gmail.email,
  )
  const lastRunAge = scheduler.lastRun ? formatRelative(scheduler.lastRun.finished_at ?? scheduler.lastRun.started_at) : null
  const healthTone: 'good' | 'warn' =
    scheduler.running &&
    !scheduler.disabled &&
    !emails.paused &&
    emails.failed === 0 &&
    Boolean(
      provider &&
        provider.reachable &&
        provider.apiKeyValid !== false &&
        provider.senderVerified !== false,
    ) &&
    assistant?.probe?.modelAvailable === true &&
    delivery.webhook.secretConfigured &&
    delivery.webhook.publicHttps
      ? 'good'
      : 'warn'

  return (
    <div className="space-y-4">
      {/* ------------------------------ toolbar ------------------------------ */}
      <div className="flex flex-col gap-2 rounded-2xl border border-border bg-surface px-4 py-3 shadow-card sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2 text-[12px] text-muted">
          <span
            className={`size-2 shrink-0 rounded-full ${
              error ? 'bg-moderate' : 'bg-good'
            } ${loading ? 'animate-pulse' : ''}`}
          />
          <span className="truncate">
            {loading
              ? 'Refreshing live data…'
              : lastUpdated
                ? `Live data · updated ${formatRelative(lastUpdated)}`
                : 'Live data'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setAutoRefresh((value) => !value)}
            aria-pressed={autoRefresh}
          >
            <Clock aria-hidden="true" className="size-3.5" />
            Auto-refresh {autoRefresh ? 'on' : 'off'}
          </Button>
          <Button size="sm" variant="primary" onClick={() => void load()} disabled={loading}>
            <RefreshCw aria-hidden="true" className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button size="sm" variant="ghost" onClick={signOut} title="Sign out of the admin session">
            <LogOut aria-hidden="true" className="size-3.5" />
            Sign out
          </Button>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className={`flex flex-col gap-2 rounded-2xl border px-4 py-3 text-[12.5px] sm:flex-row sm:items-center sm:justify-between ${
            error.kind === 'auth'
              ? 'border-[color-mix(in_srgb,var(--ag-unhealthy)_35%,var(--ag-border))] bg-[color-mix(in_srgb,var(--ag-unhealthy)_7%,var(--ag-surface))] text-ink'
              : 'border-[color-mix(in_srgb,var(--ag-moderate)_35%,var(--ag-border))] bg-[color-mix(in_srgb,var(--ag-moderate)_8%,var(--ag-surface))] text-ink'
          }`}
        >
          <span className="flex items-start gap-2">
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-moderate" />
            <span>
              <strong className="font-semibold">
                {error.kind === 'auth' ? 'Admin session rejected.' : 'Live refresh failed.'}
              </strong>{' '}
              {error.message}{' '}
              <span className="text-faint">
                Showing data from {lastUpdated ? formatTime(lastUpdated) : 'the last successful load'}.
              </span>
            </span>
          </span>
          <span className="flex shrink-0 gap-2">
            {error.kind === 'auth' ? (
              <Button size="sm" onClick={signOut}>
                Re-authenticate
              </Button>
            ) : (
              <Button size="sm" onClick={() => void load()} disabled={loading}>
                Retry now
              </Button>
            )}
          </span>
        </div>
      ) : null}

      {gmailNotice ? (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-2xl border border-border bg-surface2 px-4 py-3 text-[12.5px] text-ink"
        >
          <span className="flex items-start gap-2">
            <MailCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand" />
            {gmailNotice}
          </span>
          <button
            type="button"
            onClick={() => setGmailNotice('')}
            className="shrink-0 text-[11.5px] font-semibold text-muted hover:text-ink"
            aria-label="Dismiss Gmail notice"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* ------------------------------- health ------------------------------ */}
      <Card>
        <CardHeader
          title="Alert system health"
          description="Database counters plus live external probes (Brevo, Gemini, Gmail). External checks are cached for one minute server-side."
          action={
            <Badge tone={healthTone}>
              {healthTone === 'good' ? 'Operational' : 'Needs attention'}
            </Badge>
          }
        />
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <HealthTile
            icon={<Activity aria-hidden="true" className="size-4" />}
            label="Scheduler"
            value={
              scheduler.disabled ? 'Disabled' : scheduler.running ? 'Running' : 'Stopped'
            }
            detail={
              scheduler.disabled
                ? 'ALERT_SCHEDULER_DISABLED=1 · no background loop'
                : `every ${Math.round(scheduler.intervalMs / 60_000)} min${
                    scheduler.inFlight ? ' · run in progress' : ''
                  }${scheduler.nextRunAt ? ` · next ${formatTime(scheduler.nextRunAt)}` : ''}`
            }
            tone={scheduler.disabled ? 'warn' : scheduler.running ? 'good' : 'warn'}
          />
          <HealthTile
            icon={<ServerCog aria-hidden="true" className="size-4" />}
            label="Brevo"
            value={
              !provider
                ? health === null
                  ? 'Probe unavailable'
                  : 'Not configured'
                : provider.reachable === false
                  ? 'Unreachable'
                  : provider.apiKeyValid === false
                    ? 'Key rejected'
                    : provider.senderVerified === false
                      ? 'Sender unverified'
                      : 'Connected'
            }
            detail={
              !provider
                ? health === null
                  ? 'the health endpoint could not be reached'
                  : 'set EMAIL_PROVIDER + EMAIL_API_KEY'
                : provider.error
                  ? provider.error
                  : `key valid · sender ${provider.senderVerified ? 'verified' : 'unknown'}${
                      provider.plan ? ` · ${provider.plan} plan` : ''
                    }`
            }
            tone={
              provider &&
              provider.reachable &&
              provider.apiKeyValid !== false &&
              provider.senderVerified !== false
                ? 'good'
                : 'warn'
            }
          />
          <HealthTile
            icon={<Sparkles aria-hidden="true" className="size-4" />}
            label="Gemini assistant"
            value={
              health === null
                ? 'Probe unavailable'
                : !assistant?.configured
                  ? 'Not configured'
                  : assistant.probe
                    ? assistant.probe.modelAvailable
                      ? 'Available'
                      : 'Model unavailable'
                    : 'Configured'
            }
            detail={
              health === null
                ? 'the health endpoint could not be reached'
                : assistant?.probe
                  ? `${assistant.probe.model}${
                      assistant.probe.latencyMs !== null ? ` · ${assistant.probe.latencyMs} ms` : ''
                    }${assistant.probe.error ? ` · ${assistant.probe.error}` : ''}`
                  : assistant?.model ?? 'GEMINI_API_KEY not set'
            }
            tone={assistant?.probe?.modelAvailable ? 'good' : 'warn'}
          />
          <HealthTile
            icon={<MailCheck aria-hidden="true" className="size-4" />}
            label="Gmail verification"
            value={gmail.connected ? 'Connected' : gmail.configured ? 'Not connected' : 'Not configured'}
            detail={
              gmail.connected
                ? `${gmail.email ? maskEmail(gmail.email) : 'account connected'} · read-only${
                    gmail.lastVerifiedAt ? ` · last check ${formatTime(gmail.lastVerifiedAt)}` : ''
                  }`
                : gmail.error ?? 'connect a dedicated test inbox'
            }
            tone={gmail.connected ? 'good' : 'warn'}
          />
        </CardContent>
        <CardContent className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2 lg:grid-cols-4">
          <HealthTile
            icon={<Database aria-hidden="true" className="size-4" />}
            label="Last monitoring run"
            value={scheduler.lastRun ? scheduler.lastRun.status : 'Never'}
            detail={
              scheduler.lastRun
                ? `${scheduler.lastRun.events_detected} event(s)${
                    lastRunAge ? ` · ${lastRunAge}` : ''
                  }${scheduler.lastRun.note ? ` · ${scheduler.lastRun.note}` : ''}`
                : 'no monitoring runs recorded yet'
            }
            tone={scheduler.lastRun?.status === 'success' ? 'good' : 'warn'}
          />
          <HealthTile
            icon={<Mail aria-hidden="true" className="size-4" />}
            label={emails.paused ? 'Email queue (paused)' : 'Email queue'}
            value={`${pendingCount} pending`}
            detail={
              emails.paused
                ? 'Sending paused via ALERT_EMAIL_SEND_PAUSED — queued mail is not sent'
                : `${emails.accepted} accepted · ${emails.delivered} delivered · ${emails.failed} failed`
            }
            tone={emails.paused || emails.failed > 0 ? 'warn' : 'good'}
          />
          <HealthTile
            icon={<CheckCircle2 aria-hidden="true" className="size-4" />}
            label="Gmail arrivals"
            value={`${delivery.diagnostics.gmailInbox} inbox`}
            detail={`${delivery.diagnostics.gmailSpam} in spam · ${delivery.diagnostics.gmailNotFound} not found · ${delivery.diagnostics.gmailUnavailable} unavailable`}
            tone={delivery.diagnostics.gmailSpam > 0 ? 'warn' : 'good'}
          />
          <HealthTile
            icon={<AlertTriangle aria-hidden="true" className="size-4" />}
            label="Provider events"
            value={String(delivery.diagnostics.providerEvents)}
            detail={`${delivery.diagnostics.bounced} bounced · ${delivery.diagnostics.rejected} rejected${
              delivery.diagnostics.providerEventsLastAt
                ? ` · last ${formatRelative(delivery.diagnostics.providerEventsLastAt)}`
                : ''
            }`}
            tone={
              delivery.diagnostics.bounced + delivery.diagnostics.rejected > 0 ? 'warn' : 'good'
            }
          />
        </CardContent>
      </Card>

      {/* ----------------------------- alert rules --------------------------- */}
      <Card>
        <CardHeader
          title="Alert rules in force"
          description="Server-side thresholds. Recovery requires readings below the warning level minus the hysteresis margin."
        />
        <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <RuleTile
            label="Warning"
            value={`${alertRules.warningAqi}–${alertRules.criticalAqi - 1}`}
            detail="US AQI · threshold alert"
            tone="warn"
          />
          <RuleTile
            label="Critical"
            value={`≥ ${alertRules.criticalAqi}`}
            detail="US AQI · escalation alert"
            tone="bad"
          />
          <RuleTile
            label="Recovery"
            value={`< ${alertRules.warningAqi - alertRules.hysteresisAqi}`}
            detail={`hysteresis ${alertRules.hysteresisAqi} AQI`}
            tone="good"
          />
          <RuleTile
            label="Confirmation"
            value={`${alertRules.confirmReadings} readings`}
            detail="consecutive readings before alerting"
            tone="info"
          />
        </CardContent>
      </Card>

      {/* ---------------------------- paused queue --------------------------- */}
      {emails.paused || emails.failed > 0 || emails.testPending > 0 ? (
        <Card>
          <CardHeader
            title="Queue safety notices"
            description="Operational warnings derived from the actual email queue rows."
          />
          <CardContent className="space-y-2">
            {emails.paused ? (
              <Notice tone="warn" icon={<AlertTriangle aria-hidden="true" className="size-4" />}>
                <strong className="font-semibold">Sending is paused.</strong> ALERT_EMAIL_SEND_PAUSED=1
                leaves {pendingCount} message(s) in the queue. Nothing is sent until the pause is
                removed and the process restarts.
              </Notice>
            ) : null}
            {emails.testPending > 0 ? (
              <Notice tone="bad" icon={<XCircle aria-hidden="true" className="size-4" />}>
                <strong className="font-semibold">
                  {emails.testPending} queued message(s) target known test/placeholder addresses.
                </strong>{' '}
                They will most likely hard-bounce if released. Cancel or delete them rather than
                resuming the queue.
              </Notice>
            ) : null}
            {emails.failed > 0 ? (
              <Notice tone="bad" icon={<XCircle aria-hidden="true" className="size-4" />}>
                <strong className="font-semibold">{emails.failed} message(s) failed permanently.</strong>{' '}
                Review the error column in “Recent emails” before retrying.
              </Notice>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {/* ----------------------------- subscribers --------------------------- */}
      <Card>
        <CardHeader
          title="Subscribers"
          description="Verified = email confirmed and still active. Addresses are never included in these aggregates."
          action={<Badge tone="info">{subscribers.active} active</Badge>}
        />
        <CardContent className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <StatTile label="Total" value={subscribers.total} detail={`${subscribers.unsubscribed} unsubscribed`} />
          <StatTile
            label="Verified + active"
            value={subscribers.verified}
            detail={`${subscribers.unverified} awaiting verification`}
            emphasis="good"
          />
          <StatTile
            label="Division coverage"
            value={subscribers.divisionVerified}
            detail={`${subscribers.divisionCoverage} total division signups`}
          />
          <StatTile
            label="All Punjab"
            value={subscribers.allPunjabVerified}
            detail={`${subscribers.allPunjabCoverage} total All-Punjab signups`}
          />
        </CardContent>
        <CardContent className="border-t border-border pt-3">
          <p className="mb-2 text-[10.5px] font-bold uppercase tracking-wide text-faint">
            Verified + active subscribers by division
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {subscribers.divisionCounts.map((division) => (
              <DivisionTile key={division.id} division={division} />
            ))}
            <div className="rounded-xl border border-brand/30 bg-[color-mix(in_srgb,var(--ag-brand)_7%,var(--ag-surface))] px-2.5 py-2">
              <p className="flex items-center gap-1 truncate text-[11.5px] font-semibold text-ink">
                <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0 text-brand" />
                All Punjab
              </p>
              <p className="mt-1 text-[18px] font-bold tabular-nums text-ink">
                {subscribers.allPunjabVerified}
              </p>
              <p className="text-[10.5px] text-muted">verified active</p>
              <p className="mt-0.5 text-[10.5px] text-faint">
                {subscribers.allPunjabCoverage} total signups
              </p>
            </div>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-faint">
            All 10 Punjab divisions are always listed, including divisions with zero subscribers.
          </p>
        </CardContent>
      </Card>

      {/* ------------------------------- events ------------------------------ */}
      <Card>
        <CardHeader
          title="Alert events"
          description="Latest 20 threshold, escalation and recovery events detected by the monitor. Observed time is the reading; detected time is when AirGuard confirmed it."
        />
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Badge tone="neutral">Total {eventSummary.total}</Badge>
            <Badge tone="warn">Active {eventSummary.active}</Badge>
            <Badge tone="info">Threshold {eventSummary.threshold}</Badge>
            <Badge tone="warn">Escalation {eventSummary.escalation}</Badge>
            <Badge tone="good">Recovery {eventSummary.recovery}</Badge>
          </div>
          {events.length === 0 ? (
            <EmptyState
              icon={<Activity aria-hidden="true" className="size-5" />}
              title="No alert events recorded yet"
              description="Events appear here after the monitor confirms consecutive readings above the thresholds."
            />
          ) : (
            <div className="-mx-1 overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-[12.5px]">
                <thead className="text-[10.5px] uppercase tracking-wide text-faint">
                  <tr>
                    <th className="pb-2 pr-3">Division</th>
                    <th className="pb-2 pr-3">Event</th>
                    <th className="pb-2 pr-3">Severity</th>
                    <th className="pb-2 pr-3">US AQI</th>
                    <th className="pb-2 pr-3">Primary</th>
                    <th className="pb-2 pr-3">Status</th>
                    <th className="pb-2 pr-3">Observed</th>
                    <th className="pb-2">Detected</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {events.map((event) => (
                    <tr key={event.id} className="align-top">
                      <td className="py-2 pr-3 font-semibold">{divisionLabel(event.division_id)}</td>
                      <td className="py-2 pr-3">
                        <Badge
                          tone={
                            event.event_type === 'recovery'
                              ? 'good'
                              : event.event_type === 'escalation'
                                ? 'warn'
                                : 'info'
                          }
                        >
                          {event.event_type}
                        </Badge>
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={
                            event.severity === 'critical'
                              ? 'font-bold text-unhealthy'
                              : 'font-semibold text-moderate'
                          }
                        >
                          {event.severity}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-mono tabular-nums">
                        {Math.round(event.aqi_value)}
                      </td>
                      <td className="py-2 pr-3">{event.primary_pollutant}</td>
                      <td className="py-2 pr-3">
                        <Badge tone={event.status === 'active' ? 'warn' : 'neutral'}>
                          {event.status}
                        </Badge>
                      </td>
                      <td className="py-2 pr-3 text-faint" title={event.data_source}>
                        {formatTime(event.observed_at)}
                      </td>
                      <td className="py-2 text-faint">{formatTime(event.detected_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ---------------------------- diagnostics ---------------------------- */}
      <Card>
        <CardHeader
          title="Email diagnostics"
          description="Send one unique test email through Brevo to the pre-approved ALERT_TEST_RECIPIENT, then verify it in the connected Gmail inbox and Spam folder. The server rejects any other address. Polling only reads; it never re-sends."
          action={
            <Badge tone={deliveryTestReady ? 'good' : 'warn'}>
              {deliveryTestReady ? 'Test workflow ready' : 'Prerequisites pending'}
            </Badge>
          }
        />
        <CardContent className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
            <label className="min-w-0 text-[12px] font-semibold text-muted">
              Test recipient
              <input
                type="email"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder="Enter the connected, approved Gmail mailbox"
                className="mt-1 h-10 w-full rounded-xl border border-border bg-surface px-3 text-[12.5px] font-normal text-ink shadow-sm"
              />
            </label>
            <Button
              variant="primary"
              onClick={() => void runTest()}
              disabled={
                testBusy ||
                polling ||
                !deliveryTestReady ||
                !testApproved ||
                !testRecipientMatches
              }
              title={
                deliveryTestReady
                  ? testRecipientMatches
                    ? testApproved
                      ? 'Send exactly one approved test email'
                      : 'Confirm approval first'
                    : 'Recipient must exactly match the connected Gmail mailbox'
                  : 'Requires Brevo, public HTTPS webhook readiness, and connected Gmail'
              }
            >
              <Send aria-hidden="true" className="size-3.5" />
              {testBusy ? 'Sending…' : polling ? 'Verifying…' : 'Send & Verify Test Email'}
            </Button>
          </div>
          <label className="flex items-start gap-2 rounded-xl border border-border bg-surface2/60 px-3 py-2.5 text-[11.5px] leading-relaxed text-muted">
            <input
              type="checkbox"
              checked={testApproved}
              onChange={(event) => setTestApproved(event.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-[var(--ag-brand)]"
            />
            <span>
              I confirm this connected Gmail inbox is approved for one production delivery test.
              The recipient must match the connected mailbox exactly. This does not release the
              subscriber queue.
            </span>
          </label>
          {recipient.trim() && gmail.email && !testRecipientMatches ? (
            <p role="alert" className="text-[11.5px] font-semibold text-unhealthy">
              The test recipient does not match the connected Gmail verification mailbox.
            </p>
          ) : null}
          <p className="text-[11px] leading-relaxed text-faint">
            Test sends call the provider directly, so they are unaffected by the alert-queue pause.
            Explicit approval is required, and a five-minute per-recipient guard reuses concurrent
            or repeated requests. Verification calls are read-only and never send again.
          </p>

          {!delivery.providerConfigured ? (
            <Notice tone="warn" icon={<AlertTriangle aria-hidden="true" className="size-4" />}>
              Brevo is not configured, so no test can be sent. Set <code>EMAIL_PROVIDER=brevo</code>,{' '}
              <code>EMAIL_API_KEY</code> and a verified <code>EMAIL_FROM_ADDRESS</code>, then restart
              the server.
            </Notice>
          ) : null}

          {testNote ? <p className="text-[12px] text-muted">{testNote}</p> : null}
          {testError ? (
            <p role="alert" className="text-[12px] font-semibold text-unhealthy">
              {testError}
            </p>
          ) : null}

          {test ? (
            <div className="rounded-xl border border-border bg-surface2 p-3.5 text-[12.5px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11.5px] text-faint">{test.identifier}</span>
                <TestStatus status={test.status} />
              </div>
              <dl className="mt-2 grid gap-x-4 gap-y-1 text-[11.5px] sm:grid-cols-2">
                <Detail
                  label="Recipient"
                  value={revealEmails ? test.recipient : maskEmail(test.recipient)}
                />
                <Detail label="Brevo message ID" value={test.provider_message_id ?? '—'} />
                <Detail label="Accepted" value={formatTime(test.accepted_at)} />
                <Detail label="Gmail checked" value={formatTime(test.gmail_checked_at)} />
                <Detail label="Gmail location" value={test.gmail_location ?? '—'} />
                <Detail label="Found at" value={formatTime(test.gmail_found_at)} />
              </dl>
              {test.error_message ? (
                <p className="mt-2 text-[11.5px] text-unhealthy">{test.error_message}</p>
              ) : null}
              <p className="mt-2 text-[11px] leading-relaxed text-faint">
                “Accepted by Brevo” only means the API request succeeded. “Delivered” requires a
                Brevo webhook event; “Found in Gmail” requires a real identifier match.
              </p>
            </div>
          ) : null}

          <div>
            <p className="mb-2 text-[10.5px] font-bold uppercase tracking-wide text-faint">
              Recent delivery tests
            </p>
            {delivery.recentTests.length === 0 ? (
              <EmptyState
                icon={<MailCheck aria-hidden="true" className="size-5" />}
                title="No test emails yet"
                description="Use “Send & Verify Test Email” to confirm the Brevo sender and Gmail verification path."
                compact
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left text-[12px]">
                  <thead className="text-[10.5px] uppercase tracking-wide text-faint">
                    <tr>
                      <th className="pb-2 pr-3">Identifier</th>
                      <th className="pb-2 pr-3">Recipient</th>
                      <th className="pb-2 pr-3">Status</th>
                      <th className="pb-2 pr-3">Accepted</th>
                      <th className="pb-2">Gmail checked</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {delivery.recentTests.map((row) => (
                      <tr key={row.id}>
                        <td className="py-2 pr-3 font-mono text-[11px]">{row.identifier}</td>
                        <td className="py-2 pr-3">
                          {revealEmails ? row.recipient : maskEmail(row.recipient)}
                        </td>
                        <td className="py-2 pr-3">
                          <TestStatus status={row.status} />
                        </td>
                        <td className="py-2 pr-3 text-faint">
                          {formatTime(row.accepted_at ?? row.created_at)}
                        </td>
                        <td className="py-2 text-faint">{formatTime(row.gmail_checked_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ------------------------------- Gmail ------------------------------- */}
      <Card>
        <CardHeader
          title="Gmail verification connection"
          description="Official Google OAuth 2.0, read-only. Use a dedicated testing inbox. Brevo sending works with or without this."
          action={
            <Badge tone={gmail.connected ? 'good' : gmail.configured ? 'warn' : 'neutral'}>
              {gmail.connected ? 'Connected' : gmail.configured ? 'Configured' : 'Not configured'}
            </Badge>
          }
        />
        <CardContent className="space-y-2">
          <GmailDetails gmail={gmail} />
          <div className="flex flex-wrap gap-2">
            {gmail.connected ? (
              <Button size="sm" onClick={() => void removeGmail()}>
                Disconnect Gmail
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                onClick={() => void connectGmail()}
                disabled={!gmail.configured}
              >
                <MailCheck aria-hidden="true" className="size-3.5" />
                Connect Gmail verification
              </Button>
            )}
          </div>
          {!gmail.configured ? (
            <div className="rounded-xl border border-border bg-surface2 p-3 text-[11.5px] leading-relaxed text-muted">
              <p className="font-semibold text-ink">Gmail setup required</p>
              <ol className="mt-1 list-decimal space-y-1 pl-4">
                <li>
                  Create/select a Google Cloud project and enable the <strong>Gmail API</strong>.
                </li>
                <li>
                  Configure the OAuth consent screen (External, Testing) and add the test Gmail
                  account as a test user.
                </li>
                <li>
                  Create an <strong>OAuth client ID</strong> of type “Web application”.
                </li>
                <li>
                  Add the authorised redirect URI:{' '}
                  <code className="break-all">{`${window.location.origin}/api/alerts/gmail/callback`}</code>{' '}
                  (production: your HTTPS domain with the same path).
                </li>
                <li>
                  Set <code>GMAIL_CLIENT_ID</code>, <code>GMAIL_CLIENT_SECRET</code>,{' '}
                  <code>GMAIL_REDIRECT_URI</code> and restart the server. Optional:{' '}
                  <code>GMAIL_TOKEN_ENCRYPTION_KEY</code>.
                </li>
                <li>Click “Connect Gmail verification” and approve the read-only scope.</li>
              </ol>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* ------------------------------ webhook ------------------------------ */}
      <Card>
        <CardHeader
          title="Brevo delivery webhooks"
          description="Real delivered/bounced status comes only from Brevo webhook events. Registration requires a public HTTPS origin."
          action={
            <Badge
              tone={
                delivery.webhook.secretConfigured && delivery.webhook.publicHttps ? 'good' : 'warn'
              }
            >
              {delivery.webhook.secretConfigured && delivery.webhook.publicHttps
                ? 'Ready'
                : 'Action required'}
            </Badge>
          }
        />
        <CardContent className="space-y-2">
          <div className="flex flex-col gap-1 rounded-xl border border-border bg-surface2 p-3">
            <span className="text-[10.5px] font-bold uppercase tracking-wide text-faint">
              Callback URL
            </span>
            <code className="break-all font-mono text-[11.5px] text-ink">
              {delivery.webhook.callbackUrl}
            </code>
          </div>
          <ul className="space-y-1 text-[12px] text-muted">
            <li className="flex items-start gap-2">
              <span
                className={
                  delivery.webhook.secretConfigured
                    ? 'font-semibold text-good'
                    : 'font-semibold text-unhealthy'
                }
              >
                {delivery.webhook.secretConfigured ? '✓' : '✗'}
              </span>
              <span>
                <code>BREVO_WEBHOOK_SECRET</code>{' '}
                {delivery.webhook.secretConfigured
                  ? 'is configured; the webhook route is enabled.'
                  : 'is missing; the webhook route rejects every request.'}
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span
                className={
                  delivery.webhook.publicHttps
                    ? 'font-semibold text-good'
                    : 'font-semibold text-unhealthy'
                }
              >
                {delivery.webhook.publicHttps ? '✓' : '✗'}
              </span>
              <span>
                <code>APP_BASE_URL</code>{' '}
                {delivery.webhook.publicHttps
                  ? 'is a public HTTPS origin. Register the webhook with Brevo after deploying.'
                  : 'is not a public HTTPS origin, so Brevo cannot reach this URL. Deploy first, then register.'}
              </span>
            </li>
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <CopyButton value={delivery.webhook.callbackUrl} label="Copy callback URL" />
            <span className="text-[11px] text-faint">
              Dry-run with <code>npm run webhook:register -- --dry-run</code>, then explicitly apply
              after deployment. Registration events: delivered, hardBounce, softBounce, blocked,
              spam, invalid, deferred, opened, click and unsubscribed.
            </span>
          </div>
        </CardContent>
      </Card>

      {/* ------------------------------- digests ----------------------------- */}
      <Card>
        <CardHeader
          title="Combined digests"
          description="All-Punjab subscribers receive one combined digest per monitoring batch. Exact batches and previously included event ids are deduplicated per subscriber."
        />
        <CardContent>
          {digests.length === 0 ? (
            <EmptyState
              icon={<ShieldCheck aria-hidden="true" className="size-5" />}
              title="No combined digests yet"
              description="A digest is created only when a run detects a new non-recovery alert and at least one verified All-Punjab subscriber exists."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-[12.5px]">
                <thead className="text-[10.5px] uppercase tracking-wide text-faint">
                  <tr>
                    <th className="pb-2 pr-3">Digest</th>
                    <th className="pb-2 pr-3">Subscriber</th>
                    <th className="pb-2 pr-3">Events</th>
                    <th className="pb-2 pr-3">Status</th>
                    <th className="pb-2 pr-3">Created</th>
                    <th className="pb-2">Sent</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {digests.map((digest) => (
                    <tr key={digest.id}>
                      <td className="py-2 pr-3 font-mono text-[11.5px] text-faint">
                        {digest.id.slice(0, 8)}…
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11.5px] text-faint">
                        {digest.subscriber_id.slice(0, 8)}…
                      </td>
                      <td className="py-2 pr-3 tabular-nums">{safeCount(digest.included_event_ids)}</td>
                      <td className="py-2 pr-3">
                        <Badge tone={digest.status === 'sent' ? 'good' : 'warn'}>
                          {digest.status}
                        </Badge>
                      </td>
                      <td className="py-2 pr-3 text-faint">{formatTime(digest.created_at)}</td>
                      <td className="py-2 text-faint">{formatTime(digest.sent_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ---------------------------- recent emails -------------------------- */}
      <Card>
        <CardHeader
          title="Recent emails"
          description="Queued and retry rows are listed first so the pending queue is always visible. Accepted ≠ delivered: acceptance is the provider receipt; delivery needs a provider webhook."
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setRevealEmails((value) => !value)}
              aria-pressed={revealEmails}
            >
              {revealEmails ? (
                <EyeOff aria-hidden="true" className="size-3.5" />
              ) : (
                <Eye aria-hidden="true" className="size-3.5" />
              )}
              {revealEmails ? 'Hide recipients' : 'Reveal recipients'}
            </Button>
          }
        />
        <CardContent className="space-y-3">
          <p className="text-[11px] leading-relaxed text-faint">
            Recipients are masked by default. Revealing applies only to this browser session and is
            never sent to or stored on the server.
          </p>

          {emails.pendingByType.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {emails.pendingByType.map((pending) => (
                <Badge key={`${pending.type}-${pending.status}`} tone="warn">
                  {pending.type} · {EMAIL_STATUS_LABEL[pending.status] ?? pending.status} · {pending.n}
                </Badge>
              ))}
            </div>
          ) : null}

          <StatusLegend />

          {emails.recent.length === 0 ? (
            <EmptyState
              icon={<Mail aria-hidden="true" className="size-5" />}
              title="No notifications queued yet"
              description="Welcome, verification and alert emails appear here once a subscriber or alert event creates them."
            />
          ) : (
            <div className="-mx-1 overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-[12.5px]">
                <thead className="text-[10.5px] uppercase tracking-wide text-faint">
                  <tr>
                    <th className="pb-2 pr-3">Type</th>
                    <th className="pb-2 pr-3">Recipient</th>
                    <th className="pb-2 pr-3">Status</th>
                    <th className="pb-2 pr-3">Attempts</th>
                    <th className="pb-2 pr-3">Message ID</th>
                    <th className="pb-2 pr-3">Next attempt</th>
                    <th className="pb-2">Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {emails.recent.map((notification) => (
                    <EmailRowView
                      key={notification.id}
                      notification={notification}
                      reveal={revealEmails}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Subcomponents                                                              */
/* -------------------------------------------------------------------------- */

function AccessPanel({
  description,
  error,
  busy,
  tokenInput,
  onTokenInput,
  onSubmit,
  onSignOut,
}: {
  description: string
  error: string
  busy: boolean
  tokenInput: string
  onTokenInput: (value: string) => void
  onSubmit: (event: React.FormEvent) => void
  onSignOut?: () => void
}) {
  return (
    <div className="mx-auto max-w-md py-10">
      <Card>
        <CardContent className="space-y-3 p-6">
          <div className="flex items-center gap-2">
            <ServerCog aria-hidden="true" className="size-5 text-brand" />
            <h1 className="text-[16px] font-bold text-ink">
              {error ? 'Admin access refused' : 'Admin access required'}
            </h1>
          </div>
          <p className="text-[12.5px] leading-relaxed text-muted">{description}</p>
          {error ? (
            <p role="alert" className="text-[12.5px] font-semibold text-unhealthy">
              {error}
            </p>
          ) : null}
          <form onSubmit={onSubmit} className="flex gap-2">
            <input
              type="password"
              value={tokenInput}
              onChange={(e) => onTokenInput(e.target.value)}
              placeholder="ADMIN_TOKEN"
              autoComplete="off"
              aria-label="Admin token"
              className="h-10 w-full rounded-xl border border-border bg-surface px-3.5 font-mono text-[13px] text-ink shadow-sm hover:border-border-strong"
            />
            <Button type="submit" variant="primary" disabled={!tokenInput.trim() || busy}>
              {busy ? 'Checking…' : 'Unlock'}
            </Button>
          </form>
          {onSignOut ? (
            <button
              type="button"
              onClick={onSignOut}
              className="text-[11.5px] font-semibold text-muted underline-offset-2 hover:text-ink hover:underline"
            >
              Sign out
            </button>
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}

function DashboardSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading admin dashboard">
      <div className="h-[62px] animate-pulse rounded-2xl border border-border bg-surface" />
      <div className="rounded-2xl border border-border bg-surface p-5 shadow-card">
        <div className="h-4 w-40 animate-pulse rounded bg-surface2" />
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="h-[92px] animate-pulse rounded-xl bg-surface2" />
          ))}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="h-[92px] animate-pulse rounded-xl bg-surface2" />
          ))}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-[240px] animate-pulse rounded-2xl border border-border bg-surface" />
        <div className="h-[240px] animate-pulse rounded-2xl border border-border bg-surface" />
      </div>
      <div className="h-[280px] animate-pulse rounded-2xl border border-border bg-surface" />
    </div>
  )
}

type BadgeTone = 'good' | 'warn' | 'bad' | 'info' | 'neutral'

const BADGE_TONE_CLASS: Record<BadgeTone, string> = {
  good: 'bg-[color-mix(in_srgb,var(--ag-good)_13%,transparent)] text-good',
  warn: 'bg-[color-mix(in_srgb,var(--ag-moderate)_14%,transparent)] text-moderate',
  bad: 'bg-[color-mix(in_srgb,var(--ag-unhealthy)_12%,transparent)] text-unhealthy',
  info:
    'bg-[color-mix(in_srgb,var(--ag-brand)_10%,transparent)] text-brand dark:text-[#75aaff]',
  neutral: 'bg-surface2 text-muted',
}

function Badge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${BADGE_TONE_CLASS[tone]}`}
    >
      {children}
    </span>
  )
}

const TILE_TONE_CLASS: Record<BadgeTone, string> = {
  good: 'text-good',
  warn: 'text-moderate',
  bad: 'text-unhealthy',
  info: 'text-brand',
  neutral: 'text-faint',
}

function HealthTile({
  icon,
  label,
  value,
  detail,
  tone,
}: {
  icon: ReactNode
  label: string
  value: string
  detail: string
  tone: 'good' | 'warn'
}) {
  return (
    <div className="rounded-xl border border-border bg-surface p-3.5 shadow-sm">
      <p className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wide text-faint">
        <span className={tone === 'good' ? 'text-good' : 'text-moderate'}>{icon}</span>
        {label}
      </p>
      <p className="mt-1 text-[15px] font-bold text-ink">{value}</p>
      <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{detail}</p>
    </div>
  )
}

function StatTile({
  label,
  value,
  detail,
  emphasis,
}: {
  label: string
  value: number
  detail?: string
  emphasis?: 'good'
}) {
  return (
    <div className="rounded-xl border border-border bg-surface p-3.5 shadow-sm">
      <p className="text-[10.5px] font-bold uppercase tracking-wide text-faint">{label}</p>
      <p
        className={`mt-1 text-[20px] font-bold tabular-nums ${
          emphasis === 'good' ? 'text-good' : 'text-ink'
        }`}
      >
        {value}
      </p>
      {detail ? <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{detail}</p> : null}
    </div>
  )
}

function RuleTile({
  label,
  value,
  detail,
  tone,
}: {
  label: string
  value: string
  detail: string
  tone: BadgeTone
}) {
  return (
    <div className="rounded-xl border border-border bg-surface p-3.5 shadow-sm">
      <p className="text-[10.5px] font-bold uppercase tracking-wide text-faint">{label}</p>
      <p className={`mt-1 text-[17px] font-bold tabular-nums ${TILE_TONE_CLASS[tone]}`}>{value}</p>
      <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{detail}</p>
    </div>
  )
}

function DivisionTile({
  division,
}: {
  division: AdminStats['subscribers']['divisionCounts'][number]
}) {
  return (
    <div className="rounded-xl border border-border bg-surface px-2.5 py-2 shadow-sm">
      <p className="truncate text-[11.5px] font-semibold text-ink" title={division.name}>
        {division.name}
      </p>
      <p className="mt-1 text-[18px] font-bold tabular-nums text-ink">{division.verifiedActive}</p>
      <p className="text-[10.5px] text-muted">verified active</p>
      {division.unverifiedActive > 0 ? (
        <p className="mt-0.5 text-[10.5px] font-semibold text-moderate">
          {division.unverifiedActive} awaiting verification
        </p>
      ) : (
        <p className="mt-0.5 text-[10.5px] text-faint">{division.active} active total</p>
      )}
    </div>
  )
}

function Notice({
  tone,
  icon,
  children,
}: {
  tone: 'warn' | 'bad'
  icon: ReactNode
  children: ReactNode
}) {
  const toneClass =
    tone === 'bad'
      ? 'border-[color-mix(in_srgb,var(--ag-unhealthy)_30%,var(--ag-border))] bg-[color-mix(in_srgb,var(--ag-unhealthy)_6%,var(--ag-surface))]'
      : 'border-[color-mix(in_srgb,var(--ag-moderate)_30%,var(--ag-border))] bg-[color-mix(in_srgb,var(--ag-moderate)_7%,var(--ag-surface))]'
  const iconClass = tone === 'bad' ? 'text-unhealthy' : 'text-moderate'
  return (
    <div className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-[12px] leading-relaxed text-ink ${toneClass}`}>
      <span className={`mt-0.5 shrink-0 ${iconClass}`}>{icon}</span>
      <span>{children}</span>
    </div>
  )
}

function EmptyState({
  icon,
  title,
  description,
  compact,
}: {
  icon: ReactNode
  title: string
  description: string
  compact?: boolean
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border bg-surface2/60 px-4 text-center ${
        compact ? 'py-5' : 'py-8'
      }`}
    >
      <span className="text-faint">{icon}</span>
      <p className="text-[12.5px] font-semibold text-ink">{title}</p>
      <p className="max-w-md text-[11.5px] leading-relaxed text-muted">{description}</p>
    </div>
  )
}

function EmailRowView({ notification, reveal }: { notification: EmailRow; reveal: boolean }) {
  const testAddress = isTestAddress(notification.email)
  const pending =
    notification.status === 'queued' ||
    notification.status === 'retry_scheduled' ||
    notification.status === 'sending'
  return (
    <tr className="align-top">
      <td className="py-2 pr-3 font-semibold">{notification.notification_type}</td>
      <td className="py-2 pr-3">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[11.5px]">
            {reveal ? notification.email : maskEmail(notification.email)}
          </span>
          {testAddress ? (
            <Badge tone="warn">
              <span title="Known test/placeholder address — likely to hard-bounce if released.">
                test
              </span>
            </Badge>
          ) : null}
          {notification.subscriber_active === 0 ? <Badge tone="bad">inactive</Badge> : null}
          {notification.subscriber_verified === 0 ? <Badge tone="warn">unverified</Badge> : null}
          {notification.duplicate_risk === 1 ? (
            <Badge tone="warn">
              <span title="Recovered after a crash: the provider may already have accepted this message, so a retry can duplicate it.">
                duplicate risk
              </span>
            </Badge>
          ) : null}
        </span>
      </td>
      <td className="py-2 pr-3">
        <Badge tone={emailStatusTone(notification.status)}>
          {EMAIL_STATUS_LABEL[notification.status] ?? notification.status}
        </Badge>
        {pending && notification.next_attempt_at ? (
          <p className="mt-1 text-[10.5px] text-faint">
            next {formatTime(notification.next_attempt_at)}
          </p>
        ) : null}
      </td>
      <td className="py-2 pr-3 tabular-nums text-muted">{notification.attempts}</td>
      <td className="py-2 pr-3 font-mono text-[11px] text-faint">
        {notification.provider_message_id ?? '—'}
      </td>
      <td className="py-2 pr-3 text-faint">{formatTime(notification.next_attempt_at)}</td>
      <td className="py-2 text-[11.5px] text-muted">
        {notification.error_message ? (
          <span className="line-clamp-2 break-words" title={notification.error_message}>
            {notification.error_message}
          </span>
        ) : (
          ''
        )}
      </td>
    </tr>
  )
}

function StatusLegend() {
  const entries: Array<{ status: string; tone: BadgeTone; meaning: string }> = [
    { status: 'queued', tone: 'warn', meaning: 'Waiting for the worker; not sent yet.' },
    { status: 'retry_scheduled', tone: 'warn', meaning: 'Transient provider error; automatic retry pending.' },
    { status: 'sending', tone: 'warn', meaning: 'Claimed by a worker; stale claims recover after 15 min.' },
    { status: 'accepted', tone: 'info', meaning: 'Provider receipt only — NOT proof of delivery.' },
    { status: 'delivered', tone: 'good', meaning: 'Confirmed by a Brevo delivery webhook.' },
    { status: 'bounced', tone: 'bad', meaning: 'Hard bounce reported by the provider.' },
    { status: 'rejected', tone: 'bad', meaning: 'Provider refused the message (invalid/blocked).' },
    { status: 'failed', tone: 'bad', meaning: 'Permanent failure after retries.' },
    { status: 'canceled', tone: 'neutral', meaning: 'Superseded or manually cancelled.' },
  ]
  return (
    <details className="rounded-xl border border-border bg-surface2/70 px-3 py-2" open>
      <summary className="cursor-pointer text-[11.5px] font-bold text-ink">
        How to read delivery statuses
      </summary>
      <dl className="mt-2 grid gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {entries.map((entry) => (
          <div key={entry.status} className="flex items-start gap-1.5">
            <dt className="mt-0.5 shrink-0">
              <Badge tone={entry.tone}>{EMAIL_STATUS_LABEL[entry.status]}</Badge>
            </dt>
            <dd className="text-[11px] leading-relaxed text-muted">{entry.meaning}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

function safeCount(jsonIds: string): string {
  try {
    const ids = JSON.parse(jsonIds) as unknown[]
    return String(ids.length)
  } catch {
    return '?'
  }
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[10.5px] uppercase tracking-wide text-faint">{label}</dt>
      <dd className="break-all font-mono text-[11.5px] text-ink">{value}</dd>
    </div>
  )
}

function TestStatus({ status }: { status: DeliveryTest['status'] }) {
  const good = status === 'gmail_inbox' || status === 'delivered'
  const bad = status === 'api_failed' || status === 'gmail_not_found' || status === 'gmail_unavailable'
  const tone: BadgeTone = good ? 'good' : bad ? 'bad' : 'warn'
  return <Badge tone={tone}>{TEST_STATUS_LABEL[status]}</Badge>
}

function GmailDetails({ gmail }: { gmail: GmailStatus }) {
  return (
    <dl className="grid gap-x-4 gap-y-1 text-[12px] sm:grid-cols-2">
      <Detail
        label="Status"
        value={
          gmail.connected
            ? 'Connected (read-only)'
            : gmail.configured
              ? 'Configured, not connected'
              : 'Not configured'
        }
      />
      <Detail label="Mailbox" value={gmail.email ? maskEmail(gmail.email) : '—'} />
      <Detail
        label="Scope"
        value={gmail.scope ?? 'https://www.googleapis.com/auth/gmail.readonly'}
      />
      <Detail label="Connected at" value={formatTime(gmail.connectedAt)} />
      <Detail label="Last search" value={formatTime(gmail.lastVerifiedAt)} />
      <Detail label="Configuration error" value={gmail.error ?? '—'} />
    </dl>
  )
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2_000)
    } catch {
      setCopied(false)
    }
  }, [value])
  return (
    <Button size="sm" variant="secondary" onClick={() => void copy()}>
      {copied ? (
        <CheckCircle2 aria-hidden="true" className="size-3.5 text-good" />
      ) : (
        <Copy aria-hidden="true" className="size-3.5" />
      )}
      {copied ? 'Copied' : label}
    </Button>
  )
}
