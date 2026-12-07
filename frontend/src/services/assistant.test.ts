import { afterEach, describe, expect, it, vi } from 'vitest'
import { askAssistant, AssistantApiError } from './assistant'

const PAGE = { path: '/cities/lahore', cityId: 'lahore' }

function stubFetch(handler: (init?: RequestInit) => Response | Promise<Response>) {
  const mock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => handler(init))
  vi.stubGlobal('fetch', mock)
  return mock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('askAssistant', () => {
  it('posts the transcript and parses the reply', async () => {
    const mock = stubFetch(
      () =>
        new Response(
          JSON.stringify({
            reply: 'AQI is **168**.',
            model: 'gemini-3.8-flash',
            dataUpdatedAt: 1_760_000_000_000,
            dataSource: 'Open-Meteo Air Quality API — CAMS',
            dataAvailable: true,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    )

    const result = await askAssistant(
      [{ role: 'user', content: 'AQI in Lahore?' }],
      PAGE,
    )

    expect(result.reply).toContain('168')
    expect(result.dataAvailable).toBe(true)

    const [url, init] = mock.mock.calls[0]
    expect(url).toBe('/api/assistant/chat')
    const body = JSON.parse(String(init?.body)) as { messages: unknown[]; page: unknown }
    expect(body.messages).toEqual([{ role: 'user', content: 'AQI in Lahore?' }])
    expect(body.page).toEqual(PAGE)
  })

  it('surfaces backend error messages and marks them retryable', async () => {
    stubFetch(
      () =>
        new Response(
          JSON.stringify({
            error: { code: 'assistant-quota', message: 'AirGuard AI has reached its limit.' },
          }),
          { status: 429, headers: { 'content-type': 'application/json' } },
        ),
    )

    await expect(
      askAssistant([{ role: 'user', content: 'hi' }], PAGE),
    ).rejects.toMatchObject({
      message: 'AirGuard AI has reached its limit.',
      code: 'assistant-quota',
      retryable: true,
    })
  })

  it('reports network failures clearly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )

    await expect(
      askAssistant([{ role: 'user', content: 'hi' }], PAGE),
    ).rejects.toBeInstanceOf(AssistantApiError)
  })

  it('rejects an empty answer', async () => {
    stubFetch(
      () =>
        new Response(JSON.stringify({ reply: '   ' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    )

    await expect(
      askAssistant([{ role: 'user', content: 'hi' }], PAGE),
    ).rejects.toMatchObject({ code: 'empty-reply' })
  })
})
