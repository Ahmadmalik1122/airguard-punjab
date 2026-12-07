import 'dotenv/config'
import { fileURLToPath } from 'node:url'
import { createApp } from './app'
import { readConfig } from './config'
import { assertSecureProductionConfig, readAlertsConfig } from './alerts/config'
import { createAlertsRuntime } from './alerts/runtime'

/**
 * Entry point for the AirGuard backend.
 *
 * Development: `npm run dev` starts Vite (5173) and this server (8787); Vite
 * proxies `/api` here, so the browser never sees the Gemini/Brevo keys.
 * Production:  `npm run build && npm start` serves `dist/` and the API from
 * this single Node process on `PORT` (default 8787).
 *
 * The email alert subsystem (subscription API + monitoring scheduler +
 * notification queue) runs inside this same process. Set
 * ALERT_SCHEDULER_DISABLED=1 to run the API without background jobs.
 */

const config = readConfig()
const alertsConfig = readAlertsConfig()
// F-11: fail closed at startup in production instead of trusting that the
// deployment preflight was run. Thrown messages name variables only.
assertSecureProductionConfig(alertsConfig)
const processRole = (process.env.ALERT_PROCESS_ROLE?.trim().toLowerCase() || 'primary') as
  | 'primary'
  | 'api'
if (processRole !== 'primary' && processRole !== 'api') {
  throw new Error('ALERT_PROCESS_ROLE must be either "primary" or "api".')
}
if (processRole === 'api' && !alertsConfig.schedulerDisabled) {
  throw new Error(
    'Unsafe deployment: ALERT_PROCESS_ROLE=api requires ALERT_SCHEDULER_DISABLED=1.',
  )
}
const parsedPort = Number.parseInt(process.env.PORT ?? process.env.API_PORT ?? '8787', 10)
const port = Number.isFinite(parsedPort) ? parsedPort : 8787
const staticDir = process.env.SERVE_DIST === '0' ? null : fileURLToPath(new URL('../../dist', import.meta.url))

const alertsRuntime = createAlertsRuntime({ config: alertsConfig }, (m) => console.log(m))

const app = createApp({
  config,
  staticDir,
  alertsRuntime,
  publicOrigin: alertsConfig.appBaseUrl,
})

const server = app.listen(port, () => {
  console.log(`[api] AirGuard backend listening on http://localhost:${port}`)
  console.log(`[api] Gemini model: ${config.model}`)
  console.log(
    `[api] GEMINI_API_KEY: ${config.apiKey ? 'configured (server-side only)' : 'MISSING — assistant will report not configured'}`,
  )
  console.log(
    `[api] Email alerts: provider=${alertsConfig.provider} ${
      alertsConfig.emailApiKey ? 'configured' : 'not configured (emails stay queued)'
    } · role=${processRole} · scheduler=${alertsConfig.schedulerDisabled ? 'disabled' : 'enabled'}`,
  )
  if (staticDir) console.log(`[api] Serving built frontend from ${staticDir}`)
  if (!alertsConfig.schedulerDisabled) alertsRuntime.startScheduler()
})

const shutdown = (signal: string) => {
  console.log(`[api] ${signal} received, shutting down`)
  alertsRuntime.stopScheduler()
  alertsRuntime.db.close()
  server.close(() => process.exit(0))
  // Long-poll safety: never hang shutdown on open keep-alive connections.
  setTimeout(() => process.exit(0), 2_000).unref()
}
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
