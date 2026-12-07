import { categoryFor, subIndex } from '@shared/lib/aqi'
import { fmtNumber } from '@/lib/format'
import type { PollutantMeta } from '@shared/types'
import { cn } from '@/lib/utils'

/** Minimal inline sparkline (no chart lib) for compact metric tiles. */
function Sparkline({
  values,
  color,
  width = 72,
  height = 26,
}: {
  values: number[]
  color: string
  width?: number
  height?: number
}) {
  if (values.length < 2) return <span className="inline-block h-6 w-[72px] shrink" />
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = Math.max(max - min, max * 0.02, 0.001)
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * (width - 4) + 2
    const y = height - 3 - ((v - min) / span) * (height - 6)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className="h-6 w-[72px] shrink"
    >
      <polyline
        points={pts.join(' ')}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.75"
      />
    </svg>
  )
}

interface PollutantMetricCardProps {
  meta: PollutantMeta
  value: number
  spark: number[]
  /** Provider sub-index when available; otherwise derived from the concentration. */
  subAqi?: number
  ariaLabel: string
  className?: string
}

export function PollutantMetricCard({
  meta,
  value,
  spark,
  subAqi,
  ariaLabel,
  className,
}: PollutantMetricCardProps) {
  const sub = subAqi ?? subIndex(meta.key, value)
  const cat = categoryFor(sub)

  return (
    <div
      className={cn(
        'flex flex-col justify-between rounded-lg border border-border bg-surface p-3.5 transition-colors duration-150 hover:border-border-strong',
        className,
      )}
      aria-label={ariaLabel}
    >
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-medium text-muted">{meta.label}</p>
        <p className="text-xs text-faint">{meta.unit}</p>
      </div>

      <div className="mt-2 flex items-end justify-between gap-1.5">
        <p className="whitespace-nowrap text-2xl font-semibold leading-none text-ink tnum">
          {fmtNumber(value, value >= 10 ? 0 : 1)}
        </p>
        <Sparkline values={spark} color={cat.color} />
      </div>

      <div className="mt-2.5 flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: cat.color }}
        />
        <span className="min-w-0 truncate text-xs font-medium" style={{ color: cat.color }}>
          {cat.short}
        </span>
        <span className="ml-auto shrink-0 whitespace-nowrap text-xs text-faint tnum">
          {sub} AQI
        </span>
      </div>
    </div>
  )
}
