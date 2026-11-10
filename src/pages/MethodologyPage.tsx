import { Link } from 'react-router-dom'
import {
  BookOpen,
  CheckCircle2,
  Clock3,
  Cpu,
  Database,
  FlaskConical,
  Globe2,
  Layers,
  MapPin,
  Radio,
  Rocket,
  ShieldCheck,
  Target,
} from 'lucide-react'
import { AQI_CATEGORIES, POLLUTANTS } from '@/lib/aqi'
import { Card, CardHeader, CardContent } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Badge'
import { CITIES } from '@/data/cities'

const OBJECTIVES = [
  {
    icon: Globe2,
    title: 'Public awareness',
    text: 'Turn dense atmospheric-model output into clear, plain-language guidance for residents of all ten Punjab divisions.',
  },
  {
    icon: Target,
    title: 'Smog-season readiness',
    text: 'Surface current conditions and the next 48 hours so families, schools and teams can plan around pollution peaks.',
  },
  {
    icon: Layers,
    title: 'Honest comparison',
    text: 'Rank divisions on the same US EPA scale, with pollutant sub-indices, so comparisons are like-for-like.',
  },
  {
    icon: ShieldCheck,
    title: 'Data integrity',
    text: 'Label every figure as CAMS model output, never invent readings, and keep the API key off the client.',
  },
]

const ROADMAP = [
  {
    phase: 'Now',
    title: 'Live CAMS model layer',
    status: 'done' as const,
    items: [
      'Ten divisions, hourly PM2.5 · PM10 · NO2 · O3 · SO2 · CO',
      'US AQI + European AQI, with per-pollutant sub-indices',
      '48-hour model forecast and 31-day history',
      'AirGuard AI answers grounded in the live dataset',
    ],
  },
  {
    phase: 'Next',
    title: 'Ground-station calibration',
    status: 'planned' as const,
    items: [
      'Punjab EPA / OpenAQ station ingestion',
      'Bias correction against reference monitors',
      'Station-vs-grid confidence labels',
      'Coverage beyond division headquarters',
    ],
  },
  {
    phase: 'Later',
    title: 'In-house ML forecasting',
    status: 'planned' as const,
    items: [
      'Gradient-boosted / sequence model per division',
      'Weather, traffic and historical PM features',
      'Published RMSE / MAE and back-test protocol',
      'Real notification delivery (push / email)',
    ],
  },
]

