import { useId } from 'react'
import { cn } from '@/lib/utils'

/**
 * AirGuard AI mascot — an original vector robot drawn for this project.
 *
 * A friendly navy/blue assistant with a glowing visor, a green "online"
 * antenna and a small air-quality chest gauge. Vector-only, so it stays
 * crisp from the 24px avatar to the launcher and header.
 */
export function RobotMascot({
  size = 40,
  className,
  glow = true,
}: {
  size?: number
  className?: string
  /** Soft ambient glow behind the head (disable inside tiny avatars). */
  glow?: boolean
}) {
  const uid = useId().replace(/[:]/g, '')

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={cn('shrink-0', className)}
      role="img"
      aria-label="AirGuard AI robot mascot"
    >
      <defs>
        <linearGradient id={`robot-body-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="55%" stopColor="#DCE9FF" />
          <stop offset="100%" stopColor="#A9C6F5" />
        </linearGradient>
        <linearGradient id={`robot-head-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#F4F9FF" />
          <stop offset="100%" stopColor="#BBD5FA" />
        </linearGradient>
        <linearGradient id={`robot-visor-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#14355F" />
          <stop offset="100%" stopColor="#0B1F3C" />
        </linearGradient>
        <linearGradient id={`robot-eye-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#8FE9FF" />
          <stop offset="100%" stopColor="#27B765" />
        </linearGradient>
        <radialGradient id={`robot-halo-${uid}`} cx="50%" cy="45%" r="50%">
          <stop offset="0%" stopColor="#1765E8" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#1765E8" stopOpacity="0" />
        </radialGradient>
      </defs>

      {glow ? <circle cx="32" cy="30" r="30" fill={`url(#robot-halo-${uid})`} /> : null}

      {/* antenna */}
      <path d="M32 12v-4" stroke="#7FA8DE" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="32" cy="6.4" r="3.2" fill="#27B765" />
      <circle cx="32" cy="6.4" r="1.4" fill="#CFFBE2" />

      {/* side ears */}
      <rect x="7.5" y="26" width="4.5" height="12" rx="2.2" fill="#9DBCEC" />
      <rect x="52" y="26" width="4.5" height="12" rx="2.2" fill="#9DBCEC" />

      {/* head */}
      <rect x="11" y="13" width="42" height="33" rx="12" fill={`url(#robot-head-${uid})`} stroke="#C3D8F7" strokeWidth="1" />
      <rect x="11" y="13" width="42" height="33" rx="12" fill="none" stroke="#FFFFFF" strokeOpacity="0.7" strokeWidth="1" />

      {/* visor */}
      <rect x="15.5" y="21" width="33" height="18" rx="8.5" fill={`url(#robot-visor-${uid})`} />
      <rect x="15.5" y="21" width="33" height="18" rx="8.5" fill="none" stroke="#2C4F80" strokeWidth="0.8" />

      {/* eyes */}
      <ellipse cx="26" cy="29.5" rx="3.1" ry="3.4" fill={`url(#robot-eye-${uid})`} />
      <ellipse cx="38" cy="29.5" rx="3.1" ry="3.4" fill={`url(#robot-eye-${uid})`} />
      <circle cx="27" cy="28.4" r="1" fill="#FFFFFF" opacity="0.9" />
      <circle cx="39" cy="28.4" r="1" fill="#FFFFFF" opacity="0.9" />
      <path d="M29.4 35.4c1.6 1.1 3.6 1.1 5.2 0" stroke="#8FE9FF" strokeWidth="1.4" strokeLinecap="round" fill="none" opacity="0.75" />

      {/* neck + body */}
      <rect x="27" y="45.5" width="10" height="3.4" rx="1.7" fill="#9DBCEC" />
      <path d="M18 49h28a6 6 0 0 1 6 6v3H12v-3a6 6 0 0 1 6-6Z" fill={`url(#robot-body-${uid})`} stroke="#C3D8F7" strokeWidth="1" />

      {/* chest air-quality gauge */}
      <circle cx="32" cy="54" r="4.4" fill="#102B50" opacity="0.9" />
      <path d="M32 50.4a3.6 3.6 0 0 1 3.6 3.6" stroke="#27B765" strokeWidth="1.5" strokeLinecap="round" fill="none" />
      <circle cx="32" cy="54" r="1.2" fill="#8FE9FF" />

      {/* small shoulder highlights */}
      <circle cx="17" cy="52.5" r="1.1" fill="#FFFFFF" opacity="0.85" />
      <circle cx="47" cy="52.5" r="1.1" fill="#FFFFFF" opacity="0.85" />
    </svg>
  )
}
