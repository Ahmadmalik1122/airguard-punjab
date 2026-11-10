import { useMemo } from 'react'
import { AlertTriangle, Clock, Leaf, Siren, Sun, Wind } from 'lucide-react'
import { categoryFor } from '@/lib/aqi'
import { fmtNumber, fmtDayShort } from '@/lib/format'
import { Chip } from '@/components/ui/Badge'

const MAX_AQI = 500

function categoryIcon(key: string) {
  if (key === 'good') return Leaf
  if (key === 'moderate') return Sun
  if (key === 'hazardous' || key === 'vunhealthy') return Siren
  return AlertTriangle
}

/** Radial gauge for the hero summary. Gradient arc + premium track. */
function AqiDial({ aqi }: { aqi: number }) {
  const pct = Math.min(1, Math.max(0, aqi / MAX_AQI))
  const r = 78
  const c = 2 * Math.PI * r
  const cat = categoryFor(aqi)

  return (
    <svg
      width="208"
      height="208"
      viewBox="0 0 208 208"
      role="img"
      aria-label={`AQI gauge at ${Math.round(aqi)} of 500, ${cat.label}`}
      className="drop-shadow-[0_10px_22px_rgba(255,170,36,0.12)]"
    >
      <defs>
        <linearGradient id="ag-gauge-grad" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#FF7A00" />
          <stop offset="48%" stopColor="#FFAA24" />
          <stop offset="100%" stopColor="#FFD166" />
        </linearGradient>
      </defs>
      <circle cx="104" cy="104" r={r + 10} fill="var(--ag-surface2)" opacity="0.45" />
      <circle cx="104" cy="104" r={r} fill="none" stroke="var(--ag-surface2)" strokeWidth="15" />
      <circle
        cx="104"
        cy="104"
        r={r}
        fill="none"
        stroke="url(#ag-gauge-grad)"
        strokeWidth="15"
        strokeLinecap="round"
        strokeDasharray={`${Math.max(pct * c, 0.001)} ${c}`}
        transform="rotate(-90 104 104)"
        style={{ transition: 'stroke-dasharray 700ms cubic-bezier(0.22,1,0.36,1)' }}
      />
      {[50, 100, 150, 200, 300].map((mark) => {
        const angle = (Math.min(1, mark / MAX_AQI) * 360 - 90) * (Math.PI / 180)
        const x1 = 104 + (r - 12) * Math.cos(angle)
        const y1 = 104 + (r - 12) * Math.sin(angle)
        const x2 = 104 + (r + 11) * Math.cos(angle)
        const y2 = 104 + (r + 11) * Math.sin(angle)
        return (
          <line
            key={mark}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="var(--ag-border-strong)"
            strokeWidth="1"
            opacity="0.55"
          />
        )
      })}
      <text
        x="104"
        y="106"
        textAnchor="middle"
        className="tnum"
        style={{
          fontSize: 52,
          fontWeight: 800,
          letterSpacing: '-0.03em',
          fill: 'var(--ag-ink)',
          fontFamily: 'var(--font-display)',
        }}
      >
        {fmtNumber(Math.round(aqi))}
      </text>
      <text
        x="104"
        y="130"
        textAnchor="middle"
        style={{ fontSize: 12.5, fontWeight: 600, fill: 'var(--ag-muted)', letterSpacing: '0.08em' }}
      >
        AQI
      </text>
    </svg>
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
  const Icon = categoryIcon(cat.key)
  const peakCat = forecastPeak ? categoryFor(forecastPeak.aqi) : null

  return (
    <section
      className="relative overflow-hidden rounded-2xl border border-border bg-surface shadow-card"
      aria-label={`Current air quality in ${cityName}`}
    >
      <div className="pointer-events-none absolute inset-0 ag-hero-glow" aria-hidden="true" />
      <div className="pointer-events-none absolute -right-20 -top-24 size-64 rounded-full bg-[radial-gradient(circle,rgba(255,170,36,0.16),transparent_68%)]" aria-hidden="true" />

      <div className="relative grid gap-6 p-5 sm:p-6 lg:grid-cols-[224px_minmax(0,1fr)] lg:items-center lg:gap-8">
        <div className="flex flex-col items-center justify-center">
          <AqiDial aqi={aqi} />
          <span
            className="-mt-3 inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-[13px] font-bold shadow-sm"
            style={{
              backgroundColor: `color-mix(in srgb, ${cat.color} 13%, var(--ag-surface))`,
              color: cat.color,
              border: `1px solid color-mix(in srgb, ${cat.color} 26%, transparent)`,
            }}
          >
            <Icon className="size-4" aria-hidden="true" />
            {cat.label}
          </span>
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <h2 className="font-display text-[26px] font-extrabold tracking-tight sm:text-[28px]">
                {cityName}
              </h2>
              <Chip className="bg-surface2/90">{division}</Chip>
            </div>
          </div>

          <p className="mt-2.5 max-w-2xl text-[13.5px] leading-relaxed text-muted">{cat.advice}</p>

          <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
            <div>
              <dt className="flex items-center gap-1.5 text-[11px] font-medium text-faint">
                <Wind className="size-3" aria-hidden="true" /> Dominant pollutant
              </dt>
              <dd className="mt-1 text-[15px] font-bold tnum">
                {dominantShort}
                <span className="ml-1.5 text-[11px] font-normal text-muted">
                  sub-index {dominantSub}
                </span>
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-faint">PM2.5</dt>
              <dd className="mt-1 text-[15px] font-bold tnum">
                {fmtNumber(pm25, 0)}
                <span className="ml-1 text-[11px] font-normal text-muted">µg/m³</span>
              </dd>
            </div>
            <div>
              <dt
                className="text-[11px] font-medium text-faint"
                title="European AQI scale — not comparable 1:1 with US AQI"
              >
                European AQI
              </dt>
              <dd className="mt-1 text-[15px] font-bold tnum">
                {typeof euroAqi === 'number' ? fmtNumber(Math.round(euroAqi)) : '—'}
                <span className="ml-1 text-[11px] font-normal text-muted">EU</span>
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-faint">Model hour</dt>
              <dd className="mt-1 text-[15px] font-bold tnum">
                {fmtDayShort(modelTime)}, {new Date(modelTime).getHours()}:00
              </dd>
            </div>
          </dl>

          {forecastPeak && peakCat ? (
            <div className="mt-5 flex flex-wrap items-center gap-2 rounded-xl border border-[#FFE3B0] bg-[#FFF8EC] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#7A5A1F] dark:border-[color-mix(in_srgb,var(--ag-moderate)_30%,transparent)] dark:bg-[color-mix(in_srgb,var(--ag-moderate)_10%,transparent)] dark:text-moderate">
              <Clock className="size-4 shrink-0" aria-hidden="true" />
              <span>
                <span className="font-semibold">Next 24h — </span>
                peak near{' '}
                <span className="font-bold tnum" style={{ color: peakCat.color }}>
                  {fmtNumber(forecastPeak.aqi)} US AQI
                </span>{' '}
                around {fmtDayShort(forecastPeak.t)}, {new Date(forecastPeak.t).getHours()}:00{' '}
                <span className="text-[11.5px] opacity-75">(CAMS model forecast)</span>
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
