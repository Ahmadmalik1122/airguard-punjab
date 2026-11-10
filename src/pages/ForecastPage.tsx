import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownRight, ArrowRight, ArrowUpRight, Info, Minus, TrendingUp } from 'lucide-react'
import { useServiceData } from '@/hooks/useServiceData'
import { useUi } from '@/state/ui'
import { getForecastBundle, type ForecastBundle } from '@/services/airQualityService'
import { getCity } from '@/data/cities'
import { AQI_CATEGORIES, POLLUTANTS, categoryFor } from '@/lib/aqi'
import { fmtDayShort, fmtNumber } from '@/lib/format'
import { Card, CardHeader, CardContent } from '@/components/ui/Card'
import { SkeletonCard, ErrorState, EmptyState } from '@/components/ui/States'
import { SelectField } from '@/components/ui/SelectField'
import { ForecastCombinedChart, ForecastLegend } from '@/components/charts/ForecastCombinedChart'
import { Chip } from '@/components/ui/Badge'
import { cn } from '@/lib/utils'

const HISTORY_OPTIONS = [
  { value: '24', label: 'Past 24h' },
  { value: '72', label: 'Past 72h' },
  { value: '168', label: 'Past 7d' },
] as const

const POLLUTANT_OPTIONS = [
  { value: 'aqi', label: 'Overall AQI' },
  ...POLLUTANTS.map((p) => ({ value: p.key, label: `${p.short} (${p.unit})` })),
]

interface Workspace {
  main: ForecastBundle
  pm25: ForecastBundle
  pm10: ForecastBundle
}

function seriesName(key: string): string {
  if (key === 'aqi') return 'AQI'
  return POLLUTANTS.find((p) => p.key === key)?.short ?? key
}

function ForecastSkeleton() {
  return (
    <div className="space-y-4">
      <SkeletonCard className="h-28" />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <SkeletonCard key={i} className="h-32" />
        ))}
      </div>
      <SkeletonCard className="h-96" />
    </div>
  )
}

