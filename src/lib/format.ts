/** Formatting helpers shared across the app. */

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function fmtNumber(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return '—'
  return n.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

export function fmtHour(ts: number): string {
  const d = new Date(ts)
  const h = d.getHours()
  const suffix = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12} ${suffix}`
}

export function fmtClock(ts: number): string {
  return fmtHour(ts)
}

/** "14:00" style, compact for chart axes. */
export function fmtAxisHour(ts: number): string {
  const d = new Date(ts)
  const h = d.getHours().toString().padStart(2, '0')
  return `${h}:00`
}

export function fmtDayShort(ts: number): string {
  const d = new Date(ts)
  return `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}`
}

export function fmtDayLong(ts: number): string {
  const d = new Date(ts)
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  return `${days[d.getDay()]}, ${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}`
}

export function fmtFull(ts: number): string {
  return `${fmtDayShort(ts)}, ${fmtAxisHour(ts)}`
}

export function fmtTimeOfDay(ts: number): string {
  const d = new Date(ts)
  const h = d.getHours().toString().padStart(2, '0')
  const m = d.getMinutes().toString().padStart(2, '0')
  return `${h}:${m}`
}

export function timeAgo(ts: number, now = Date.now()): string {
  const diff = Math.max(0, now - ts)
  const mins = Math.round(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d ago`
  return fmtDayShort(ts)
}
