import { AQI_CATEGORIES, POLLUTANTS } from '../../../shared/lib/aqi'
import type { AlertEventRow } from './db'
import type { WeatherSnapshot } from './weather'

/**
 * Branded email template system for AirGuard Punjab alerts.
 *
 * - Navy #102747 / sky-blue #38BDF8 identity from the alert design brief.
 * - Table-based HTML with inline CSS only (Gmail / Outlook safe).
 * - Every builder returns `{ subject, html, text }`; the text part is a full
 *   plain-text alternative.
 * - ALL dynamic content is HTML-escaped. Readings come from the CAMS dataset
 *   through `alert_events` and are always labelled as model estimates.
 */

export interface TemplateContext {
  appBaseUrl: string
  fromName: string
  /** Fresh, expiring unsubscribe link for this subscriber (secure token). */
  unsubscribeUrl: string
}

const NAVY = '#102747'
const NAVY_DEEP = '#0B1B33'
const SKY = '#38BDF8'
const WHITE = '#FFFFFF'
const TEXT = '#1F2A44'
const MUTED = '#5A6B8C'
const BORDER = '#DCE6F5'
const SOFT = '#F4F8FE'

export interface EmailTemplate {
  subject: string
  html: string
  text: string
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const SEVERITY_COLOR: Record<string, string> = {
  warning: '#F59E0B',
  critical: '#DC2626',
}

function fmtAqi(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value)) : '—'
}

function fmtObserved(ts: number): string {
  const d = new Date(ts)
  const date = d.toLocaleDateString('en-GB', {
    timeZone: 'Asia/Karachi',
    day: 'numeric',
    month: 'short',
  })
  const time = d.toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Karachi',
    hour: '2-digit',
    minute: '2-digit',
  })
  return `${date}, ${time} PKT`
}

export function adviceFor(aqi: number): string {
  if (aqi >= 301)
    return 'Emergency conditions: stay indoors with filtered air if possible, keep windows closed and follow official smog advisories.'
  if (aqi >= 201)
    return 'Health alert: avoid outdoor exertion, run air purifiers indoors, and wear a rated (N95/FFP2) mask outdoors.'
  if (aqi >= 151)
    return 'Everyone may feel effects: limit outdoor activity, keep windows closed, and consider a mask if you must go out.'
  if (aqi >= 101)
    return 'Sensitive groups (children, older adults, heart/lung conditions) should reduce prolonged outdoor exertion.'
  return 'Air quality is improving; normal activity is fine. Check the dashboard for updates.'
}

export function categoryLabelFor(aqi: number): string {
  const meta = AQI_CATEGORIES.find((c) => Number.isFinite(aqi) && aqi <= c.max)
  return meta?.label ?? 'Hazardous'
}

/** Pollutant readings parsed defensively from the event's JSON blob. */
export function parsePollutants(
  raw: string,
): { key: string; label: string; value: number; unit: string }[] {
  try {
    const map = JSON.parse(raw) as Record<string, number | undefined>
    return POLLUTANTS.map((p) => ({
      key: p.key,
      label: p.short,
      unit: p.unit,
      value:
        typeof map[p.key] === 'number' && Number.isFinite(map[p.key]) ? (map[p.key] as number) : NaN,
    })).filter((entry) => Number.isFinite(entry.value))
  } catch {
    return []
  }
}

/**
 * Brevo rewrites every `href` into a click-tracking URL, so the anchor no longer
 * carries our token and cannot be copied. Render the raw link as plain text as
 * well, so it stays readable and copyable in any mail client.
 */
function copyableUnsubscribe(ctx: TemplateContext): string {
  if (!ctx.unsubscribeUrl.includes('token=')) return ''
  return `<p style="margin:6px 0 0;font-size:10px;line-height:1.6;color:${MUTED};word-break:break-all;">If the Unsubscribe link does not open, copy this address into your browser:<br/>
        <span style="font-family:Consolas,'Courier New',monospace;color:${NAVY};">${escapeHtml(ctx.unsubscribeUrl)}</span></p>`
}