function SummaryCard({
  label,
  value,
  unit,
  hint,
  color,
  icon: Icon,
}: {
  label: string
  value: string
  unit?: string
  hint: string
  color: string
  icon: typeof TrendingUp
}) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-border bg-surface p-4 shadow-card">
      <span
        aria-hidden="true"
        className="absolute -right-6 -top-6 size-20 rounded-full opacity-[0.12]"
        style={{ backgroundColor: color }}
      />
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11.5px] font-semibold text-muted">{label}</p>
        <span
          className="flex size-7 items-center justify-center rounded-lg"
          style={{ backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)`, color }}
        >
          <Icon className="size-3.5" aria-hidden="true" />
        </span>
      </div>
      <p className="mt-2 font-display text-[26px] font-extrabold leading-none tracking-tight tnum">
        {value}
        {unit ? <span className="ml-1 text-[11.5px] font-medium text-muted">{unit}</span> : null}
      </p>
      <p className="mt-1.5 text-[11px] text-faint">{hint}</p>
    </div>
  )
}

function MiniTrend({ values, color }: { values: number[]; color: string }) {
  const width = 220
  const height = 64
  if (values.length < 2) return <div style={{ height }} />
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = Math.max(max - min, max * 0.04, 0.001)
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * (width - 4) + 2
    const y = height - 6 - ((v - min) / span) * (height - 12)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="h-16 w-full"
      role="img"
      aria-label="Recent concentration trend"
    >
      <defs>
        <linearGradient id={`mini-${color.replace(/[^a-z0-9]/gi, '')}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.25" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon
        points={`2,${height - 2} ${pts.join(' ')} ${width - 2},${height - 2}`}
        fill={`url(#mini-${color.replace(/[^a-z0-9]/gi, '')})`}
      />
      <polyline
        points={pts.join(' ')}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

export function ForecastPage() {
  const { selectedCityId, refreshKey } = useUi()
  const [pollutant, setPollutant] = useState('aqi')
  const [historyHours, setHistoryHours] = useState('72')

  const { data, loading, error, reload } = useServiceData<Workspace>(
    async (signal) => {
      const [main, pm25, pm10] = await Promise.all([
        getForecastBundle(selectedCityId, pollutant, Number(historyHours), signal),
        getForecastBundle(selectedCityId, 'pm25', Number(historyHours), signal),
        getForecastBundle(selectedCityId, 'pm10', Number(historyHours), signal),
      ])
      return { main, pm25, pm10 }
    },
    [selectedCityId, pollutant, historyHours, refreshKey],
  )

  const daily = useMemo(() => {
    if (!data) return []
    const groups = new Map<string, { date: number; min: number; max: number; sum: number; n: number }>()
    for (const f of data.main.forecast) {
      const d = new Date(f.t)
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
      const existing = groups.get(key)
      if (existing) {
        existing.min = Math.min(existing.min, f.aqi)
        existing.max = Math.max(existing.max, f.aqi)
        existing.sum += f.aqi
        existing.n += 1
      } else {
        groups.set(key, { date: f.t, min: f.aqi, max: f.aqi, sum: f.aqi, n: 1 })
      }
    }
    return [...groups.values()].slice(0, 3)
  }, [data])

  const metrics = useMemo(() => {
    if (!data) return null
    const history = data.main.history
    const current = history[history.length - 1]
    const currentAqi = current?.aqi ?? 0
    const peak24 = data.main.forecast.slice(0, 24).reduce((m, f) => Math.max(m, f.aqi), 0)
    const peak48 = data.main.forecast.reduce((m, f) => Math.max(m, f.aqi), 0)
    const prior = history[Math.max(0, history.length - 25)]?.aqi ?? currentAqi
    return { currentAqi, peak24, peak48, delta: currentAqi - prior }
  }, [data])

  if (loading && !data) return <ForecastSkeleton />
  if (error) {
    return (
      <ErrorState
        title="Couldn't load the forecast view"
        message={error.message}
        onRetry={reload}
        className="min-h-[60vh]"
      />
    )
  }
  if (!data || !metrics) {
    return <EmptyState title="No forecast data yet" description="Trigger Refresh in the header." />
  }

  const cityName = getCity(data.main.cityId)?.name ?? data.main.cityId
  const currentCat = categoryFor(metrics.currentAqi)
  const peakCat = categoryFor(metrics.peak48)
  const TrendIcon = metrics.delta > 2 ? ArrowUpRight : metrics.delta < -2 ? ArrowDownRight : Minus

  return (
    <div className="space-y-5">
      {/* Controls */}
      <Card>
        <CardContent className="flex flex-wrap items-end gap-4 pt-5 pb-5">
          <SelectField
            label="Pollutant / metric"
            value={pollutant}
            onChange={(e) => setPollutant(e.target.value)}
            options={POLLUTANT_OPTIONS}
            className="min-w-[190px]"
          />
          <SelectField
            label="Observed window"
            value={historyHours}
            onChange={(e) => setHistoryHours(e.target.value)}
            options={HISTORY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          />
          <div className="flex flex-wrap items-center gap-2 pb-0.5">
            <Chip tone="brand">Forecast horizon: 48h</Chip>
            <Chip>
              Division: <span className="font-semibold text-ink">{cityName}</span>
            </Chip>
            {typeof data.main.currentEuroAqi === 'number' && (
              <Chip title="European AQI scale — not comparable 1:1 with US AQI">
                EU AQI now: <span className="font-semibold tnum">{data.main.currentEuroAqi}</span>
              </Chip>
            )}
          </div>
          <Link
            to={`/cities/${data.main.cityId}`}
            className="ml-auto hidden items-center gap-1.5 text-[12.5px] font-semibold text-brand hover:text-brand-strong sm:inline-flex"
          >
            Division details <ArrowRight className="size-3.5" />
          </Link>
        </CardContent>
      </Card>

      {/* Summary */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <SummaryCard
          label="Current AQI"
          value={fmtNumber(metrics.currentAqi)}
          hint={`${currentCat.label} · latest CAMS model hour`}
          color={currentCat.color}
          icon={TrendingUp}
        />
        <SummaryCard
          label="Next 24h peak"
          value={fmtNumber(metrics.peak24)}
          hint="Highest forecast US AQI in 24 hours"
          color={categoryFor(metrics.peak24).color}
          icon={ArrowUpRight}
        />
        <SummaryCard
          label="48h forecast peak"
          value={fmtNumber(metrics.peak48)}
          hint={`${peakCat.label} · model forecast, not observed`}
          color={peakCat.color}
          icon={ArrowUpRight}
        />
        <SummaryCard
          label="24h change"
          value={`${metrics.delta > 0 ? '+' : ''}${fmtNumber(metrics.delta)}`}
          unit="AQI"
          hint={Math.abs(metrics.delta) < 3 ? 'Steady vs 24 hours ago' : metrics.delta > 0 ? 'Worsening vs 24 hours ago' : 'Improving vs 24 hours ago'}
          color={metrics.delta > 0 ? 'var(--ag-unhealthy)' : metrics.delta < 0 ? 'var(--ag-good)' : 'var(--ag-muted)'}
          icon={TrendIcon}
        />
      </div>

      {/* Daily outlook */}
      {daily.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-end justify-between gap-2 px-1">
            <div>
              <h2 className="font-display text-[17px] font-bold tracking-tight">Daily AQI outlook</h2>
              <p className="text-[12.5px] text-muted">Forecast range per local day from the CAMS model.</p>
            </div>
            <Chip>Model forecast — not observed</Chip>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {daily.map((day, i) => {
              const cat = categoryFor(day.max)
              const avg = Math.round(day.sum / day.n)
              return (
                <div
                  key={day.date}
                  className="relative overflow-hidden rounded-2xl border border-border bg-surface p-4 shadow-card"
                >
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 w-1"
                    style={{ backgroundColor: cat.color }}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[12.5px] font-bold">
                      {i === 0 ? 'Today' : fmtDayShort(day.date)}
                    </p>
                    <span className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold" style={{ color: cat.color, backgroundColor: `color-mix(in srgb, ${cat.color} 10%, transparent)` }}>
                      {cat.short}
                    </span>
                  </div>
                  <div className="mt-2 flex items-end gap-2">
                    <span className="font-display text-[30px] font-extrabold leading-none tnum">{fmtNumber(day.max)}</span>
                    <span className="pb-1 text-[11px] text-muted">peak US AQI</span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface2">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.min(100, Math.round((day.max / 300) * 100))}%`, backgroundColor: cat.color }}
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] text-faint tnum">
                    avg {avg} · range {fmtNumber(day.min)}–{fmtNumber(day.max)}
                  </p>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* Main chart */}
      <Card>
        <CardHeader
          title={`${seriesName(data.main.pollutant)} — model history vs. forecast`}
          description={
            data.main.unit === 'US AQI'
              ? 'Solid line: recent CAMS model hours. Dashed line: CAMS model forecast with an indicative spread band.'
              : `Concentration in ${data.main.unit}. Solid line: model history, dashed: model forecast, shaded: indicative spread.`
          }
          action={<ForecastLegend />}
        />
        <CardContent>
          <ForecastCombinedChart
            history={data.main.history}
            forecast={data.main.forecast}
            unit={data.main.unit}
            seriesName={seriesName(data.main.pollutant)}
            ariaLabel={`Observed and forecast ${seriesName(data.main.pollutant)} for ${cityName}`}
            height={390}
          />
        </CardContent>
      </Card>

      {/* PM2.5 / PM10 trends */}
      <div className="grid gap-4 lg:grid-cols-2">
        {[
          { key: 'pm25', bundle: data.pm25, color: '#EA580C' },
          { key: 'pm10', bundle: data.pm10, color: '#D98A00' },
        ].map(({ key, bundle, color }) => {
          const meta = POLLUTANTS.find((p) => p.key === key)
          const latest = bundle.history[bundle.history.length - 1]
          const prev = bundle.history[Math.max(0, bundle.history.length - 25)]
          const delta = latest && prev ? latest.value - prev.value : 0
          const values = bundle.history.map((h) => h.value)
          return (
            <Card key={key}>
              <CardHeader
                title={`${meta?.label ?? key} trend`}
                description={`Observed concentration over the selected window (${meta?.unit}).`}
                action={
                  <span className="text-[11.5px] font-semibold" style={{ color: delta > 0 ? 'var(--ag-unhealthy)' : 'var(--ag-good)' }}>
                    {delta > 0 ? '▲' : delta < 0 ? '▼' : '—'} {fmtNumber(Math.abs(delta), 1)}
                  </span>
                }
              />
              <CardContent>
                <div className="flex items-end justify-between gap-4">
                  <p className="font-display text-[28px] font-extrabold leading-none tnum">
                    {fmtNumber(latest?.value ?? 0, 1)}
                    <span className="ml-1 text-[11.5px] font-medium text-muted">{meta?.unit}</span>
                  </p>
                  <span className="text-[11px] text-faint">latest model hour</span>
                </div>
                <MiniTrend values={values} color={color} />
              </CardContent>
            </Card>
          )
        })}
      </div>

      {/* Notes */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="How to read this forecast"
            action={<Info className="size-4 text-faint" aria-hidden="true" />}
          />
          <CardContent className="space-y-3 text-[12.5px] leading-relaxed text-muted">
            <p>
              <span className="font-semibold text-ink">History</span> (solid line) is the recent hourly CAMS
              model output for the grid cell nearest this division HQ.{' '}
              <span className="font-semibold text-ink">Forecast</span> (dashed) is the CAMS model forecast
              delivered by Open-Meteo for the next hours.
            </p>
            <p>
              The shaded band is an indicative spread that widens with the horizon. It is a visual guide,
              not a validated confidence interval — Open-Meteo does not publish per-hour uncertainty for
              this product.
            </p>
            <p>
              CAMS is a gridded atmospheric-composition model with cells tens of kilometres wide. It is not
              a measurement from a monitoring station, and it cannot capture street-level variation within
              a division.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader title="Forecast distinctions" description="Three different things can live in this app." />
          <CardContent>
            <ul className="space-y-3 text-[12.5px] leading-relaxed">
              <li className="flex gap-3">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand" aria-hidden="true" />
                <span>
                  <span className="font-semibold text-ink">CAMS model history</span> — past hourly model
                  values for the division&apos;s grid cell (not station observations).
                </span>
              </li>
              <li className="flex gap-3">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                <span>
                  <span className="font-semibold text-ink">CAMS model forecast</span> — the dashed series,
                  retrieved live from Open-Meteo. It is a provider model forecast, labelled as such.
                </span>
              </li>
              <li className="flex gap-3">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full border border-muted" aria-hidden="true" />
                <span>
                  <span className="font-semibold text-ink">In-house ML forecast</span> — planned for a later
                  phase and not present today. When added, it will be labelled separately with its own
                  evaluation metrics.
                </span>
              </li>
            </ul>
            <div className="mt-4 rounded-xl border border-border bg-surface2/70 p-3 text-[11.5px] leading-relaxed text-muted">
              <span className="font-semibold text-ink">No smoke and mirrors.</span> Every value on this page
              comes from the Open-Meteo Air Quality API (CAMS). AirGuard does not generate or substitute
              synthetic readings.
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Category reference */}
      <Card>
        <CardHeader title="AQI category reference (US EPA)" description="Boundaries used by the charts above." />
        <CardContent className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {AQI_CATEGORIES.map((c) => (
            <div key={c.key} className="rounded-xl border border-border bg-surface2/50 px-3 py-2.5">
              <div className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ backgroundColor: c.color }} aria-hidden="true" />
                <span className="text-[12px] font-semibold text-ink">{c.short}</span>
              </div>
              <p className="mt-1 text-[11px] text-faint tnum">{c.range} US AQI</p>
            </div>
          ))}
        </CardContent>
      </Card>

      <p className={cn('px-1 text-[12px] text-muted')}>
        Forecast peak in the next 48h:{' '}
        <span className="font-semibold text-ink tnum">{Math.round(metrics.peak48)}</span> US AQI. All values
        are CAMS model data via Open-Meteo.
      </p>
    </div>
  )
}
