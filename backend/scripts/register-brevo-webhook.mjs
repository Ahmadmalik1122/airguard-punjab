import 'dotenv/config'

const API = 'https://api.brevo.com/v3'
const WEBHOOK_PATH = '/api/alerts/webhook/brevo'
const SECRET_HEADER = 'x-airguard-webhook-secret'
const EVENTS = [
  'delivered',
  'hardBounce',
  'softBounce',
  'blocked',
  'spam',
  'invalid',
  'deferred',
  'opened',
  'click',
  'unsubscribed',
]
const apply = process.argv.includes('--apply')
const requestedDryRun = process.argv.includes('--dry-run')
if (apply && requestedDryRun) {
  console.error('\n✖ Choose either --dry-run or --apply, not both.\n')
  process.exit(1)
}
// Safe by default: registration/update is impossible without explicit --apply.
const dryRun = !apply
function fail(message) {
  console.error(`\n✖ ${message}\n`)
  process.exit(1)
}
function isPrivateHost(hostname) {
  const host = hostname.toLowerCase()
  if (host === 'localhost' || host === '::1' || host.endsWith('.local')) return true
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true
  if (host === '0.0.0.0' || host === '[::1]') return true
  return false
}
const rawBase = (process.env.APP_BASE_URL ?? '').trim()
if (!rawBase) fail('APP_BASE_URL is not set. Set it to your public HTTPS origin before registering.')
let parsed
try {
  parsed = new URL(rawBase)
} catch {
  fail(`APP_BASE_URL is not a valid URL: ${rawBase}`)
}
if (parsed.protocol !== 'https:') {
  fail(`APP_BASE_URL must use https:// (got ${parsed.protocol}). Brevo cannot post events to an insecure origin.`)
}
if (isPrivateHost(parsed.hostname)) {
  fail(
    `APP_BASE_URL points at ${parsed.hostname}, which Brevo cannot reach. ` +
      'Deploy to a public HTTPS domain, then re-run this script.',
  )
}
const base = rawBase.replace(/\/+$/, '')
const callbackUrl = `${base}${WEBHOOK_PATH}`
const apiKey = (process.env.BREVO_API_KEY ?? process.env.EMAIL_API_KEY ?? '').trim()
if (!apiKey) {
  fail('No Brevo API key found. Set EMAIL_API_KEY (or BREVO_API_KEY) in the environment.')
}
const secret = (process.env.BREVO_WEBHOOK_SECRET ?? '').trim()
if (!secret) {
  fail('BREVO_WEBHOOK_SECRET is not set. Generate a random secret and restart the server too.')
}
if (secret.length < 16) {
  fail('BREVO_WEBHOOK_SECRET is too short. Use at least 16 random characters.')
}
const payload = {
  url: callbackUrl,
  description: 'AirGuard Punjab transactional delivery events',
  events: EVENTS,
  type: 'transactional',
  headers: [{ key: SECRET_HEADER, value: secret }],
}
function redact(value) {
  return {
    ...value,
    headers: value.headers.map((header) => ({ ...header, value: '<redacted>' })),
  }
}
if (dryRun) {
  console.log('\nDry run — no request sent to Brevo.\n')
  console.log(
    JSON.stringify(
      {
        action: 'create-or-update',
        lookup: `GET ${API}/webhooks?type=transactional`,
        create: `POST ${API}/webhooks`,
        update: `PUT ${API}/webhooks/{existing-id}`,
        body: redact(payload),
      },
      null,
      2,
    ),
  )
  console.log('\nSecret is configured and will be redacted from logs.')
  console.log('Run again with --apply only after the public HTTPS deployment is healthy.')
  process.exit(0)
}
const headers = {
  'api-key': apiKey,
  accept: 'application/json',
  'content-type': 'application/json',
}
let listRes
try {
  listRes = await fetch(`${API}/webhooks?type=transactional`, { headers })
} catch (error) {
  fail(`Could not inspect existing Brevo webhooks: ${error instanceof Error ? error.message : 'network error'}`)
}
let list = { webhooks: [] }
if (listRes.ok) {
  list = await listRes.json()
} else if (listRes.status === 404 || listRes.status === 400) {
  // Brevo represents an empty webhook collection as 404/document_not_found
  // (older accounts) or 400/document_not_found (observed on current accounts)
  // instead of 200 with an empty array. This is the only non-2xx lookup result
  // that safely permits a create request.
  let emptyBody = null
  try {
    emptyBody = await listRes.json()
  } catch {
    emptyBody = null
  }
  if (emptyBody?.code !== 'document_not_found') {
    fail(
      `Brevo webhook lookup returned HTTP ${listRes.status} without document_not_found. No create request was attempted.`,
    )
  }
} else {
  fail(`Brevo webhook lookup failed (HTTP ${listRes.status}). No create request was attempted.`)
}
const existing = Array.isArray(list?.webhooks)
  ? list.webhooks.find((entry) => entry?.url === callbackUrl)
  : null
if (existing) {
  const updatePayload = {
    url: callbackUrl,
    description: payload.description,
    events: EVENTS,
    headers: payload.headers,
  }
  let updateRes
  try {
    updateRes = await fetch(`${API}/webhooks/${encodeURIComponent(String(existing.id))}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(updatePayload),
    })
  } catch (error) {
    fail(`Could not update the existing Brevo webhook: ${error instanceof Error ? error.message : 'network error'}`)
  }
  if (!updateRes.ok) {
    fail(`Brevo rejected the webhook update (HTTP ${updateRes.status}).`)
  }
  console.log('\n✔ Existing Brevo delivery webhook updated in place.')
  console.log(`  id: ${existing.id}`)
  console.log(`  url: ${callbackUrl}`)
  console.log(`  events: ${EVENTS.join(', ')}`)
  console.log(`  auth header: ${SECRET_HEADER} (value never printed)`)
  console.log('\nNo duplicate webhook was created.\n')
  process.exit(0)
}
let response
try {
  response = await fetch(`${API}/webhooks`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  })
} catch (error) {
  fail(`Could not reach Brevo: ${error instanceof Error ? error.message : 'network error'}`)
}
const text = await response.text()
let result = null
try {
  result = text ? JSON.parse(text) : null
} catch {
  result = null
}
if (!response.ok) {
  fail(`Brevo rejected the registration (HTTP ${response.status}): ${text.slice(0, 800)}`)
}
console.log('\n✔ Brevo delivery webhook registered.')
console.log(`  id: ${result?.id ?? '(not returned)'}`)
console.log(`  url: ${callbackUrl}`)
console.log(`  events: ${EVENTS.join(', ')}`)
console.log(`  auth header: ${SECRET_HEADER} (value never printed)`)
console.log('\nReal delivery/bounce status will appear once Brevo starts posting events.\n')
