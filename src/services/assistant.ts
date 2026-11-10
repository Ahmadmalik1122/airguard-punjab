/**
 * Client for the AirGuard AI backend.
 *
 * The browser only ever talks to `/api/assistant/chat`; the Gemini key and the
 * live-data snapshot stay on the server. No key, token or prompt is stored in
 * the bundle or in browser storage.
 */

export interface AssistantTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface AssistantPageContext {
  path: string
  cityId?: string
}

export interface AssistantReply {
  reply: string
  model: string
  dataUpdatedAt: number | null
  dataSource: string
  dataAvailable: boolean
}

export class AssistantApiError extends Error {
  readonly code: string
  readonly status: number
  readonly retryable: boolean

  constructor(message: string, options: { code: string; status: number; retryable: boolean }) {
    super(message)
    this.name = 'AssistantApiError'
    this.code = options.code
    this.status = options.status
    this.retryable = options.retryable
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function askAssistant(
  messages: AssistantTurn[],
  page: AssistantPageContext,
  signal?: AbortSignal,
): Promise<AssistantReply> {
  let response: Response
  try {
    response = await fetch('/api/assistant/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ messages, page }),
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new AssistantApiError(
      "Couldn't reach the AirGuard AI service. Make sure the backend is running, then try again.",
      { code: 'network', status: 0, retryable: true },
    )
  }

  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }

  if (!response.ok) {
    const errorBody = isRecord(payload) && isRecord(payload.error) ? payload.error : null
    const message =
      errorBody && typeof errorBody.message === 'string'
        ? errorBody.message
        : `AirGuard AI returned an error (HTTP ${response.status}). Please try again.`
    const code = errorBody && typeof errorBody.code === 'string' ? errorBody.code : 'unknown'
    throw new AssistantApiError(message, {
      code,
      status: response.status,
      retryable: response.status === 429 || response.status >= 500,
    })
  }

  if (!isRecord(payload) || typeof payload.reply !== 'string' || payload.reply.trim() === '') {
    throw new AssistantApiError('AirGuard AI returned an empty answer. Please try again.', {
      code: 'empty-reply',
      status: response.status,
      retryable: true,
    })
  }

  return {
    reply: payload.reply,
    model: typeof payload.model === 'string' ? payload.model : '',
    dataUpdatedAt: typeof payload.dataUpdatedAt === 'number' ? payload.dataUpdatedAt : null,
    dataSource: typeof payload.dataSource === 'string' ? payload.dataSource : '',
    dataAvailable: payload.dataAvailable === true,
  }
}
