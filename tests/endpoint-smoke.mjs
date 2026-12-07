/**
 * Small, credential-free smoke check for a running AirGuard backend.
 *
 * It verifies routing, validation and safe degradation only. It never sends
 * email, never calls Gemini, and never claims that an external provider works.
 */
const base = process.env.SMOKE_BASE_URL?.replace(/\/$/, '') || 'http://127.0.0.1:8787'
const checks = []

// Give a just-started server a moment to bind before running assertions.
for (let attempt = 0; attempt < 40; attempt += 1) {
  try {
    const res = await fetch(`${base}/api/health`)
    if (res.ok) break
  } catch {
    // server not listening yet
  }
  await new Promise((resolve) => setTimeout(resolve, 250))
}

async function check(name, path, init, validate) {
  try {
    const res = await fetch(`${base}${path}`, init)
    const text = await res.text()
    let body
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
    const detail = validate(res, body, text)
    checks.push({ name, ok: detail === true, detail: detail === true ? '' : detail })
  } catch (error) {
    checks.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) })
  }
}

const jsonPost = (body) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

await check('health', '/api/health', undefined, (res, body) =>
  res.status === 200 && body?.ok === true ? true : `HTTP ${res.status}: ${JSON.stringify(body)}`,
)
await check('assistant health', '/api/assistant/health', undefined, (res, body) =>
  res.status === 200 && typeof body?.assistant?.configured === 'boolean'
    ? true
    : `HTTP ${res.status}: ${JSON.stringify(body)}`,
)
await check('unknown API route', '/api/does-not-exist', undefined, (res, body) =>
  res.status === 404 && body?.error?.code === 'not-found'
    ? true
    : `HTTP ${res.status}: ${JSON.stringify(body)}`,
)
await check('invalid chat payload', '/api/assistant/chat', jsonPost({}), (res, body) =>
  res.status === 400 && typeof body?.error?.code === 'string'
    ? true
    : `HTTP ${res.status}: ${JSON.stringify(body)}`,
)
await check('invalid subscription payload', '/api/alerts/subscribe', jsonPost({}), (res, body) =>
  res.status === 400 && body?.error?.code === 'invalid-name'
    ? true
    : `HTTP ${res.status}: ${JSON.stringify(body)}`,
)
await check('manage requires token', '/api/alerts/manage', undefined, (res) =>
  res.status >= 400 && res.status < 500 ? true : `HTTP ${res.status}`,
)
await check('cron requires secret', '/api/alerts/cron/daily', undefined, (res) =>
  res.status === 503 || res.status === 401
    ? true
    : `HTTP ${res.status} (expected 503 or 401)`,
)
await check('admin requires auth or is disabled', '/api/alerts/admin/stats', undefined, (res) =>
  res.status === 401 || res.status === 503
    ? true
    : `HTTP ${res.status} (expected 401 or 503)`,
)
await check('SPA root', '/', undefined, (res, _body, text) =>
  res.status === 200 && text.includes('<div id="root"')
    ? true
    : `HTTP ${res.status} (expected built HTML with #root)`,
)
await check('SPA fallback', '/cities', undefined, (res, _body, text) =>
  res.status === 200 && text.includes('<div id="root"')
    ? true
    : `HTTP ${res.status} (expected SPA fallback)`,
)

for (const result of checks) {
  console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}${result.detail ? ` — ${result.detail}` : ''}`)
}
const passed = checks.filter((c) => c.ok).length
console.log(`\n${passed}/${checks.length} smoke checks passed`)
if (passed !== checks.length) process.exitCode = 1
