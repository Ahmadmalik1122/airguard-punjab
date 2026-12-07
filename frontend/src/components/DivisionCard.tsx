import { Link } from 'react-router-dom'
import { TrendingDown, TrendingUp } from 'lucide-react'
import type { CityCurrent } from '@shared/types'
import { categoryFor } from '@shared/lib/aqi'
import { fmtNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

/** Compact ring readout: US AQI as a proportion of the 500-point scale. */
function MiniRing({ aqi, color }: { aqi: number; color: string }) {
  const pct = Math.min(1, Math.max(0, aqi / 500))
  const r = 19
  const c = 2 * Math.PI * r
  return (
    <svg width="46" height="46" viewBox="0 0 46 46" aria-hidden="true" className="shrink-0">
      <circle cx="23" cy="23" r={r} fill="none" stroke="var(--ag-surface2)" strokeWidth="3.5" />
      <circle
        cx="23"
        cy="23"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeDasharray={`${Math.max(pct * c, 0.001)} ${c}`}
        transform="rotate(-90 23 23)"
      />
      <text
        x="23"
        y="26"
        textAnchor="middle"
        className="tnum"
        style={{
          fontSize: 12,
          fontWeight: 600,
          fill: 'var(--ag-ink)',
          fontFamily: 'var(--font-mono)',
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
        'group flex items-center gap-3 rounded-lg border border-border bg-surface p-3 transition-colors duration-150 hover:border-border-strong focus-visible:border-brand',
        className,
      )}
    >
      <MiniRing aqi={city.latest.aqi} color={cat.color} />

      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          {typeof rank === 'number' && (
            <span className="shrink-0 text-xs font-medium text-faint tnum">
              {rank}.
            </span>
          )}
          <span className="truncate text-sm font-semibold text-ink transition-colors group-hover:text-brand">
            {city.city.name}
          </span>
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
          <span
            className="inline-flex items-center gap-1 whitespace-nowrap font-medium"
            style={{ color: cat.color }}
          >
            <span
              className="size-1.5 rounded-full"
              style={{ backgroundColor: cat.color }}
              aria-hidden="true"
            />
            {cat.short}
          </span>
          {!compact && typeof city.latest.euroAqi === 'number' && (
            <span className="whitespace-nowrap text-faint tnum">
              · EU {fmtNumber(city.latest.euroAqi)}
            </span>
          )}
        </span>
        {!compact && (
          <span className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-xs text-faint">
            <span className="tnum">PM2.5 {fmtNumber(city.latest.pm25)} µg/m³</span>
            {Math.abs(delta) >= 1 && (
              <span
                className="inline-flex items-center gap-0.5 font-medium"
                style={{ color: delta > 0 ? 'var(--ag-unhealthy)' : 'var(--ag-good)' }}
              >
                {delta > 0 ? (
                  <TrendingUp className="size-2.5" />
                ) : (
                  <TrendingDown className="size-2.5" />
                )}
                {fmtNumber(Math.abs(delta))}
              </span>
            )}
          </span>
        )}
      </span>
      <span className="sr-only">View division details</span>
    </Link>
  )
}
