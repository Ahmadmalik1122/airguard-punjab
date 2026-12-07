import { useMemo } from 'react'
import { Clock } from 'lucide-react'
import { AQI_CATEGORIES, categoryFor } from '@shared/lib/aqi'
import { fmtNumber, fmtDayShort } from '@/lib/format'
import { Chip } from '@/components/ui/Badge'

const MAX_AQI = 500

/** Horizontal 0–500 scale with category bands and a needle at the current value. */
function AqiScale({ aqi }: { aqi: number }) {
  const pct = Math.min(1, Math.max(0, aqi / MAX_AQI)) * 100
  return (
    <div className="mt-4">
      <div className="relative h-2.5 w-full overflow-hidden rounded-sm bg-surface2">
        <div className="flex h-full w-full">
          {AQI_CATEGORIES.map((c, i) => {
            const prev = i === 0 ? 0 : AQI_CATEGORIES[i - 1].max
            return (
              <span
                key={c.key}
                style={{
                  width: `${((c.max - prev) / MAX_AQI) * 100}%`,
                  backgroundColor: c.color,
                  opacity: 0.32,
                }}
              />
            )
          })}
        </div>
        <span
          aria-hidden="true"
          className="absolute top-0 h-full w-0.5 bg-ink"
          style={{ left: `calc(${pct}% - 1px)` }}
        />
      </div>
      <div className="mt-1.5 flex justify-between text-xs text-faint tnum">
        <span>0</span>
        <span>100</span>
        <span>200</span>
        <span>300</span>
        <span>500</span>
      </div>
    </div>
  )
}

interface AqiSummaryCardProps {
  cityName: string
  division: string
  aqi: number
  euroAqi?: number
  dominantShort: string
  dominantSub: number
  pm25: number
  /** Epoch ms of the model hour being displayed (NOT the download time). */
  modelTime: number
  forecastPeak: { t: number; aqi: number } | null
}

export function AqiSummaryCard({
  cityName,
  division,
  aqi,
  euroAqi,
  dominantShort,
  dominantSub,
  pm25,
  modelTime,
  forecastPeak,
}: AqiSummaryCardProps) {
  const cat = useMemo(() => categoryFor(aqi), [aqi])
  const peakCat = forecastPeak ? categoryFor(forecastPeak.aqi) : null

  return (
    <section
      className="rounded-xl border border-border bg-surface"
      aria-label={`Current air quality in ${cityName}`}
    >
      <div className="p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-faint">Current model reading</p>
            <div className="mt-1 flex flex-wrap items-center gap-2.5">
              <h2 className="font-display text-2xl font-semibold leading-none text-ink sm:text-3xl">
                {cityName}
              </h2>
              <Chip>{division}</Chip>
            </div>
          </div>
          <span
            className="inline-flex items-center gap-2 rounded-sm border px-2.5 py-1 text-sm font-medium"
            style={{
              color: cat.color,
              borderColor: `color-mix(in srgb, ${cat.color} 30%, transparent)`,
              backgroundColor: `color-mix(in srgb, ${cat.color} 8%, transparent)`,
            }}
          >
            <span
              aria-hidden="true"
              className="size-2 rounded-full"
              style={{ backgroundColor: cat.color }}
            />
            {cat.label}
          </span>
        </div>

        <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-10">
          <div className="min-w-0">
            <div className="flex items-end gap-2.5">
              <span className="ag-readout text-6xl font-semibold leading-none text-ink sm:text-7xl">
                {fmtNumber(Math.round(aqi))}
              </span>
              <span className="pb-1 text-sm text-muted">US AQI</span>
            </div>

            <AqiScale aqi={aqi} />

            <p className="mt-4 max-w-xl text-sm leading-relaxed text-muted">{cat.advice}</p>

            {forecastPeak && peakCat ? (
              <p className="mt-4 flex items-start gap-2 border-l-2 border-border pl-3 text-sm leading-relaxed text-muted">
                <Clock className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden="true" />
                <span>
                  Next 24h peaks near{' '}
                  <span className="font-semibold tnum" style={{ color: peakCat.color }}>
                    {fmtNumber(forecastPeak.aqi)} US AQI
                  </span>{' '}
                  around {fmtDayShort(forecastPeak.t)},{' '}
                  {String(new Date(forecastPeak.t).getHours()).padStart(2, '0')}:00{' '}
                  <span className="text-faint">(CAMS model forecast)</span>
                </span>
              </p>
            ) : null}
          </div>

          <dl className="divide-y divide-border border-t border-border text-sm lg:border-t-0">
            <div className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-muted">Dominant pollutant</dt>
              <dd className="text-right font-medium text-ink tnum">
                {dominantShort}
                <span className="ml-1.5 text-xs font-normal text-faint">
                  sub-index {dominantSub}
                </span>
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-muted">PM2.5</dt>
              <dd className="text-right font-medium text-ink tnum">
                {fmtNumber(pm25, 0)}
                <span className="ml-1 text-xs font-normal text-faint">µg/m³</span>
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-muted" title="European AQI scale — not comparable 1:1 with US AQI">
                European AQI
              </dt>
              <dd className="text-right font-medium text-ink tnum">
                {typeof euroAqi === 'number' ? fmtNumber(Math.round(euroAqi)) : '—'}
                <span className="ml-1 text-xs font-normal text-faint">EU</span>
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-muted">Model hour</dt>
              <dd className="text-right font-medium text-ink tnum">
                {fmtDayShort(modelTime)},{' '}
                {String(new Date(modelTime).getHours()).padStart(2, '0')}:00
              </dd>
            </div>
          </dl>
        </div>
      </div>
    </section>
  )
}
