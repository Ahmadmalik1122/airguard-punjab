import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowRight, BellOff, Clock3, Siren, Sparkles } from 'lucide-react'
import { useServiceData } from '@/hooks/useServiceData'
import { useUi } from '@/state/ui'
import { getDashboard, type DashboardData } from '@/services/airQualityService'
import { POLLUTANTS, categoryFor } from '@/lib/aqi'
import { fmtNumber } from '@/lib/format'
import { Card, CardHeader, CardContent } from '@/components/ui/Card'
import { SeverityBadge } from '@/components/ui/Badge'
import { DataSourceBadge } from '@/components/ui/DataSourceBadge'
import { SkeletonCard, ErrorState, EmptyState } from '@/components/ui/States'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Button } from '@/components/ui/Button'
import { CityRankingList, type RankMetric } from '@/components/CityRankingList'
import { AqiSummaryCard } from '@/components/AqiSummaryCard'
import { PollutantMetricCard } from '@/components/PollutantMetricCard'
import { DivisionCard } from '@/components/DivisionCard'
import { SectionTitle } from '@/components/ui/SectionTitle'
import { AqiTrendChart } from '@/components/charts/AqiTrendChart'

const RANGES = [
  { value: '24h', label: '24h', title: 'Last 24 hours' },
  { value: '7d', label: '7d', title: 'Last 7 days' },
  { value: '14d', label: '14d', title: 'Last 14 days' },
  { value: '30d', label: '30d', title: 'Last 30 days' },
] as const

type RangeKey = (typeof RANGES)[number]['value']

function DashboardSkeleton() {
  return (
    <div className="space-y-4">
      <SkeletonCard className="h-64" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <SkeletonCard key={i} className="h-36" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <SkeletonCard className="h-80 lg:col-span-2" />
        <SkeletonCard className="h-80" />
      </div>
    </div>
  )
}

