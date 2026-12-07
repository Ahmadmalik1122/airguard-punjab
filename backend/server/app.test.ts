import { describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { createApp } from './app'
import type { AssistantConfig } from './config'
import { buildAirQualityContext, type DataContextLoader } from './dataContext'
import { AssistantProviderError, type GenerateReplyOptions, type GeneratedReply } from './gemini'
import { makeDataset } from './testing/fixture'

const CONFIG: AssistantConfig = {
  apiKey: 'super-secret-test-key',
  model: 'gemini-3.8-flash',
  baseUrl: 'https://gemini.test',
  timeoutMs: 500,
  rateLimitPerMinute: 50,
  dataCacheMs: 60_000,
}

const VALID_BODY = {
  messages: [{ role: 'user', content: 'What is the AQI in Lahore?' }],
  page: { path: '/cities/lahore', cityId: 'lahore' },
}

interface Started {
  url: string
  close: () => Promise<void>
}

async function start(
  overrides: {
    config?: AssistantConfig
    loadContext?: DataContextLoader
    generate?: (options: GenerateReplyOptions) => Promise<GeneratedReply>
  } = {},
): Promise<Started> {
  const config = overrides.config ?? CONFIG
  const app = createApp({
    config,
    loadContext: overrides.loadContext ?? (async () => buildAirQualityContext(makeDataset())),
    generate: overrides.generate ?? (async () => ({ text: 'Test answer', model: config.model })),
    staticDir: null,
    log: () => {},
  })

  const server = await new Promise<Server>((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance))
  })
  const { port } = server.address() as AddressInfo

  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      }),
  }
}

