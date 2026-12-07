import { describe, expect, it } from 'vitest'
import { CHAT_LIMITS, parseChatRequest } from './validation'

describe('parseChatRequest', () => {
  it('accepts a valid user turn and trims content', () => {
    const result = parseChatRequest({
      messages: [{ role: 'user', content: '  What is the AQI in Lahore?  ' }],
      page: { path: '/cities/lahore', cityId: 'lahore' },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.messages).toEqual([
      { role: 'user', content: 'What is the AQI in Lahore?' },
    ])
    expect(result.value.page).toEqual({ path: '/cities/lahore', cityId: 'lahore' })
  })

  it('rejects a missing or empty message list', () => {
    expect(parseChatRequest({}).ok).toBe(false)
    expect(parseChatRequest({ messages: [] }).ok).toBe(false)
    expect(parseChatRequest(null).ok).toBe(false)
  })

  it('requires the last turn to be from the user', () => {
    const result = parseChatRequest({
      messages: [
        { role: 'user', content: 'Hello' },
        { role: 'assistant', content: 'Hi' },
      ],
    })
    expect(result).toMatchObject({ ok: false, code: 'last-message-not-user' })
  })

  it('rejects unknown roles and non-text content', () => {
    expect(parseChatRequest({ messages: [{ role: 'system', content: 'x' }] })).toMatchObject({
      ok: false,
      code: 'invalid-role',
    })
    expect(parseChatRequest({ messages: [{ role: 'user', content: 5 }] })).toMatchObject({
      ok: false,
      code: 'invalid-messages',
    })
  })

  it('enforces message and conversation size limits', () => {
    const tooLong = 'x'.repeat(CHAT_LIMITS.maxUserChars + 1)
    expect(parseChatRequest({ messages: [{ role: 'user', content: tooLong }] })).toMatchObject({
      ok: false,
      code: 'message-too-long',
    })

    const many = Array.from({ length: CHAT_LIMITS.maxMessages + 1 }, () => ({
      role: 'user',
      content: 'hello',
    }))
    expect(parseChatRequest({ messages: many })).toMatchObject({
      ok: false,
      code: 'too-many-messages',
    })
  })

  it('rejects an invalid page context', () => {
    expect(
      parseChatRequest({ messages: [{ role: 'user', content: 'hi' }], page: { path: 'nope' } }),
    ).toMatchObject({ ok: false, code: 'invalid-page' })

    expect(
      parseChatRequest({
        messages: [{ role: 'user', content: 'hi' }],
        page: { cityId: 'Not A City!' },
      }),
    ).toMatchObject({ ok: false, code: 'invalid-page' })
  })
})
