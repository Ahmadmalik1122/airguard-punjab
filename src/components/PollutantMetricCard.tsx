import { Cloud, CloudFog, Factory, Flame, Sun, Wind, type LucideIcon } from 'lucide-react'
import { categoryFor, subIndex } from '@/lib/aqi'
import { fmtNumber } from '@/lib/format'
import type { PollutantKey, PollutantMeta } from '@/types'

const ICONS: Record<PollutantKey, LucideIcon> = {
  pm25: Wind,
  pm10: CloudFog,
  no2: Factory,
  o3: Sun,
  so2: Cloud,
  co: Flame,
}

/** Minimal inline sparkline (no chart lib) for compact metric tiles. */
function Sparkline({
  values,
  color,
  width = 62,
  height = 28,
}: {
  values: number[]
  color: string
  width?: number
  height?: number
}) {
  if (values.length < 2) return <span className="inline-block h-7 w-[62px] min-w-9 shrink" />
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = Math.max(max - min, max * 0.02, 0.001)
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * (width - 4) + 2
    const y = height - 4 - ((v - min) / span) * (height - 8)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  const id = `spark-${color.replace(/[^a-z0-9]/gi, '')}-${values.length}`
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className="h-7 w-[62px] min-w-9 shrink"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`2,${height - 2} ${pts.join(' ')} ${width - 2},${height - 2}`} fill={`url(#${id})`} />
      <polyline
        points={pts.join(' ')}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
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
}

export function PollutantMetricCard({ meta, value, spark, subAqi, ariaLabel }: PollutantMetricCardProps) {
  const sub = subAqi ?? subIndex(meta.key, value)
  const cat = categoryFor(sub)
  const Icon = ICONS[meta.key]

  return (
    <div
      className="group flex flex-col justify-between rounded-2xl border border-border bg-surface p-3.5 shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:border-border-strong hover:shadow-card-hover"
      aria-label={ariaLabel}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="flex size-7 shrink-0 items-center justify-center rounded-lg"
            style={{
              backgroundColor: `color-mix(in srgb, ${cat.color} 11%, transparent)`,
              color: cat.color,
            }}
          >
            <Icon className="size-3.5" aria-hidden="true" />
          </span>
          <p className="text-[11.5px] font-semibold leading-tight text-muted">{meta.label}</p>
        </div>
      </div>

      <div className="mt-2.5 flex items-end justify-between gap-1.5">
        <p className="whitespace-nowrap text-[26px] font-bold leading-none tracking-tight tnum">
          {fmtNumber(value, value >= 10 ? 0 : 1)}
          <span className="ml-1 text-[10.5px] font-medium text-muted">{meta.unit}</span>
        </p>
        <Sparkline values={spark} color={cat.color} />
      </div>

      <div className="mt-2.5 flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: cat.color }}
        />
        <span className="min-w-0 leading-tight text-[11px] font-semibold" style={{ color: cat.color }}>
          {cat.short}
        </span>
        <span className="ml-auto shrink-0 whitespace-nowrap text-[10.5px] text-faint tnum">{sub} AQI</span>
      </div>
    </div>
  )
}
