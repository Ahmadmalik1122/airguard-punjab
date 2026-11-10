import { Link } from 'react-router-dom'
import { ArrowUpRight, TrendingDown, TrendingUp } from 'lucide-react'
import type { CityCurrent } from '@/types'
import { categoryFor } from '@/lib/aqi'
import { fmtNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

function MiniRing({ aqi, color }: { aqi: number; color: string }) {
  const pct = Math.min(1, Math.max(0, aqi / 500))
  const r = 23
  const c = 2 * Math.PI * r
  return (
    <svg width="56" height="56" viewBox="0 0 58 58" aria-hidden="true" className="shrink-0">
      <circle cx="29" cy="29" r={r} fill="none" stroke="var(--ag-surface2)" strokeWidth="5" />
      <circle
        cx="29"
        cy="29"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={`${Math.max(pct * c, 0.001)} ${c}`}
        transform="rotate(-90 29 29)"
      />
      <text
        x="29"
        y="33"
        textAnchor="middle"
        className="tnum"
        style={{
          fontSize: 14,
          fontWeight: 800,
          fill: 'var(--ag-ink)',
          fontFamily: 'var(--font-display)',
        }}
      >
        {fmtNumber(aqi)}
      </text>
    </svg>
  )
}

export function DivisionCard({
  city,
  rank,
  className,
  compact = false,
}: {
  city: CityCurrent
  rank?: number
  className?: string
  compact?: boolean
}) {
  const cat = categoryFor(city.latest.aqi)
  const delta = city.latest.aqi - city.prev24.aqi

  return (
    <Link
      to={`/cities/${city.city.id}`}
      className={cn(
        'group relative flex items-center gap-2.5 overflow-hidden rounded-2xl border border-border bg-surface p-3.5 pr-4 shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:border-border-strong hover:shadow-card-hover',
        className,
      )}
      aria-label={`${city.city.name}, US AQI ${Math.round(city.latest.aqi)}, ${cat.label}`}
    >
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-0.5 opacity-70"
        style={{ background: `linear-gradient(90deg, ${cat.color}, transparent 85%)` }}
      />
      <MiniRing aqi={city.latest.aqi} color={cat.color} />

      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          {typeof rank === 'number' && (
            <span className="shrink-0 rounded-md bg-surface2 px-1.5 py-0.5 text-[9.5px] font-bold text-faint tnum">
              #{rank}
            </span>
          )}
          <span className="truncate text-[13px] font-bold text-ink transition-colors group-hover:text-brand">
            {city.city.name}
          </span>
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px]">
          <span className="inline-flex items-center gap-1 whitespace-nowrap font-semibold" style={{ color: cat.color }}>
            <span className="size-1.5 rounded-full" style={{ backgroundColor: cat.color }} aria-hidden="true" />
            {cat.short}
          </span>
          {!compact && typeof city.latest.euroAqi === 'number' && (
            <span className="whitespace-nowrap text-faint tnum">· EU {fmtNumber(city.latest.euroAqi)}</span>
          )}
        </span>
        {!compact && (
          <span className="mt-1 flex items-center gap-1.5 whitespace-nowrap text-[10px] text-faint">
            <span className="tnum">PM2.5 {fmtNumber(city.latest.pm25)} µg/m³</span>
            {Math.abs(delta) >= 1 && (
              <span
                className="inline-flex items-center gap-0.5 font-medium"
                style={{ color: delta > 0 ? 'var(--ag-unhealthy)' : 'var(--ag-good)' }}
              >
                {delta > 0 ? <TrendingUp className="size-2.5" /> : <TrendingDown className="size-2.5" />}
                {fmtNumber(Math.abs(delta))}
              </span>
            )}
          </span>
        )}
      </span>

      <ArrowUpRight
        aria-hidden="true"
        className="absolute right-2.5 top-2.5 size-3.5 text-faint opacity-0 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-brand group-hover:opacity-100"
      />
    </Link>
  )
}
