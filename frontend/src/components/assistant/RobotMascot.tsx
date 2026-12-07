import { cn } from '@/lib/utils'

/**
 * AirGuard assistant glyph — a quiet line-drawn instrument, not a mascot.
 *
 * Inherits `currentColor` so it adapts to the surrounding surface, with a
 * single accent dot for the antenna. Vector-only, so it stays crisp from the
 * 24px avatar to the launcher.
 */
export function RobotMascot({
  size = 40,
  className,
}: {
  size?: number
  className?: string
  /** Kept for call-site compatibility; the glyph is intentionally flat. */
  glow?: boolean
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={cn('shrink-0', className)}
      role="img"
      aria-label="AirGuard assistant"
      fill="none"
    >
      <g
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {/* antenna */}
        <path d="M32 11v5" />

        {/* head and visor */}
        <rect x="12" y="16" width="40" height="30" rx="9" />
        <path d="M18 30h8M38 30h8" />

        {/* calm expression */}
        <path d="M27 37c3 2 7 2 10 0" />

        {/* neck + shoulders */}
        <path d="M28 46v3M36 46v3" />
        <path d="M19 53h26a6 6 0 0 1 6 6H13a6 6 0 0 1 6-6Z" />
      </g>

      {/* one accent: the status light */}
      <circle cx="32" cy="7" r="2.6" fill="var(--ag-accent)" />
      <circle cx="24" cy="31" r="1.4" fill="currentColor" />
      <circle cx="40" cy="31" r="1.4" fill="currentColor" />
    </svg>
  )
}
