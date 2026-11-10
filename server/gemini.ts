import type { AssistantConfig } from './config'
import type { ChatTurn } from './validation'

/**
 * Minimal Google Gemini REST client (no SDK), so the provider stays swappable
 * and the API key never leaves the server process.
 *
 * The key is sent in the `x-goog-api-key` header — never in the URL, logs or
 * responses. Errors are normalised into a small set of kinds the HTTP layer can
 * map to useful status codes without leaking upstream details.
 */

export type AssistantErrorKind =
  | 'not-configured'
  | 'invalid-key'
  | 'model-unavailable'
  | 'quota'
  | 'timeout'
  | 'blocked'
  | 'upstream'
  | 'network'

export class AssistantProviderError extends Error {
  readonly kind: AssistantErrorKind
  readonly status: number | null
  readonly retryAfterSeconds: number | null

  constructor(
    kind: AssistantErrorKind,
    message: string,
    options: { status?: number | null; retryAfterSeconds?: number | null } = {},
  ) {
    super(message)
    this.name = 'AssistantProviderError'
    this.kind = kind
    this.status = options.status ?? null
    this.retryAfterSeconds = options.retryAfterSeconds ?? null
  }
}

export interface GeneratedReply {
  text: string
  model: string
}

export interface AssistantProbe {
  configured: boolean
  reachable: boolean
  model: string
  modelAvailable: boolean | null
  latencyMs: number | null
  error: string | null
  checkedAt: number
}

interface GeminiPart {
  text?: unknown
  /** True for internal reasoning parts; never shown to the user. */
  thought?: unknown
}

interface GeminiCandidate {
  content?: { parts?: GeminiPart[] }
  finishReason?: string
}

interface GeminiResponse {
  candidates?: GeminiCandidate[]
  promptFeedback?: { blockReason?: string }
}

export interface GenerateReplyOptions {
  config: AssistantConfig
  systemInstruction: string
  messages: ChatTurn[]
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

function parseRetryAfter(header: string | null): number | null {
  if (!header) return null
  const seconds = Number.parseInt(header, 10)
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null
}

/** Detects Google's invalid-key responses without surfacing the response body. */
function looksLikeKeyProblem(status: number, body: string): boolean {
  if (status === 401) return true
  return /API_KEY_INVALID|API key not valid|invalid api key|PERMISSION_DENIED|API key expired/i.test(
    body,
  )
}

function errorForStatus(status: number, body: string, retryAfterSeconds: number | null) {
  if (looksLikeKeyProblem(status, body)) {
    return new AssistantProviderError(
      'invalid-key',
      'The server’s Gemini API key was rejected.',
      { status },
    )
  }
  if (status === 404) {
    return new AssistantProviderError(
      'model-unavailable',
      'The configured Gemini model is not available.',
      { status },
    )
  }
  if (status === 429) {
    return new AssistantProviderError('quota', 'The Gemini API rate limit or quota was reached.', {
      status,
      retryAfterSeconds: retryAfterSeconds ?? 60,
    })
  }
  return new AssistantProviderError('upstream', 'The Gemini API returned an error.', { status })
}

function extractText(payload: GeminiResponse): string {
  const parts = payload.candidates?.[0]?.content?.parts ?? []
  return parts
    .filter((part) => part.thought !== true)
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('')
    .trim()
}

export async function generateReply(options: GenerateReplyOptions): Promise<GeneratedReply> {
  const { config, systemInstruction, messages } = options
  if (!config.apiKey) {
    throw new AssistantProviderError(
      'not-configured',
      'GEMINI_API_KEY is not set on the server.',
    )
  }

  const fetchImpl = options.fetchImpl ?? fetch
  const url = `${config.baseUrl}/v1beta/models/${encodeURIComponent(config.model)}:generateContent`

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, config.timeoutMs)
  const onAbort = () => controller.abort()
  options.signal?.addEventListener('abort', onAbort, { once: true })

