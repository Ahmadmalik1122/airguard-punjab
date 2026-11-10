import { useId } from 'react'
import { cn } from '@/lib/utils'

/**
 * Original vector illustration for the sidebar footer:
 * an illuminated Minar-e-Pakistan, a quiet Lahore/Punjab skyline and a
 * green landscape. Drawn by hand in SVG — no external image assets.
 *
 * The illustration renders in both the desktop sidebar and the mobile
 * drawer, so gradient ids are suffixed with a per-instance uid.
 */
export function SidebarIllustration({ className }: { className?: string }) {
  const uid = useId().replace(/[:]/g, '')
  return (
    <svg
      viewBox="0 0 260 216"
      className={cn('w-full', className)}
      role="img"
      aria-label="Illustration of an illuminated Minar-e-Pakistan with the Punjab skyline and green landscape"
    >
      <defs>
        <linearGradient id={`ag-sky-glow-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#27B765" stopOpacity="0.22" />
          <stop offset="0.55" stopColor="#1765E8" stopOpacity="0.08" />
          <stop offset="1" stopColor="#08182C" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`ag-beam-${uid}`} x1="0" y1="1" x2="0" y2="0">
          <stop stopColor="#FFE39A" stopOpacity="0.55" />
          <stop offset="1" stopColor="#FFE39A" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`ag-minar-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop stopColor="#DCE9FF" />
          <stop offset="0.45" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#A9C6F5" />
        </linearGradient>
        <linearGradient id={`ag-minar-warm-${uid}`} x1="0" y1="1" x2="0" y2="0">
          <stop stopColor="#FFCE73" stopOpacity="0.85" />
          <stop offset="1" stopColor="#FFF4D8" />
        </linearGradient>
        <linearGradient id={`ag-hill-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#1F9D5B" />
          <stop offset="1" stopColor="#0C3F2A" />
        </linearGradient>
        <linearGradient id={`ag-hill-2-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#27B765" stopOpacity="0.85" />
          <stop offset="1" stopColor="#0E4A31" stopOpacity="0.4" />
        </linearGradient>
        <linearGradient id={`ag-win-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#FFE29B" />
          <stop offset="1" stopColor="#FFB45C" />
        </linearGradient>
      </defs>

      {/* atmospheric glow */}
      <rect width="260" height="216" fill={`url(#ag-sky-glow-${uid})`} />

      {/* spotlights from the minar base */}
      <path d="M128 156 70 30h18l52 120Z" fill={`url(#ag-beam-${uid})`} />
      <path d="M134 156 196 24h-16l-50 126Z" fill={`url(#ag-beam-${uid})`} opacity="0.7" />

      {/* distant skyline */}
      <g fill="#0A2444" opacity="0.95">
        <rect x="28" y="132" width="28" height="33" rx="2" />
        <rect x="60" y="121" width="18" height="44" rx="2" />
        <rect x="82" y="138" width="24" height="27" rx="2" />
        <rect x="150" y="127" width="20" height="38" rx="2" />
        <rect x="174" y="136" width="30" height="29" rx="2" />
        <rect x="208" y="123" width="17" height="42" rx="2" />
        <rect x="228" y="139" width="22" height="26" rx="2" />
      </g>
      <g fill={`url(#ag-win-${uid})`} opacity="0.9">
        <rect x="34" y="139" width="4" height="3" rx="1" />
        <rect x="44" y="139" width="4" height="3" rx="1" />
        <rect x="66" y="128" width="4" height="3" rx="1" />
        <rect x="66" y="138" width="4" height="3" rx="1" />
        <rect x="89" y="145" width="4" height="3" rx="1" />
        <rect x="97" y="145" width="4" height="3" rx="1" />
        <rect x="156" y="134" width="4" height="3" rx="1" />
        <rect x="156" y="144" width="4" height="3" rx="1" />
        <rect x="184" y="144" width="4" height="3" rx="1" />
        <rect x="194" y="144" width="4" height="3" rx="1" />
        <rect x="214" y="131" width="4" height="3" rx="1" />
        <rect x="214" y="142" width="4" height="3" rx="1" />
        <rect x="234" y="147" width="4" height="3" rx="1" />
      </g>

      {/* Minar-e-Pakistan */}
      <g>
        {/* podium */}
        <path d="M96 165h68l-7-10h-54Z" fill="#D9E7FF" opacity="0.92" />
        <rect x="106" y="152" width="48" height="4" rx="2" fill="#A9C6F5" opacity="0.9" />
        {/* tower */}
        <path d="M119 152 124 78h12l5 74Z" fill={`url(#ag-minar-${uid})`} />
        <path d="M124 78h12l-2-8h-8Z" fill="#DCE9FF" opacity="0.9" />
        {/* lit face */}
        <path d="M125 152 128 80h3v72Z" fill={`url(#ag-minar-warm-${uid})`} opacity="0.85" />
        {/* balconies */}
        <rect x="120" y="134" width="20" height="2.6" rx="1.3" fill="#B7CFF2" />
        <rect x="119" y="116" width="22" height="2.4" rx="1.2" fill="#B7CFF2" />
        <rect x="121" y="98" width="18" height="2.2" rx="1.1" fill="#B7CFF2" />
        {/* cupola */}
        <path d="M124 70h12c0-6-2.6-10-6-10s-6 4-6 10Z" fill="#EAF2FF" />
        <path d="M129 60h2v-7h-2Z" fill="#FFE7B0" />
        <circle cx="130" cy="52" r="2.2" fill="#FFE29B" />
        {/* warm windows */}
        <g fill={`url(#ag-win-${uid})`}>
          <rect x="127" y="126" width="3" height="4" rx="1" />
          <rect x="127" y="108" width="3" height="4" rx="1" />
          <rect x="128" y="89" width="3" height="4" rx="1" />
        </g>
      </g>

      {/* trees / shrubs */}
      <g fill="#1B8B52">
        <circle cx="46" cy="160" r="7" />
        <circle cx="58" cy="164" r="5" />
        <circle cx="208" cy="159" r="8" />
        <circle cx="220" cy="164" r="5" />
        <circle cx="24" cy="166" r="6" />
      </g>

      {/* green landscape */}
      <path d="M0 174c34-14 58 4 92-4 30-7 50-14 84-6 30 7 58-6 84 2v50H0Z" fill={`url(#ag-hill-${uid})`} />
      <path d="M0 188c40-12 64 6 102 0 34-5 56-12 90-4 26 6 46-2 68 4v28H0Z" fill={`url(#ag-hill-2-${uid})`} />
      <path d="M0 200c44-8 70 6 112 1 32-4 58-8 88-3 24 4 40-1 60 2v16H0Z" fill="#0A3A26" opacity="0.55" />
    </svg>
  )
}
