import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Bell, BellOff, BellRing, Check, CheckCheck, Mail, Save, Settings2, Siren, Trash2, TriangleAlert, Undo2, X } from 'lucide-react'
import { useServiceData } from '@/hooks/useServiceData'
import { useUi } from '@/state/ui'
import { getCitiesExplorer, peekDataset, type CityExplorerData } from '@/services/airQualityService'
import { buildActiveAlerts, buildHistoryAlerts, evaluateThresholds, forecastPeakAlerts } from '@/data/alerts'
import {
  loadAlertState,
  saveAlertState,
  loadThresholds,
  saveThresholds,
  loadNotifPrefs,
  saveNotifPrefs,
  type AlertState,
} from '@/services/preferences'
import type { AlertSeverity, AppAlert, NotificationPrefs, Thresholds } from '@/types'
import { timeAgo } from '@/lib/format'
import { Card, CardHeader, CardContent } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Badge'
import { SectionTitle } from '@/components/ui/SectionTitle'
import { SubscribeSection } from '@/components/alerts/SubscribeForm'
import { SkeletonCard, ErrorState, EmptyState } from '@/components/ui/States'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { SelectField } from '@/components/ui/SelectField'
import { TextField } from '@/components/ui/TextField'
import { Button } from '@/components/ui/Button'

type Tab = 'active' | 'history' | 'settings' | 'email'

const SEVERITY_ORDER: Record<AlertSeverity, number> = { critical: 0, warning: 1, watch: 2 }

const SEVERITY_META: Record<AlertSeverity, { color: string; label: string; icon: typeof Bell }> = {
  critical: { color: 'var(--ag-hazardous)', label: 'Critical', icon: Siren },
  warning: { color: 'var(--ag-unhealthy)', label: 'Warning', icon: TriangleAlert },
  watch: { color: 'var(--ag-moderate)', label: 'Watch', icon: Bell },
}

function AlertCard({
  alert,
  unread,
  onAcknowledge,
  onDismiss,
  onRestore,
}: {
  alert: AppAlert
  unread: boolean
  onAcknowledge: (id: string) => void
  onDismiss: (id: string) => void
  onRestore?: (id: string) => void
}) {
  const meta = SEVERITY_META[alert.severity]
  const Icon = meta.icon
  const originLabel =
    alert.origin === 'threshold' ? 'Threshold crossing' : alert.origin === 'forecast' ? 'Forecast peak (model)' : 'System notice'

  return (
    <article
      className={`relative overflow-hidden rounded-2xl border p-4 shadow-card transition-colors ${
        unread
          ? 'border-[color-mix(in_srgb,var(--ag-brand)_28%,transparent)] bg-brand-soft/70'
          : 'border-border bg-surface'
      }`}
      aria-label={alert.title}
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-1"
        style={{ backgroundColor: meta.color }}
      />
      <div className="flex items-start gap-3">
        <span
          className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl"
          style={{ backgroundColor: `color-mix(in srgb, ${meta.color} 12%, transparent)`, color: meta.color }}
        >
          <Icon aria-hidden="true" className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[13.5px] font-semibold">{alert.title}</span>
            <span
              className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide"
              style={{ color: meta.color, backgroundColor: `color-mix(in srgb, ${meta.color} 12%, transparent)` }}
            >
              {meta.label}
            </span>
            {unread && (
              <span className="rounded-full bg-brand px-2 py-0.5 text-[10.5px] font-semibold text-white dark:text-[#07172c]">
                New
              </span>
            )}
          </div>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{alert.message}</p>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-faint">
            <span>{originLabel}</span>
            <span>· {alert.pollutantLabel}</span>
            <span>· {timeAgo(alert.t)}</span>
            <Link to={`/cities/${alert.cityId}`} className="font-medium text-brand hover:text-brand-strong">
              View {alert.cityName}
            </Link>
          </p>
        </div>
        <div className="flex shrink-0 gap-1.5">
          {onRestore ? (
            <Button size="sm" variant="ghost" aria-label="Restore" onClick={() => onRestore(alert.id)}>
              <Undo2 className="size-3.5" />
              <span className="hidden sm:inline">Restore</span>
            </Button>
          ) : (
            <>
              {unread && (
                <Button size="sm" variant="ghost" aria-label="Acknowledge" onClick={() => onAcknowledge(alert.id)}>
                  <Check className="size-3.5" />
                  <span className="hidden sm:inline">Acknowledge</span>
                </Button>
              )}
              <Button size="sm" variant="ghost" aria-label="Dismiss" onClick={() => onDismiss(alert.id)}>
                <X className="size-3.5" />
                <span className="hidden sm:inline">Dismiss</span>
              </Button>
            </>
          )}
        </div>
      </div>
    </article>
  )
}

