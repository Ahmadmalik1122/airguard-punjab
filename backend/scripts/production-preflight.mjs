import 'dotenv/config'
import { existsSync } from 'node:fs'
import path from 'node:path'

const launchMode = process.argv.includes('--launch')
const checkDatabase = process.argv.includes('--check-database')
const errors = []
const warnings = []

const value = (name) => (process.env[name] ?? '').trim()
const enabled = (name) => /^(1|true|yes)$/i.test(value(name))
const publicOrigin = value('APP_BASE_URL').replace(/\/+$/, '')

function requireValue(name) {
  if (!value(name)) errors.push(`${name} is required.`)
}

function requireSecret(name, minimum = 32) {
  const secret = value(name)
  if (!secret) errors.push(`${name} is required.`)
  else if (secret.length < minimum) errors.push(`${name} must contain at least ${minimum} characters.`)
}

function isPrivateHost(hostname) {
  const host = hostname.toLowerCase()
  return (
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  )
}

for (const name of [
  'GEMINI_API_KEY',
  'EMAIL_API_KEY',
  'EMAIL_FROM_ADDRESS',
  'EMAIL_FROM_NAME',
  'APP_BASE_URL',
  'GMAIL_CLIENT_ID',
  'GMAIL_CLIENT_SECRET',
  'GMAIL_REDIRECT_URI',
  'ALERT_TEST_RECIPIENT',
  'ALERTS_DB_FILE',
  'ALERT_PROCESS_ROLE',
]) {
  requireValue(name)
}
for (const name of [
  'EMAIL_VERIFICATION_TOKEN_SECRET',
  'EMAIL_UNSUBSCRIBE_TOKEN_SECRET',
  'ADMIN_TOKEN',
  'ALERT_PAYLOAD_ENCRYPTION_KEY',
]) {
  requireSecret(name, 32)
}
requireSecret('BREVO_WEBHOOK_SECRET', 32)
requireSecret('GMAIL_TOKEN_ENCRYPTION_KEY', 32)

const nodeMajor = Number.parseInt(process.versions.node.split('.')[0] ?? '', 10)
if (nodeMajor !== 24) errors.push(`Node.js 24.x is required; running ${process.versions.node}.`)
if (value('NODE_ENV') !== 'production') errors.push('NODE_ENV must be production.')
if (value('EMAIL_PROVIDER').toLowerCase() !== 'brevo') errors.push('EMAIL_PROVIDER must be brevo.')
if (!enabled('ALERT_EMAIL_SEND_PAUSED')) {
  errors.push('ALERT_EMAIL_SEND_PAUSED must remain 1 during deployment preparation.')
}
if (value('SERVE_DIST') === '0') errors.push('SERVE_DIST must not be 0 in production.')
const trustProxyHops = value('TRUST_PROXY_HOPS') || (enabled('TRUST_PROXY') ? '1' : '')
if (!trustProxyHops) {
  errors.push(
    'TRUST_PROXY_HOPS must be set to the exact proxy hop count (1 behind Railway).',
  )
} else {
  const hops = Number.parseInt(trustProxyHops, 10)
  if (!Number.isInteger(hops) || hops < 0 || hops > 10) {
    errors.push('TRUST_PROXY_HOPS must be an integer between 0 and 10.')
  }
}
if (value('TRUST_PROXY_HOPS') && enabled('TRUST_PROXY')) {
  warnings.push('TRUST_PROXY is legacy; TRUST_PROXY_HOPS is the authoritative setting.')
}
if (value('ENFORCE_HTTPS') === '0') {
  warnings.push(
    'ENFORCE_HTTPS=0 disables the app-level HTTP→HTTPS redirect; only use it when the edge enforces HTTPS.',
  )
}

let parsedOrigin = null
try {
  parsedOrigin = new URL(publicOrigin)
  if (parsedOrigin.protocol !== 'https:') errors.push('APP_BASE_URL must use https://.')
  if (isPrivateHost(parsedOrigin.hostname)) errors.push('APP_BASE_URL must use a public hostname.')
  if (parsedOrigin.pathname !== '/' || parsedOrigin.search || parsedOrigin.hash) {
    errors.push('APP_BASE_URL must be an origin only, with no path, query or fragment.')
  }
} catch {
  errors.push('APP_BASE_URL must be a valid absolute URL.')
}

const expectedGmailRedirect = publicOrigin
  ? `${publicOrigin}/api/alerts/gmail/callback`
  : ''
if (value('GMAIL_REDIRECT_URI') && value('GMAIL_REDIRECT_URI') !== expectedGmailRedirect) {
  errors.push('GMAIL_REDIRECT_URI must exactly equal APP_BASE_URL + /api/alerts/gmail/callback.')
}

