import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useMemo } from 'react'
import { ChartTooltip } from '@/components/charts/ChartTooltip'
import { categoryFor } from '@/lib/aqi'
import { fmtAxisHour, fmtDayShort, fmtNumber } from '@/lib/format'

export interface HistoryPoint {
  t: number
  value: number
}

export interface ForecastSeriesPoint {
  t: number
  value: number
  lower: number
  upper: number
}

export interface CombinedPoint {
  t: number
  observed: number | null
  forecast: number | null
  lower: number | null
  upper: number | null
}

/** Interleave history + forecast into one chart row list, bridging at "now". */
export function interleave(
  history: HistoryPoint[],
  forecast: ForecastSeriesPoint[],
): CombinedPoint[] {
  const rows: CombinedPoint[] = history.map((h) => ({
    t: h.t,
    observed: h.value,
    forecast: null,
    lower: null,
    upper: null,
  }))
  if (history.length > 0 && forecast.length > 0) {
    rows.push({
      t: forecast[0].t,
      observed: null,
      // Bridge: repeat the last observed value so the two lines connect.
      forecast: history[history.length - 1].value,
      lower: null,
      upper: null,
    })
  } else if (history.length > 0) {
    rows[rows.length - 1].forecast = null
  }
  for (const f of forecast) {
    rows.push({ t: f.t, observed: null, forecast: f.value, lower: f.lower, upper: f.upper })
  }
  return rows
}

interface ForecastCombinedChartProps {
  history: HistoryPoint[]
  forecast: ForecastSeriesPoint[]
  unit: string
  seriesName: string
  height?: number
  ariaLabel: string
}

/**
 * The forecast explorer chart: solid observed line, dashed forecast line, and
 * a shaded uncertainty band that widens with the forecast horizon.
 */
export function ForecastCombinedChart({
  history,
  forecast,
  unit,
  seriesName,
  height = 340,
  ariaLabel,
}: ForecastCombinedChartProps) {
  const data = useMemo(() => interleave(history, forecast), [history, forecast])
  const long = history.length > 48
  const tickCount = long ? 8 : 6
  const xInterval = Math.max(1, Math.round(data.length / tickCount))

  const yMax = useMemo(() => {
    const peak = data.reduce((m, d) => Math.max(m, d.upper ?? d.observed ?? d.forecast ?? 0), 0)
    const raw = peak * 1.08
    // Round the axis maximum to a readable step instead of an arbitrary
    // one-decimal value (e.g. 241), which looks like a real measurement.
    const step = raw > 400 ? 100 : raw > 150 ? 50 : raw > 50 ? 25 : raw > 10 ? 10 : 1
    return Math.max(step, Math.ceil(raw / step) * step)
  }, [data])

  const historyColor = 'var(--ag-brand)'
  const forecastColor = 'var(--ag-accent)'

  return (
    <div style={{ height }} role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 10, bottom: 0, left: -14 }}>
          <CartesianGrid stroke="var(--ag-border)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="t"
            type="number"
            domain={['dataMin', 'dataMax']}
            tickFormatter={(v: number) => (long ? fmtDayShort(v) : fmtAxisHour(v))}
            stroke="var(--ag-faint)"
            tick={{ fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: 'var(--ag-border)' }}
            interval="preserveStartEnd"
            minTickGap={xInterval}
          />
          <YAxis
            domain={[0, yMax]}
            tickFormatter={(v: number) => fmtNumber(Number(v))}
            stroke="var(--ag-faint)"
            tick={{ fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={48}
          />
          <ReferenceLine
            x={forecast[0]?.t}
            stroke="var(--ag-faint)"
            strokeDasharray="4 3"
            label={{
              value: 'Now',
              position: 'insideTopLeft',
              fontSize: 10.5,
              fill: 'var(--ag-faint)',
            }}
          />
          <Tooltip
            cursor={{ stroke: 'var(--ag-border-strong)', strokeDasharray: '4 4' }}
            content={(props) => (
              <ChartTooltip
                active={props.active}
                label={props.label as number | string}
                entries={(props.payload ?? [])
                  .filter((p) => p.dataKey !== 'band' && p.value !== undefined)
                  .map((p) => ({
                    name:
                      p.dataKey === 'observed'
                        ? `Observed ${seriesName}`
                        : `Forecast ${seriesName}`,
                    value: String(p.value ?? ''),
                    color: p.dataKey === 'observed' ? historyColor : forecastColor,
                    unit,
                  }))}
              />
            )}
          />
          {/* Uncertainty band */}
          <Area
            type="monotone"
            dataKey={(row: CombinedPoint) =>
              row.lower != null && row.upper != null ? [row.lower, row.upper] : null
            }
            name="band"
            stroke="none"
            fill="var(--ag-accent)"
            fillOpacity={0.13}
            isAnimationActive={false}
            activeDot={false}
            connectNulls
          />
          <Line
            type="monotone"
            dataKey="observed"
            name={`observed ${seriesName}`}
            stroke={historyColor}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 3.5 }}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="forecast"
            name={`forecast ${seriesName}`}
            stroke={forecastColor}
            strokeWidth={2.2}
            strokeDasharray="6 4"
            dot={false}
            activeDot={{ r: 3.5 }}
            connectNulls={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Static legend for the combined chart, styled to the design system. */
export function ForecastLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[12px] text-muted">
      <span className="inline-flex items-center gap-2">
        <span aria-hidden="true" className="h-[2.5px] w-5 rounded bg-brand" />
        Model history
      </span>
      <span className="inline-flex items-center gap-2">
        <span aria-hidden="true" className="h-[2px] w-5 rounded border-t-2 border-dashed border-accent" />
        Model forecast
      </span>
      <span className="inline-flex items-center gap-2">
        <span
          aria-hidden="true"
          className="h-2.5 w-5 rounded"
          style={{ backgroundColor: 'color-mix(in srgb, var(--ag-accent) 16%, transparent)' }}
        />
        Indicative spread
      </span>
    </div>
  )
}

export function severityColor(aqi: number): string {
  return categoryFor(aqi).color
}
