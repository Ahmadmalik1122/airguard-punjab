import { categoryFor } from '@/lib/aqi'
import type { CategoryKey } from '@/types'
import { cn } from '@/lib/utils'

const KEY_TO_META: Record<CategoryKey, { label: string; color: string }> = {
  good: { label: 'Good', color: 'var(--ag-good)' },
  moderate: { label: 'Moderate', color: 'var(--ag-moderate)' },
  usg: { label: 'Unhealthy for Sensitive Groups', color: 'var(--ag-usg)' },
  unhealthy: { label: 'Unhealthy', color: 'var(--ag-unhealthy)' },
  vunhealthy: { label: 'Very Unhealthy', color: 'var(--ag-vunhealthy)' },
  hazardous: { label: 'Hazardous', color: 'var(--ag-hazardous)' },
}

interface SeverityBadgeProps {
  /** AQI value to classify, OR an explicit category key. */
  aqi?: number
  category?: CategoryKey
  size?: 'sm' | 'md'
  className?: string
}

/**
 * Severity label with a colour dot. Colour is never the only signal — the text
 * label always accompanies it.
 */
export function SeverityBadge({ aqi, category, size = 'sm', className }: SeverityBadgeProps) {
  const key: CategoryKey = category ?? categoryFor(aqi ?? 0).key
  const meta = KEY_TO_META[key]
  const long = key === 'usg'
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border font-semibold whitespace-nowrap',
        size === 'sm' ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-[12.5px]',
        className,
      )}
      style={{
        color: meta.color,
        borderColor: `color-mix(in srgb, ${meta.color} 30%, transparent)`,
        backgroundColor: `color-mix(in srgb, ${meta.color} 10%, transparent)`,
      }}
    >
      <span
        aria-hidden="true"
        className="size-1.5 rounded-full"
        style={{ backgroundColor: meta.color }}
      />
      {long && size === 'sm' ? 'Sensitive' : meta.label}
    </span>
  )
}

interface ChipProps {
  children: React.ReactNode
  tone?: 'neutral' | 'brand' | 'warn'
  className?: string
  /** Optional tooltip for longer explanations. */
  title?: string
}

export function Chip({ children, tone = 'neutral', className, title }: ChipProps) {
  const tones = {
    neutral: 'bg-surface2 text-muted border-border',
    brand: 'bg-brand-soft text-brand border-[color-mix(in_srgb,var(--ag-brand)_25%,transparent)]',
    warn: 'bg-[color-mix(in_srgb,var(--ag-moderate)_10%,transparent)] text-moderate border-[color-mix(in_srgb,var(--ag-moderate)_30%,transparent)]',
  }
  return (
    <span
      title={title}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}