function AlertRow({ alert }: { alert: DashboardData['alerts'][number] }) {
  const color =
    alert.severity === 'critical'
      ? 'var(--ag-hazardous)'
      : alert.severity === 'warning'
        ? 'var(--ag-unhealthy)'
        : 'var(--ag-moderate)'
  return (
    <li className="flex gap-3 py-3.5 first:pt-0 last:pb-0">
      <span
        className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl"
        style={{ backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)`, color }}
      >
        {alert.severity === 'critical' ? <Siren className="size-4" /> : <AlertTriangle className="size-4" />}
      </span>
      <div className="min-w-0">
        <p className="text-[13px] font-semibold leading-5">{alert.title}</p>
        <p className="mt-0.5 line-clamp-2 text-[12px] leading-relaxed text-muted">{alert.message}</p>
      </div>
    </li>
  )
}

export function DashboardPage() {
  const { selectedCityId, refreshKey } = useUi()
  const [range, setRange] = useState<RangeKey>('7d')
  const [metric, setMetric] = useState<RankMetric>('aqi')

  const { data, loading, error, reload } = useServiceData<DashboardData>(
    (signal) => getDashboard(selectedCityId, range, signal),
    [selectedCityId, range, refreshKey],
  )

  if (loading && !data) return <DashboardSkeleton />
  if (error) {
    return (
      <ErrorState
        title="Couldn't load today's overview"
        message={error.message}
        onRetry={reload}
        className="min-h-[60vh]"
      />
    )
  }
  if (!data) return <EmptyState title="No air-quality data available" />

  const city = data.ranking.find((c) => c.city.id === data.cityId)
  const cityLabel = city ? city.city.name : data.cityId
  const rank = data.ranking.findIndex((c) => c.city.id === data.cityId) + 1
  const delta = data.latest.aqi - data.prev24.aqi
  const cat = categoryFor(data.latest.aqi)

  return (
    <div className="space-y-5">
      {/* Intro strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="flex flex-wrap items-center gap-1.5 text-[13px] text-muted">
          <Sparkles className="size-3.5 text-brand" aria-hidden="true" />
          Showing the latest model reading for{' '}
          <Link
            to={`/cities/${data.cityId}`}
            className="font-bold text-ink underline-offset-2 hover:text-brand hover:underline"
          >
            {cityLabel}
          </Link>
          {city && (
            <span className="text-faint">
              · #{rank} most polluted of {data.ranking.length} divisions
            </span>
          )}
        </p>
        <div className="flex items-center gap-2">
          <SeverityBadge aqi={data.latest.aqi} />
          <DataSourceBadge updatedAt={data.updatedAt} compact className="hidden sm:inline-flex" />
        </div>
      </div>

      <AqiSummaryCard
        cityName={cityLabel}
        division={city?.city.division ?? '—'}
        aqi={data.latest.aqi}
        euroAqi={data.latest.euroAqi}
        dominantShort={data.dominant.short}
        dominantSub={data.dominant.subAqi}
        pm25={data.latest.pm25}
        modelTime={data.latest.t}
        forecastPeak={city ? city.forecastPeak : null}
      />

      {/* Pollutant tiles */}
      <section aria-label="Current pollutant readings" className="space-y-2.5">
        <SectionTitle
          title="Pollutant breakdown"
          description="Latest CAMS model hour — concentrations and the provider's pollutant sub-index."
          action={
            <span className="text-[11px] text-faint">
              {POLLUTANTS.length} pollutants · US EPA sub-indices
            </span>
          }
        />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {POLLUTANTS.map((p) => (
            <PollutantMetricCard
              key={p.key}
              meta={p}
              value={data.latest[p.key]}
              spark={data.spark24[p.key] ?? []}
              subAqi={data.latest.subAqi?.[p.key]}
              ariaLabel={`${p.label} latest value for ${cityLabel}`}
            />
          ))}
        </div>
      </section>

      {/* All tracked divisions */}
      <section aria-label="All tracked Punjab divisions" className="space-y-2.5">
        <SectionTitle
          title={`All ${data.ranking.length} divisions`}
          description="Ranked by current US AQI — highest first."
          action={
            <Link
              to="/cities"
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12.5px] font-semibold text-brand transition-colors hover:bg-brand-soft"
            >
              Open explorer
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          }
        />
        <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {data.ranking.map((c, i) => (
            <DivisionCard key={c.city.id} city={c} rank={i + 1} />
          ))}
        </div>
      </section>

      {/* Trend + ranking */}
      <div className="grid items-start gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="AQI trend"
            description={`Hourly US AQI in ${cityLabel}. Faint lines mark US EPA category boundaries.`}
            action={
              <SegmentedControl
                ariaLabel="Trend time range"
                options={RANGES.map((r) => ({ value: r.value, label: r.label, title: r.title }))}
                value={range}
                onChange={(v) => setRange(v as RangeKey)}
              />
            }
          />
          <CardContent>
            <AqiTrendChart
              data={data.trend}
              ariaLabel={`Hourly US AQI trend for ${cityLabel} over the past ${range}`}
              height={272}
            />
            <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
              <span>
                24h change:{' '}
                <span className="font-semibold text-ink tnum">
                  {delta >= 0 ? '+' : '−'}
                  {fmtNumber(Math.abs(delta))} US AQI
                </span>
              </span>
              <span className="text-faint">·</span>
              <span>
                {cat.range} = <span style={{ color: cat.color }} className="font-semibold">{cat.label}</span>
              </span>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Punjab ranking"
            description="Most polluted first. Select a division for details."
            action={
              <SegmentedControl
                ariaLabel="Ranking metric"
                size="sm"
                options={[
                  { value: 'aqi', label: 'AQI' },
                  { value: 'pm25', label: 'PM2.5' },
                ]}
                value={metric}
                onChange={(v) => setMetric(v as RankMetric)}
              />
            }
          />
          <CardContent className="px-0 pb-2">
            <CityRankingList cities={data.ranking} metric={metric} limit={5} />
            <div className="px-5 pb-2 pt-3">
              <Link
                to="/cities"
                className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-brand hover:text-brand-strong"
              >
                View the full division explorer
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Forecast 24h + alerts */}
      <div className="grid items-start gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Next 24 hours"
            description="CAMS model forecast via Open-Meteo — model output, not a ground-station measurement."
            action={
              <Link to="/forecast">
                <Button size="sm" variant="secondary">
                  Full forecast
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Button>
              </Link>
            }
          />
          <CardContent>
            <AqiTrendChart
              data={data.forecast24.map((f) => ({ t: f.t, aqi: f.aqi }))}
              forecast
              nowMarker
              ariaLabel={`CAMS model 24 hour forecast for ${cityLabel}`}
              height={236}
            />
            <p className="mt-3 flex items-start gap-2 rounded-xl bg-surface2/70 px-3 py-2 text-[11.5px] leading-relaxed text-muted">
              <Clock3 className="mt-0.5 size-3.5 shrink-0 text-faint" aria-hidden="true" />
              Dashed series = CAMS model forecast. The shaded band is an indicative spread that widens
              with lead time, not a validated confidence interval.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Recent alerts"
            description="Derived locally from the live model dataset."
            action={
              <Link to="/alerts" className="text-[12.5px] font-semibold text-brand hover:text-brand-strong">
                Manage
              </Link>
            }
          />
          <CardContent>
            {data.alerts.length === 0 ? (
              <EmptyState
                icon={<BellOff className="size-5" />}
                title="No active alerts"
                description="No category crossings or forecast peaks in the last 30 hours."
              />
            ) : (
              <ul className="divide-y divide-border">
                {data.alerts.map((a) => (
                  <AlertRow key={a.id} alert={a} />
                ))}
              </ul>
            )}
            <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
              <SeverityBadge aqi={data.latest.aqi} />
              <Link
                to="/alerts"
                className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-brand hover:text-brand-strong"
              >
                All alerts
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Sources */}
      <div className="rounded-2xl border border-border bg-surface/60 px-4 py-3.5">
        <p className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[11.5px] text-muted">
          <span>
            <span className="font-semibold text-ink">Data source:</span> Open-Meteo Air Quality API · CAMS
            global model
          </span>
          <span>
            <span className="font-semibold text-ink">Freshness:</span> hourly model steps, refreshed on demand
          </span>
          <span>
            <span className="font-semibold text-ink">Standards:</span> US EPA AQI + European AQI
          </span>
          <span>
            <span className="font-semibold text-ink">Attribution:</span>{' '}
            <a
              href="https://open-meteo.com/"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-brand underline-offset-2 hover:underline"
            >
              Open-Meteo.com
            </a>{' '}
            (CC BY 4.0)
          </span>
        </p>
      </div>
    </div>
  )
}
