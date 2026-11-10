import { useId } from 'react'
import { cn } from '@/lib/utils'

/**
 * AirGuard Punjab mark — an original green leaf + blue airflow emblem.
 * Vector-only, no third-party assets, scales from favicon to hero size.
 *
 * Gradient ids are unique per instance: the mark appears in several places on
 * the same page, and duplicate SVG ids make browsers resolve the paint server
 * to the wrong (sometimes hidden) definition.
 */
export function BrandMark({ size = 38, className }: { size?: number; className?: string }) {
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
        <linearGradient id={`ag-mark-bg-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#1765E8" />
          <stop offset="1" stopColor="#102B50" />
        </linearGradient>
        <linearGradient id={`ag-mark-leaf-${uid}`} x1="0" y1="1" x2="1" y2="0">
          <stop stopColor="#169E55" />
          <stop offset="1" stopColor="#7BEFAE" />
        </linearGradient>
        <linearGradient id={`ag-mark-air-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#9CC8FF" />
          <stop offset="1" stopColor="#EAF4FF" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="14" fill={`url(#ag-mark-bg-${uid})`} />
      <circle cx="17" cy="14" r="13" fill="#27B765" opacity="0.16" />
      <path
        d="M27.2 37c-7.8 0-12.7-5-12.7-11.6 0-6.9 5.5-12.5 13.4-12.5 1.5 0 3 .2 4.3.6-1.7 2.6-2.3 5.7-2.3 8.7 0 8.4-5 12.9-11.9 15.3"
        fill={`url(#ag-mark-leaf-${uid})`}
      />
      <path
        d="M30.4 15.7h8.2a3.4 3.4 0 1 1-3.3 4.3"
        stroke={`url(#ag-mark-air-${uid})`}
        strokeWidth="2.5"
        strokeLinecap="round"
        fill="none"
      />
      <path d="M35.4 24H21.6" stroke="#F2F8FF" strokeWidth="2.5" strokeLinecap="round" />
      <path
        d="M33.2 29.6h-6.1a3.2 3.2 0 1 0 3.1 4.1"
        stroke={`url(#ag-mark-air-${uid})`}
        strokeWidth="2.3"
        strokeLinecap="round"
        fill="none"
        opacity="0.9"
      />
    </svg>
  )
}

export function BrandWordmark({ collapsed, className }: { collapsed?: boolean; className?: string }) {
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <BrandMark size={collapsed ? 38 : 42} />
      {!collapsed && (
        <div className="leading-[1.05]">
          <div className="font-display text-[18px] font-extrabold tracking-tight text-white">
            AirGuard
          </div>
          <div className="font-display text-[16px] font-bold tracking-tight text-[#57D98A]">
            Punjab
          </div>
        </div>
      )}
    </div>
  )
}