function post(url: string, body: unknown) {
  return fetch(`${url}/api/assistant/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('assistant API', () => {
  it('exposes a minimal deployment health endpoint without secrets', async () => {
    const app = await start()
    try {
      const response = await fetch(`${app.url}/api/health`)
      const body = await response.json()
      expect(response.status).toBe(200)
      expect(body).toEqual({
        ok: true,
        service: 'airguard-punjab',
        alertsDatabase: 'disabled',
      })
      expect(JSON.stringify(body)).not.toContain(CONFIG.apiKey)
    } finally {
      await app.close()
    }
  })

  it('reports configuration without exposing the key', async () => {
    const app = await start()
    try {
      const response = await fetch(`${app.url}/api/assistant/health`)
      const body = (await response.json()) as { assistant: { configured: boolean; model: string } }

      expect(response.status).toBe(200)
      expect(body.assistant).toEqual({ configured: true, model: 'gemini-3.8-flash' })
      expect(JSON.stringify(body)).not.toContain(CONFIG.apiKey)
    } finally {
      await app.close()
    }
  })

  it('answers a valid question with live data attached', async () => {
    const app = await start()
    try {
      const response = await post(app.url, VALID_BODY)
      const text = await response.text()

      expect(response.status).toBe(200)
      expect(text).not.toContain(CONFIG.apiKey)
      const body = JSON.parse(text) as {
        reply: string
        dataAvailable: boolean
        dataUpdatedAt: number
        dataSource: string
      }
      expect(body.reply).toBe('Test answer')
      expect(body.dataAvailable).toBe(true)
      expect(body.dataUpdatedAt).toBeGreaterThan(0)
      expect(body.dataSource).toContain('Open-Meteo')
    } finally {
      await app.close()
    }
  })

  it('passes the live snapshot to the model', async () => {
    let seenInstruction = ''
    const app = await start({
      generate: async (options) => {
        seenInstruction = options.systemInstruction
        return { text: 'Grounded answer', model: options.config.model }
      },
    })
    try {
      const response = await post(app.url, VALID_BODY)
      expect(response.status).toBe(200)
      expect(seenInstruction).toContain('LIVE DATA CONTEXT')
      expect(seenInstruction).toContain('"name":"Lahore"')
      expect(seenInstruction).toContain('ground-station measurements')
      expect(seenInstruction).toContain('Division Details page for Lahore')
    } finally {
      await app.close()
    }
  })

  it('rejects malformed requests', async () => {
    const app = await start()
    try {
      const response = await post(app.url, { messages: [] })
      expect(response.status).toBe(400)
      await expect(response.json()).resolves.toMatchObject({
        error: { code: 'invalid-messages' },
      })

      const broken = await post(app.url, '{')
      expect(broken.status).toBe(400)
      await expect(broken.json()).resolves.toMatchObject({ error: { code: 'invalid-json' } })
    } finally {
      await app.close()
    }
  })

  it('returns a clear error when the server has no Gemini key', async () => {
    const app = await start({ config: { ...CONFIG, apiKey: null } })
    try {
      const response = await post(app.url, VALID_BODY)
      expect(response.status).toBe(503)
      const body = (await response.json()) as { error: { code: string; message: string } }
      expect(body.error.code).toBe('assistant-not-configured')
      expect(body.error.message).toContain('GEMINI_API_KEY')
    } finally {
      await app.close()
    }
  })

  it('rate-limits bursts per client', async () => {
    const app = await start({ config: { ...CONFIG, rateLimitPerMinute: 1 } })
    try {
      expect((await post(app.url, VALID_BODY)).status).toBe(200)

      const blocked = await post(app.url, VALID_BODY)
      expect(blocked.status).toBe(429)
      expect(blocked.headers.get('retry-after')).toBeTruthy()
      await expect(blocked.json()).resolves.toMatchObject({ error: { code: 'rate-limited' } })
    } finally {
      await app.close()
    }
  })

  it('maps upstream failures to useful statuses', async () => {
    const cases: {
      error: AssistantProviderError
      status: number
      code: string
    }[] = [
      {
        error: new AssistantProviderError('invalid-key', 'bad key', { status: 400 }),
        status: 503,
        code: 'assistant-misconfigured',
      },
      {
        error: new AssistantProviderError('model-unavailable', 'no model', { status: 404 }),
        status: 503,
        code: 'assistant-model-unavailable',
      },
      {
        error: new AssistantProviderError('quota', 'quota', { status: 429, retryAfterSeconds: 30 }),
        status: 429,
        code: 'assistant-quota',
      },
      {
        error: new AssistantProviderError('timeout', 'timeout'),
        status: 504,
        code: 'assistant-timeout',
      },
      {
        error: new AssistantProviderError('network', 'offline'),
        status: 502,
        code: 'assistant-upstream',
      },
    ]

    for (const entry of cases) {
      const app = await start({
        generate: async () => {
          throw entry.error
        },
      })
      try {
        const response = await post(app.url, VALID_BODY)
        expect(response.status).toBe(entry.status)
        await expect(response.json()).resolves.toMatchObject({ error: { code: entry.code } })
      } finally {
        await app.close()
      }
    }
  })

  it('still answers honestly when the air-quality provider fails', async () => {
    let sawUnavailableContext = false
    const app = await start({
      loadContext: async () => {
        throw new Error('upstream air-quality provider is down')
      },
      generate: async (options) => {
        sawUnavailableContext = options.systemInstruction.includes('"dataAvailable":false')
        return { text: "I don't currently have this information available in AirGuard Punjab's data.", model: options.config.model }
      },
    })
    try {
      const response = await post(app.url, VALID_BODY)
      expect(response.status).toBe(200)
      const body = (await response.json()) as { reply: string; dataAvailable: boolean }
      expect(sawUnavailableContext).toBe(true)
      expect(body.dataAvailable).toBe(false)
      expect(body.reply).toContain("I don't currently have this information")
    } finally {
      await app.close()
    }
  })

  it('returns JSON 404s for unknown API routes', async () => {
    const app = await start()
    try {
      const response = await fetch(`${app.url}/api/nope`)
      expect(response.status).toBe(404)
      await expect(response.json()).resolves.toMatchObject({ error: { code: 'not-found' } })
    } finally {
      await app.close()
    }
  })
})
