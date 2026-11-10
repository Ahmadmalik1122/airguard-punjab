import { HeartPulse, TriangleAlert, Waves } from 'lucide-react'

/**
 * Alert severity preferences (subscription + management pages).
 * Severity levels map directly to the backend's configurable thresholds:
 *   warning  → US AQI ≥ ALERT_WARNING_AQI (default 151, "Unhealthy")
 *   critical → US AQI ≥ ALERT_CRITICAL_AQI (default 201, "Very Unhealthy")
 * Recovery notes are only sent when a previous alert exists.
 */

export function AlertPreferencesEditor({
  severityLevels,
  recoveryEnabled,
  onToggleSeverity,
  onChangeRecovery,
}: {
  severityLevels: Array<'warning' | 'critical'>
  recoveryEnabled: boolean
  onToggleSeverity: (level: 'warning' | 'critical') => void
  onChangeRecovery: (enabled: boolean) => void
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-[11.5px] font-semibold text-muted">Alert Severity Preferences</legend>

      <PrefOption
        checked={severityLevels.includes('warning')}
        onToggle={() => onToggleSeverity('warning')}
        title="Unhealthy + (US AQI 151+)"
        description="Warning-level smog episodes."
        icon={<TriangleAlert aria-hidden="true" className="size-4" />}
        color="var(--ag-usg)"
      />
      <PrefOption
        checked={severityLevels.includes('critical')}
        onToggle={() => onToggleSeverity('critical')}
        title="Very Unhealthy + (US AQI 201+)"
        description="Escalations to critical severity."
        icon={<HeartPulse aria-hidden="true" className="size-4" />}
        color="var(--ag-unhealthy)"
      />
      <PrefOption
        checked={recoveryEnabled}
        onToggle={() => onChangeRecovery(!recoveryEnabled)}
        title="Recovery notifications"
        description="Email when a division improves again."
        icon={<Waves aria-hidden="true" className="size-4" />}
        color="var(--ag-good)"
      />
    </fieldset>
  )
}

function PrefOption({
  checked,
  onToggle,
  title,
  description,
  icon,
  color,
}: {
  checked: boolean
  onToggle: () => void
  title: string
  description: string
  icon: React.ReactNode
  color: string
}) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 shadow-sm transition-colors ${
        checked ? 'border-brand bg-brand/5' : 'border-border bg-surface hover:border-border-strong'
      }`}
    >
      <input type="checkbox" checked={checked} onChange={onToggle} className="mt-0.5 size-4 accent-[color:var(--ag-brand)]" />
      <span className="flex items-center gap-1.5 text-[13px] font-bold text-ink">
        <span style={{ color }}>{icon}</span>
        {title}
        <span className="block text-[11.5px] font-normal text-muted md:inline"> · {description}</span>
      </span>
    </label>
  )
}
