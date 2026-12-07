import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useId, useMemo } from 'react'
import { ChartTooltip } from '@/components/charts/ChartTooltip'
import { fmtDayShort, fmtAxisHour } from '@/lib/format'

export interface SeriesReading {
  t: number
  aqi: number
}

const CATEGORY_LINES = [50, 100, 150, 200, 300]

interface AqiTrendChartProps {
  data: SeriesReading[]
  /** Forecast styling: dashed stroke + distinct fill. */
  forecast?: boolean
  /** Timestamp marking "now" — draws a labelled reference line (forecast mode). */
  nowMarker?: boolean
  height?: number
  ariaLabel: string
  animationDuration?: number
}

/**
 * AQI time-series area chart with quiet category reference lines at the
 * US-AQI boundaries. History uses the pine brand stroke; forecast uses the
 * warm accent with a dashed line.
 */
export function AqiTrendChart({
  data,
  forecast = false,
  nowMarker = false,
  height = 220,
  ariaLabel,
  animationDuration = 500,
}: AqiTrendChartProps) {
  const uid = useId().replace(/[:]/g, '')
  const yMax = useMemo(() => {
    const peak = data.reduce((m, d) => Math.max(m, d.aqi), 0)
    const bound = CATEGORY_LINES.find((b) => b > peak * 1.05) ?? 350
    return Math.min(500, bound)
  }, [data])

  const long = data.length > 48
  const xInterval = Math.max(1, Math.round(data.length / (long ? 7 : 6)))

  const stroke = forecast ? 'var(--ag-accent)' : 'var(--ag-brand)'
  const colorId = forecast ? `aqiForecastFill-${uid}` : `aqiHistoryFill-${uid}`

  return (
    <div style={{ height }} role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 10, bottom: 0, left: -12 }}>
          <defs>
            <linearGradient id={colorId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={stroke} stopOpacity={forecast ? 0.14 : 0.18} />
              <stop offset="100%" stopColor={stroke} stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--ag-border)" strokeDasharray="3 5" vertical={false} />
          <XAxis
            dataKey="t"
            type="number"
            domain={['dataMin', 'dataMax']}
            tickFormatter={(v: number) => (long ? fmtDayShort(v) : fmtAxisHour(v))}
            stroke="var(--ag-faint)"
            tick={{ fontSize: 10.5 }}
            tickLine={false}
            axisLine={{ stroke: 'var(--ag-border)' }}
            interval="preserveStartEnd"
            minTickGap={xInterval}
          />
          <YAxis
            domain={[0, yMax]}
            ticks={[0, 50, 100, 150, 200, 300, yMax].filter((v, i, a) => v <= yMax && a.indexOf(v) === i).sort((a, b) => a - b)}
            tickFormatter={(v: number) => String(Math.round(v))}
            stroke="var(--ag-faint)"
            tick={{ fontSize: 10.5 }}
            tickLine={false}
            axisLine={false}
            width={40}
          />
          {CATEGORY_LINES.filter((l) => l < yMax).map((l) => (
            <ReferenceLine
              key={l}
              y={l}
              stroke="var(--ag-border-strong)"
              strokeDasharray="2 5"
              strokeOpacity={0.5}
            />
          ))}
          {nowMarker && data.length > 0 ? (
            <ReferenceLine
              x={data[0].t}
              stroke="var(--ag-faint)"
              strokeDasharray="4 3"
              label={{
                value: 'Now',
                position: 'insideTopLeft',
                fontSize: 10,
                fill: 'var(--ag-faint)',
              }}
            />
          ) : null}
          <Tooltip
            cursor={{ stroke: 'var(--ag-border-strong)', strokeDasharray: '4 4' }}
            content={(props) => (
              <ChartTooltip
                active={props.active}
                label={props.label as number | string}
                aqiHint
                entries={(props.payload ?? []).map((p) => ({
                  name: forecast ? 'Forecast AQI' : 'US AQI',
                  value: String(p.value ?? ''),
                  color: stroke,
                }))}
              />
            )}
          />
          <Area
            type="monotone"
            dataKey="aqi"
            stroke={stroke}
            strokeWidth={2}
            strokeDasharray={forecast ? '6 4' : undefined}
            fill={`url(#${colorId})`}
            animationDuration={animationDuration}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 2.5, stroke: 'var(--ag-surface)' }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
