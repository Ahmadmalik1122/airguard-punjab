import express, { type NextFunction, type Request, type Response } from 'express'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { answerChat } from './assistant'
import { readConfig, type AssistantConfig } from './config'
import {
  createDataContextLoader,
  type DataContextLoader,
} from './dataContext'
import { loadSharedDataset } from './datasetCache'
import {
  AssistantProviderError,
  probeAssistant,
  type GenerateReplyOptions,
  type GeneratedReply,
} from './gemini'
import { createRateLimiter } from './rateLimit'
import { parseChatRequest } from './validation'
import { registerAlertRoutes } from './alerts/routes'
import type { AlertsRuntime } from './alerts/runtime'
import {
  HSTS_VALUE,
  isHttpsExemptPath,
  isLocalHostname,
  isProduction,
  resolveRedirectOrigin,
  resolveTrustProxyHops,
} from './transportSecurity'
import { applySecurityHeaders } from './securityHeaders'

/**
 * Express app for the AirGuard AI backend.
 *
 * - POST /api/assistant/chat is the only AI endpoint; it validates input,
 *   rate-limits per IP, attaches live CAMS data and calls Gemini server-side.
 * - /api/alerts/* provides the email alert subscription system when an
 *   `alertsRuntime` is supplied (see server/index.ts).
 * - In production (`npm run build && npm start`) the same process also serves
 *   the Vite build with SPA fallback, so no separate static host is required.
 */

export interface CreateAppOptions {
  config?: AssistantConfig
  loadContext?: DataContextLoader
  generate?: (options: GenerateReplyOptions) => Promise<GeneratedReply>
  /** Injectable clock for rate-limit tests. */
  now?: () => number
  /** Absolute path to the built SPA, or null to disable static serving. */
  staticDir?: string | null
  log?: (message: string) => void
  /** When provided, mounts /api/alerts/* (subscription + admin endpoints). */
  alertsRuntime?: AlertsRuntime
  /** Public HTTPS origin used as the HTTP→HTTPS redirect target. */
  publicOrigin?: string | null
  /** Transport-security overrides for tests (never read from the request). */
  transport?: {
    isProduction?: boolean
    trustProxyHops?: number
    enforceHttps?: boolean
  }
}

interface HttpBodyError {
  type?: string
  status?: number
}

function jsonError(
  res: Response,
  status: number,
  code: string,
  message: string,
  retryAfterSeconds?: number,
) {
  if (retryAfterSeconds !== undefined) res.setHeader('Retry-After', String(retryAfterSeconds))
  res.setHeader('Cache-Control', 'no-store')
  res.status(status).json({ error: { code, message } })
}

function providerHttpError(error: AssistantProviderError): {
  status: number
  code: string
  message: string
  retryAfterSeconds?: number
} {
  switch (error.kind) {
    case 'not-configured':
      return {
        status: 503,
        code: 'assistant-not-configured',
        message:
          "AirGuard AI isn't configured on this server yet. Add GEMINI_API_KEY to the backend environment.",
      }
    case 'invalid-key':
      return {
        status: 503,
        code: 'assistant-misconfigured',
        message:
          "AirGuard AI can't reach Gemini because the server's API key was rejected. Check GEMINI_API_KEY.",
      }
    case 'model-unavailable':
      return {
        status: 503,
        code: 'assistant-model-unavailable',
        message: "The configured Gemini model isn't available. Check the GEMINI_MODEL setting.",
      }
    case 'quota':
      return {
        status: 429,
        code: 'assistant-quota',
        message: 'AirGuard AI has reached its Gemini limit for now. Please try again in a minute.',
        retryAfterSeconds: error.retryAfterSeconds ?? 60,
      }
    case 'timeout':
      return {
        status: 504,
        code: 'assistant-timeout',
        message: 'AirGuard AI took too long to answer. Please try again.',
      }
    case 'blocked':
      return {
        status: 422,
        code: 'assistant-blocked',
        message: "That request was blocked by the assistant's safety filters. Try rephrasing it.",
      }
    case 'network':
    case 'upstream':
    default:
      return {
        status: 502,
        code: 'assistant-upstream',
        message: 'AirGuard AI is temporarily unavailable. Please try again shortly.',
      }
  }
}

