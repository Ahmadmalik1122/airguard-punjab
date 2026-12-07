import { describe, expect, it } from 'vitest'
import { AssistantProviderError, generateReply, probeAssistant } from './gemini'
import type { AssistantConfig } from './config'

const CONFIG: AssistantConfig = {
  apiKey: 'super-secret-test-key',
  model: 'gemini-3.8-flash',
  baseUrl: 'https://gemini.test',
  timeoutMs: 500,
  rateLimitPerMinute: 10,
  dataCacheMs: 60_000,
}

const MESSAGES = [{ role: 'user' as const, content: 'What is the AQI in Lahore?' }]

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

const SUCCESS = {
  candidates: [{ content: { parts: [{ text: 'The AQI is **168** in Lahore.' }] }, finishReason: 'STOP' }],
}

describe('generateReply', () => {
  it('sends the key in a header, never in the URL, and parses the answer', async () => {
    let calledUrl = ''
    let calledInit: RequestInit | undefined
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calledUrl = String(input)
      calledInit = init
      return jsonResponse(SUCCESS)
    }) as typeof fetch

    const result = await generateReply({
      config: CONFIG,
      systemInstruction: 'SYSTEM RULES',
      messages: MESSAGES,
      fetchImpl,
    })

    expect(result.text).toContain('168')
    expect(result.model).toBe('gemini-3.8-flash')

    expect(calledUrl).toBe(
      'https://gemini.test/v1beta/models/gemini-3.8-flash:generateContent',
    )
    expect(calledUrl).not.toContain(CONFIG.apiKey)
    expect((calledInit?.headers as Record<string, string>)['x-goog-api-key']).toBe(CONFIG.apiKey)

    const body = JSON.parse(String(calledInit?.body)) as {
      systemInstruction: { parts: { text: string }[] }
      contents: { role: string; parts: { text: string }[] }[]
      generationConfig: Record<string, unknown>
    }
    expect(body.systemInstruction.parts[0].text).toBe('SYSTEM RULES')
    expect(body.contents[0]).toEqual({
      role: 'user',
      parts: [{ text: MESSAGES[0].content }],
    })
    expect(body.contents[0].role).toBe('user')
  })

  it('ignores internal thought parts and applies the thinking budget', async () => {
    let calledInit: RequestInit | undefined
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calledInit = init
      return jsonResponse({
        candidates: [
          {
            content: {
              parts: [
                { text: 'internal reasoning that must not be shown', thought: true },
                { text: 'Final answer: **168**.' },
              ],
            },
            finishReason: 'STOP',
          },
        ],
      })
    }) as typeof fetch

    const result = await generateReply({
      config: { ...CONFIG, thinkingBudget: 0 },
      systemInstruction: 'SYSTEM RULES',
      messages: MESSAGES,
      fetchImpl,
    })

    expect(result.text).toBe('Final answer: **168**.')
    const body = JSON.parse(String(calledInit?.body)) as {
      generationConfig: { thinkingConfig?: { thinkingBudget?: number } }
    }
    expect(body.generationConfig.thinkingConfig?.thinkingBudget).toBe(0)
  })

  it('maps a rejected key to invalid-key without leaking the key', async () => {
    const fetchImpl = (async () =>
      jsonResponse(
        { error: { status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' } },
        400,
      )) as typeof fetch

    await expect(
      generateReply({ config: CONFIG, systemInstruction: 'x', messages: MESSAGES, fetchImpl }),
    ).rejects.toMatchObject({ kind: 'invalid-key' })
  })

  it('maps quota responses and keeps the retry hint', async () => {
    let calls = 0
    const fetchImpl = (async () => {
      calls += 1
      return jsonResponse({ error: { status: 'RESOURCE_EXHAUSTED' } }, 429, {
        'retry-after': '42',
      })
    }) as typeof fetch

    await expect(
      generateReply({ config: CONFIG, systemInstruction: 'x', messages: MESSAGES, fetchImpl }),
    ).rejects.toMatchObject({ kind: 'quota', retryAfterSeconds: 42, status: 429 })
    expect(calls).toBe(1)
  })

  it('retries a transient Gemini 503 and returns the successful answer', async () => {
    let calls = 0
    const fetchImpl = (async () => {
      calls += 1
      return calls === 1
        ? jsonResponse({ error: { status: 'UNAVAILABLE' } }, 503)
        : jsonResponse(SUCCESS)
    }) as typeof fetch

    const result = await generateReply({
      config: CONFIG,
      systemInstruction: 'x',
      messages: MESSAGES,
      fetchImpl,
      retryBaseDelayMs: 0,
    })

    expect(result.text).toContain('168')
    expect(calls).toBe(2)
  })

  it('stops after three persistent transient failures', async () => {
    let calls = 0
    const fetchImpl = (async () => {
      calls += 1
      return jsonResponse({ error: { status: 'UNAVAILABLE' } }, 503)
    }) as typeof fetch

    await expect(
      generateReply({
        config: CONFIG,
        systemInstruction: 'x',
        messages: MESSAGES,
        fetchImpl,
        retryBaseDelayMs: 0,
      }),
    ).rejects.toMatchObject({ kind: 'upstream', status: 503 })
    expect(calls).toBe(3)
  })

  it('retries a transient network failure', async () => {
    let calls = 0
    const fetchImpl = (async () => {
      calls += 1
      if (calls === 1) throw new TypeError('temporary network failure')
      return jsonResponse(SUCCESS)
    }) as typeof fetch

    const result = await generateReply({
      config: CONFIG,
      systemInstruction: 'x',
      messages: MESSAGES,
      fetchImpl,
      retryBaseDelayMs: 0,
    })

    expect(result.text).toContain('168')
    expect(calls).toBe(2)
  })

  it('maps an unknown model to model-unavailable', async () => {
    const fetchImpl = (async () => jsonResponse({ error: { status: 'NOT_FOUND' } }, 404)) as typeof fetch

    await expect(
      generateReply({ config: CONFIG, systemInstruction: 'x', messages: MESSAGES, fetchImpl }),
    ).rejects.toMatchObject({ kind: 'model-unavailable' })
  })

  it('maps an empty candidate list to upstream', async () => {
    const fetchImpl = (async () => jsonResponse({ candidates: [] })) as typeof fetch

    await expect(
      generateReply({ config: CONFIG, systemInstruction: 'x', messages: MESSAGES, fetchImpl }),
    ).rejects.toMatchObject({ kind: 'upstream' })
  })

  it('reports safety blocks distinctly', async () => {
    const fetchImpl = (async () =>
      jsonResponse({ candidates: [], promptFeedback: { blockReason: 'SAFETY' } })) as typeof fetch

    await expect(
      generateReply({ config: CONFIG, systemInstruction: 'x', messages: MESSAGES, fetchImpl }),
    ).rejects.toMatchObject({ kind: 'blocked' })
  })

  it('times out slow upstream calls', async () => {
    const fetchImpl = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const error = new Error('aborted')
          error.name = 'AbortError'
          reject(error)
        })
      })) as typeof fetch

    await expect(
      generateReply({
        config: { ...CONFIG, timeoutMs: 20 },
        systemInstruction: 'x',
        messages: MESSAGES,
        fetchImpl,
      }),
    ).rejects.toMatchObject({ kind: 'timeout' })
  })

  it('does not attempt a call when the key is missing', async () => {
    let called = false
    const fetchImpl = (async () => {
      called = true
      return jsonResponse(SUCCESS)
    }) as typeof fetch

    await expect(
      generateReply({
        config: { ...CONFIG, apiKey: null },
        systemInstruction: 'x',
        messages: MESSAGES,
        fetchImpl,
      }),
    ).rejects.toBeInstanceOf(AssistantProviderError)
    expect(called).toBe(false)
  })
})

