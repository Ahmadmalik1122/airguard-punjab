import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { ChartTooltip } from '@/components/charts/ChartTooltip'
import { categoryFor, POLLUTANTS, pollutantSubAqi } from '@shared/lib/aqi'
import type { Reading } from '@shared/types'

interface PollutantBarsProps {
  reading: Reading
  height?: number
  ariaLabel: string
}

/** Horizontal bars ranking each pollutant's AQI share for a reading. */
export function PollutantBars({ reading, height = 240, ariaLabel }: PollutantBarsProps) {
  const data = POLLUTANTS.map((p) => {
    const c = reading[p.key]
    const sub = pollutantSubAqi(reading, p.key)
    return {
      name: p.short,
      label: p.label,
      sub,
      concentration: c,
      unit: p.unit,
      color: categoryFor(sub).color,
    }
  }).sort((a, b) => b.sub - a.sub)

  return (
    <div style={{ height }} role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 28, bottom: 0, left: 8 }}>
          <CartesianGrid stroke="var(--ag-border)" strokeDasharray="3 3" horizontal={false} />
          <XAxis
            type="number"
            domain={[0, (dataMax: number) => Math.max(300, Math.ceil(dataMax / 50) * 50)]}
            stroke="var(--ag-faint)"
            tick={{ fontSize: 11 }}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            type="category"
            dataKey="name"
            stroke="var(--ag-muted)"
            tick={{ fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            width={52}
          />
          <Tooltip
            cursor={{ fill: 'var(--ag-surface2)' }}
            content={(props) => (
              <ChartTooltip
                active={props.active}
                label={props.active ? (props.payload?.[0]?.payload?.label ?? '') : ''}
                entries={
                  props.active
                    ? [
                        {
                          name: 'Pollutant AQI',
                          value: String(props.payload?.[0]?.payload?.sub ?? ''),
                          color: props.payload?.[0]?.payload?.color ?? 'var(--ag-brand)',
                        },
                        {
                          name: 'Concentration',
                          value: String(props.payload?.[0]?.payload?.concentration ?? ''),
                          color: 'var(--ag-faint)',
                          unit: props.payload?.[0]?.payload?.unit ?? '',
                        },
                      ]
                    : []
                }
              />
            )}
          />
          <Bar dataKey="sub" radius={[0, 2, 2, 0]} barSize={14} isAnimationActive={false}>
            {data.map((d) => (
              <Cell key={d.name} fill={d.color} fillOpacity={0.85} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
