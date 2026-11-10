import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CheckCircle2, Loader2, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { AlertPreferencesEditor } from '@/components/alerts/AlertPreferences'
import { CITIES } from '@/data/cities'
import {
  fetchManage,
  updateSubscription,
  type SubscriptionProfile,
} from '@/services/alertsApi'

/**
 * Subscription management page (/manage?token=<manage token>).
 * The token is a server-issued, expiring hash reference — the UI only relays
 * edits; the backend enforces every change.
 */
export function ManagePage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [state, setState] = useState<'loading' | 'ready' | 'error'>(token ? 'loading' : 'error')
  const [error, setError] = useState('The manage link is missing its token.')
  const [profile, setProfile] = useState<SubscriptionProfile | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    if (!token) return
    fetchManage(token)
      .then((res) => {
        setProfile(res.profile)
        setState('ready')
      })
      .catch((e: Error) => {
        setError(e.message)
        setState('error')
      })
  }, [token])

  const save = useCallback(
    async (patch: Parameters<typeof updateSubscription>[1]) => {
      if (!token || !profile) return
      setSaving(true)
      setSaved(null)
      setSaveError(null)
      try {
        const res = await updateSubscription(token, patch)
        setProfile(res.profile)
        setSaved('Preferences saved — they apply from the next alert on.')
      } catch (e) {
        setSaveError(e instanceof Error ? e.message : 'Update failed. Please try again.')
      } finally {
        setSaving(false)
      }
    },
    [token, profile],
  )

  if (!token || state === 'error') {
    return (
      <ErrorState
        title="Manage link invalid"
        message={error}
        hint="Manage links expire for your safety. Subscribe again from the dashboard to receive a fresh link."
      />
    )
  }
  if (state === 'loading' || !profile) {
    return (
      <div className="flex h-48 items-center justify-center">
        <Loader2 aria-hidden="true" className="size-8 animate-spin text-brand" />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Your subscription"
          description="Change coverage, severities and recovery notes."
        />
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <InfoRow label="Name" value={profile.fullName} />
            <InfoRow label="Email" value={profile.email} />
            <InfoRow
              label="Status"
              value={profile.isActive && profile.emailVerified ? 'Active and verified' : 'Inactive'}
            />
            <InfoRow
              label="Coverage"
              value={
                profile.coverageType === 'all'
                  ? 'All Punjab divisions'
                  : (CITIES.find((c) => c.id === profile.selectedDivision)?.name ?? '—')
              }
            />
          </div>

          <fieldset className="flex flex-wrap items-center gap-2">
            <legend className="w-full text-[11.5px] font-semibold text-muted">Coverage</legend>
            <Button
              size="sm"
              variant={profile.coverageType === 'division' ? 'primary' : 'secondary'}
              disabled={saving || profile.coverageType === 'division'}
              onClick={() => void save({ coverageType: 'division', selectedDivision: profile.selectedDivision ?? 'lahore' })}
            >
              Specific division
            </Button>
            <Button
              size="sm"
              variant={profile.coverageType === 'all' ? 'primary' : 'secondary'}
              disabled={saving || profile.coverageType === 'all'}
              onClick={() => void save({ coverageType: 'all' })}
            >
              All Punjab divisions
            </Button>
          </fieldset>

          {profile.coverageType === 'division' ? (
            <label className="flex flex-col gap-1.5">
              <span className="text-[11.5px] font-semibold text-muted">Selected division</span>
              <select
                value={profile.selectedDivision ?? ''}
                onChange={(e) => void save({ selectedDivision: e.target.value })}
                className="h-10 w-full appearance-none rounded-xl border border-border bg-surface px-3.5 pr-9 text-[13px] font-medium text-ink shadow-sm hover:border-border-strong focus-visible:outline-2 sm:w-80"
              >
                {CITIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} — {c.division}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="text-[12.5px] text-muted">
              All Punjab subscribers get one combined digest per notification batch covering every
              affected division.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader title="Alert severities" description="Which severities do you want in your inbox?" />
        <CardContent>
          <AlertPreferencesEditor
            severityLevels={profile.preferences.severityLevels}
            recoveryEnabled={profile.preferences.recoveryEnabled}
            onToggleSeverity={(level) => {
              const next = profile.preferences.severityLevels.includes(level)
                ? profile.preferences.severityLevels.filter((l) => l !== level)
                : [...profile.preferences.severityLevels, level]
              if (next.length > 0) void save({ severityLevels: next })
            }}
            onChangeRecovery={(enabled) => void save({ recoveryEnabled: enabled })}
          />
          {saving ? (
            <p className="mt-3 flex items-center gap-2 text-[12px] text-muted">
              <Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> Saving…
            </p>
          ) : null}
          {saved ? (
            <p className="mt-3 flex items-center gap-2 text-[12.5px] font-semibold text-good">
              <CheckCircle2 aria-hidden="true" className="size-4" /> {saved}
            </p>
          ) : null}
          {saveError ? (
            <p role="alert" className="mt-3 text-[12.5px] font-semibold text-unhealthy">
              {saveError}
            </p>
          ) : null}
          <p className="mt-4 border-t border-border pt-3 text-[11.5px] text-faint">
            Unsubscribe any time from the secure link in your alert emails — it takes effect
            immediately on the server and cancels queued notifications.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-3 shadow-sm">
      <p className="text-[10.5px] font-bold uppercase tracking-wide text-faint">{label}</p>
      <p className="mt-0.5 truncate text-[13px] font-semibold text-ink">{value}</p>
    </div>
  )
}

function ErrorState({ title, message, hint }: { title: string; message: string; hint: string }) {
  return (
    <div className="mx-auto max-w-md py-10">
      <Card>
        <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
          <ShieldAlert aria-hidden="true" className="size-9 text-unhealthy" />
          <h1 className="text-[17px] font-bold text-ink">{title}</h1>
          <p className="text-[13px] text-muted">{message}</p>
          <p className="text-[12px] text-faint">{hint}</p>
        </CardContent>
      </Card>
    </div>
  )
}
