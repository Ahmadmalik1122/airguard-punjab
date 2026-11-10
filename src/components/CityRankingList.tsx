import { useNavigate } from 'react-router-dom'
import type { CityCurrent } from '@/types'
import { categoryFor } from '@/lib/aqi'
import { fmtNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { TrendingUp, TrendingDown, Minus } from 'lucide-react'

const MAX_AQI = 350

export type RankMetric = 'aqi' | 'pm25'

function metricOf(c: CityCurrent, metric: RankMetric): number {
  return metric === 'pm25' ? c.latest.pm25 : c.latest.aqi
}

function prevOf(c: CityCurrent, metric: RankMetric): number {
  return metric === 'pm25' ? c.prev24.pm25 : c.prev24.aqi
}

function TrendArrow({ delta }: { delta: number }) {
  if (Math.abs(delta) < 3) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[10.5px] text-faint" title="Steady over 24 hours">
        <Minus aria-hidden="true" className="size-3" />
        <span className="sr-only">Steady</span>
      </span>
    )
  }
  const worse = delta > 0
  return (
    <span
      className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold"
      style={{ color: worse ? 'var(--ag-unhealthy)' : 'var(--ag-good)' }}
      title={`${fmtNumber(Math.abs(delta))} ${worse ? 'worse' : 'better'} than 24 hours ago`}
    >
      {worse ? (
        <TrendingUp aria-hidden="true" className="size-3" />
      ) : (
        <TrendingDown aria-hidden="true" className="size-3" />
      )}
      {fmtNumber(Math.abs(delta))}
      <span className="sr-only">{worse ? 'worse' : 'better'}</span>
    </span>
  )
}

interface CityRankingListProps {
  cities: CityCurrent[]
  metric: RankMetric
  onSelect?: (cityId: string) => void
  className?: string
  /** Max rows to show (dashboard shows 5; explorer shows all 10). */
  limit?: number
}

export function CityRankingList({ cities, metric, onSelect, className, limit }: CityRankingListProps) {
  const navigate = useNavigate()
  const ranked = [...cities]
    .sort((a, b) => metricOf(b, metric) - metricOf(a, metric))
    .slice(0, limit ?? cities.length)
  const max = Math.max(MAX_AQI, ...ranked.map((c) => metricOf(c, metric)))

  const open = (id: string) => (onSelect ? onSelect(id) : navigate(`/cities/${id}`))

  return (
    <ol className={cn('divide-y divide-border', className)}>
      {ranked.map((c, i) => {
        const cat = categoryFor(c.latest.aqi)
        const value = metricOf(c, metric)
        const delta = metricOf(c, metric) - prevOf(c, metric)
        return (
          <li key={c.city.id}>
            <button
              type="button"
              onClick={() => open(c.city.id)}
              className="group flex w-full items-center gap-3 px-5 py-3.5 text-left transition-colors hover:bg-surface2/60 focus-visible:bg-surface2/60"
            >
              <span className="w-4 shrink-0 text-center text-[11.5px] font-bold text-faint tnum">{i + 1}</span>

              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[13px] font-semibold text-ink transition-colors group-hover:text-brand">
                    {c.city.name}
                  </span>
                  <span className="shrink-0 whitespace-nowrap">
                    <span className="text-[15px] font-bold leading-none text-ink tnum">
                      {fmtNumber(c.latest.aqi)}
                    </span>
                    <span className="ml-1 text-[9.5px] font-medium text-faint">US AQI</span>
                  </span>
                </span>

                <span className="mt-1.5 flex items-center gap-2">
                  <span className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-surface2">
                    <span
                      className="absolute inset-y-0 left-0 rounded-full"
                      style={{ width: `${Math.round((value / max) * 100)}%`, backgroundColor: cat.color }}
                      aria-hidden="true"
                    />
                  </span>
                  {metric === 'pm25' ? (
                    <span className="shrink-0 whitespace-nowrap text-[10px] text-faint tnum">
                      {fmtNumber(value)} µg/m³
                    </span>
                  ) : null}
                  <span
                    className="shrink-0 whitespace-nowrap text-[10px] font-semibold"
                    style={{ color: cat.color }}
                  >
                    {cat.short}
                  </span>
                  <TrendArrow delta={delta} />
                </span>
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}