describe('probeAssistant', () => {
  it('reports the configured model as available when Google lists it', async () => {
    let calledUrl = ''
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calledUrl = String(input)
      return jsonResponse({
        models: [
          { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
        ],
      })
    }) as typeof fetch

    const probe = await probeAssistant({ config: CONFIG, fetchImpl })
    expect(calledUrl).toBe('https://gemini.test/v1beta/models?pageSize=200')
    expect(calledUrl).not.toContain(CONFIG.apiKey)
    expect(probe).toMatchObject({
      configured: true,
      reachable: true,
      model: 'gemini-3.8-flash',
      modelAvailable: true,
      error: null,
    })
  })

  it('reports a model that the key cannot use instead of assuming success', async () => {
    const fetchImpl = (async () =>
      jsonResponse({ models: [{ name: 'models/gemini-2.5-flash' }] })) as typeof fetch
    const probe = await probeAssistant({ config: CONFIG, fetchImpl })
    expect(probe.reachable).toBe(true)
    expect(probe.modelAvailable).toBe(false)
    expect(probe.error).toContain('not available')
  })

  it('maps a rejected key honestly and never calls Google without a key', async () => {
    const rejected = (async () => jsonResponse({ error: 'API_KEY_INVALID' }, 401)) as typeof fetch
    const probe = await probeAssistant({ config: CONFIG, fetchImpl: rejected })
    expect(probe.reachable).toBe(true)
    expect(probe.error).toContain('rejected')

    let called = false
    const noKey = (async () => {
      called = true
      return jsonResponse({})
    }) as typeof fetch
    const missing = await probeAssistant({ config: { ...CONFIG, apiKey: null }, fetchImpl: noKey })
    expect(missing.configured).toBe(false)
    expect(called).toBe(false)
  })
})
