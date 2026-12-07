import { useState } from 'react'
import { Outlet } from 'react-router-dom'
import { AppSidebar } from '@/components/layout/AppSidebar'
import { AppHeader } from '@/components/layout/AppHeader'
import { AirGuardAssistant } from '@/components/assistant/AirGuardAssistant'

export function AppShell({ unreadAlerts }: { unreadAlerts: number }) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  return (
    <div className="flex min-h-dvh bg-bg">
      <AppSidebar
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        unreadAlerts={unreadAlerts}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader onOpenMobileNav={() => setMobileNavOpen(true)} />
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 pb-28 sm:px-6 lg:px-8 lg:pb-10">
          <Outlet />
        </main>
        <footer className="border-t border-border">
          <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-1.5 px-4 py-5 text-xs text-faint sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
            <p>
              <span className="font-medium text-ink">AirGuard Punjab</span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              CAMS model data via Open-Meteo
            </p>
            <p>Modelled estimates, not ground-station measurements.</p>
          </div>
        </footer>
      </div>
      <AirGuardAssistant />
    </div>
  )
}
