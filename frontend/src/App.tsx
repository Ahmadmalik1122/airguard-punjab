import { Suspense, lazy, useEffect, useState } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { UiProvider, useUi } from '@/state/ui'
import { AppShell } from '@/components/layout/AppShell'
import { DashboardPage } from '@/pages/DashboardPage'
import { peekDataset } from '@/services/airQualityService'
import { buildActiveAlerts } from '@/data/alerts'
import { loadAlertState } from '@/services/preferences'
import { useLocation } from 'react-router-dom'

// Non-critical routes are split out of the initial bundle. The dashboard stays
// eager because it is the landing page; everything else loads on navigation.
const ForecastPage = lazy(() => import('@/pages/ForecastPage').then((m) => ({ default: m.ForecastPage })))
const CitiesPage = lazy(() => import('@/pages/CitiesPage').then((m) => ({ default: m.CitiesPage })))
const CityDetailPage = lazy(() => import('@/pages/CityDetailPage').then((m) => ({ default: m.CityDetailPage })))
const AlertsPage = lazy(() => import('@/pages/AlertsPage').then((m) => ({ default: m.AlertsPage })))
const MethodologyPage = lazy(() => import('@/pages/MethodologyPage').then((m) => ({ default: m.MethodologyPage })))
const VerifyEmailPage = lazy(() => import('@/pages/VerifyEmailPage').then((m) => ({ default: m.VerifyEmailPage })))
const ManagePage = lazy(() => import('@/pages/ManagePage').then((m) => ({ default: m.ManagePage })))
const UnsubscribePage = lazy(() => import('@/pages/UnsubscribePage').then((m) => ({ default: m.UnsubscribePage })))
const AdminAlertsPage = lazy(() => import('@/pages/AdminAlertsPage').then((m) => ({ default: m.AdminAlertsPage })))
const NotFoundPage = lazy(() => import('@/pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })))

function RouteFallback() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center" role="status" aria-label="Loading page">
      <span className="size-7 animate-spin rounded-full border-2 border-border border-t-brand" />
    </div>
  )
}

/**
 * Sidebar badge: active alerts that are neither acknowledged nor dismissed.
 * Reads the service's cached snapshot synchronously and recomputes whenever
 * the dataset is refreshed or alert state changes.
 */
function useUnreadAlertCount(): number {
  const { refreshKey } = useUi()
  const route = useLocation()

  const compute = () => {
    const ds = peekDataset()
    if (!ds) return 0
    const state = loadAlertState()
    return buildActiveAlerts(ds).filter(
      (a) => !state.dismissed.includes(a.id) && !state.acknowledged.includes(a.id),
    ).length
  }

  const [count, setCount] = useState(compute)

  useEffect(() => {
    setCount(compute())
  }, [refreshKey, route.pathname])

  useEffect(() => {
    const onUpdate = () => setCount(compute())
    window.addEventListener('ag:alert-state', onUpdate)
    window.addEventListener('ag:dataset', onUpdate)
    return () => {
      window.removeEventListener('ag:alert-state', onUpdate)
      window.removeEventListener('ag:dataset', onUpdate)
    }
  }, [])

  return count
}

function ShellWithBadge() {
  const unread = useUnreadAlertCount()
  return <AppShell unreadAlerts={unread} />
}

export default function App() {
  return (
    <UiProvider>
      <BrowserRouter>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route element={<ShellWithBadge />}>
              <Route index element={<DashboardPage />} />
              <Route path="/forecast" element={<ForecastPage />} />
              <Route path="/cities" element={<CitiesPage />} />
              <Route path="/cities/:cityId" element={<CityDetailPage />} />
              <Route path="/alerts" element={<AlertsPage />} />
              <Route path="/methodology" element={<MethodologyPage />} />
              <Route path="/verify-email" element={<VerifyEmailPage />} />
              <Route path="/manage" element={<ManagePage />} />
              <Route path="/unsubscribe" element={<UnsubscribePage />} />
              <Route path="/admin/alerts" element={<AdminAlertsPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </Suspense>
      </BrowserRouter>
    </UiProvider>
  )
}
