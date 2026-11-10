import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { ChartTooltip } from '@/components/charts/ChartTooltip'
import { AQI_CATEGORIES } from '@/lib/aqi'
import { fmtNumber } from '@/lib/format'

export interface DistributionRow {
  cityId: string
  cityName: string
  good: number
  moderate: number
  usg: number
  unhealthy: number
  vunhealthy: number
  hazardous: number
}

/** Stacked hours-in-category bars for the trailing week, per city. */
export function SeverityDistribution({
  data,
  height = 260,
  ariaLabel,
}: {
  data: DistributionRow[]
  height?: number
  ariaLabel: string
}) {
  return (
    <div style={{ height }} role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -24 }}>
          <CartesianGrid stroke="var(--ag-border)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="cityName"
            stroke="var(--ag-muted)"
            tick={{ fontSize: 11.5 }}
            tickLine={false}
            axisLine={{ stroke: 'var(--ag-border)' }}
            interval={0}
          />
          <YAxis
            domain={[0, 168]}
            ticks={[0, 42, 84, 126, 168]}
            tickFormatter={(v) => fmtNumber(Number(v))}
            stroke="var(--ag-faint)"
            tick={{ fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={52}
          />
          <Tooltip
            cursor={{ fill: 'var(--ag-surface2)' }}
            content={(props) => {
              const payload = props.payload ?? []
              return (
                <ChartTooltip
                  active={props.active}
                  label={String(props.label ?? '')}
                  entries={payload
                    .filter((p) => Number(p.value) > 0 && typeof p.name === 'string')
                    .sort((a, b) => Number(b.value) - Number(a.value))
                    .map((p) => ({
                      name: String(p.name),
                      value: Number(p.value),
                      unit: 'h',
                      color: p.color as string,
                    }))}
                />
              )
            }}
          />
          {AQI_CATEGORIES.map((cat) => (
            <Bar
              key={cat.key}
              dataKey={cat.key}
              name={cat.label}
              stackId="aqi"
              fill={cat.color}
              fillOpacity={0.82}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