  try {
    let response: Response
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-goog-api-key': config.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: messages.map((message) => ({
            role: message.role === 'user' ? 'user' : 'model',
            parts: [{ text: message.content }],
          })),
          generationConfig: {
            // Answers are short; a 2048-token ceiling bounds the worst-case
            // latency and cost without truncating real replies.
            maxOutputTokens: 2048,
            ...(config.thinkingBudget !== null && config.thinkingBudget !== undefined
              ? { thinkingConfig: { thinkingBudget: config.thinkingBudget } }
              : {}),
          },
        }),
        signal: controller.signal,
      })
    } catch (error) {
      if (options.signal?.aborted) throw error
      if (timedOut) {
        throw new AssistantProviderError('timeout', 'The Gemini request timed out.')
      }
      throw new AssistantProviderError('network', 'Could not reach the Gemini API.')
    }

    if (!response.ok) {
      let body = ''
      try {
        body = (await response.text()).slice(0, 2_000)
      } catch {
        body = ''
      }
      throw errorForStatus(
        response.status,
        body,
        parseRetryAfter(response.headers.get('retry-after')),
      )
    }

    let payload: GeminiResponse
    try {
      payload = (await response.json()) as GeminiResponse
    } catch {
      throw new AssistantProviderError('upstream', 'The Gemini API returned invalid JSON.')
    }

    const text = extractText(payload)
    if (!text) {
      const blocked = payload.promptFeedback?.blockReason
      const finish = payload.candidates?.[0]?.finishReason
      if (blocked || finish === 'SAFETY' || finish === 'PROHIBITED_CONTENT') {
        throw new AssistantProviderError('blocked', 'The response was blocked by safety filters.')
      }
      throw new AssistantProviderError('upstream', 'The Gemini API returned an empty response.')
    }

    return { text, model: config.model }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * Verifies the configured key/model against Gemini's ListModels endpoint
 * (cheap, no generation tokens). Used by the admin diagnostics panel so the
 * reported model health comes from Google, not from an assumption.
 */
export async function probeAssistant(options: {
  config: AssistantConfig
  fetchImpl?: typeof fetch
}): Promise<AssistantProbe> {
  const { config } = options
  const checkedAt = Date.now()
  const base: AssistantProbe = {
    configured: Boolean(config.apiKey),
    reachable: false,
    model: config.model,
    modelAvailable: null,
    latencyMs: null,
    error: null,
    checkedAt,
  }
  if (!config.apiKey) {
    return { ...base, error: 'GEMINI_API_KEY is not configured.' }
  }

  const doFetch = options.fetchImpl ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.min(config.timeoutMs, 20_000))
  const started = Date.now()
  try {
    const response = await doFetch(`${config.baseUrl}/v1beta/models?pageSize=200`, {
      headers: { 'x-goog-api-key': config.apiKey, accept: 'application/json' },
      signal: controller.signal,
    })
    const latencyMs = Date.now() - started
    if (!response.ok) {
      return {
        ...base,
        reachable: true,
        latencyMs,
        error:
          response.status === 401 || response.status === 403
            ? 'Gemini rejected the API key.'
            : `Gemini returned ${response.status}.`,
      }
    }
    const payload = (await response.json()) as {
      models?: { name?: string; supportedGenerationMethods?: string[] }[]
    }
    const names = (payload.models ?? []).map((model) => String(model.name ?? '').replace(/^models\//, ''))
    return {
      ...base,
      reachable: true,
      modelAvailable: names.includes(config.model),
      latencyMs,
      error: names.includes(config.model)
        ? null
        : `Model ${config.model} is not available to this key.`,
    }
  } catch {
    return {
      ...base,
      error: controller.signal.aborted ? 'Gemini probe timed out.' : 'Could not reach the Gemini API.',
    }
  } finally {
    clearTimeout(timer)
  }
}
