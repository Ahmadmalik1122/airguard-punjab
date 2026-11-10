import { useEffect } from 'react'
import { Link, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, BellOff, MapPin, Siren } from 'lucide-react'
import { useServiceData } from '@/hooks/useServiceData'
import { useUi } from '@/state/ui'
import { getCityDetail, type CityDetailData } from '@/services/airQualityService'
import { POLLUTANTS, categoryFor, dominantPollutant } from '@/lib/aqi'
import { fmtNumber } from '@/lib/format'
import { Card, CardHeader, CardContent } from '@/components/ui/Card'
import { DataSourceBadge } from '@/components/ui/DataSourceBadge'
import { SkeletonCard, ErrorState, EmptyState } from '@/components/ui/States'
import { Button } from '@/components/ui/Button'
import { PollutantMetricCard } from '@/components/PollutantMetricCard'
import { AqiSummaryCard } from '@/components/AqiSummaryCard'
import { AqiTrendChart } from '@/components/charts/AqiTrendChart'
import { PollutantBars } from '@/components/charts/PollutantBars'

function DetailSkeleton() {
  return (
    <div className="space-y-4">
      <SkeletonCard className="h-64" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <SkeletonCard key={i} className="h-36" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <SkeletonCard className="h-80" />
        <SkeletonCard className="h-80" />
      </div>
    </div>
  )
}

const HEALTH_ACTIONS: { max: number; actions: string[] }[] = [
  { max: 50, actions: ['Enjoy outdoor activity — air poses little or no risk.'] },
  {
    max: 100,
    actions: [
      'Outdoor activity is fine for most people.',
      'Unusually sensitive individuals: ease off long, hard outdoor exertion if you feel symptoms.',
    ],
  },
  {
    max: 150,
    actions: [
      'Children, older adults, and people with heart or lung disease: shorten outdoor exertion.',
      'Asthma and heart patients: keep reliever medication handy.',
    ],
  },
  {
    max: 200,
    actions: [
      'Everyone: limit prolonged outdoor activity.',
      'Keep windows closed during evening and early-morning smog peaks.',
    ],
  },
  {
    max: 300,
    actions: [
      'Avoid outdoor exertion entirely.',
      'Run air purifiers indoors; wear an N95/FFP2 mask if you must go outside.',
    ],
  },
  {
    max: Number.POSITIVE_INFINITY,
    actions: [
      'Stay indoors with filtered air where possible.',
      'Follow official smog advisories and school/work notifications.',
    ],
  },
]

function guidanceFor(aqi: number): string[] {
  return HEALTH_ACTIONS.find((h) => aqi <= h.max)?.actions ?? []
}

