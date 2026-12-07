import type { AirDataset } from '@shared/data/dataset'
import { AQI_CATEGORIES, categoryFor, pollutantMeta } from '@shared/lib/aqi'
import type { AppAlert, AlertSeverity, CityCurrent, Thresholds } from '@shared/types'

const HOUR = 3_600_000

/**
 * Alert generation is rule-based on top of the live CAMS model dataset. There is
 * no server: these are locally computed notices derived from the same data the
 * charts display.
 */

function severityForAqi(aqi: number): AlertSeverity {
  if (aqi >= 250) return 'critical'
  if (aqi >= 180) return 'warning'
  return 'watch'
}

const SEVERITY_ORDER: Record<AlertSeverity, number> = {
  critical: 0,
  warning: 1,
  watch: 2,
}

/** Index of the US AQI category (0 = Good … 5 = Hazardous), using the real category boundaries. */
function categoryIndex(aqi: number): number {
  return AQI_CATEGORIES.findIndex((c) => c.key === categoryFor(aqi).key)
}

/**
 * The most recent AQI category change within the last ~30 hours — reported only when it was a
 * WORSENING (air moved into a higher category). Improvements never raise an alert.
 */
function crossingAlerts(ds: AirDataset): AppAlert[] {
  const alerts: AppAlert[] = []
  const cutoff = ds.anchor - 30 * HOUR

  for (const series of Object.values(ds.cities)) {
    const hist = series.history
    // Walk from newest to oldest until the category differs from the latest hour's.
    let changeIdx = -1 // index of the first hour of the newer category
    for (let i = hist.length - 2; i >= 0; i -= 1) {
      if (hist[i].t < cutoff) break
      if (categoryIndex(hist[i].aqi) !== categoryIndex(hist[i + 1].aqi)) {
        changeIdx = i + 1
        break
      }
    }
    if (changeIdx < 0) continue
    const before = categoryIndex(hist[changeIdx - 1].aqi)
    const after = categoryIndex(hist[changeIdx].aqi)
    if (after <= before) continue // improvement → no alert

    const reading = hist[hist.length - 1]
    const cat = categoryFor(reading.aqi)
    alerts.push({
      id: `cross-${series.city.id}-${hist[changeIdx].t}`,
      cityId: series.city.id,
      cityName: series.city.name,
      severity: severityForAqi(reading.aqi),
      pollutant: 'aqi',
      pollutantLabel: 'Overall AQI',
      title: `${series.city.name} worsened to ${cat.label}`,
      message: `${series.city.name}'s US AQI crossed into the ${cat.label} range (${cat.range}). Latest reading ${reading.aqi} US AQI.`,
      t: hist[changeIdx].t,
      origin: 'threshold',
    })
  }
  return alerts
}

export function buildActiveAlerts(ds: AirDataset): AppAlert[] {
  const bySeverity = SEVERITY_ORDER
  return crossingAlerts(ds)
    .sort((a, b) => a.t - b.t)
    .sort((a, b) => bySeverity[a.severity] - bySeverity[b.severity])
    .slice(0, 10)
}

export function buildHistoryAlerts(ds: AirDataset): AppAlert[] {
  const out: AppAlert[] = []
  for (const series of Object.values(ds.cities)) {
    const hist = series.history
    // Daily "episode" summaries: highest AQI each of the last 3 days.
    for (let dayOffset = 1; dayOffset <= 3; dayOffset += 1) {
      const dayStart = ds.anchor - dayOffset * 24 * HOUR
      const dayEnd = dayStart + 24 * HOUR
      const slice = hist.filter((r) => r.t >= dayStart && r.t < dayEnd)
      if (slice.length === 0) continue
      const peak = slice.reduce((a, b) => (b.aqi > a.aqi ? b : a), slice[0])
      const cat = categoryFor(peak.aqi)
      if (peak.aqi < 60) continue
      out.push({
        id: `hist-${series.city.id}-${peak.t}`,
        cityId: series.city.id,
        cityName: series.city.name,
        severity: severityForAqi(peak.aqi),
        pollutant: 'aqi',
        pollutantLabel: 'Overall AQI',
        title: `Daily peak · ${series.city.name}`,
        message: `Peak of ${peak.aqi} US AQI (${cat.label}) recorded${peakHourLabel(peak.t)}.`,
        t: peak.t,
        origin: 'forecast',
      })
    }
  }
  return out.sort((a, b) => b.t - a.t).slice(0, 14)
}

