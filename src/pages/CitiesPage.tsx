import { useMemo, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { ArrowRight, LayoutGrid, ListFilter, Search, TriangleAlert, X } from 'lucide-react'
import { useServiceData } from '@/hooks/useServiceData'
import { useUi } from '@/state/ui'
import { getCitiesExplorer, type CityExplorerData } from '@/services/airQualityService'
import { CITIES } from '@/data/cities'
import { categoryFor } from '@/lib/aqi'
import { fmtNumber, timeAgo } from '@/lib/format'
import { Card, CardHeader, CardContent } from '@/components/ui/Card'
import { SeverityBadge, Chip } from '@/components/ui/Badge'
import { DataSourceBadge } from '@/components/ui/DataSourceBadge'
import { SkeletonCard, EmptyState } from '@/components/ui/States'
import { Button } from '@/components/ui/Button'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { SelectField } from '@/components/ui/SelectField'
import { PunjabMap, type MapPoint } from '@/components/PunjabMap'
import { SeverityDistribution } from '@/components/charts/SeverityDistribution'
import { DivisionCard } from '@/components/DivisionCard'
import { AQI_CATEGORIES } from '@/lib/aqi'

type Metric = 'aqi' | 'pm25' | 'pm10' | 'no2' | 'o3'
type SortOrder = 'worst' | 'best' | 'name'

const METRIC_OPTIONS = [
  { value: 'aqi', label: 'US AQI' },
  { value: 'pm25', label: 'PM2.5' },
  { value: 'pm10', label: 'PM10' },
  { value: 'no2', label: 'NO₂' },
  { value: 'o3', label: 'O₃' },
] as const

const METRIC_UNITS: Record<Metric, string> = {
  aqi: 'US AQI',
  pm25: 'µg/m³',
  pm10: 'µg/m³',
  no2: 'ppb',
  o3: 'ppb',
}

const SORT_OPTIONS = [
  { value: 'worst', label: 'Most polluted first' },
  { value: 'best', label: 'Cleanest first' },
  { value: 'name', label: 'Division name (A–Z)' },
] as const

function metricValue(c: CityExplorerData['cities'][number], m: Metric): number {
  if (m === 'aqi') return c.latest.aqi
  return c.latest[m]
}

export function CitiesPage() {
  const navigate = useNavigate()
  const { theme, setSelectedCityId, refreshKey } = useUi()
  const [query, setQuery] = useState('')
  const [metric, setMetric] = useState<Metric>('aqi')
  const [sortOrder, setSortOrder] = useState<SortOrder>('worst')

  const { data, loading, error, reload } = useServiceData<CityExplorerData>(
    (signal) => getCitiesExplorer(signal),
    [refreshKey],
  )

  const filtered = useMemo(() => {
    if (!data) return []
    const q = query.trim().toLowerCase()
    return data.cities
      .filter((c) => q === '' || c.city.name.toLowerCase().includes(q) || c.city.division.toLowerCase().includes(q))
      .sort((a, b) => {
        if (sortOrder === 'name') return a.city.name.localeCompare(b.city.name)
        const diff = metricValue(b, metric) - metricValue(a, metric)
        return sortOrder === 'best' ? -diff : diff
      })
  }, [data, query, metric, sortOrder])

  // The map is ALWAYS rendered. Without data (still loading, or the API failed) the ten divisions
  // are shown as neutral markers so the page never ends up with a missing map.
  const mapPoints = useMemo<MapPoint[]>(() => {
    if (data) {
      return filtered.map((c) => ({
        id: c.city.id,
        name: c.city.name,
        lat: c.city.lat,
        lng: c.city.lng,
        aqi: c.latest.aqi,
      }))
    }
    const q = query.trim().toLowerCase()
    return CITIES.filter(
      (c) => q === '' || c.name.toLowerCase().includes(q) || c.division.toLowerCase().includes(q),
    ).map((c) => ({ id: c.id, name: c.name, lat: c.lat, lng: c.lng, aqi: null }))
  }, [data, filtered, query])

  const stats = useMemo(() => {
    if (!data) return null
    const worst = data.cities[0]
    const best = data.cities[data.cities.length - 1]
    return { worst, best }
  }, [data])

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="max-w-2xl text-[13px] text-muted">
          Ten Punjab divisions, anchored to each division HQ. Marker size and colour reflect the CAMS
          model US AQI.
        </p>
        {data ? <DataSourceBadge updatedAt={data.updatedAt} /> : null}
      </div>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-card"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-moderate" />
            <div className="min-w-0">
              <p className="text-[13px] font-semibold">
                {data ? "Couldn't refresh — showing the last data" : "Couldn't load air-quality data"}
              </p>
              <p className="text-[12px] text-muted">{error.message}</p>
            </div>
          </div>
          <Button size="sm" variant="secondary" onClick={reload}>
            Try again
          </Button>
        </div>
      ) : null}

      {/* Sponsor strip / quick stats */}
      {stats ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-card">
            <span className="flex size-9 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--ag-unhealthy)_11%,transparent)] text-unhealthy">
              <TriangleAlert className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Most polluted</p>
              <p className="truncate text-[13.5px] font-bold">
                {stats.worst.city.name}{' '}
                <span className="tnum text-muted">· {fmtNumber(stats.worst.latest.aqi)} AQI</span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-card">
            <span className="flex size-9 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--ag-good)_12%,transparent)] text-good">
              <ArrowRight className="size-4 rotate-180" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Cleanest</p>
              <p className="truncate text-[13.5px] font-bold">
                {stats.best.city.name}{' '}
                <span className="tnum text-muted">· {fmtNumber(stats.best.latest.aqi)} AQI</span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-card">
            <span className="flex size-9 items-center justify-center rounded-xl bg-brand-soft text-brand">
              <LayoutGrid className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Coverage</p>
              <p className="truncate text-[13.5px] font-bold">
                10 divisions <span className="text-muted">· updated {timeAgo(data!.updatedAt)}</span>
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* Division cards */}
      <section aria-label="Division cards" className="space-y-2.5">
        <div className="flex flex-wrap items-end justify-between gap-3 px-1">
          <div>
            <h2 className="font-display text-[17px] font-bold tracking-tight">All Punjab divisions</h2>
            <p className="text-[12.5px] text-muted">Search, sort and open a division for full detail.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:flex-none">
              <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
              <label htmlFor="city-search" className="sr-only">
                Search divisions
              </label>
              <input
                id="city-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search division…"
                className="h-10 w-full rounded-xl border border-border bg-surface pl-9 pr-9 text-[13px] shadow-sm placeholder:text-faint hover:border-border-strong focus-visible:outline-2"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-faint hover:text-ink"
                  aria-label="Clear search"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            <SegmentedControl
              ariaLabel="Ranking metric"
              size="sm"
              options={METRIC_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
              value={metric}
              onChange={(v) => setMetric(v as Metric)}
            />
            <SelectField
              label="Sort divisions"
              hideLabel
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as SortOrder)}
              options={SORT_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
              className="min-w-[170px]"
            />
          </div>
        </div>

        {loading && !data ? (
          <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            {Array.from({ length: 10 }).map((_, i) => (
              <SkeletonCard key={i} className="h-[92px]" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <Card>
            <EmptyState
              title={`No divisions match “${query}”`}
              description="Check the spelling — for example “Multan” or “Faisalabad Division”."
            />
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            {filtered.map((c, i) => (
              <DivisionCard key={c.city.id} city={c} rank={i + 1} />
            ))}
          </div>
        )}
      </section>

      <div className="grid items-start gap-4 xl:grid-cols-5 xl:gap-5">
        {/* Map */}
        <Card className="xl:col-span-3">
          <CardHeader
            title="Interactive air-quality map"
            description="Every marker shows the division and its US AQI; select one to open division details."
            action={
              <Chip>
                {data
                  ? `${filtered.length}/${CITIES.length} divisions shown`
                  : loading
                    ? 'Loading data…'
                    : `${mapPoints.length}/${CITIES.length} divisions · no data`}
              </Chip>
            }
          />
          <CardContent className="px-3 pb-4 sm:px-5 sm:pb-5">
            <PunjabMap
              points={mapPoints}
              onSelect={(id) => {
                setSelectedCityId(id)
                navigate(`/cities/${id}`)
              }}
              theme={theme}
              height={470}
            />
          </CardContent>
        </Card>

        {/* Ranking */}
        {data ? (
          <Card className="xl:col-span-2 self-start">
            <CardHeader
              title="Division ranking"
              description={`Ranked by ${METRIC_OPTIONS.find((m) => m.value === metric)?.label}, highest first.`}
              action={<ListFilter className="size-4 text-faint" aria-hidden="true" />}
            />
            <CardContent>
              <ol className="divide-y divide-border -mx-2">
                {[...data.cities]
                  .sort((a, b) => metricValue(b, metric) - metricValue(a, metric))
                  .map((c, i) => {
                    const cat = categoryFor(c.latest.aqi)
                    const v = metricValue(c, metric)
                    return (
                      <li key={c.city.id}>
                        <Link
                          to={`/cities/${c.city.id}`}
                          className="group flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-surface2/70"
                        >
                          <span className="w-4 text-center text-[12px] font-bold text-faint tnum">{i + 1}</span>
                          <span className="flex-1 min-w-0">
                            <span className="block truncate text-[13.5px] font-bold text-ink group-hover:text-brand">
                              {c.city.name}
                            </span>
                            <span className="mt-0.5 flex items-center gap-2 text-[11px] text-faint">
                              <span className="tnum" style={{ color: cat.color }}>
                                ● {cat.short}
                              </span>
                              <span className="tnum">
                                {fmtNumber(v)} {METRIC_UNITS[metric]}
                              </span>
                            </span>
                          </span>
                          <span className="text-right">
                            <span className="block text-[15px] font-bold text-ink tnum">{fmtNumber(c.latest.aqi)}</span>
                            <span className="block text-[10px] text-faint">US AQI</span>
                          </span>
                          <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-faint group-hover:text-brand" />
                        </Link>
                      </li>
                    )
                  })}
              </ol>
            </CardContent>
          </Card>
        ) : loading ? (
          <SkeletonCard className="h-96 xl:col-span-2" />
        ) : null}
      </div>

      {data ? (
        <>
          {/* Distribution */}
          <Card>
            <CardHeader
              title="How each division spent the last week"
              description="Hours in each US AQI category over the trailing 7 days (CAMS model data)."
            />
            <CardContent>
              <SeverityDistribution data={data.distribution} ariaLabel="Stacked hours per AQI category per division" height={280} />
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[11.5px] text-muted">
                {AQI_CATEGORIES.map((c) => (
                  <span key={c.key} className="inline-flex items-center gap-1.5">
                    <span className="size-2 rounded-full" style={{ backgroundColor: c.color }} aria-hidden="true" />
                    {c.label}
                    <span className="text-faint tnum">{c.range}</span>
                  </span>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Comparison table */}
          <Card>
            <CardHeader title="Current comparison" description="Latest CAMS model readings for every tracked division." />
            <CardContent>
              <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
                <table className="w-full min-w-[820px] text-left text-[12.5px]">
                  <thead>
                    <tr className="border-b border-border text-[10.5px] uppercase tracking-wide text-faint">
                      <th scope="col" className="pb-2.5 pr-4 font-semibold">Division</th>
                      <th scope="col" className="pb-2.5 pr-4 font-semibold">US AQI</th>
                      <th scope="col" className="pb-2.5 pr-4 font-semibold" title="European AQI — different scale from US AQI">EU AQI</th>
                      {(['pm25', 'pm10', 'no2', 'o3', 'so2', 'co'] as const).map((k) => (
                        <th key={k} scope="col" className="pb-2.5 pr-4 text-right font-semibold">
                          {k === 'pm25' ? 'PM2.5' : k === 'pm10' ? 'PM10' : k === 'no2' ? 'NO₂' : k === 'o3' ? 'O₃' : k === 'so2' ? 'SO₂' : 'CO'}
                        </th>
                      ))}
                      <th scope="col" className="pb-2.5 text-right font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70 tnum">
                    {data.cities.map((c) => (
                      <tr key={c.city.id} className="group transition-colors hover:bg-surface2/60">
                        <td className="py-2.5 pr-4">
                          <Link to={`/cities/${c.city.id}`} className="font-bold text-ink group-hover:text-brand">
                            {c.city.name}
                          </Link>
                          <span className="block text-[10.5px] font-normal text-faint">{c.city.division}</span>
                        </td>
                        <td className="py-2.5 pr-4 font-bold">{fmtNumber(c.latest.aqi)}</td>
                        <td className="py-2.5 pr-4">{typeof c.latest.euroAqi === 'number' ? fmtNumber(c.latest.euroAqi) : '—'}</td>
                        <td className="py-2.5 pr-4 text-right">{fmtNumber(c.latest.pm25)}</td>
                        <td className="py-2.5 pr-4 text-right">{fmtNumber(c.latest.pm10)}</td>
                        <td className="py-2.5 pr-4 text-right">{fmtNumber(c.latest.no2)}</td>
                        <td className="py-2.5 pr-4 text-right">{fmtNumber(c.latest.o3)}</td>
                        <td className="py-2.5 pr-4 text-right">{fmtNumber(c.latest.so2)}</td>
                        <td className="py-2.5 pr-4 text-right">{fmtNumber(c.latest.co, 1)}</td>
                        <td className="py-2.5 text-right">
                          <SeverityBadge aqi={c.latest.aqi} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2.5 text-[11px] text-faint">
                  Units: PM2.5/PM10 in µg/m³ · NO₂/O₃/SO₂ in ppb · CO in ppm. EU AQI uses the European
                  scale and is not directly comparable with US AQI. Select any division name to open its
                  detail page.
                </p>
              </div>
            </CardContent>
          </Card>
        </>
      ) : loading ? (
        <>
          <SkeletonCard className="h-72" />
          <SkeletonCard className="h-72" />
        </>
      ) : null}
    </div>
  )
}