const role = value('ALERT_PROCESS_ROLE').toLowerCase()
if (role !== 'primary' && role !== 'api') {
  errors.push('ALERT_PROCESS_ROLE must be primary or api.')
}
const schedulerDisabled = enabled('ALERT_SCHEDULER_DISABLED')
if (role === 'api' && !schedulerDisabled) {
  errors.push('API-only processes require ALERT_SCHEDULER_DISABLED=1.')
}
if (launchMode && role !== 'primary') errors.push('Launch mode requires ALERT_PROCESS_ROLE=primary.')
if (launchMode && schedulerDisabled) {
  errors.push('Launch mode requires exactly one primary with ALERT_SCHEDULER_DISABLED=0.')
}
if (!launchMode && role === 'primary' && schedulerDisabled) {
  warnings.push('Scheduler is disabled: correct for the first smoke deploy, but not the final launch.')
}

const dbFile = value('ALERTS_DB_FILE')
if (dbFile && !path.posix.isAbsolute(dbFile.replaceAll('\\', '/'))) {
  errors.push('ALERTS_DB_FILE must be an absolute path on the persistent volume.')
}
const volumeMount = value('RAILWAY_VOLUME_MOUNT_PATH')
if (volumeMount && dbFile && !dbFile.startsWith(`${volumeMount.replace(/\/$/, '')}/`)) {
  errors.push('ALERTS_DB_FILE must be located under RAILWAY_VOLUME_MOUNT_PATH.')
}
if (!volumeMount) warnings.push('RAILWAY_VOLUME_MOUNT_PATH is unavailable; confirm a /data volume in Railway.')
if (checkDatabase && dbFile && !existsSync(dbFile)) {
  errors.push('The configured ALERTS_DB_FILE does not exist.')
}

for (const name of ['EMAIL_FROM_ADDRESS', 'ALERT_TEST_RECIPIENT']) {
  const email = value(name).toLowerCase()
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push(`${name} is not a valid email address.`)
  if (/@(example\.(com|org|net)|airguard\.local|test\.local)$/.test(email)) {
    errors.push(`${name} cannot use a placeholder/test-only domain.`)
  }
}

const warningAqi = Number.parseInt(value('ALERT_WARNING_AQI') || '151', 10)
const criticalAqi = Number.parseInt(value('ALERT_CRITICAL_AQI') || '201', 10)
const hysteresis = Number.parseInt(value('ALERT_HYSTERESIS_AQI') || '10', 10)
if (!(warningAqi >= 51 && criticalAqi > warningAqi && criticalAqi <= 500)) {
  errors.push('Alert thresholds must satisfy 51 <= warning < critical <= 500.')
}
if (!(hysteresis >= 0 && warningAqi - hysteresis >= 0)) {
  errors.push('ALERT_HYSTERESIS_AQI produces an invalid recovery threshold.')
}

const secretPrefixes = [
  'GEMINI_API_KEY',
  'EMAIL_API_KEY',
  'ADMIN_TOKEN',
  'EMAIL_VERIFICATION_TOKEN_SECRET',
  'EMAIL_UNSUBSCRIBE_TOKEN_SECRET',
  'BREVO_WEBHOOK_SECRET',
  'GMAIL_CLIENT_SECRET',
  'GMAIL_TOKEN_ENCRYPTION_KEY',
  'ALERT_PAYLOAD_ENCRYPTION_KEY',
]
for (const name of secretPrefixes) {
  if (value(`VITE_${name}`)) errors.push(`VITE_${name} must never be defined; it would expose a secret.`)
}

if (!existsSync(path.resolve('dist/index.html'))) {
  warnings.push('dist/index.html is missing; run npm run build before deployment.')
}

const callbackUrl = publicOrigin ? `${publicOrigin}/api/alerts/webhook/brevo` : '(invalid)'
console.log('AirGuard production preflight')
console.log(`Mode: ${launchMode ? 'launch' : 'preparation'}`)
console.log(`Public origin: ${parsedOrigin ? publicOrigin : '(invalid)'}`)
console.log(`Gmail callback: ${expectedGmailRedirect || '(invalid)'}`)
console.log(`Brevo webhook: ${callbackUrl}`)
console.log(`Process role: ${role || '(missing)'}`)
console.log(`Scheduler: ${schedulerDisabled ? 'disabled' : 'enabled'}`)
console.log('Secrets: values checked but never printed')
for (const warning of warnings) console.warn(`WARN: ${warning}`)
for (const error of errors) console.error(`ERROR: ${error}`)
if (errors.length > 0) {
  console.error(`Preflight failed with ${errors.length} error(s).`)
  process.exit(1)
}
console.log('Preflight passed.')