function AlertsSkeleton() {
  return (
    <div className="space-y-4">
      <SkeletonCard className="h-16" />
      <SkeletonCard className="h-40" />
      <SkeletonCard className="h-40" />
      <SkeletonCard className="h-40" />
    </div>
  )
}

function NotificationToggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string
  description: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <p className="text-[13px] font-semibold">{label}</p>
        <p className="mt-0.5 text-[12px] text-muted">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${checked ? 'bg-brand' : 'bg-border-strong'}`}
      >
        <span
          aria-hidden="true"
          className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-[left] ${checked ? 'left-[22px]' : 'left-0.5'}`}
        />
      </button>
    </div>
  )
}

export function AlertsPage() {
  const { refreshKey } = useUi()
  const location = useLocation()
  const [tab, setTab] = useState<Tab>(() => (location.hash === '#subscribe' ? 'email' : 'active'))
  const [alertState, setAlertState] = useState<AlertState>(() => loadAlertState())
  const [thresholds, setThresholds] = useState<Thresholds>(() => loadThresholds())
  const [prefs, setPrefs] = useState<NotificationPrefs>(() => loadNotifPrefs())

  // Deep links (/alerts#subscribe — used by emails and the verification page)
  // open the Email alerts tab and scroll to the subscription form.
  useEffect(() => {
    if (location.hash !== '#subscribe') return
    setTab('email')
    const timer = window.setTimeout(() => {
      document.getElementById('subscribe')?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    }, 80)
    return () => window.clearTimeout(timer)
  }, [location.hash])

  const { data, loading, error, reload } = useServiceData<CityExplorerData>(
    (signal) => getCitiesExplorer(signal),
    [refreshKey],
  )

  /* ---------- Derived data (hooks before any conditional return) ---------- */
  const acknowledged = alertState.acknowledged
  const dismissed = alertState.dismissed

  const active = useMemo(() => {
    if (!data) return []
    const ds = peekDataset()
    if (!ds) return []
    const list = [...buildActiveAlerts(ds), ...(prefs.thresholdPush ? forecastPeakAlerts(ds) : [])]
    return list
      .filter((a) => !dismissed.includes(a.id))
      .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.t - a.t)
      .slice(0, 8)
  }, [data, dismissed, prefs.thresholdPush])

  const history = useMemo(() => {
    if (!data) return []
    const ds = peekDataset()
    if (!ds) return []
    return [...buildHistoryAlerts(ds), ...forecastPeakAlerts(ds).slice(0, 4)].sort((a, b) => b.t - a.t)
  }, [data])

  const breaches = useMemo(() => (data ? evaluateThresholds(data.cities, thresholds) : []), [data, thresholds])

  const unreadCount = active.filter((a) => !acknowledged.includes(a.id)).length

  /* ------------------------------ actions ------------------------------ */
  const persistAlerts = (next: AlertState) => {
    setAlertState(next)
    saveAlertState(next)
    // Notify the shell so the sidebar unread badge updates.
    window.dispatchEvent(new Event('ag:alert-state'))
  }
  const acknowledge = (id: string) => {
    if (!acknowledged.includes(id)) persistAlerts({ ...alertState, acknowledged: [...acknowledged, id] })
  }
  const dismiss = (id: string) => {
    persistAlerts({
      acknowledged: acknowledged.filter((a) => a !== id),
      dismissed: [...dismissed, id],
    })
  }
  const restore = (id: string) => {
    persistAlerts({
      acknowledged: acknowledged.filter((a) => a !== id),
      dismissed: dismissed.filter((a) => a !== id),
    })
  }
  const acknowledgeAll = () => {
    const ids = new Set([...acknowledged, ...active.map((a) => a.id)])
    persistAlerts({ acknowledged: [...ids], dismissed })
  }
  const updateThreshold = (patch: Partial<Thresholds>) => {
    const next = { ...thresholds, ...patch }
    setThresholds(next)
    saveThresholds(next)
  }
  const updatePrefs = (patch: Partial<NotificationPrefs>) => {
    const next = { ...prefs, ...patch }
    setPrefs(next)
    saveNotifPrefs(next)
  }

  /* ------------------------------- render ------------------------------ */
  if (loading && !data) return <AlertsSkeleton />
  if (error) {
    return <ErrorState title="Couldn't load alerts" message={error.message} onRetry={reload} className="min-h-[60vh]" />
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<Tab>
          ariaLabel="Alerts section"
          size="md"
          options={[
            { value: 'active', label: unreadCount > 0 ? `Active · ${unreadCount} new` : `Active (${active.length})` },
            { value: 'history', label: `History (${history.length})` },
            { value: 'settings', label: 'Settings' },
            { value: 'email', label: 'Email alerts' },
          ]}
          value={tab}
          onChange={(v) => setTab(v as Tab)}
        />
        <Chip tone="brand" className="max-w-full whitespace-normal text-left">
          <BellRing aria-hidden="true" className="size-3 shrink-0" />
          Alerts are computed locally from the live CAMS model dataset
        </Chip>
      </div>

      {tab === 'active' && (
        <div className="space-y-3">
          {breaches.length > 0 && (
            <Card>
              <CardHeader
                title="Matching your thresholds right now"
                description="Divisions currently crossing the thresholds configured in Settings."
                action={
                  <button
                    type="button"
                    onClick={() => setTab('settings')}
                    className="text-[12.5px] font-medium text-brand hover:text-brand-strong"
                  >
                    Adjust
                  </button>
                }
              />
              <CardContent className="flex flex-wrap gap-2">
                {breaches.map((b) => (
                  <Chip key={b.id} tone="warn">
                    <span aria-hidden="true">●</span> {b.title}
                  </Chip>
                ))}
              </CardContent>
            </Card>
          )}

          {active.length === 0 ? (
            <Card>
              <EmptyState
                icon={<BellOff aria-hidden="true" className="size-5" />}
                title="No active alerts"
                description="Nothing crossed an AQI category recently, and no forecast peaks met the notification bar from your settings."
              />
            </Card>
          ) : (
            <>
              <div className="space-y-3">
                {active.map((a) => (
                  <AlertCard
                    key={a.id}
                    alert={a}
                    unread={!acknowledged.includes(a.id)}
                    onAcknowledge={acknowledge}
                    onDismiss={dismiss}
                  />
                ))}
              </div>
              {unreadCount > 0 && (
                <Button variant="secondary" onClick={acknowledgeAll}>
                  <CheckCheck aria-hidden="true" className="size-4" />
                  Mark all as read
                </Button>
              )}
            </>
          )}

          {dismissed.length > 0 && (
            <p className="px-1 text-[12px] text-faint">
              {dismissed.length} dismissed alert{dismissed.length === 1 ? '' : 's'} are saved on this device and can
              be restored from History.
            </p>
          )}
        </div>
      )}

      {tab === 'history' && (
        <Card>
          <CardHeader
            title="Past alerts"
            description="Daily peak summaries from the last three days (CAMS model data). Dismissed items can be restored here."
            action={
              <Button size="sm" variant="secondary" onClick={() => persistAlerts({ acknowledged: [], dismissed: [] })}>
                <Trash2 aria-hidden="true" className="size-3.5" />
                Reset all local alert state
              </Button>
            }
          />
          <CardContent className="space-y-3">
            {history.length === 0 ? (
              <EmptyState
                title="No alert history yet"
                description="Daily peak summaries appear as the model history accumulates."
              />
            ) : (
              history.map((a) => (
                <AlertCard
                  key={a.id}
                  alert={a}
                  unread={false}
                  onAcknowledge={acknowledge}
                  onDismiss={dismiss}
                  onRestore={dismissed.includes(a.id) ? restore : undefined}
                />
              ))
            )}
          </CardContent>
        </Card>
      )}

      {tab === 'settings' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader
              title="Alert thresholds"
              description="Evaluated against every division's current reading. Saved on this device only."
              action={<Settings2 aria-hidden="true" className="size-4 text-faint" />}
            />
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <TextField
                  label="Overall AQI at or above"
                  id="th-aqi"
                  value={thresholds.aqi}
                  min={0}
                  max={500}
                  onChange={(e) => updateThreshold({ aqi: Number(e.target.value) })}
                  suffix="US AQI"
                />
                <TextField
                  label="PM2.5 at or above"
                  id="th-pm25"
                  value={thresholds.pm25}
                  min={0}
                  max={800}
                  onChange={(e) => updateThreshold({ pm25: Number(e.target.value) })}
                  suffix="µg/m³"
                />
                <TextField
                  label="PM10 at or above"
                  id="th-pm10"
                  value={thresholds.pm10}
                  min={0}
                  max={1000}
                  onChange={(e) => updateThreshold({ pm10: Number(e.target.value) })}
                  suffix="µg/m³"
                />
              </div>
              <SelectField
                label="Apply to"
                value={thresholds.scope}
                onChange={(e) => updateThreshold({ scope: e.target.value })}
                options={[
                  { value: 'all', label: 'All divisions' },
                  ...(data?.cities ?? []).map((c) => ({ value: c.city.id, label: c.city.name })),
                ]}
                className="max-w-64"
              />
              <p className="rounded-lg border border-border bg-surface2 px-3 py-2 text-[12px] text-muted">
                <span className="font-semibold text-ink">{breaches.length}</span> current reading
                {breaches.length === 1 ? '' : 's'} meet or exceed these thresholds.
              </p>
              <p className="flex items-center gap-1.5 text-[11.5px] text-faint">
                <Save aria-hidden="true" className="size-3" /> Saved automatically to this device (localStorage).
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader
              title="Notification preferences"
              description="In-page previews for this device. Real email delivery is configured in the Email alerts tab."
            />
            <CardContent className="space-y-4">
              <NotificationToggle
                label="Threshold alerts"
                description="Notify when a division crosses your thresholds."
                checked={prefs.thresholdPush}
                onChange={(v) => updatePrefs({ thresholdPush: v })}
              />
              <NotificationToggle
                label="Daily smog digest"
                description="One summary each morning with the outlook for your division. (Simulated.)"
                checked={prefs.dailyDigest}
                onChange={(v) => updatePrefs({ dailyDigest: v })}
              />
              <NotificationToggle
                label="Quiet hours (10 PM – 6 AM)"
                description="Hold non-critical notifications overnight; critical alerts still come through. (Simulated.)"
                checked={prefs.quietHours}
                onChange={(v) => updatePrefs({ quietHours: v })}
              />
              <SelectField
                label="Minimum severity to notify"
                value={prefs.minSeverity}
                onChange={(e) => updatePrefs({ minSeverity: e.target.value as AlertSeverity })}
                options={[
                  { value: 'watch', label: 'Watch and above' },
                  { value: 'warning', label: 'Warning and above' },
                  { value: 'critical', label: 'Critical only' },
                ]}
                className="max-w-64"
              />
              <p className="rounded-lg border border-border bg-surface2 px-3 py-2 text-[12px] leading-relaxed text-muted">
                These toggles are saved on this device only and preview in-page behaviour. Real automated emails
                are sent by the AirGuard server — set your email coverage in the Email alerts tab.
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'email' && (
        <section aria-label="Email alert subscription" className="space-y-2.5">
          <SectionTitle
            title="Subscribe to Air Quality Alerts"
            description="Get automated email alerts for a specific division or all of Punjab — delivered only after email verification."
            action={
              <span className="hidden text-[11px] text-faint sm:inline">
                Free · verify → receive → unsubscribe any time
              </span>
            }
          />
          <Card>
            <CardContent>
              <SubscribeSection />
            </CardContent>
          </Card>
          <p className="flex items-start gap-1.5 px-1 text-[11.5px] leading-relaxed text-faint">
            <Mail aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            Real emails are sent by the AirGuard server. The toggles under Settings stay on this device; email
            coverage, severities and recovery notes are managed here and from the secure links in every email.
          </p>
        </section>
      )}
    </div>
  )
}