export function createApp(options: CreateAppOptions = {}): express.Express {
  const config = options.config ?? readConfig()
  const log = options.log ?? ((message: string) => console.error(message))
  const loadContext =
    options.loadContext ??
    createDataContextLoader({ ttlMs: config.dataCacheMs, fetchDataset: loadSharedDataset })
  const limiter = createRateLimiter({
    limit: config.rateLimitPerMinute,
    windowMs: 60_000,
    now: options.now,
  })

  const app = express()
  app.disable('x-powered-by')
  // Trust exactly the configured number of proxy hops (never blanket `true`).
  const production = options.transport?.isProduction ?? isProduction()
  const trustProxyHops = options.transport?.trustProxyHops ?? resolveTrustProxyHops()
  const enforceHttps =
    options.transport?.enforceHttps ?? (production && process.env.ENFORCE_HTTPS !== '0')
  const publicOrigin =
    options.publicOrigin !== undefined
      ? options.publicOrigin
      : process.env.APP_BASE_URL?.trim() || null
  app.set('trust proxy', trustProxyHops)

  // F-03: browser hardening headers on every response (API and SPA).
  app.use((_req, res, next) => {
    applySecurityHeaders(res, { production })
    next()
  })

  // F-02: redirect plain HTTP to HTTPS in production and emit HSTS only for
  // requests already known to be secure. Health probes are exempt, and
  // loopback/non-production requests are never redirected.
  app.use((req, res, next) => {
    if (
      enforceHttps &&
      !req.secure &&
      !isLocalHostname(req.hostname) &&
      !isHttpsExemptPath(req.path)
    ) {
      const origin = resolveRedirectOrigin(req, publicOrigin)
      if (!origin) {
        jsonError(res, 400, 'invalid-host', 'The request host is not valid.')
        return
      }
      res.setHeader('Cache-Control', 'no-store')
      res.redirect(308, `${origin}${req.originalUrl}`)
      return
    }
    if (production && req.secure) {
      res.setHeader('Strict-Transport-Security', HSTS_VALUE)
    }
    next()
  })

  app.use(express.json({ limit: '64kb' }))

  /**
   * Minimal deployment readiness endpoint. It deliberately exposes no keys,
   * addresses, queue counts or scheduler details. When alerts are mounted, a
   * trivial SQLite query also proves the configured database can be read.
   */
  app.get('/api/health', (_req, res) => {
    try {
      if (options.alertsRuntime) {
        const row = options.alertsRuntime.db.get<{ ready: number }>('SELECT 1 AS ready')
        if (row?.ready !== 1) throw new Error('database readiness query failed')
      }
      res.setHeader('Cache-Control', 'no-store')
      res.json({
        ok: true,
        service: 'airguard-punjab',
        alertsDatabase: options.alertsRuntime ? 'ready' : 'disabled',
      })
    } catch {
      res.setHeader('Cache-Control', 'no-store')
      res.status(503).json({
        ok: false,
        service: 'airguard-punjab',
        alertsDatabase: 'unavailable',
      })
    }
  })

  app.get('/api/assistant/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      ok: true,
      assistant: {
        configured: Boolean(config.apiKey),
        model: config.model,
      },
    })
  })

  // Alert subscription + admin API (mounted only when a runtime is supplied).
  if (options.alertsRuntime) {
    registerAlertRoutes(app, {
      runtime: options.alertsRuntime,
      assistant: {
        configured: Boolean(config.apiKey),
        model: config.model,
        probe: () => probeAssistant({ config }),
      },
    })
  }

  app.post('/api/assistant/chat', async (req: Request, res: Response) => {
    const clientKey = req.ip ?? req.socket.remoteAddress ?? 'unknown'
    const decision = limiter.check(clientKey)
    if (!decision.allowed) {
      jsonError(
        res,
        429,
        'rate-limited',
        `Too many questions at once. Please try again in ${decision.retryAfterSeconds}s.`,
        decision.retryAfterSeconds,
      )
      return
    }

    const parsed = parseChatRequest(req.body)
    if (!parsed.ok) {
      jsonError(res, 400, parsed.code, parsed.message)
      return
    }

    try {
      const result = await answerChat(parsed.value, {
        config,
        loadContext,
        generate: options.generate,
        log,
      })
      res.setHeader('Cache-Control', 'no-store')
      res.json(result)
    } catch (error) {
      if (error instanceof AssistantProviderError) {
        const mapped = providerHttpError(error)
        log(
          `[assistant] ${error.kind} model=${config.model}${
            error.status ? ` upstreamStatus=${error.status}` : ''
          }`,
        )
        jsonError(res, mapped.status, mapped.code, mapped.message, mapped.retryAfterSeconds)
        return
      }

      const detail = error instanceof Error ? error.message : 'unknown error'
      log(`[assistant] unexpected error: ${detail}`)
      jsonError(
        res,
        500,
        'assistant-failed',
        'AirGuard AI ran into an unexpected problem. Please try again.',
      )
    }
  })

  app.use('/api', (_req, res) => {
    jsonError(res, 404, 'not-found', 'Unknown API route.')
  })

  const staticDir = options.staticDir ?? null
  if (staticDir && existsSync(path.join(staticDir, 'index.html'))) {
    app.use(express.static(staticDir, { index: false, maxAge: '1h' }))
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next()
        return
      }
      if (req.path.startsWith('/api/')) {
        next()
        return
      }
      res.sendFile(path.join(staticDir, 'index.html'))
    })
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const bodyError = error as HttpBodyError
    if (bodyError.type === 'entity.parse.failed') {
      jsonError(res, 400, 'invalid-json', 'The request body was not valid JSON.')
      return
    }
    if (bodyError.type === 'entity.too.large') {
      jsonError(res, 413, 'request-too-large', 'The request body is too large.')
      return
    }
    log('[assistant] unhandled middleware error')
    jsonError(res, 500, 'server-error', 'Unexpected server error.')
  })

  return app
}