function layout(args: { title: string; preheader: string; bodyHtml: string; footerNote: string; ctx: TemplateContext }): string {
  const { ctx } = args
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${escapeHtml(args.title)}</title></head>
<body style="margin:0;padding:0;background:#F4F6FB;font-family:'Segoe UI',Helvetica,Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;color:#F4F6FB;">${escapeHtml(args.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6FB;padding:24px 12px;border-collapse:collapse;">
<tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:${WHITE};border-radius:14px;overflow:hidden;box-shadow:0 8px 24px rgba(16,39,71,0.10);border-collapse:collapse;">
  <tr><td style="background:${NAVY};padding:18px 28px;border-collapse:collapse;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="font-size:19px;font-weight:700;letter-spacing:0.4px;color:${WHITE};">AirGuard&nbsp;<span style="color:${SKY};">Punjab</span></td>
      <td align="right" style="font-size:11px;color:#9FBBE8;">Air Quality Monitoring &amp; Alert System</td>
    </tr></table>
  </td></tr>
  <tr><td style="height:4px;background:${SKY};font-size:0;line-height:0;">&nbsp;</td></tr>
  <tr><td style="padding:28px 28px 6px;">
    <h1 style="margin:0;font-size:20px;line-height:1.35;color:${NAVY};">${escapeHtml(args.title)}</h1>
  </td></tr>
  ${args.bodyHtml}
  <tr><td style="padding:10px 28px 0;">
    <div style="border-top:1px solid ${BORDER};margin-top:16px;padding:14px 0 4px;font-size:11px;line-height:1.65;color:${MUTED};">
      <p style="margin:0 0 6px;">Air values in this email come from the <strong>CAMS global atmospheric model</strong> served via Open-Meteo — gridded model estimates, <strong>not ground-station measurements</strong>.</p>
      <p style="margin:0 0 6px;">${args.footerNote}</p>
      <p style="margin:0;">You receive this because you subscribed to AirGuard Punjab alerts.
        <a href="${escapeHtml(ctx.unsubscribeUrl)}" style="color:${NAVY};text-decoration:underline;">Unsubscribe</a> ·
        <a href="${escapeHtml(ctx.appBaseUrl || '')}" style="color:${NAVY};text-decoration:underline;">Dashboard</a></p>
      ${copyableUnsubscribe(ctx)}
    </div>
  </td></tr>
  <tr><td align="center" style="background:${NAVY_DEEP};padding:14px;font-size:10.5px;color:#7D95C0;">AirGuard Punjab · Air Quality Monitoring &amp; Alert System</td></tr>
</table>
</td></tr></table>
</body></html>`
}

function eventCard(event: AlertEventRow, divisionName: string, forRecovery: boolean): string {
  const severity = event.severity
  const color = SEVERITY_COLOR[severity] ?? SKY
  const category = categoryLabelFor(event.aqi_value)
  const pollutants = parsePollutants(event.pollutant_readings)
  const pollutantCells = pollutants
    .map(
      (p) =>
        `<td style="padding:3px 12px 3px 0;font-size:12.5px;color:${TEXT};"><strong>${escapeHtml(p.label)}</strong>&nbsp;${escapeHtml(fmtValue(p.value))}&nbsp;${escapeHtml(p.unit)}</td>`,
    )
    .join('')

  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px;background:${SOFT};border:1px solid ${BORDER};border-left:4px solid ${color};border-radius:10px;border-collapse:collapse;">
<tr><td style="padding:14px 18px 4px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td style="font-size:14.5px;font-weight:700;color:${NAVY};">${escapeHtml(divisionName)}</td>
    <td align="right" style="font-size:10.5px;font-weight:700;letter-spacing:0.8px;color:${color};text-transform:uppercase;">${forRecovery ? 'Improved' : escapeHtml(category)}</td>
  </tr></table>
</td></tr>
<tr><td style="padding:0 18px 2px;font-size:11px;color:${MUTED};text-transform:uppercase;letter-spacing:0.6px;">US AQI</td></tr>
<tr><td style="padding:0 18px 6px;font-size:27px;font-weight:800;color:${forRecovery ? '#15803D' : color};">${fmtAqi(event.aqi_value)}</td></tr>
<tr><td style="padding:0 18px 6px;font-size:12.5px;color:${TEXT};">Primary pollutant: <strong>${escapeHtml(event.primary_pollutant)}</strong> · Standard: US EPA</td></tr>
${pollutantCells ? `<tr><td style="padding:0 18px 6px;"><table role="presentation" cellpadding="0" cellspacing="0"><tr>${pollutantCells}</tr></table></td></tr>` : ''}
<tr><td style="padding:2px 18px 8px;font-size:12.5px;color:${TEXT};">${escapeHtml(forRecovery ? 'Air quality has improved meaningfully below alert thresholds.' : adviceFor(event.aqi_value))}</td></tr>
<tr><td style="padding:0 18px 13px;font-size:11px;color:${MUTED};line-height:1.6;">Observed ${escapeHtml(fmtObserved(event.observed_at))} · ${escapeHtml(event.data_source)} (CAMS model estimate)</td></tr>
</table>`
}

function fmtValue(value: number): string {
  return value % 1 === 0 ? String(Math.round(value)) : value.toFixed(1)
}

function greeting(name: string): string {
  return `<p style="margin:0 0 14px;font-size:14px;color:${TEXT};">Hello <strong>${escapeHtml(name)}</strong>,</p>`
}

function textList(items: string[]): string {
  return items
    .filter(Boolean)
    .map((line) => `• ${line}`)
    .join('\n')
}

/* ------------------------------------------------------------------ */
/* Template builders                                                   */
/* ------------------------------------------------------------------ */

export function welcomeEmail(args: {
  subscriber: { fullName: string; coverageLabel: string }
  verifyUrl: string
  ctx: TemplateContext
}): EmailTemplate {
  const { subscriber, verifyUrl, ctx } = args
  const body = `
<tr><td style="padding:0 28px 8px;">
  ${greeting(subscriber.fullName)}
  <p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:${TEXT};">
    Your <strong>${escapeHtml(subscriber.coverageLabel)}</strong> alert subscription has been received.
    One quick step remains: please confirm this email address so alerts can be sent.
  </p>
</td></tr>
<tr><td align="center" style="padding:10px 28px 16px;">
  <a href="${escapeHtml(verifyUrl)}" style="display:inline-block;background:${SKY};color:${WHITE};text-decoration:none;font-size:14.5px;font-weight:700;padding:12px 26px;border-radius:9px;">Verify My Email</a>
</td></tr>
<tr><td style="padding:0 28px 8px;">
  <p style="margin:0 0 6px;font-size:12px;color:${MUTED};">Button not working? Paste this link into your browser:</p>
  <p style="margin:0 0 10px;font-size:12px;color:${NAVY};word-break:break-all;">${escapeHtml(verifyUrl)}</p>
</td></tr>`
  const footer =
    'This link expires in 24 hours. You will not receive any automated alerts until your email is verified.'
  const html = layout({
    title: 'Welcome to AirGuard Punjab',
    preheader: 'Almost done — confirm your email to start receiving Punjab air-quality alerts.',
    bodyHtml: body,
    footerNote: footer,
    ctx,
  })
  const text = `AirGuard Punjab — Air Quality Monitoring & Alert System

Welcome to AirGuard Punjab!

Hello ${subscriber.fullName},

Your ${subscriber.coverageLabel} alert subscription has been received. One quick step remains: confirm this email address so alerts can be sent.

Verify your email: ${verifyUrl}

${footer}
Unsubscribe / manage: ${ctx.unsubscribeUrl}

Data source: CAMS global atmospheric model via Open-Meteo (model estimates, not ground-station measurements).`
  return { subject: 'Welcome to AirGuard Punjab — Subscription Received', html, text }
}

export function verificationEmail(args: {
  subscriber: { fullName: string }
  verifyUrl: string
  ctx: TemplateContext
}): EmailTemplate {
  const { subscriber, verifyUrl, ctx } = args
  const body = `
<tr><td style="padding:0 28px 8px;">
  ${greeting(subscriber.fullName)}
  <p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:${TEXT};">
    Use the button below to verify your email address for AirGuard Punjab alert subscriptions.
  </p>
</td></tr>
<tr><td align="center" style="padding:10px 28px 16px;">
  <a href="${escapeHtml(verifyUrl)}" style="display:inline-block;background:${SKY};color:${WHITE};text-decoration:none;font-size:14.5px;font-weight:700;padding:12px 26px;border-radius:9px;">Verify My Email</a>
</td></tr>
<tr><td style="padding:0 28px 8px;">
  <p style="margin:0 0 6px;font-size:12px;color:${MUTED};">Button not working? Paste this link into your browser:</p>
  <p style="margin:0 0 10px;font-size:12px;color:${NAVY};word-break:break-all;">${escapeHtml(verifyUrl)}</p>
  <p style="margin:0;font-size:12px;color:${TEXT};"><strong>Security notice:</strong> if this request wasn't yours, ignore this email — nothing changes on your account. AirGuard Punjab will never ask for your password.</p>
</td></tr>`
  const footer = 'This verification link expires in 24 hours.'
  const html = layout({
    title: 'Verify your email',
    preheader: 'Confirm your email address to activate AirGuard Punjab alerts.',
    bodyHtml: body,
    footerNote: footer,
    ctx,
  })
  const text = `AirGuard Punjab — Verify Your Email

Hello ${subscriber.fullName},

Verify your email address to activate AirGuard Punjab alerts:

${verifyUrl}

${footer}

Security notice: if this request wasn't yours, ignore this email. AirGuard Punjab will never ask for your password.
Unsubscribe: ${ctx.unsubscribeUrl}`
  return { subject: 'Verify Your Email — AirGuard Punjab', html, text }
}

export function welcomeVerifiedEmail(args: {
  subscriber: { fullName: string; coverageLabel: string; severityLevels: string[]; recoveryEnabled: boolean }
  manageUrl: string
  ctx: TemplateContext
}): EmailTemplate {
  const { subscriber, manageUrl, ctx } = args
  const severity = subscriber.severityLevels
    .map((level) => (level === 'critical' ? 'critical (very unhealthy)' : 'warning (unhealthy)'))
    .join(' and ')
  const body = `
<tr><td style="padding:0 28px 8px;">
  ${greeting(subscriber.fullName)}
  <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:${TEXT};">
    Your email address is verified — <strong>${escapeHtml(subscriber.coverageLabel)}</strong> alerts are now active.
  </p>
  <p style="margin:0 0 12px;font-size:13.5px;line-height:1.7;color:${TEXT};">
    You will receive an email when ${escapeHtml(subscriber.coverageLabel)} crosses your selected
    threshold${severity ? ` (${escapeHtml(severity)} US AQI)` : ''}, and when air quality improves again${
      subscriber.recoveryEnabled ? '' : ' (recovery emails are currently off)'
    }. Alerts are confirmed across consecutive hourly CAMS readings, so a single spike will not email you.
  </p>
  <p style="margin:0 0 12px;font-size:13.5px;line-height:1.7;color:${TEXT};">
    Every email includes a one-click unsubscribe link, and this manage link lets you change coverage or
    preferences at any time.
  </p>
</td></tr>
<tr><td align="center" style="padding:4px 28px 16px;">
  <a href="${escapeHtml(manageUrl)}" style="display:inline-block;background:${SKY};color:${WHITE};text-decoration:none;font-size:14.5px;font-weight:700;padding:12px 26px;border-radius:9px;">Manage my alerts</a>
</td></tr>`
  const footer =
    'You are receiving this because you confirmed this address for AirGuard Punjab alerts. No further confirmation is needed.'
  const html = layout({
    title: 'Your AirGuard alerts are active',
    preheader: `${subscriber.coverageLabel} alerts are now active.`,
    bodyHtml: body,
    footerNote: footer,
    ctx,
  })
  const text = `AirGuard Punjab — Your Alerts Are Active

Hello ${subscriber.fullName},

Your email address is verified. ${subscriber.coverageLabel} alerts are now active.

You will receive an email when ${subscriber.coverageLabel} crosses your selected threshold${
    severity ? ` (${severity} US AQI)` : ''
  }, and when air quality improves again${subscriber.recoveryEnabled ? '' : ' (recovery emails are currently off)'}.

Manage your alerts: ${manageUrl}
Unsubscribe: ${ctx.unsubscribeUrl}

Air values come from the CAMS global atmospheric model via Open-Meteo — model estimates, not ground-station measurements.`
  return { subject: 'Your AirGuard Punjab alerts are active', html, text }
}

export interface DailyDigestEntry {
  divisionId: string
  divisionName: string
  aqi: number
  pm25: number | null
  observedAt: number
  /** Same hour on the previous day, when the retained history still holds it. */
  previousAqi: number | null
  /** Peak forecast AQI for the rest of the Pakistan-time day, when available. */
  forecastPeakAqi: number | null
  forecastPeakAt: number | null
  primaryPollutant: string
  dataSource: string
  weather: WeatherSnapshot | null
}

function fmtMetric(value: number | null, unit: string, digits = 0): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  const rounded = digits > 0 ? Number(value.toFixed(digits)) : Math.round(value)
  return `${rounded}${unit}`
}

function fmtHour(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Karachi',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function trendFor(current: number, previous: number | null): { text: string; color: string } {
  if (previous === null || !Number.isFinite(previous)) {
    return { text: 'No previous-day reading available for comparison.', color: MUTED }
  }
  const delta = Math.round(current - previous)
  if (delta === 0) {
    return { text: `Unchanged vs yesterday (${Math.round(previous)} US AQI).`, color: MUTED }
  }
  return {
    text: `${delta > 0 ? '▲' : '▼'} ${Math.abs(delta)} vs yesterday (${Math.round(previous)} US AQI).`,
    color: delta > 0 ? '#B45309' : '#15803D',
  }
}

/** One division card: current reading, PM2.5, yesterday, today's peak, weather. */
function digestEntryCard(entry: DailyDigestEntry): string {
  const trend = trendFor(entry.aqi, entry.previousAqi)
  const weather = entry.weather
  const weatherText = weather
    ? `${fmtMetric(weather.temperatureC, '°C', 1)} · ${fmtMetric(weather.humidityPct, '%')} humidity · ${fmtMetric(weather.windKph, ' km/h', 1)} wind · ${fmtMetric(weather.precipitationMm, ' mm', 1)} rain (${fmtHour(weather.at)} PKT)`
    : 'Weather forecast unavailable for this division right now.'
  const forecastText =
    entry.forecastPeakAqi !== null && entry.forecastPeakAt !== null
      ? `Today's forecast peak: ${fmtAqi(entry.forecastPeakAqi)} US AQI (${categoryLabelFor(entry.forecastPeakAqi)}) near ${fmtHour(entry.forecastPeakAt)} PKT.`
      : "Today's forecast is not available yet."

  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px;background:${SOFT};border:1px solid ${BORDER};border-radius:10px;border-collapse:collapse;">
  <tr><td style="padding:12px 16px 2px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="font-size:14.5px;font-weight:700;color:${NAVY};">${escapeHtml(entry.divisionName)}</td>
      <td align="right" style="font-size:11px;color:${MUTED};">Observed ${escapeHtml(fmtObserved(entry.observedAt))}</td>
    </tr></table>
  </td></tr>
  <tr><td style="padding:0 16px 3px;">
    <span style="font-size:26px;font-weight:800;color:${NAVY};">${fmtAqi(entry.aqi)}</span>
    <span style="font-size:12px;color:${MUTED};"> US AQI · ${escapeHtml(categoryLabelFor(entry.aqi))}</span>
    <span style="font-size:12.5px;color:${TEXT};"> · PM2.5 <strong>${escapeHtml(fmtMetric(entry.pm25, ' µg/m³', 1))}</strong></span>
  </td></tr>
  <tr><td style="padding:0 16px 3px;font-size:12.5px;color:${trend.color};">${escapeHtml(trend.text)}</td></tr>
  <tr><td style="padding:0 16px 3px;font-size:12.5px;color:${TEXT};">${escapeHtml(forecastText)}</td></tr>
  <tr><td style="padding:0 16px 3px;font-size:12.5px;color:${TEXT};">${escapeHtml(weatherText)}</td></tr>
  <tr><td style="padding:2px 16px 12px;font-size:11px;color:${MUTED};line-height:1.6;">Air quality: ${escapeHtml(entry.dataSource)} (CAMS model estimate). Weather: Open-Meteo forecast model.</td></tr>
</table>`
}

export function dailyDigestEmail(args: {
  subscriber: { fullName: string }
  entries: DailyDigestEntry[]
  dayLabel: string
  ctx: TemplateContext
}): EmailTemplate {
  const { subscriber, entries, dayLabel, ctx } = args
  const sorted = entries.slice().sort((a, b) => b.aqi - a.aqi)
  const worst = sorted[0]
  const worstCategory = categoryLabelFor(worst.aqi)
  const cards = sorted.map((entry) => digestEntryCard(entry)).join('')

  const body = `
<tr><td style="padding:0 28px 10px;">
  ${greeting(subscriber.fullName)}
  <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:${TEXT};">
    Here is your daily air-quality summary for <strong>${escapeHtml(dayLabel)}</strong>.
    The worst current reading is <strong>${fmtAqi(worst.aqi)} US AQI (${escapeHtml(worstCategory)})</strong>
    in ${escapeHtml(worst.divisionName)}.
  </p>
</td></tr>
<tr><td style="padding:0 28px 0;">${cards}</td></tr>
<tr><td style="padding:0 28px 12px;">
  <p style="margin:0 0 4px;font-size:10.5px;letter-spacing:0.7px;text-transform:uppercase;color:${MUTED};font-weight:700;">Health advisory</p>
  <p style="margin:0;font-size:13.5px;line-height:1.6;color:${TEXT};">${escapeHtml(adviceFor(worst.aqi))}</p>
</td></tr>
<tr><td style="padding:0 28px 12px;">
  <p style="margin:0 0 12px;font-size:11px;line-height:1.6;color:${MUTED};">
    AQI, PM2.5 and forecast values are CAMS global-model estimates via Open-Meteo — not ground-station measurements.
    Weather values are an Open-Meteo forecast model. Every value is labelled with the hour it describes (PKT).
  </p>
  <a href="${escapeHtml(ctx.appBaseUrl ? `${ctx.appBaseUrl}/cities` : '')}" style="display:inline-block;color:${SKY};text-decoration:underline;font-size:13.5px;font-weight:600;">Open the live dashboard</a>
</td></tr>`
  const footer = 'Daily digests are sent once per day for the coverage you selected. Alert emails for threshold crossings are separate.'
  const html = layout({
    title: 'Your daily air-quality digest',
    preheader: `${escapeHtml(dayLabel)}: worst ${fmtAqi(worst.aqi)} US AQI in ${worst.divisionName}.`,
    bodyHtml: body,
    footerNote: footer,
    ctx,
  })
  const textLines = sorted.map((entry) => {
    const trend = trendFor(entry.aqi, entry.previousAqi)
    const snapshot = entry.weather
    const weatherLine = snapshot
      ? `Weather: ${fmtMetric(snapshot.temperatureC, '°C', 1)}, ${fmtMetric(snapshot.humidityPct, '%')} humidity, ${fmtMetric(snapshot.windKph, ' km/h', 1)} wind, ${fmtMetric(snapshot.precipitationMm, ' mm', 1)} rain (${fmtHour(snapshot.at)} PKT)`
      : 'Weather: forecast unavailable'
    const forecast =
      entry.forecastPeakAqi !== null && entry.forecastPeakAt !== null
        ? `Today's forecast peak: ${fmtAqi(entry.forecastPeakAqi)} US AQI near ${fmtHour(entry.forecastPeakAt)} PKT`
        : "Today's forecast: not available yet"
    return `${entry.divisionName} — ${fmtAqi(entry.aqi)} US AQI (${categoryLabelFor(entry.aqi)}), PM2.5 ${fmtMetric(entry.pm25, ' µg/m³', 1)}, primary ${entry.primaryPollutant}
  ${trend.text}
  ${forecast}
  ${weatherLine}
  Observed ${fmtObserved(entry.observedAt)} · ${entry.dataSource} (CAMS model estimate)`
  })
  const text = `AirGuard Punjab — Daily Air-Quality Digest (${dayLabel})

Hello ${subscriber.fullName},

${textLines.join('\n\n')}

Worst current reading: ${fmtAqi(worst.aqi)} US AQI (${worstCategory}) in ${worst.divisionName}.
Health advisory: ${adviceFor(worst.aqi)}

AQI, PM2.5 and forecast values are CAMS model estimates via Open-Meteo, not ground-station measurements. Weather is an Open-Meteo forecast model.
Dashboard: ${ctx.appBaseUrl || '(configure APP_BASE_URL)'}
Unsubscribe: ${ctx.unsubscribeUrl}`
  return {
    subject: `Daily Air-Quality Digest — ${dayLabel} | AirGuard Punjab`,
    html,
    text,
  }
}

