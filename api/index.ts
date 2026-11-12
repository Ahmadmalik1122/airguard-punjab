import 'dotenv/config'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createApp } from '../server/app'
import { assertSecureProductionConfig, readAlertsConfig } from '../server/alerts/config'
import { createAlertsRuntime } from '../server/alerts/runtime'
import { readConfig } from '../server/config'

/**
 * Vercel Function adapter for the existing Express API.
 *
 * The SPA is served by Vercel's CDN from dist/. All /api/* requests are
 * rewritten here with their original API path in the internal __path query
 * parameter. The scheduler remains disabled by deployment configuration.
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