export function MethodologyPage() {
  return (
    <div className="space-y-5">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
        <div className="pointer-events-none absolute inset-0 ag-hero-glow" aria-hidden="true" />
        <div className="pointer-events-none absolute -right-16 -top-20 size-64 rounded-full bg-[radial-gradient(circle,rgba(23,101,232,0.14),transparent_68%)]" aria-hidden="true" />
        <div className="relative p-5 sm:p-7">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone="brand">
              <BookOpen aria-hidden="true" className="size-3" />
              About AirGuard Punjab
            </Chip>
            <Chip>Live CAMS model integration</Chip>
            <Chip tone="brand">AirGuard AI included</Chip>
          </div>
          <h2 className="mt-4 max-w-3xl font-display text-[26px] font-extrabold leading-tight tracking-tight sm:text-[32px]">
            Cleaner decisions through honest numbers
          </h2>
          <p className="mt-3 max-w-3xl text-[13.5px] leading-relaxed text-muted">
            AirGuard Punjab is an air-quality intelligence and smog-forecasting product for the ten
            administrative divisions of Punjab, Pakistan — built for residents deciding whether to go
            outside, researchers comparing pollution episodes, and public-awareness teams tracking the
            winter smog season.
          </p>
          <p className="mt-2 max-w-3xl text-[13px] leading-relaxed text-muted">
            Air-quality values are retrieved live from the{' '}
            <span className="font-semibold text-ink">Open-Meteo Air Quality API</span>, which serves CAMS
            (Copernicus Atmosphere Monitoring Service) global model output. This is a gridded atmospheric
            composition <span className="font-semibold text-ink">forecast/analysis</span>, not a
            measurement from a physical monitoring station. There is no mock fallback in the live path.
          </p>

          <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {[
              { k: 'Divisions', v: '10', note: 'administrative divisions' },
              { k: 'Pollutants', v: '6', note: 'PM2.5, PM10, NO2, O3, SO2, CO' },
              { k: 'Forecast', v: '48h', note: 'hourly CAMS model steps' },
              { k: 'History', v: '31d', note: 'hourly model output' },
            ].map((s) => (
              <div key={s.k} className="rounded-xl border border-border bg-surface/80 px-3.5 py-3 backdrop-blur-sm">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">{s.k}</p>
                <p className="mt-0.5 font-display text-[22px] font-extrabold leading-none text-brand tnum">{s.v}</p>
                <p className="mt-1 text-[10.5px] leading-snug text-faint">{s.note}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Objectives */}
      <section className="space-y-2.5">
        <div className="px-1">
          <h2 className="font-display text-[17px] font-bold tracking-tight">Objectives</h2>
          <p className="text-[12.5px] text-muted">Why the product exists and what it optimises for.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {OBJECTIVES.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-2xl border border-border bg-surface p-4 shadow-card">
              <span className="flex size-9 items-center justify-center rounded-xl bg-brand-soft text-brand">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <h3 className="mt-3 text-[13px] font-bold">{title}</h3>
              <p className="mt-1 text-[12px] leading-relaxed text-muted">{text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Coverage */}
      <Card>
        <CardHeader
          title="Coverage — the ten Punjab divisions"
          description="Each division is anchored to its headquarters city. Select one to open its detail page."
          action={<MapPin aria-hidden="true" className="size-4 text-brand" />}
        />
        <CardContent>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
            {CITIES.map((c) => (
              <Link
                key={c.id}
                to={`/cities/${c.id}`}
                className="group rounded-xl border border-border bg-surface2/50 px-3 py-2.5 transition-colors hover:border-border-strong hover:bg-surface2"
              >
                <span className="block truncate text-[12.5px] font-semibold text-ink group-hover:text-brand">
                  {c.name}
                </span>
                <span className="block text-[10.5px] text-faint">{c.division}</span>
              </Link>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* CAMS explainer */}
      <Card>
        <CardHeader
          title="How the data reaches you"
          description="One provider, one transparent pipeline. No synthetic values are inserted."
          action={<Database aria-hidden="true" className="size-4 text-faint" />}
        />
        <CardContent>
          <div className="grid gap-3 lg:grid-cols-3">
            {[
              {
                icon: Globe2,
                step: '1 · Model',
                title: 'CAMS global model',
                text: 'Copernicus Atmosphere Monitoring Service produces gridded atmospheric-composition analysis and forecast fields for the region.',
              },
              {
                icon: Radio,
                step: '2 · Delivery',
                title: 'Open-Meteo Air Quality API',
                text: 'Open-Meteo exposes hourly CAMS fields — pollutant concentrations, US AQI, European AQI and sub-indices — for each division HQ coordinate.',
              },
              {
                icon: Cpu,
                step: '3 · Product',
                title: 'AirGuard Punjab',
                text: 'The app validates, caches and presents the values, computes rankings and alerts locally, and grounds AirGuard AI in the same snapshot.',
              },
            ].map(({ icon: Icon, step, title, text }) => (
              <div key={step} className="rounded-xl border border-border bg-surface2/50 p-4">
                <div className="flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-lg bg-brand text-white">
                    <Icon className="size-3.5" aria-hidden="true" />
                  </span>
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-faint">{step}</span>
                </div>
                <h3 className="mt-2.5 text-[13px] font-bold">{title}</h3>
                <p className="mt-1 text-[12px] leading-relaxed text-muted">{text}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 rounded-xl border border-border bg-surface2/60 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-muted">
            <span className="font-semibold text-ink">Ground-station status:</span> no physical monitor is
            claimed or implied. Punjab EPA / OpenAQ station integration is planned and will be labelled
            separately when it exists.
          </p>
        </CardContent>
      </Card>

      {/* Data sources */}
      <Card>
        <CardHeader
          title="Data sources & attribution"
          description="What powers this build today, and what a production deployment should add."
          action={<Database aria-hidden="true" className="size-4 text-faint" />}
        />
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px] sm:min-w-[620px] sm:text-[12.5px]">
              <thead>
                <tr className="border-b border-border text-[10.5px] uppercase tracking-wide text-faint">
                  <th scope="col" className="pb-2.5 pr-4 font-semibold">Source</th>
                  <th scope="col" className="pb-2.5 pr-4 font-semibold">Status</th>
                  <th scope="col" className="pb-2.5 font-semibold">Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                <tr>
                  <td className="py-2.5 pr-4 font-medium">Open-Meteo Air Quality API (CAMS)</td>
                  <td className="py-2.5 pr-4"><Chip tone="brand">In use</Chip></td>
                  <td className="py-2.5 text-muted">
                    Gridded PM2.5, PM10, NO₂, O₃, SO₂, CO, US AQI, and European AQI — hourly analysis and
                    forecast for each division HQ. Model output, not ground measurements.
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-medium">Punjab EPA &amp; CPCB ground monitors</td>
                  <td className="py-2.5 pr-4"><Chip tone="warn">Planned</Chip></td>
                  <td className="py-2.5 text-muted">
                    Station-level observations for calibration and validation. None are assumed or claimed
                    in this build.
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-medium">OpenAQ</td>
                  <td className="py-2.5 pr-4"><Chip tone="warn">Planned</Chip></td>
                  <td className="py-2.5 text-muted">Aggregated open data, cross-validation of ground readings.</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-medium">ICIMOD / satellite remote sensing</td>
                  <td className="py-2.5 pr-4"><Chip tone="warn">Planned</Chip></td>
                  <td className="py-2.5 text-muted">Aerosol context for regional smog episodes and gap-filling.</td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 font-medium">Google Gemini (AirGuard AI)</td>
                  <td className="py-2.5 pr-4"><Chip tone="brand">In use</Chip></td>
                  <td className="py-2.5 text-muted">
                    Server-side answers grounded in the live CAMS snapshot. The API key never reaches the
                    browser.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[11px] text-faint">
            Air-quality data © Open-Meteo.com (CC BY 4.0), derived from the Copernicus Atmosphere Monitoring
            Service. Basemap tiles © OpenStreetMap contributors. Brand, visual identity, and all
            code in this repository are original to AirGuard Punjab.
          </p>
        </CardContent>
      </Card>

      {/* AQI explainer */}
      <Card>
        <CardHeader
          title="What 'AQI' means here"
          description="AirGuard Punjab reports US EPA AQI and the provider's European AQI. They are on different scales and are never treated as equivalent."
        />
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px] sm:min-w-[640px] sm:text-[12.5px]">
              <thead>
                <tr className="border-b border-border text-[10.5px] uppercase tracking-wide text-faint">
                  <th scope="col" className="whitespace-nowrap pb-2.5 pr-4 font-semibold">US AQI</th>
                  <th scope="col" className="pb-2.5 pr-4 font-semibold">Category</th>
                  <th scope="col" className="pb-2.5 font-semibold">Meaning</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {AQI_CATEGORIES.map((c) => (
                  <tr key={c.key}>
                    <td className="whitespace-nowrap py-2.5 pr-4 font-semibold tnum" style={{ color: c.color }}>
                      {c.range}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="size-2 rounded-full" style={{ backgroundColor: c.color }} aria-hidden="true" />
                        {c.label}
                      </span>
                    </td>
                    <td className="py-2.5 text-muted">{c.advice}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-faint">
            US AQI and the per-pollutant sub-indexes are taken from the provider&apos;s hourly values
            (EPA rules: 24-hour average for PM, 8-hour for CO and O₃; PM2.5 on the 2024 EPA breakpoints).
            Only if they are absent is a value derived locally from the instantaneous concentration. PM
            values are displayed in µg/m³ and gases in ppb/ppm next to every AQI figure. European AQI is
            shown separately and labelled &ldquo;EU AQI&rdquo; wherever it appears.
          </p>
        </CardContent>
      </Card>

      {/* Pollutants */}
      <Card>
        <CardHeader title="The pollutants we track" description="Why each matters in Punjab's smog season." />
        <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {POLLUTANTS.map((p) => (
            <div key={p.key} className="rounded-xl border border-border bg-surface2/50 p-3.5">
              <p className="text-[12.5px] font-bold">
                {p.label} <span className="font-normal text-faint">({p.short}, {p.unit})</span>
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-muted">{p.description}</p>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Forecast methodology + model evaluation */}
      <Card>
        <CardHeader
          title="Forecast methodology & model evaluation"
          description="What the forecast is now, and what an in-house model would require."
          action={<FlaskConical aria-hidden="true" className="size-4 text-faint" />}
        />
        <CardContent className="space-y-4">
          <div className="grid gap-3 lg:grid-cols-3">
            <div className="rounded-xl border border-[color-mix(in_srgb,var(--ag-brand)_25%,transparent)] bg-brand-soft/60 p-4">
              <p className="flex items-center gap-2 text-[12.5px] font-bold">
                <CheckCircle2 aria-hidden="true" className="size-4 text-brand" /> Now — provider forecast
              </p>
              <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
                CAMS hourly model output downloaded from Open-Meteo: up to ~31 days of model history and a
                48-hour forecast horizon. The band drawn on charts is an indicative spread, not a
                provider-published confidence interval.
              </p>
            </div>
            <div className="rounded-xl border border-border bg-surface2/50 p-4">
              <p className="flex items-center gap-2 text-[12.5px] font-bold">
                <Clock3 aria-hidden="true" className="size-4 text-moderate" /> Next — in-house model
              </p>
              <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
                Planned gradient-boosted / sequence model on weather, traffic, and historical PM, trained
                and back-tested per division with published metrics.
              </p>
            </div>
            <div className="rounded-xl border border-border bg-surface2/50 p-4">
              <p className="flex items-center gap-2 text-[12.5px] font-bold">
                <Rocket aria-hidden="true" className="size-4 text-faint" /> External forecasts
              </p>
              <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
                Official agency outlooks will be rendered with their own source label, never merged
                silently with provider or in-house output.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-border p-4">
            <p className="flex items-center gap-2 text-[12.5px] font-bold">
              <ShieldCheck aria-hidden="true" className="size-4 text-brand" /> Model readiness — honest status
            </p>
            <p className="mt-1.5 text-[12px] text-muted">
              No in-house model has been trained or validated yet, so no skill metrics are claimed. The
              slots below will be populated with real evaluation metrics the moment a model exists (and
              will state its training window and test protocol).
            </p>
            <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[
                { k: 'RMSE (holdout)', v: '—', note: 'pending in-house model' },
                { k: 'MAE (holdout)', v: '—', note: 'pending in-house model' },
                { k: 'Coverage of uncertainty band', v: '—', note: 'not a validated interval' },
              ].map((m) => (
                <div key={m.k} className="rounded-xl bg-surface2/60 px-3.5 py-3">
                  <dt className="text-[10.5px] text-faint">{m.k}</dt>
                  <dd className="mt-1 font-display text-xl font-bold tnum text-muted">{m.v}</dd>
                  <dd className="text-[10.5px] text-faint">{m.note}</dd>
                </div>
              ))}
            </dl>
          </div>
        </CardContent>
      </Card>

      {/* Roadmap */}
      <Card>
        <CardHeader
          title="Roadmap — implemented vs planned"
          description="Everything below is labelled by status so expectations stay honest."
          action={<Rocket aria-hidden="true" className="size-4 text-brand" />}
        />
        <CardContent className="grid gap-3 lg:grid-cols-3">
          {ROADMAP.map((phase) => (
            <div
              key={phase.phase}
              className={`rounded-xl border p-4 ${
                phase.status === 'done'
                  ? 'border-[color-mix(in_srgb,var(--ag-good)_30%,transparent)] bg-[color-mix(in_srgb,var(--ag-good)_7%,transparent)]'
                  : 'border-border bg-surface2/40'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-faint">{phase.phase}</span>
                <Chip tone={phase.status === 'done' ? 'brand' : 'warn'}>
                  {phase.status === 'done' ? 'Implemented' : 'Planned'}
                </Chip>
              </div>
              <h3 className="mt-2 text-[13px] font-bold">{phase.title}</h3>
              <ul className="mt-2 space-y-1.5">
                {phase.items.map((item) => (
                  <li key={item} className="flex gap-2 text-[11.5px] leading-relaxed text-muted">
                    <span
                      className="mt-1.5 size-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: phase.status === 'done' ? 'var(--ag-good)' : 'var(--ag-moderate)' }}
                      aria-hidden="true"
                    />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Limitations */}
      <div className="rounded-2xl border border-[color-mix(in_srgb,var(--ag-moderate)_28%,transparent)] bg-[color-mix(in_srgb,var(--ag-moderate)_7%,transparent)] p-5">
        <p className="font-display text-[13.5px] font-bold">Limitations</p>
        <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
          Values are CAMS model output for a grid cell tens of kilometres wide, so street-level variation
          inside a division is not represented and no physical monitoring station is implied. The API is a
          free service with rate limits; a failed request shows an error and retry rather than cached mock
          values. The forecast horizon is 48 hours. Health guidance is general education calibrated to
          ranges, never a medical or official advisory. Only the ten division headquarters are represented
          — not districts, towns, or rural areas. AirGuard AI depends on the Gemini free tier and reports
          quota, timeout and configuration errors explicitly.
        </p>
      </div>
    </div>
  )
}