export function divisionAlertEmail(args: {
  subscriber: { fullName: string }
  event: AlertEventRow
  divisionName: string
  ctx: TemplateContext
  critical: boolean
}): EmailTemplate {
  const { subscriber, event, divisionName, ctx, critical } = args
  const card = eventCard(event, divisionName, false)
  const category = categoryLabelFor(event.aqi_value)
  const title = critical ? 'Critical air quality alert' : 'Air quality alert'
  const body = `
<tr><td style="padding:0 28px 10px;">
  ${greeting(subscriber.fullName)}
  <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:${TEXT};">
    ${escapeHtml(divisionName)} is now in the <strong>${escapeHtml(category)}</strong> band (${fmtAqi(event.aqi_value)} US AQI).
  </p>
</td></tr>
<tr><td style="padding:0 28px 10px;">${card}</td></tr>
<tr><td style="padding:0 28px 10px;">
  <p style="margin:0;font-size:14px;line-height:1.6;color:${TEXT};">
    Precautions: ${escapeHtml(adviceFor(event.aqi_value))}
  </p>
</td></tr>
<tr><td style="padding:0 28px 12px;">
  <a href="${escapeHtml(ctx.appBaseUrl ? `${ctx.appBaseUrl}/cities/${event.division_id}` : '')}" style="display:inline-block;color:${SKY};text-decoration:underline;font-size:13.5px;font-weight:600;">Open the live dashboard</a>
</td></tr>`
  const footer =
    'This division alert matches your subscription coverage. You are notified once per event, plus escalations and recoveries you enabled.'
  const html = layout({
    title,
    preheader: `${divisionName}: ${fmtAqi(event.aqi_value)} US AQI (${category}).`,
    bodyHtml: body,
    footerNote: footer,
    ctx,
  })
  const text = `AirGuard Punjab — ${title}

Hello ${subscriber.fullName},

${divisionName}: ${fmtAqi(event.aqi_value)} US AQI — ${category} (${event.severity.toUpperCase()})
Primary pollutant: ${event.primary_pollutant}
${parsePollutants(event.pollutant_readings)
  .map((p) => `${p.label}: ${Number.isFinite(p.value) ? p.value : '—'} ${p.unit}`)
  .join(' | ')}
Observed: ${fmtObserved(event.observed_at)}
Source: ${event.data_source} (CAMS model estimate, not a station reading)

Precautions: ${adviceFor(event.aqi_value)}

Dashboard: ${ctx.appBaseUrl ? `${ctx.appBaseUrl}/cities/${event.division_id}` : '(configure APP_BASE_URL)'}
Unsubscribe: ${ctx.unsubscribeUrl}`
  return {
    subject: critical
      ? `Critical Air Quality Alert — ${divisionName} (${fmtAqi(event.aqi_value)} US AQI)`
      : `Air Quality Alert — ${divisionName} (${fmtAqi(event.aqi_value)} US AQI)`,
    html,
    text,
  }
}

