import { RefreshCw } from 'lucide-react'
import { Chip } from '@/components/ui/Badge'
import { fmtTimeOfDay, timeAgo } from '@/lib/format'
import { cn } from '@/lib/utils'

/**
 * Provenance badge for live data. AirGuard Punjab shows Open-Meteo / CAMS
 * gridded MODEL output — never ground-station measurements — so the badge
 * keeps that distinction visible everywhere it appears.
 */
export function DataSourceBadge({
  updatedAt,
  className,
  compact,
}: {
  updatedAt: number
  className?: string
  compact?: boolean
}) {
  return (
    <Chip
      className={cn('gap-1.5 bg-surface/80', className)}
      title="CAMS global model data via Open-Meteo — not a ground-station measurement"
    >
      <RefreshCw aria-hidden="true" className="size-3 text-faint" />
      {compact ? (
        <>CAMS model · synced {fmtTimeOfDay(updatedAt)}</>
      ) : (
        <>Open-Meteo CAMS model data · synced {timeAgo(updatedAt)}</>
      )}
    </Chip>
  )
}
