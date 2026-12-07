/** Local preference persistence (device-only; there is no backend). */

import type { AlertSeverity, NotificationPrefs, Thresholds } from '@shared/types'

const PREFIX = 'ag-v1:'

export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch {
    // Storage may be unavailable (private mode). Preferences simply won't persist.
  }
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  aqi: 150,
  pm25: 55,
  pm10: 155,
  scope: 'all',
}

export function loadThresholds(): Thresholds {
  const t = readJson<Partial<Thresholds>>('thresholds', {})
  return {
    aqi: clampInt(t.aqi ?? DEFAULT_THRESHOLDS.aqi, 0, 500),
    pm25: clampInt(t.pm25 ?? DEFAULT_THRESHOLDS.pm25, 0, 800),
    pm10: clampInt(t.pm10 ?? DEFAULT_THRESHOLDS.pm10, 0, 1000),
    scope: t.scope ?? 'all',
  }
}

export function saveThresholds(t: Thresholds): void {
  writeJson('thresholds', t)
}

export const DEFAULT_NOTIF_PREFS: NotificationPrefs = {
  minSeverity: 'warning',
  dailyDigest: false,
  thresholdPush: true,
  quietHours: false,
}

export function loadNotifPrefs(): NotificationPrefs {
  return { ...DEFAULT_NOTIF_PREFS, ...readJson('notifPrefs', {}) }
}

export function saveNotifPrefs(p: NotificationPrefs): void {
  writeJson('notifPrefs', p)
}

/** Alert lifecycle state: acknowledged (read) and dismissed ids. */
export interface AlertState {
  acknowledged: string[]
  dismissed: string[]
}

export function loadAlertState(): AlertState {
  return readJson<AlertState>('alertState', { acknowledged: [], dismissed: [] })
}

export function saveAlertState(s: AlertState): void {
  writeJson('alertState', s)
}

export function clampInt(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min
  return Math.round(Math.min(max, Math.max(min, v)))
}

/** Persisted severity ordering for the notifications filter. */
export const SEVERITY_VALUES: AlertSeverity[] = ['watch', 'warning', 'critical']
