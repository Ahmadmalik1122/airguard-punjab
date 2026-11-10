import { useState } from 'react'
import { Outlet } from 'react-router-dom'
import { AppSidebar } from '@/components/layout/AppSidebar'
import { AppHeader } from '@/components/layout/AppHeader'
import { AirGuardAssistant } from '@/components/assistant/AirGuardAssistant'
import { readJson } from '@/services/preferences'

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
        <main className="mx-auto w-full max-w-[1500px] flex-1 px-4 py-5 pb-28 sm:px-6 sm:py-6 lg:px-8 lg:pb-10">
          <Outlet />
        </main>
        <footer className="border-t border-border/70 px-4 py-5 sm:px-6 lg:px-8">
          <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-2 text-[11.5px] text-faint sm:flex-row sm:items-center sm:justify-between">
            <p>
              <span className="font-semibold text-ink">AirGuard Punjab</span>
              <span className="mx-1.5 text-border-strong">·</span>
              Air Quality Intelligence &amp; Smog Forecasting
              <span className="mx-1.5 text-border-strong">·</span>
              CAMS model data via Open-Meteo
            </p>
            <p>
              {readJson('lastSync', 0) > 0
                ? 'Preferences saved on this device.'
                : 'No preferences saved yet.'}{' '}
              Values are gridded CAMS model data, not station measurements.
            </p>
          </div>
        </footer>
      </div>
      <AirGuardAssistant />
    </div>
  )
}
