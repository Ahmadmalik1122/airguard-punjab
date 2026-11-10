/**
 * Request validation for POST /api/assistant/chat.
 *
 * Everything the model sees passes through here: only user/assistant turns,
 * bounded message count and length, and a bounded page hint. Nothing from the
 * request is trusted as instructions beyond the conversation text itself.
 */

export type ChatRole = 'user' | 'assistant'

export interface ChatTurn {
  role: ChatRole
  content: string
}

export interface ChatPageContext {
  path?: string
  cityId?: string
}

export interface ChatRequestValue {
  messages: ChatTurn[]
  page: ChatPageContext
}

export type ValidationResult =
  | { ok: true; value: ChatRequestValue }
  | { ok: false; code: string; message: string }

export const CHAT_LIMITS = {
  /** Hard cap on turns accepted in one request. */
  maxMessages: 20,
  /** Turns actually forwarded to Gemini (oldest are dropped). */
  forwardedMessages: 12,
  maxUserChars: 2_000,
  maxAssistantChars: 4_000,
  maxTotalChars: 16_000,
  maxPathChars: 160,
} as const

const CITY_ID = /^[a-z0-9-]{1,40}$/

function invalid(code: string, message: string): ValidationResult {
  return { ok: false, code, message }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseChatRequest(body: unknown): ValidationResult {
  if (!isRecord(body)) {
    return invalid('invalid-body', 'Send a JSON body with a "messages" array.')
  }

  const rawMessages = body.messages
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    return invalid('invalid-messages', 'At least one chat message is required.')
  }
  if (rawMessages.length > CHAT_LIMITS.maxMessages) {
    return invalid(
      'too-many-messages',
      `Conversations are limited to ${CHAT_LIMITS.maxMessages} messages per request.`,
    )
  }

  const messages: ChatTurn[] = []
  let totalChars = 0

  for (const entry of rawMessages) {
    if (!isRecord(entry)) {
      return invalid('invalid-messages', 'Each message must have a role and content.')
    }
    const role = entry.role
    if (role !== 'user' && role !== 'assistant') {
      return invalid('invalid-role', 'Message roles must be "user" or "assistant".')
    }
    if (typeof entry.content !== 'string') {
      return invalid('invalid-messages', 'Message content must be text.')
    }

    const content = entry.content.trim()
    if (content.length === 0) {
      return invalid('empty-message', 'Messages cannot be empty.')
    }
    const maxChars = role === 'user' ? CHAT_LIMITS.maxUserChars : CHAT_LIMITS.maxAssistantChars
    if (content.length > maxChars) {
      return invalid('message-too-long', `Messages are limited to ${maxChars} characters.`)
    }

    totalChars += content.length
    if (totalChars > CHAT_LIMITS.maxTotalChars) {
      return invalid('conversation-too-long', 'This conversation is too long. Clear the chat to start again.')
    }

    messages.push({ role, content })
  }

  const last = messages[messages.length - 1]
  if (last.role !== 'user') {
    return invalid('last-message-not-user', 'The last message must be from the user.')
  }

  const page: ChatPageContext = {}
  if (body.page !== undefined) {
    if (!isRecord(body.page)) {
      return invalid('invalid-page', 'The page context must be an object.')
    }
    if (body.page.path !== undefined) {
      if (typeof body.page.path !== 'string' || body.page.path.length > CHAT_LIMITS.maxPathChars) {
        return invalid('invalid-page', 'The page path is not valid.')
      }
      if (!body.page.path.startsWith('/')) {
        return invalid('invalid-page', 'The page path must start with "/".')
      }
      page.path = body.page.path
    }
    if (body.page.cityId !== undefined) {
      if (typeof body.page.cityId !== 'string' || !CITY_ID.test(body.page.cityId)) {
        return invalid('invalid-page', 'The page city id is not valid.')
      }
      page.cityId = body.page.cityId
    }
  }

  return { ok: true, value: { messages, page } }
}
