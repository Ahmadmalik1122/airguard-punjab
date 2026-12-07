import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { DEFAULT_CITY_ID } from '@shared/data/cities'
import { readJson, writeJson } from '@/services/preferences'
import { advanceCycle } from '@/services/cycle'

/**
 * Global UI state: theme, selected division, and the data-refresh cycle used
 * by the live service layer. Everything persists to localStorage on this
 * device only.
 */

type Theme = 'light' | 'dark'

interface UiContextValue {
  theme: Theme
  setTheme: (t: Theme) => void
  selectedCityId: string
  setSelectedCityId: (id: string) => void
  /** Increments whenever the user triggers Refresh; pages re-run their queries. */
  refreshKey: number
  refresh: () => void
  /** Approximate last data-sync timestamp for header badges. */
  lastSync: number
}

const UiContext = createContext<UiContextValue | null>(null)

function prefersDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
}

export function UiProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => readJson<Theme | null>('theme', null) ?? (prefersDark() ? 'dark' : 'light'))
  const [selectedCityId, setSelectedCityIdState] = useState<string>(() =>
    readJson<string>('selectedCity', DEFAULT_CITY_ID),
  )
  const [refreshKey, setRefreshKey] = useState(0)
  const [lastSync, setLastSync] = useState<number>(() => readJson('lastSync', Date.now()))

  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', theme === 'dark')
    root.style.colorScheme = theme
  }, [theme])

  const setTheme = useCallback((t: Theme) => {
    setThemeState(t)
    writeJson('theme', t)
  }, [])

  const setSelectedCityId = useCallback((id: string) => {
    setSelectedCityIdState(id)
    writeJson('selectedCity', id)
  }, [])

  const refresh = useCallback(() => {
    advanceCycle()
    setRefreshKey((k) => k + 1)
    writeJson('lastSync', Date.now())
    setLastSync(Date.now())
  }, [])

  const value = useMemo<UiContextValue>(
    () => ({ theme, setTheme, selectedCityId, setSelectedCityId, refreshKey, refresh, lastSync }),
    [theme, setTheme, selectedCityId, setSelectedCityId, refreshKey, refresh, lastSync],
  )

  return <UiContext.Provider value={value}>{children}</UiContext.Provider>
}

export function useUi(): UiContextValue {
  const ctx = useContext(UiContext)
  if (!ctx) throw new Error('useUi must be used inside <UiProvider>')
  return ctx
}
