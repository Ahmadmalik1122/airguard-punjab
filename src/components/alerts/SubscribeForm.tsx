import { useState } from 'react'
import { CheckCircle2, ChevronDown, Landmark, Loader2, MapPin, ShieldCheck, Undo2 } from 'lucide-react'
import { CITIES } from '@/data/cities'
import { AlertPreferencesEditor } from './AlertPreferences'
import { subscribe, resendVerification, AlertsApiError, type SubscribeInput } from '@/services/alertsApi'

/**
 * "Subscribe to Air Quality Alerts" — full registration UI.
 *
 * Two mutually exclusive coverage options enforced by contract here AND by
 * validation on the server:
 *   A. Specific Division → shows the 10-division dropdown (required)
 *   B. All Punjab divisions → no division selection needed
 *
 * A live summary card previews the subscription before submission, and the
 * form states (loading / success / error) are fully handled.
 */

export interface SubscriptionSuccessInfo {
  message: string
  email: string
  onResend: () => Promise<string>
  resent: string | null
}

export function SubscribeSection() {
  return (
    <div id="subscribe" data-testid="subscribe-section">
      <p className="text-[13px] text-muted">
        Email alerts are automated from the CAMS model dataset — get notified before smog episodes
        reach your division.
      </p>
      <SubscribeForm />
    </div>
  )
}

export function SubscribeForm() {
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [coverageType, setCoverageType] = useState<'division' | 'all'>('division')
  const [selectedDivision, setSelectedDivision] = useState('lahore')
  const [severityLevels, setSeverityLevels] = useState<Array<'warning' | 'critical'>>([
    'warning',
    'critical',
  ])
  const [recoveryEnabled, setRecoveryEnabled] = useState(true)
  const [consent, setConsent] = useState(false)
  const [status, setStatus] = useState<'idle' | 'submitting' | 'success'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<SubscriptionSuccessInfo | null>(null)

  const toggleSeverity = (level: 'warning' | 'critical') => {
    setSeverityLevels((prev) => {
      const next = prev.includes(level) ? prev.filter((l) => l !== level) : [...prev, level]
      return next.length === 0 ? prev : next
    })
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (fullName.trim().length < 2) {
      setError('Please enter your full name.')
      return
    }
    if (!/^[^\s@]{1,64}@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email.trim())) {
      setError('Please enter a valid email address.')
      return
    }
    if (severityLevels.length === 0) {
      setError('Select at least one alert severity.')
      return
    }
    if (!consent) {
      setError('Please confirm consent to receive automated email alerts.')
      return
    }

    const payload: SubscribeInput = {
      fullName: fullName.trim(),
      email: email.trim(),
      coverageType,
      selectedDivision: coverageType === 'division' ? selectedDivision : undefined,
      severityLevels,
      recoveryEnabled,
      consent: true,
    }
    setStatus('submitting')
    try {
      const res = await subscribe(payload)
      const emailR = payload.email
      setSuccess({
        message: res.message,
        email: emailR,
        onResend: () => resendVerification(emailR).then((r) => r.message),
        resent: null,
      })
      setStatus('success')
    } catch (err) {
      setStatus('idle')
      setError(err instanceof AlertsApiError ? err.message : 'Submission failed. Please try again.')
    }
  }

  if (status === 'success' && success) {
    return <SubscriptionSuccess info={success} />
  }

  return (
    <form onSubmit={submit} className="grid gap-5 md:grid-cols-[minmax(0,1fr)_290px]">
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-semibold text-muted">Full Name</span>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Ahmad Raza"
              autoComplete="name"
              maxLength={80}
              className="h-10 rounded-xl border border-border bg-surface px-3.5 text-[13px] font-medium text-ink shadow-sm hover:border-border-strong focus-visible:outline-2"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-semibold text-muted">Email Address</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              maxLength={254}
              className="h-10 rounded-xl border border-border bg-surface px-3.5 text-[13px] font-medium text-ink shadow-sm hover:border-border-strong focus-visible:outline-2"
            />
          </label>
        </div>

        <CoverageSelector value={coverageType} onChange={setCoverageType} />
        {coverageType === 'division' ? (
          <DivisionDropdown value={selectedDivision} onChange={setSelectedDivision} />
        ) : (
          <p className="text-[12.5px] text-muted">
            You'll receive qualifying alerts from all 10 supported divisions, combined into a
            single email per alert batch.
          </p>
        )}

        <AlertPreferencesEditor
          severityLevels={severityLevels}
          recoveryEnabled={recoveryEnabled}
          onToggleSeverity={toggleSeverity}
          onChangeRecovery={setRecoveryEnabled}
        />

        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border bg-surface p-3 shadow-sm">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            className="mt-0.5 size-4 accent-[color:var(--ag-brand)]"
          />
          <span className="text-[12.5px] leading-relaxed text-muted">
            I consent to receive automated air-quality alert emails for the coverage I selected. I
            understand alerts are based on{' '}
            <strong className="text-ink">CAMS model estimates</strong>{' '}
            (not ground-station measurements) and I can unsubscribe at any time.
          </span>
        </label>

        {error ? (
          <p role="alert" className="text-[12.5px] font-semibold text-unhealthy">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={status === 'submitting'}
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand px-4 text-[13px] font-semibold text-white shadow-[0_10px_22px_-12px_rgba(23,101,232,0.85)] transition-all hover:bg-brand-strong disabled:opacity-50 dark:text-[#07172c]"
        >
          {status === 'submitting' ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <ShieldCheck aria-hidden="true" className="size-4" />}
          {status === 'submitting' ? 'Submitting…' : 'Subscribe to Alerts'}
        </button>
      </div>

      {/* Summary preview */}
      <aside className="h-fit rounded-2xl border border-border bg-surface p-4 shadow-card">
        <p className="text-[11px] font-bold uppercase tracking-wide text-faint">Your subscription</p>
        <dl className="mt-3 space-y-2.5 text-[12.5px]">
          <SummaryRow label="Name" value={fullName.trim() || '—'} />
          <SummaryRow label="Email" value={email.trim() || '—'} />
          <SummaryRow
            label="Coverage"
            value={
              coverageType === 'all' ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-brand">
                  <Landmark aria-hidden="true" className="size-3.5" /> All Punjab divisions
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-semibold text-brand">
                  <MapPin aria-hidden="true" className="size-3.5" />
                  {CITIES.find((c) => c.id === selectedDivision)?.name}
                </span>
              )
            }
          />
          <SummaryRow
            label="Severities"
            value={
              severityLevels.length === 0 ? (
                <span className="text-unhealthy">None selected</span>
              ) : (
                severityLevels
                  .map((l) => (l === 'critical' ? 'Critical' : 'Warning'))
                  .join(' + ')
              )
            }
          />
          <SummaryRow label="Recovery notes" value={recoveryEnabled ? 'On' : 'Off'} />
        </dl>
        <p className="mt-3 border-t border-border pt-2.5 text-[11px] leading-relaxed text-faint">
          Only verified emails receive alerts. Values are model estimates from CAMS via Open-Meteo.
        </p>
      </aside>
    </form>
  )
}

function SummaryRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-faint">{label}</dt>
      <dd className="truncate text-right font-semibold text-ink">{value}</dd>
    </div>
  )
}

