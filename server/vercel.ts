import 'dotenv/config'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createApp } from './app'
import { assertSecureProductionConfig, readAlertsConfig } from './alerts/config'
import { createAlertsRuntime } from './alerts/runtime'
import { readConfig } from './config'

/**
 * Vercel Function entry point for the existing Express API.
 *
 * Vercel transpiles files in `api/` but does not bundle their local imports,
 * so this module is bundled by `scripts/build-vercel-api.mjs` into a single
 * self-contained `api/index.js`. The SPA itself is served by Vercel's CDN from
 * `dist/`; every `/api/*` request is rewritten here with its original API path
 * carried in the internal `__path` query parameter.
 *
 * The alert scheduler stays disabled by deployment configuration, so this
 * process only ever answers HTTP requests.
 */

const config = readConfig()
const alertsConfig = readAlertsConfig()
assertSecureProductionConfig(alertsConfig)

const processRole = process.env.ALERT_PROCESS_ROLE?.trim().toLowerCase() || 'primary'
if (processRole !== 'primary' && processRole !== 'api') {
  throw new Error('ALERT_PROCESS_ROLE must be either "primary" or "api".')
}
if (processRole === 'api' && !alertsConfig.schedulerDisabled) {
  throw new Error(
    'Unsafe deployment: ALERT_PROCESS_ROLE=api requires ALERT_SCHEDULER_DISABLED=1.',
  )
}

const alertsRuntime = createAlertsRuntime({ config: alertsConfig }, (message) =>
  console.log(message),
)

const app = createApp({
  config,
  staticDir: null,
  alertsRuntime,
  publicOrigin: alertsConfig.appBaseUrl,
})

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? '/', 'https://airguard.invalid')
  const rewrittenPath = url.searchParams.get('__path')

  if (rewrittenPath !== null) {
    url.searchParams.delete('__path')
    const path = rewrittenPath.replace(/^\/+/, '')
    const query = url.searchParams.toString()
    req.url = `/api${path ? `/${path}` : ''}${query ? `?${query}` : ''}`
  }

  app(req, res)
}