export function digestEmail(args: {
  subscriber: { fullName: string }
  events: { event: AlertEventRow; divisionName: string }[]
  ctx: TemplateContext
}): EmailTemplate {
  const { subscriber, events, ctx } = args
  const worstAqi = Math.max(...events.map(({ event }) => event.aqi_value))
  const category = categoryLabelFor(worstAqi)
  const count = events.length
  const cards = events.map(({ event, divisionName }) => eventCard(event, divisionName, false)).join('')

  const body = `
<tr><td style="padding:0 28px 10px;">
  ${greeting(subscriber.fullName)}
  <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:${TEXT};">
    <strong>${count} division${count === 1 ? '' : 's'}</strong> in Punjab currently have qualifying air-quality alerts.
    The worst reading is <strong>${fmtAqi(worstAqi)} US AQI (${escapeHtml(category)})</strong>.
  </p>
</td></tr>
<tr><td style="padding:0 28px 10px;">${cards}</td></tr>
<tr><td style="padding:0 28px 12px;">
  <p style="margin:0;font-size:14px;line-height:1.6;color:${TEXT};">General precautions: ${escapeHtml(adviceFor(worstAqi))}</p>
</td></tr>`
  const footer = 'All Punjab coverage: you receive one combined digest per monitoring batch when multiple divisions are affected simultaneously.'
  const html = layout({
    title: 'Punjab air quality alert',
    preheader: `${count} division${count === 1 ? '' : 's'} affected — worst ${fmtAqi(worstAqi)} US AQI.`,
    bodyHtml: body,
    footerNote: footer,
    ctx,
  })
  const eventLines = events.map(
    ({ event, divisionName }) =>
      `${divisionName} — ${fmtAqi(event.aqi_value)} US AQI — ${categoryLabelFor(event.aqi_value)} (${event.severity})`,
  )
  const pollutantLines = events.map(({ event, divisionName }) => {
    const readings = parsePollutants(event.pollutant_readings)
      .map((p) => `${p.label} ${Number.isFinite(p.value) ? p.value : '—'} ${p.unit}`)
      .join(', ')
    return `${divisionName}: primary ${event.primary_pollutant}${readings ? `; readings — ${readings}` : ''}; observed ${fmtObserved(event.observed_at)}`
  })
  const text = `AirGuard Punjab — Punjab Air Quality Alert (${count} Division${count === 1 ? '' : 's'} Affected)

Hello ${subscriber.fullName},

${eventLines.join('\n')}

Details:
${textList(pollutantLines)}

General precautions: ${adviceFor(worstAqi)}

Worst reading: ${fmtAqi(worstAqi)} US AQI (${category}).
All values are CAMS model estimates via Open-Meteo, not ground-station measurements.

Dashboard: ${ctx.appBaseUrl || '(configure APP_BASE_URL)'}
Unsubscribe: ${ctx.unsubscribeUrl}`
  return {
    subject: `Punjab Air Quality Alert — ${count} Division${count === 1 ? '' : 's'} Affected | AirGuard Punjab`,
    html,
    text,
  }
}

