import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Activity,
  BellRing,
  BookOpen,
  MapPinned,
  Menu,
  Moon,
  RefreshCw,
  Sun,
  Waves,
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { CitySelector } from '@/components/CitySelector'
import { useUi } from '@/state/ui'
import { cn } from '@/lib/utils'

const TITLES: {
  match: (path: string) => boolean
  title: string
  description: string
  cityScoped: boolean
  icon: typeof Activity
}[] = [
  {
    match: (p) => p === '/',
    title: 'Overview',
    description: 'Live conditions and 24-hour outlook across Punjab.',
    cityScoped: true,
    icon: Activity,
  },
  {
    match: (p) => p.startsWith('/forecast'),
    title: 'Forecast Explorer',
    description: 'CAMS model history and 48-hour forecast.',
    cityScoped: true,
    icon: Waves,
  },
  {
    match: (p) => p.startsWith('/cities/'),
    title: 'Division Details',
    description: 'Pollutant breakdown, history, forecast and guidance.',
    cityScoped: true,
    icon: MapPinned,
  },
  {
    match: (p) => p.startsWith('/cities'),
    title: 'Punjab Division Explorer',
    description: 'Compare air quality across ten Punjab divisions.',
    cityScoped: false,
    icon: MapPinned,
  },
  {
    match: (p) => p.startsWith('/alerts'),
    title: 'Alerts Center',
    description: 'Live smog alerts, thresholds and automated email alerts.',
    cityScoped: false,
    icon: BellRing,
  },
  {
    match: (p) => p.startsWith('/methodology'),
    title: 'Methodology & About',
    description: 'How AirGuard Punjab works and its limitations.',
    cityScoped: false,
    icon: BookOpen,
  },
  {
    match: (p) => p.startsWith('/verify-email'),
    title: 'Email Verification',
    description: 'Confirm your email to activate automated alerts.',
    cityScoped: false,
    icon: BellRing,
  },
  {
    match: (p) => p.startsWith('/manage'),
    title: 'Manage Subscription',
    description: 'Update your alert coverage and preferences.',
    cityScoped: false,
    icon: BellRing,
  },
  {
    match: (p) => p.startsWith('/unsubscribe'),
    title: 'Unsubscribed',
    description: 'Automated alert emails have been turned off.',
    cityScoped: false,
    icon: BellRing,
  },
  {
    match: (p) => p.startsWith('/admin/alerts'),
    title: 'Alerts Admin',
    description: 'System health, subscribers and email queue.',
    cityScoped: false,
    icon: BellRing,
  },
]

const NOT_FOUND = {
  match: () => true,
  title: 'Page not found',
  description: 'This page does not exist in the current build.',
  cityScoped: false,
  icon: Activity,
}

function useClock(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(id)
  }, [])
  return now
}

function formatClock(date: Date): { date: string; time: string } {
  return {
    date: new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(date),
    time: new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(date),
  }
}

export function AppHeader({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { theme, setTheme, selectedCityId, setSelectedCityId, refresh } = useUi()
  const [spinning, setSpinning] = useState(false)
  const now = useClock()
  const clock = formatClock(now)

  const meta = TITLES.find((t) => t.match(location.pathname)) ?? NOT_FOUND
  const PageIcon = meta.icon

  const onCityChange = (id: string) => {
    setSelectedCityId(id)
    if (location.pathname.startsWith('/cities/')) navigate(`/cities/${id}`)
  }

  const onRefresh = () => {
    setSpinning(true)
    refresh()
    window.setTimeout(() => setSpinning(false), 700)
  }

  return (
    <header className="sticky top-0 z-40 border-b border-border/80 bg-bg/85 backdrop-blur-xl">
      <div className="mx-auto flex min-h-[72px] w-full max-w-[1500px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={onOpenMobileNav}
          className="rounded-xl border border-border bg-surface p-2 text-muted shadow-sm transition-colors hover:text-ink lg:hidden"
          aria-label="Open navigation menu"
        >
          <Menu className="size-5" />
        </button>

        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="hidden size-11 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#27B765] to-[#1765E8] text-white shadow-[0_10px_24px_-10px_rgba(39,183,101,0.8)] sm:grid">
            <PageIcon className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate font-display text-[22px] font-bold tracking-tight sm:text-[24px]">
                {meta.title}
              </h1>
              <span className="hidden items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--ag-good)_28%,transparent)] bg-[color-mix(in_srgb,var(--ag-good)_9%,transparent)] px-2 py-0.5 text-[10.5px] font-semibold text-good sm:inline-flex">
                <span className="relative flex size-1.5">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-good opacity-60" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-good" />
                </span>
                LIVE
              </span>
            </div>
            <p className="hidden truncate text-[12.5px] text-muted sm:block">{meta.description}</p>
          </div>
        </div>

        <div className="flex w-full items-center justify-end gap-2 sm:w-auto sm:justify-start sm:gap-2.5">
          {meta.cityScoped && (
            <>
              <CitySelector
                value={selectedCityId}
                onChange={onCityChange}
                className="min-w-0 flex-1 md:hidden"
              />
              <CitySelector
                value={selectedCityId}
                onChange={onCityChange}
                className="hidden min-w-[220px] md:inline-flex"
              />
            </>
          )}

          <div className="hidden items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-[12px] text-muted shadow-sm xl:flex">
            <span className="size-1.5 rounded-full bg-good" aria-hidden="true" />
            <span className="font-medium text-ink">Live</span>
            <span className="h-4 w-px bg-border" aria-hidden="true" />
            <span className="tnum">
              {clock.date} <span className="text-faint">·</span> {clock.time}
            </span>
          </div>

          <Button
            variant="secondary"
            size="icon"
            onClick={onRefresh}
            aria-label="Refresh air-quality data"
            title="Refresh air-quality data from Open-Meteo"
            className="border-border bg-surface"
          >
            <RefreshCw aria-hidden="true" className={cn('size-4', spinning && 'animate-spin')} />
          </Button>
          <Button
            variant="secondary"
            size="icon"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="border-border bg-surface"
          >
            {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Button>
        </div>
      </div>
    </header>
  )
}