function peakHourLabel(t: number): string {
  const h = new Date(t).getHours()
  if (h < 1) return ' around midnight'
  if (h < 6) return ` in the early hours (${h}:00)`
  if (h < 12) return ` around ${h}:00 AM`
  if (h === 12) return ' around noon'
  return ` around ${h - 12}:00 PM`
}

/** Thresholds configured by the user, evaluated against the latest readings. */
export function evaluateThresholds(cities: CityCurrent[], thresholds: Thresholds): AppAlert[] {
  const out: AppAlert[] = []
  for (const c of cities) {
    if (thresholds.scope !== 'all' && thresholds.scope !== c.city.id) continue

    if (c.latest.aqi >= thresholds.aqi) {
      const cat = categoryFor(c.latest.aqi)
      out.push({
        id: `th-aqi-${c.city.id}`,
        cityId: c.city.id,
        cityName: c.city.name,
        severity: severityForAqi(c.latest.aqi),
        pollutant: 'aqi',
        pollutantLabel: 'Overall AQI',
        title: `${c.city.name} above your AQI threshold`,
        message: `Current US AQI ${Math.round(c.latest.aqi)} meets or exceeds your threshold of ${thresholds.aqi} (${cat.label} and above).`,
        t: c.updatedAt,
        origin: 'threshold',
      })
    }
    if (c.latest.pm25 >= thresholds.pm25) {
      const meta = pollutantMeta('pm25')
      out.push({
        id: `th-pm25-${c.city.id}`,
        cityId: c.city.id,
        cityName: c.city.name,
        severity: severityForAqi(c.latest.aqi),
        pollutant: 'pm25',
        pollutantLabel: meta.label,
        title: `${c.city.name}: PM2.5 above your threshold`,
        message: `PM2.5 is ${Math.round(c.latest.pm25)} ${meta.unit}, at or above your ${thresholds.pm25} ${meta.unit} threshold.`,
        t: c.updatedAt,
        origin: 'threshold',
      })
    }
    if (c.latest.pm10 >= thresholds.pm10) {
      const meta = pollutantMeta('pm10')
      out.push({
        id: `th-pm10-${c.city.id}`,
        cityId: c.city.id,
        cityName: c.city.name,
        severity: severityForAqi(c.latest.aqi),
        pollutant: 'pm10',
        pollutantLabel: meta.label,
        title: `${c.city.name}: PM10 above your threshold`,
        message: `PM10 is ${Math.round(c.latest.pm10)} ${meta.unit}, at or above your ${thresholds.pm10} ${meta.unit} threshold.`,
        t: c.updatedAt,
        origin: 'threshold',
      })
    }
  }
  return out
}

/** Peak forecast within the next 24h per city. */
export function forecastPeakAlerts(ds: AirDataset): AppAlert[] {
  const out: AppAlert[] = []
  for (const series of Object.values(ds.cities)) {
    const next24 = series.forecast.slice(0, 24)
    if (next24.length === 0) continue
    const peak = next24.reduce((a, b) => (b.aqi > a.aqi ? b : a), next24[0])
    if (peak.aqi >= 200) {
      const cat = categoryFor(peak.aqi)
      out.push({
        id: `fc-${series.city.id}-${ds.anchor}`,
        cityId: series.city.id,
        cityName: series.city.name,
        severity: severityForAqi(peak.aqi),
        pollutant: 'aqi',
        pollutantLabel: 'Overall AQI',
        title: `Forecast peak · ${series.city.name}`,
        message: `Model forecast peaks near ${peak.aqi} US AQI (${cat.label}) within the next 24 hours.`,
        t: peak.t,
        origin: 'forecast',
      })
    }
  }
  return out.sort((a, b) => b.t - a.t)
}

export function alertsForCity(alerts: AppAlert[], cityId: string): AppAlert[] {
  return alerts.filter((a) => a.cityId === cityId)
}