export function recoveryEmail(args: {
  subscriber: { fullName: string }
  event: AlertEventRow
  divisionName: string
  ctx: TemplateContext
}): EmailTemplate {
  const { subscriber, event, divisionName, ctx } = args
  const card = eventCard(event, divisionName, true)
  const body = `
<tr><td style="padding:0 28px 10px;">
  ${greeting(subscriber.fullName)}
  <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:${TEXT};">
    Good news — air quality in <strong>${escapeHtml(divisionName)}</strong> has improved meaningfully below the alert threshold and stays there across consecutive readings.
  </p>
</td></tr>
<tr><td style="padding:0 28px 10px;">${card}</td></tr>`
  const footer = `Recovery notifications are enabled on your subscription. Alerts now reset; a new qualifying event would begin a fresh alert cycle.`
  const html = layout({
    title: 'Air quality improving',
    preheader: `${divisionName}: air quality improved to ${fmtAqi(event.aqi_value)} US AQI.`,
    bodyHtml: body,
    footerNote: footer,
    ctx,
  })
  const text = `AirGuard Punjab — Air Quality Improvement (${divisionName})

Hello ${subscriber.fullName},

${divisionName} has improved to ${fmtAqi(event.aqi_value)} US AQI (confirmed across consecutive readings).
Observed: ${fmtObserved(event.observed_at)}
Source: ${event.data_source} (CAMS model estimate, not a station reading)

Recovery notifications are enabled on your subscription.

Dashboard: ${ctx.appBaseUrl || '(configure APP_BASE_URL)'}
Unsubscribe: ${ctx.unsubscribeUrl}`
  return { subject: `Air Quality Improvement — ${divisionName} | AirGuard Punjab`, html, text }
}

