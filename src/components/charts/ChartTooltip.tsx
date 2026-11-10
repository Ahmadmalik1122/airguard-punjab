import { fmtFull, fmtNumber } from '@/lib/format'
import { categoryFor } from '@/lib/aqi'

interface Entry {
  name: string
  value: number | string
  color: string
  unit?: string
}

interface ChartTooltipProps {
  active?: boolean
  label?: number | string
  entries: Entry[]
  aqiHint?: boolean
}

/**
 * Shared custom tooltip for all charts: timestamped label, unit-labelled
 * values, and severity context when hovering AQI series.
 */
export function ChartTooltip({ active, label, entries, aqiHint }: ChartTooltipProps) {
  if (!active || entries.length === 0) return null
  const labelStr =
    typeof label === 'number'
      ? fmtFull(label)
      : typeof label === 'string' && /^\d+$/.test(label)
        ? fmtFull(Number(label))
        : String(label ?? '')

  return (
    <div className="rounded-xl border border-border bg-surface px-3.5 py-3 shadow-pop">
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">{labelStr}</p>
      <div className="space-y-1">
        {entries.map((e, i) => (
          <div key={`${e.name}-${i}`} className="flex items-center gap-2 whitespace-nowrap">
            <span
              aria-hidden="true"
              className="size-2 rounded-full"
              style={{ backgroundColor: e.color }}
            />
            <span className="text-[12px] text-muted">{e.name}</span>
            <span className="ml-auto pl-4 text-[12.5px] font-semibold text-ink tnum">
              {fmtNumber(Number(e.value) || 0, Number(e.value) % 1 !== 0 ? 1 : 0)}
              {e.unit ? <span className="ml-1 font-normal text-faint">{e.unit}</span> : null}
            </span>
          </div>
        ))}
        {aqiHint && entries.length === 1 && typeof entries[0].value === 'number' ? (
          <p
            className="mt-1.5 border-t border-border pt-1.5 text-[11px] font-medium"
            style={{ color: categoryFor(Number(entries[0].value)).color }}
          >
            {categoryFor(Number(entries[0].value)).label}
          </p>
        ) : null}
      </div>
    </div>
  )
}
