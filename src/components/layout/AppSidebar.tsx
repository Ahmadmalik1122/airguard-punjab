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
import { SidebarIllustration } from '@/components/SidebarIllustration'
import { readJson, writeJson } from '@/services/preferences'
import { cn } from '@/lib/utils'

const NAV = [
  { to: '/', label: 'Overview', icon: Activity, end: true },
  { to: '/forecast', label: 'Forecast', icon: Waves, end: false },
  { to: '/cities', label: 'Cities', icon: MapPinned, end: false },
  { to: '/alerts', label: 'Alerts', icon: BellRing, end: false, badge: true as const },
  { to: '/methodology', label: 'Methodology & About', icon: BookOpen, end: false },
]

const CLOSE_W = 'w-[84px]'
const OPEN_W = 'w-[268px]'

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
        'ag-sidebar-surface flex h-full flex-col overflow-hidden border-r border-white/[0.06] pb-4 pt-5 text-white/90 shadow-sidebar',
        'transition-[width] duration-200 ease-out',
        collapsedView ? CLOSE_W : OPEN_W,
      )}
    >
      <div
        className={cn(
          'flex min-h-[46px] items-center px-4',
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
            className="rounded-lg p-1.5 text-white/60 transition-colors hover:bg-white/10 hover:text-white lg:hidden"
            aria-label="Close menu"
          >
            <X className="size-5" />
          </button>
        )}
      </div>

      <div className={cn('mt-6 mb-2 px-5 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/35', collapsedView && 'sr-only')}>
        Navigation
      </div>

      <nav
        className={cn('min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3', collapsedView && 'px-3')}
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
                'group relative flex items-center rounded-xl text-[13.5px] font-medium transition-all duration-200',
                collapsedView ? 'h-11 justify-center px-0' : 'gap-3 px-3.5 py-3',
                active
                  ? 'bg-[#1765E8] text-white shadow-[0_12px_26px_-12px_rgba(23,101,232,0.9)]'
                  : 'text-white/62 hover:bg-white/[0.07] hover:text-white',
              )}
            >
              <Icon
                aria-hidden="true"
                className={cn(
                  'size-[18px] shrink-0 transition-transform duration-200 group-hover:scale-105',
                  active ? 'text-white' : 'text-white/55 group-hover:text-white',
                )}
              />
              {!collapsedView && <span className="truncate">{label}</span>}
              {badge && unreadAlerts > 0 && !collapsedView && (
                <span className="ml-auto rounded-full bg-[#FFAA24] px-1.5 py-0.5 text-[10.5px] font-bold text-[#102B50] tnum">
                  {unreadAlerts}
                </span>
              )}
              {badge && collapsedView && unreadAlerts > 0 && (
                <span
                  className="absolute right-2.5 top-2.5 size-2 rounded-full bg-[#FFAA24] ring-2 ring-[#0A1E3A]"
                  title={`${unreadAlerts} unread alerts`}
                />
              )}
            </NavLink>
          )
        })}
      </nav>

      <div className="mt-3 space-y-3 px-3">
        {!collapsedView && (
          <div className="rounded-xl border border-white/10 bg-white/[0.05] p-3.5 backdrop-blur-sm">
            <p className="flex items-center gap-1.5 text-[11.5px] font-semibold text-white/90">
              <span className="size-1.5 rounded-full bg-[#27B765]" aria-hidden="true" />
              Model-data build
            </p>
            <p className="mt-1 text-[10.5px] leading-relaxed text-white/55">
              Air-quality values are CAMS model output via Open-Meteo — not ground-station
              measurements.
            </p>
          </div>
        )}

        {!collapsedView && (
          <div className="ag-sidebar-illustration relative overflow-hidden rounded-2xl">
            <SidebarIllustration className="h-auto w-full" />
            <div className="pointer-events-none absolute inset-x-0 bottom-2 px-4 pb-1 text-center">
              <p className="font-display text-[15px] font-semibold italic leading-tight text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.55)]">
                Clean Air
              </p>
              <p className="font-display text-[15px] font-semibold italic leading-tight text-[#7BEFAE] drop-shadow-[0_2px_8px_rgba(0,0,0,0.55)]">
                Healthy Punjab
              </p>
              <svg viewBox="0 0 120 8" className="mx-auto mt-1 h-1.5 w-24" aria-hidden="true">
                <path d="M2 5c24-4 56-5 116-2" stroke="#27B765" strokeWidth="1.6" fill="none" strokeLinecap="round" />
              </svg>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className={cn(
            'hidden w-full items-center rounded-xl py-2.5 text-[12.5px] text-white/50 transition-colors hover:bg-white/[0.07] hover:text-white lg:flex',
            collapsedView ? 'justify-center px-0' : 'gap-3 px-3.5',
          )}
          aria-label={collapsedView ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <ChevronLeft
            aria-hidden="true"
            className={cn('size-4 shrink-0 transition-transform duration-200', collapsedView && 'rotate-180')}
          />
          {!collapsedView && 'Collapse'}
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
            className="absolute inset-0 bg-[#06101f]/60 backdrop-blur-[2px]"
            onClick={onCloseMobile}
            aria-label="Close menu"
          />
          <div className={cn('absolute inset-y-0 left-0 shadow-pop', OPEN_W)}>{body}</div>
        </div>
      )}
    </>
  )
}