export function unsubscribeConfirmEmail(args: {
  subscriber: { fullName: string; coverageLabel: string }
  ctx: TemplateContext
}): EmailTemplate {
  const { subscriber, ctx } = args
  const body = `
<tr><td style="padding:0 28px 10px;">
  ${greeting(subscriber.fullName)}
  <p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:${TEXT};">
    Your <strong>${escapeHtml(subscriber.coverageLabel)}</strong> email alerts have been <strong>disabled</strong>.
    You will not receive any further automated notifications from AirGuard Punjab.
  </p>
  <p style="margin:0;font-size:14px;line-height:1.6;color:${TEXT};">
    If this was a mistake, you can subscribe again any time from the Alerts page${ctx.appBaseUrl ? ` (<a href="${escapeHtml(`${ctx.appBaseUrl}/alerts#subscribe`)}" style="color:${SKY};text-decoration:underline;">open email alerts</a>)` : ''}.
  </p>
</td></tr>`
  const footer =
    'This confirmation is sent immediately after unsubscribing and is the last email you receive from us.'
  const html = layout({
    title: 'Subscription updated',
    preheader: 'Your AirGuard Punjab alerts have been disabled.',
    bodyHtml: body,
    footerNote: footer,
    ctx,
  })
  const text = `AirGuard Punjab — Subscription Updated

Hello ${subscriber.fullName},

Your ${subscriber.coverageLabel} email alerts have been disabled. You will not receive further automated notifications from AirGuard Punjab.

If this was a mistake, you can subscribe again from the Alerts page: ${ctx.appBaseUrl ? `${ctx.appBaseUrl}/alerts#subscribe` : ''}
`
  return { subject: 'AirGuard Punjab — Subscription Updated', html, text }
}

export interface TestEmailArgs {
  identifier: string
  recipient: string
  sentAt: number
  ctx: TemplateContext
}

/**
 * Admin delivery test. The unique identifier is in the subject and body so the
 * Gmail verification step can search for exactly this message without reading
 * unrelated conversations. `identifier` is generated server-side only.
 */
export function testEmail(args: TestEmailArgs): EmailTemplate {
  const { identifier, recipient, sentAt, ctx } = args
  const body = `
<tr><td style="padding:0 28px 8px;">
  <p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:${TEXT};">
    This is an automated delivery test from <strong>AirGuard Punjab</strong>.
    It was sent to <strong>${escapeHtml(recipient)}</strong> through Brevo.
  </p>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SOFT};border:1px solid ${BORDER};border-radius:10px;border-collapse:collapse;">
    <tr><td style="padding:14px 18px;">
      <p style="margin:0 0 4px;font-size:10.5px;font-weight:700;letter-spacing:0.8px;color:${MUTED};text-transform:uppercase;">Test identifier</p>
      <p style="margin:0 0 10px;font-size:15px;font-weight:700;color:${NAVY};font-family:Consolas,Menlo,monospace;word-break:break-all;">${escapeHtml(identifier)}</p>
      <p style="margin:0 0 4px;font-size:10.5px;font-weight:700;letter-spacing:0.8px;color:${MUTED};text-transform:uppercase;">Sent</p>
      <p style="margin:0;font-size:13px;color:${TEXT};">${escapeHtml(fmtObserved(sentAt))}</p>
    </td></tr>
  </table>
  <p style="margin:12px 0 0;font-size:12.5px;line-height:1.65;color:${MUTED};">
    Receiving this email proves the Brevo request was accepted and delivered to this mailbox.
    The identifier above is used only to locate this test message; no other email content is read.
  </p>
</td></tr>`
  const footer =
    'Automated delivery test. Air quality readings in alert emails are CAMS model estimates, not ground-station measurements.'
  const html = layout({
    title: 'AirGuard Punjab delivery test',
    preheader: `Delivery test ${identifier}`,
    bodyHtml: body,
    footerNote: footer,
    ctx,
  })
  const text = `AirGuard Punjab - Delivery Test

This is an automated delivery test sent to ${recipient} through Brevo.

Test identifier: ${identifier}
Sent: ${fmtObserved(sentAt)}

Receiving this email proves the Brevo request was accepted and delivered to this mailbox.
The identifier above is used only to locate this test message.

${footer}
${ctx.appBaseUrl ? `\nDashboard: ${ctx.appBaseUrl}` : ''}
`
  return { subject: `AirGuard Punjab delivery test [${identifier}]`, html, text }
}
