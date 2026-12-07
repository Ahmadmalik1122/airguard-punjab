import { useId } from 'react'
import { cn } from '@/lib/utils'

/**
 * AirGuard Punjab mark — a wind current carrying a leaf, set in a single pine
 * tile. Deliberately flat: no gradients, no glows, so the mark reads as a field
 * stamp beside the wordmark rather than a product badge.
 */
export function BrandMark({ size = 34, className }: { size?: number; className?: string }) {
  const uid = useId().replace(/[:]/g, '')

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className={cn('shrink-0', className)}
      role="img"
      aria-label="AirGuard Punjab logo"
    >
      <defs>
        <clipPath id={`ag-mark-clip-${uid}`}>
          <rect width="48" height="48" rx="11" />
        </clipPath>
      </defs>
      <g clipPath={`url(#ag-mark-clip-${uid})`}>
        <rect width="48" height="48" fill="var(--ag-brand)" />
        <g
          fill="none"
          stroke="var(--ag-surface)"
          strokeWidth="2.6"
          strokeLinecap="round"
        >
          <path d="M13 18h13.5a4.2 4.2 0 1 0-4.2-4.2" />
          <path d="M12 25h21" />
          <path d="M17 32h12.5a4.2 4.2 0 1 1-4.2 4.2" />
        </g>
        <path
          d="M32 17.5c3.4-.6 6.4 1.9 6.4 5.2 0 3.1-2.4 5.6-5.5 5.6-2.8 0-5.1-2.1-5.1-4.9 0-2.7 1.8-5.2 4.2-5.9Z"
          fill="var(--ag-surface)"
          opacity="0.9"
        />
      </g>
    </svg>
  )
}

export function BrandWordmark({
  collapsed,
  className,
}: {
  collapsed?: boolean
  className?: string
}) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <BrandMark size={collapsed ? 32 : 34} />
      {!collapsed && (
        <div className="leading-none">
          <div className="font-display text-lg font-semibold tracking-tight text-ink">
            AirGuard
          </div>
          <div className="mt-0.5 text-xs font-medium text-brand">
            Punjab
          </div>
        </div>
      )}
    </div>
  )
}
