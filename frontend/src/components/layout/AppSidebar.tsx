import { useEffect, useState } from 'react'
import { NavLink, Link, useLocation } from 'react-router-dom'
import {
  Activity,
  BellRing,
  BookOpen,
  ChevronLeft,
  MapPinned,
  Waves,
  X,
} from 'lucide-react'
import { BrandWordmark } from '@/components/BrandMark'
import { readJson, writeJson } from '@/services/preferences'
import { cn } from '@/lib/utils'

const NAV = [
  { to: '/', label: 'Overview', icon: Activity, end: true },
  { to: '/forecast', label: 'Forecast', icon: Waves, end: false },
  { to: '/cities', label: 'Divisions', icon: MapPinned, end: false },
  { to: '/alerts', label: 'Alerts', icon: BellRing, end: false, badge: true as const },
  { to: '/methodology', label: 'Methodology', icon: BookOpen, end: false },
]

const CLOSE_W = 'w-16'
const OPEN_W = 'w-60'

export function AppSidebar({
  mobileOpen,
  onCloseMobile,
  unreadAlerts,
}: {
  mobileOpen: boolean
  onCloseMobile: () => void
  unreadAlerts: number
}) {
  const location = useLocation()
  const [collapsed, setCollapsed] = useState<boolean>(() => readJson('sidebarCollapsed', false))

  useEffect(() => {
    writeJson('sidebarCollapsed', collapsed)
  }, [collapsed])

  // The mobile drawer always renders expanded, even if the desktop sidebar
  // was collapsed on a previous visit.
  const collapsedView = collapsed && !mobileOpen

  const body = (
    <div
      className={cn(
        'ag-sidebar-surface flex h-full flex-col border-r border-border pb-3 text-ink',
        'transition-[width] duration-200 ease-out',
        collapsedView ? CLOSE_W : OPEN_W,
      )}
    >
      <div
        className={cn(
          'flex min-h-16 items-center border-b border-border px-4',
          collapsedView ? 'justify-center px-0' : 'justify-between',
        )}
      >
        <Link to="/" aria-label="AirGuard Punjab home" onClick={onCloseMobile} className="min-w-0">
          <BrandWordmark collapsed={collapsedView} />
        </Link>
        {!collapsedView && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded-md p-1.5 text-muted transition-colors hover:bg-surface2 hover:text-ink lg:hidden"
            aria-label="Close menu"
          >
            <X className="size-5" />
          </button>
        )}
      </div>

      <div
        className={cn(
          'mt-4 mb-1 px-5 text-xs font-medium text-faint',
          collapsedView && 'sr-only',
        )}
      >
        Sections
      </div>

      <nav
        className={cn('min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2', collapsedView && 'px-2')}
        aria-label="Primary"
      >
        {NAV.map(({ to, label, icon: Icon, end, badge }) => {
          const active = end ? location.pathname === to : location.pathname.startsWith(to)
          return (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={onCloseMobile}
              title={collapsedView ? label : undefined}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'group relative flex items-center rounded-md text-sm transition-colors duration-150',
                collapsedView ? 'h-10 justify-center px-0' : 'gap-2.5 px-3 py-2',
                active
                  ? 'bg-brand-soft font-semibold text-brand-strong'
                  : 'text-muted hover:bg-surface2 hover:text-ink',
              )}
            >
              <Icon
                aria-hidden="true"
                className={cn(
                  'size-[17px] shrink-0',
                  active ? 'text-brand' : 'text-faint group-hover:text-ink',
                )}
              />
              {!collapsedView && <span className="truncate">{label}</span>}
              {badge && unreadAlerts > 0 && !collapsedView && (
                <span className="ml-auto rounded-full bg-accent px-1.5 py-0.5 text-xs font-semibold leading-none text-bg tnum">
                  {unreadAlerts}
                </span>
              )}
              {badge && collapsedView && unreadAlerts > 0 && (
                <span
                  className="absolute right-2 top-2 size-1.5 rounded-full bg-accent"
                  title={`${unreadAlerts} unread alerts`}
                />
              )}
            </NavLink>
          )
        })}
      </nav>

      <div className="mt-3 space-y-2 px-2">
        {!collapsedView && (
          <div className="rounded-lg border border-border bg-bg/60 px-3 py-2.5">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-ink">
              <span className="size-1.5 rounded-full bg-brand" aria-hidden="true" />
              CAMS model output
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted">
              Values are modelled estimates via Open-Meteo, not ground-station
              measurements.
            </p>
          </div>
        )}

        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className={cn(
            'hidden w-full items-center rounded-md py-2 text-xs text-muted transition-colors hover:bg-surface2 hover:text-ink lg:flex',
            collapsedView ? 'justify-center px-0' : 'gap-2.5 px-3',
          )}
          aria-label={collapsedView ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <ChevronLeft
            aria-hidden="true"
            className={cn('size-4 shrink-0 transition-transform duration-200', collapsedView && 'rotate-180')}
          />
          {!collapsedView && 'Collapse sidebar'}
        </button>
      </div>
    </div>
  )

  return (
    <>
      <aside
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 lg:block',
          collapsed ? CLOSE_W : OPEN_W,
        )}
      >
        {body}
      </aside>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <button
            type="button"
            className="absolute inset-0 bg-ink/40"
            onClick={onCloseMobile}
            aria-label="Close menu"
          />
          <div className={cn('absolute inset-y-0 left-0 shadow-pop', OPEN_W)}>{body}</div>
        </div>
      )}
    </>
  )
}