export function CoverageSelector({
  value,
  onChange,
}: {
  value: 'division' | 'all'
  onChange: (v: 'division' | 'all') => void
}) {
  return (
    <fieldset className="grid gap-2 sm:grid-cols-2">
      <legend className="sr-only">Alert coverage</legend>
      <CoverageOption
        checked={value === 'division'}
        title="Specific division"
        description="Alerts only for one selected division."
        onSelect={() => onChange('division')}
        icon={<MapPin aria-hidden="true" className="size-4" />}
      />
      <CoverageOption
        checked={value === 'all'}
        title="All Punjab divisions"
        description="Combined digest for all 10 divisions."
        onSelect={() => onChange('all')}
        icon={<Landmark aria-hidden="true" className="size-4" />}
      />
    </fieldset>
  )
}

function CoverageOption({
  checked,
  title,
  description,
  onSelect,
  icon,
}: {
  checked: boolean
  title: string
  description: string
  onSelect: () => void
  icon: React.ReactNode
}) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 shadow-sm transition-colors ${
        checked ? 'border-brand bg-brand/5' : 'border-border bg-surface hover:border-border-strong'
      }`}
    >
      <input type="radio" name="coverage" checked={checked} onChange={onSelect} className="mt-0.5 size-4 accent-[color:var(--ag-brand)]" />
      <span>
        <span className="flex items-center gap-1.5 text-[13px] font-bold text-ink">
          <span className="text-brand">{icon}</span>
          {title}
        </span>
        <span className="mt-0.5 block text-[11.5px] text-muted">{description}</span>
      </span>
    </label>
  )
}

export function DivisionDropdown({
  value,
  onChange,
}: {
  value: string
  onChange: (v: string) => void
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[11.5px] font-semibold text-muted">Division</span>
      <span className="relative">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-10 w-full appearance-none rounded-xl border border-border bg-surface px-3.5 pr-9 text-[13px] font-medium text-ink shadow-sm hover:border-border-strong focus-visible:outline-2"
        >
          {CITIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} — {c.division}
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
      </span>
    </label>
  )
}

export function SubscriptionSuccess({ info }: { info: SubscriptionSuccessInfo }) {
  const [resent, setResent] = useState<string | null>(info.resent)
  const [resending, setResending] = useState(false)
  return (
    <div className="rounded-2xl border border-good/30 bg-good/10 p-5" role="status">
      <p className="flex items-center gap-2 text-[14px] font-bold text-ink">
        <SuccessIcon aria-hidden="true" className="size-5" />
        Subscription received
      </p>
      <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{info.message}</p>
      <p className="mt-2 text-[12.5px] text-muted">
        Sent to <strong className="text-ink">{info.email}</strong>. Didn't arrive? Check spam, or
        resend below.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={resending}
          onClick={async () => {
            setResending(true)
            try {
              setResent(await info.onResend())
            } catch {
              setResent('Please wait a minute before requesting another verification email.')
            } finally {
              setResending(false)
            }
          }}
          className="inline-flex h-9 items-center gap-2 rounded-xl border border-border bg-surface px-3 text-[12.5px] font-semibold text-ink hover:border-border-strong disabled:opacity-50"
        >
          {resending ? <Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> : <Undo2 aria-hidden="true" className="size-3.5" />}
          Resend verification
        </button>
        {resent ? <span className="text-[12px] text-muted">{resent}</span> : null}
      </div>
    </div>
  )
}

function SuccessIcon(props: React.SVGProps<SVGSVGElement>) {
  return <CheckCircle2 {...props} />
}

