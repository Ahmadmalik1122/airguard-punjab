import { useState } from 'react'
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
    description: 'Current conditions and the 24-hour outlook across Punjab.',
    cityScoped: true,
    icon: Activity,
  },
  {
    match: (p) => p.startsWith('/forecast'),
    title: 'Forecast',
    description: 'CAMS model history and the 48-hour outlook.',
    cityScoped: true,
    icon: Waves,
  },
  {
    match: (p) => p.startsWith('/cities/'),
    title: 'Division detail',
    description: 'Pollutant breakdown, history, forecast and health guidance.',
    cityScoped: true,
    icon: MapPinned,
  },
  {
    match: (p) => p.startsWith('/cities'),
    title: 'Divisions',
    description: 'Compare air quality across the ten divisions of Punjab.',
    cityScoped: false,
    icon: MapPinned,
  },
  {
    match: (p) => p.startsWith('/alerts'),
    title: 'Alerts',
    description: 'Smog thresholds, alert history and automated email alerts.',
    cityScoped: false,
    icon: BellRing,
  },
  {
    match: (p) => p.startsWith('/methodology'),
    title: 'Methodology',
    description: 'How the data is produced, and what it cannot tell you.',
    cityScoped: false,
    icon: BookOpen,
  },
  {
    match: (p) => p.startsWith('/verify-email'),
    title: 'Verify email',
    description: 'Confirm your address to activate automated alerts.',
    cityScoped: false,
    icon: BellRing,
  },
  {
    match: (p) => p.startsWith('/manage'),
    title: 'Manage subscription',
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
    title: 'Alerts admin',
    description: 'System health, subscribers and the email queue.',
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

export function AppHeader({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { theme, setTheme, selectedCityId, setSelectedCityId, refresh } = useUi()
  const [spinning, setSpinning] = useState(false)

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
    <header className="sticky top-0 z-40 border-b border-border bg-bg/92 backdrop-blur-md">
      <div className="mx-auto flex min-h-16 w-full max-w-[1440px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={onOpenMobileNav}
          className="rounded-md border border-border bg-surface p-2 text-muted transition-colors hover:text-ink lg:hidden"
          aria-label="Open navigation menu"
        >
          <Menu className="size-5" />
        </button>

        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="hidden size-9 shrink-0 place-items-center rounded-md border border-border bg-surface text-brand sm:grid">
            <PageIcon className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h1 className="truncate font-display text-xl font-semibold leading-tight text-ink sm:text-2xl">
              {meta.title}
            </h1>
            <p className="hidden truncate text-xs text-muted sm:block">{meta.description}</p>
          </div>
        </div>

        <div className="flex w-full items-center justify-end gap-2 sm:w-auto sm:justify-start">
          {meta.cityScoped && (
            <CitySelector
              value={selectedCityId}
              onChange={onCityChange}
              className="min-w-0 flex-1 sm:w-56 sm:flex-none"
            />
          )}

          <Button
            variant="secondary"
            size="icon"
            onClick={onRefresh}
            aria-label="Refresh air-quality data"
            title="Refresh air-quality data from Open-Meteo"
            className="bg-surface"
          >
            <RefreshCw aria-hidden="true" className={cn('size-4', spinning && 'animate-spin')} />
          </Button>
          <Button
            variant="secondary"
            size="icon"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="bg-surface"
          >
            {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Button>
        </div>
      </div>
    </header>
  )
}
