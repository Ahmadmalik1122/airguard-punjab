import type { AssistantConfig } from './config'
import { unavailableAirQualityContext, type DataContextLoader } from './dataContext'
import {
  AssistantProviderError,
  generateReply,
  type GenerateReplyOptions,
  type GeneratedReply,
} from './gemini'
import { buildSystemInstruction } from './prompt'
import { CHAT_LIMITS, type ChatRequestValue } from './validation'

/**
 * Orchestrates one assistant turn:
 *   1. refuse early when the server has no Gemini key,
 *   2. load the live Open-Meteo/CAMS snapshot (shared cache),
 *   3. inject that snapshot into the system instruction,
 *   4. ask Gemini with the conversation transcript only.
 *
 * If the air-quality provider fails, the turn still runs — with an explicit
 * "data unavailable" context so the assistant says so instead of inventing
 * values.
 */

export interface AssistantAnswer {
  reply: string
  model: string
  dataUpdatedAt: number | null
  dataSource: string
  dataAvailable: boolean
}

export interface AnswerDependencies {
  config: AssistantConfig
  loadContext: DataContextLoader
  generate?: (options: GenerateReplyOptions) => Promise<GeneratedReply>
  signal?: AbortSignal
  log?: (message: string) => void
}

export async function answerChat(
  request: ChatRequestValue,
  deps: AnswerDependencies,
): Promise<AssistantAnswer> {
  if (!deps.config.apiKey) {
    throw new AssistantProviderError(
      'not-configured',
      'GEMINI_API_KEY is not configured on the server.',
    )
  }

  let context
  try {
    context = await deps.loadContext()
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown error'
    deps.log?.(`[assistant] live air-quality data unavailable: ${detail}`)
    context = unavailableAirQualityContext(
      'The live Open-Meteo/CAMS snapshot could not be retrieved for this request.',
    )
  }

  const generate = deps.generate ?? generateReply
  const messages = request.messages.slice(-CHAT_LIMITS.forwardedMessages)
  const systemInstruction = buildSystemInstruction(context, request.page)

  const generated = await generate({
    config: deps.config,
    systemInstruction,
    messages,
    signal: deps.signal,
  })

  const fetchedAt = context.source.fetchedAtIso ? Date.parse(context.source.fetchedAtIso) : Number.NaN

  return {
    reply: generated.text.trim(),
    model: generated.model,
    dataUpdatedAt: Number.isFinite(fetchedAt) ? fetchedAt : null,
    dataSource: `${context.source.provider} — ${context.source.model}`,
    dataAvailable: context.dataAvailable,
  }
}