export function CityDetailPage() {
  const { cityId } = useParams<{ cityId: string }>()
  const { selectedCityId, setSelectedCityId, refreshKey } = useUi()

  // Keep the header city selector in sync with the URL.
  useEffect(() => {
    if (cityId && cityId !== selectedCityId) setSelectedCityId(cityId)
  }, [cityId, selectedCityId, setSelectedCityId])

  const { data, loading, error, reload } = useServiceData<CityDetailData>(
    (signal) => getCityDetail(cityId, signal),
    [cityId, refreshKey],
  )

  if (!cityId) {
    return <DetailSkeleton />
  }
  if (loading && !data) return <DetailSkeleton />
  if (error) {
    return (
      <div className="space-y-4">
        <Link to="/cities" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-brand hover:text-brand-strong">
          <ArrowLeft className="size-4" /> All divisions
        </Link>
        <ErrorState
          title="Division data unavailable"
          message={error.message + ' Check the division list to confirm it is one of the ten tracked divisions.'}
          onRetry={reload}
          className="min-h-[50vh]"
        />
      </div>
    )
  }
  if (!data) return <EmptyState title="No air-quality data for this division." />

  const dominant = dominantPollutant(data.latest)
  const cat = categoryFor(data.latest.aqi)
  const delta = data.latest.aqi - data.prev24.aqi
  const forecastPeak = data.forecast48.reduce<{ t: number; aqi: number } | null>(
    (peak, f) => (!peak || f.aqi > peak.aqi ? { t: f.t, aqi: f.aqi } : peak),
    null,
  )

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/cities">
            <Button variant="secondary" size="sm">
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              All divisions
            </Button>
          </Link>
          <nav aria-label="Breadcrumb" className="text-[12.5px] text-muted">
            <Link to="/cities" className="hover:text-brand">
              Punjab Division Explorer
            </Link>
            <span aria-hidden="true" className="mx-1 text-faint"> / </span>
            <span className="font-semibold text-ink">{data.city.name}</span>
          </nav>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11.5px] text-muted">
            <MapPin className="size-3.5 text-brand" aria-hidden="true" />
            {data.city.division}
          </span>
          <DataSourceBadge updatedAt={data.updatedAt} compact className="sm:hidden" />
          <DataSourceBadge updatedAt={data.updatedAt} className="hidden sm:inline-flex" />
        </div>
      </div>

      <AqiSummaryCard
        cityName={data.city.name}
        division={data.city.division}
        aqi={data.latest.aqi}
        euroAqi={data.latest.euroAqi}
        dominantShort={dominant.short}
        dominantSub={dominant.subAqi}
        pm25={data.latest.pm25}
        modelTime={data.latest.t}
        forecastPeak={forecastPeak}
      />

      {/* Context strip */}
      <div className="flex flex-wrap items-center gap-2 px-1">
        <span
          className="rounded-lg border border-border bg-surface px-2.5 py-1 text-[11.5px] font-medium"
          style={{ color: delta > 2 ? 'var(--ag-unhealthy)' : delta < -2 ? 'var(--ag-good)' : 'var(--ag-muted)' }}
        >
          {delta > 2
            ? `▲ +${fmtNumber(delta)} vs 24h ago`
            : delta < -2
              ? `▼ ${fmtNumber(delta)} vs 24h ago`
              : 'Steady vs 24h ago'}
        </span>
        <span className="text-[11.5px] text-faint">
          Division HQ population {data.city.population} · dominant pollutant{' '}
          <span className="font-semibold text-ink">{dominant.short}</span> (sub-index {dominant.subAqi})
        </span>
      </div>

      {/* Pollutant tiles */}
      <section aria-label="Pollutant breakdown" className="space-y-2.5">
        <div className="flex flex-wrap items-end justify-between gap-2 px-1">
          <div>
            <h2 className="font-display text-[17px] font-bold tracking-tight">Pollutant breakdown</h2>
            <p className="text-[12.5px] text-muted">Latest CAMS model hour for {data.city.name}.</p>
          </div>
          <span className="text-[11px] text-faint">US EPA sub-indices</span>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {POLLUTANTS.map((p) => (
            <PollutantMetricCard
              key={p.key}
              meta={p}
              value={data.latest[p.key]}
              spark={data.spark24[p.key] ?? []}
              subAqi={data.latest.subAqi?.[p.key]}
              ariaLabel={`${p.label} in ${data.city.name}`}
            />
          ))}
        </div>
      </section>

      {/* History + forecast */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="30-day history" description="Hourly CAMS model US AQI over the trailing month." />
          <CardContent>
            <AqiTrendChart data={data.trend30d} ariaLabel={`30 day AQI history for ${data.city.name}`} height={256} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Next 48-hour outlook"
            description="Dashed = CAMS model forecast; band = indicative spread, not a confidence interval."
          />
          <CardContent>
            <AqiTrendChart
              data={data.forecast48.map((f) => ({ t: f.t, aqi: f.aqi }))}
              forecast
              nowMarker
              ariaLabel={`48 hour forecast for ${data.city.name}`}
              height={256}
            />
          </CardContent>
        </Card>
      </div>

      {/* Pollutant breakdown + guidance */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Pollutant AQI share"
            description="Each pollutant's AQI share in the latest model hour, ranked."
          />
          <CardContent>
            <PollutantBars reading={data.latest} ariaLabel={`Pollutant comparison for ${data.city.name}`} height={260} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Health actions"
            description={`Recommended for ${cat.label.toLowerCase()} air.`}
            action={
              <span
                className="rounded-full px-2.5 py-1 text-[10.5px] font-semibold"
                style={{ color: cat.color, backgroundColor: `color-mix(in srgb, ${cat.color} 10%, transparent)` }}
              >
                {cat.range} AQI
              </span>
            }
          />
          <CardContent>
            <ul className="space-y-2.5 text-[12.5px] leading-relaxed">
              {guidanceFor(data.latest.aqi).map((a) => (
                <li key={a} className="flex gap-2.5">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-brand" aria-hidden="true" />
                  {a}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[11px] text-faint">
              General education only — not medical advice. Follow your physician and local health authorities.
            </p>

            <h3 className="mt-5 mb-2 text-[12.5px] font-bold">Division alerts</h3>
            {data.alerts.length === 0 ? (
              <div className="flex items-center gap-2 rounded-xl border border-border bg-surface2/70 px-3 py-2.5 text-[12px] text-muted">
                <BellOff aria-hidden="true" className="size-4 shrink-0 text-faint" />
                <span>
                  No active alerts for {data.city.name}. Configure thresholds in the{' '}
                  <Link to="/alerts" className="font-semibold text-brand hover:text-brand-strong">
                    Alerts Center
                  </Link>
                  .
                </span>
              </div>
            ) : (
              <ul className="space-y-2.5">
                {data.alerts.slice(0, 2).map((alert) => (
                  <li key={alert.id} className="rounded-xl border border-border bg-surface2/60 p-3">
                    <p className="flex items-center gap-2 text-[12px] font-semibold">
                      {alert.severity === 'critical' ? (
                        <Siren aria-hidden="true" className="size-3.5" style={{ color: 'var(--ag-hazardous)' }} />
                      ) : (
                        <AlertTriangle aria-hidden="true" className="size-3.5" style={{ color: 'var(--ag-unhealthy)' }} />
                      )}
                      {alert.title}
                    </p>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{alert.message}</p>
                  </li>
                ))}
                {data.historyAlerts.length > 0 && (
                  <li className="text-[11px] text-faint">
                    {data.historyAlerts.length} recent daily peaks in alert history — see the{' '}
                    <Link to="/alerts" className="font-semibold text-brand hover:text-brand-strong">
                      Alerts Center
                    </Link>
                    .
                  </li>
                )}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="rounded-2xl border border-border bg-surface/60 px-4 py-3.5 text-[11.5px] leading-relaxed text-muted">
        <span className="font-semibold text-ink">Source attribution:</span> air-quality values are CAMS
        global model output retrieved from the Open-Meteo Air Quality API (open-meteo.com, CC BY 4.0).
        They are gridded model forecasts for the division HQ, not measurements from a ground monitoring
        station.
      </div>
    </div>
  )
}
