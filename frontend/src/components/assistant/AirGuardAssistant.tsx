import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useLocation } from 'react-router-dom'
import {
  CircleHelp,
  RotateCcw,
  SendHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import {
  askAssistant,
  AssistantApiError,
  type AssistantTurn,
} from '@/services/assistant'
import { QUICK_ACTIONS, QUICK_QUESTIONS } from '@/components/assistant/quickQuestions'
import { RichText } from '@/components/assistant/richText'
import { RobotMascot } from '@/components/assistant/RobotMascot'
import { cn } from '@/lib/utils'

const WELCOME =
  "Hello! I'm AirGuard AI. I can help you understand air quality, AQI forecasts, pollution levels and air quality conditions across Punjab."

const STORAGE_KEY = 'ag-assistant-conversation-v1'
const MAX_STORED_MESSAGES = 40

interface ChatEntry extends AssistantTurn {
  id: string
  at: number
}

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function loadStoredMessages(): ChatEntry[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const valid = parsed.filter((entry): entry is ChatEntry => {
      if (typeof entry !== 'object' || entry === null) return false
      const item = entry as Record<string, unknown>
      return (
        (item.role === 'user' || item.role === 'assistant') &&
        typeof item.content === 'string' &&
        item.content.trim().length > 0 &&
        typeof item.id === 'string' &&
        typeof item.at === 'number'
      )
    })
    return valid.slice(-MAX_STORED_MESSAGES)
  } catch {
    return []
  }
}

function AssistantAvatar({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface2 ring-1 ring-border',
        className,
      )}
      aria-hidden="true"
    >
      <RobotMascot size={24} glow={false} />
    </span>
  )
}

function TypingBubble() {
  return (
    <div className="flex items-start gap-2" role="status" aria-label="AirGuard AI is checking live data">
      <AssistantAvatar className="mt-0.5" />
      <div className="flex items-center gap-2 rounded-lg rounded-bl-sm border border-border bg-surface2 px-3.5 py-2.5">
        <span className="flex items-center gap-1" aria-hidden="true">
          <span className="ag-typing-dot size-1.5 rounded-full bg-brand" />
          <span className="ag-typing-dot size-1.5 rounded-full bg-brand [animation-delay:150ms]" />
          <span className="ag-typing-dot size-1.5 rounded-full bg-brand [animation-delay:300ms]" />
        </span>
        <span className="text-xs text-muted">Checking CAMS model data…</span>
      </div>
    </div>
  )
}

/**
 * Floating AirGuard AI assistant.
 *
 * Mounted once in the app shell, so the conversation survives page navigation
 * and closing the popup. It posts only the transcript and the current page to
 * `/api/assistant/chat`; the server adds live CAMS data and calls Gemini.
 */
export function AirGuardAssistant() {
  const { pathname } = useLocation()
  const cityId = pathname.startsWith('/cities/')
    ? pathname.slice('/cities/'.length).split('/')[0]
    : undefined

  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<ChatEntry[]>(loadStoredMessages)
  const [input, setInput] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastPrompt, setLastPrompt] = useState<string | null>(null)
  const [showSuggestions, setShowSuggestions] = useState(messages.length === 0)

  const listRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const launcherRef = useRef<HTMLButtonElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const generationRef = useRef(0)

  // Keep the transcript only for this browser session; nothing is sent anywhere else.
  useEffect(() => {
    try {
      window.sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(messages.slice(-MAX_STORED_MESSAGES)),
      )
    } catch {
      // Storage can be unavailable (private mode, quota) — the chat still works in memory.
    }
  }, [messages])

  useEffect(() => () => abortRef.current?.abort(), [])

  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => {
      const list = listRef.current
      if (list) list.scrollTop = list.scrollHeight
    })
    return () => cancelAnimationFrame(frame)
  }, [messages, pending, error, open, showSuggestions])

  const runRequest = useCallback(
    async (history: ChatEntry[]) => {
      const controller = new AbortController()
      abortRef.current = controller
      generationRef.current += 1
      const token = generationRef.current
      setPending(true)
      setError(null)

      try {
        const result = await askAssistant(
          history.map(({ role, content }) => ({ role, content })),
          { path: pathname, cityId },
          controller.signal,
        )
        if (generationRef.current !== token) return
        setMessages((previous) => [
          ...previous,
          { id: newId(), role: 'assistant', content: result.reply, at: Date.now() },
        ])
      } catch (caught) {
        if (controller.signal.aborted || generationRef.current !== token) return
        setError(
          caught instanceof AssistantApiError
            ? caught.message
            : 'Something went wrong while contacting AirGuard AI. Please try again.',
        )
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null
          if (generationRef.current === token) setPending(false)
        }
      }
    },
    [cityId, pathname],
  )

  const submit = useCallback(
    (raw?: string) => {
      const content = (raw ?? input).trim()
      if (!content || pending) return
      const entry: ChatEntry = { id: newId(), role: 'user', content, at: Date.now() }
      const history = [...messages, entry]
      setMessages(history)
      setInput('')
      setShowSuggestions(false)
      setLastPrompt(content)
      if (inputRef.current) inputRef.current.style.height = 'auto'
      void runRequest(history)
    },
    [input, messages, pending, runRequest],
  )

  const retry = useCallback(() => {
    if (pending) return
    const last = messages[messages.length - 1]
    if (last && last.role === 'user') {
      void runRequest(messages)
      return
    }
    if (lastPrompt) submit(lastPrompt)
  }, [lastPrompt, messages, pending, runRequest, submit])

  const clearChat = useCallback(() => {
    generationRef.current += 1
    abortRef.current?.abort()
    abortRef.current = null
    setPending(false)
    setMessages([])
    setError(null)
    setLastPrompt(null)
    setShowSuggestions(true)
    try {
      window.sessionStorage.removeItem(STORAGE_KEY)
    } catch {
      // Ignore storage failures.
    }
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [])

  const openPanel = useCallback(() => {
    setOpen(true)
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [])

  const closePanel = useCallback(() => {
    setOpen(false)
    launcherRef.current?.focus()
  }, [])

  const onPanelKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      closePanel()
    }
  }

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      submit()
    }
  }

  return (
    <>
      <button
        ref={launcherRef}
        type="button"
        onClick={() => (open ? closePanel() : openPanel())}
        aria-label={open ? 'Close AirGuard AI assistant' : 'Open AirGuard AI assistant'}
        aria-expanded={open}
        aria-controls="ag-assistant-panel"
        title="Ask AirGuard AI"
        className="fixed bottom-5 right-4 z-[1010] flex size-12 items-center justify-center rounded-lg border border-border bg-surface text-brand shadow-card transition-colors hover:border-border-strong hover:bg-surface2 active:scale-95 sm:bottom-6 sm:right-6"
      >
        <RobotMascot size={30} />
      </button>

      <div
        id="ag-assistant-panel"
        role="dialog"
        aria-label="AirGuard AI air-quality assistant"
        aria-modal="false"
        aria-hidden={!open}
        inert={!open}
        onKeyDown={onPanelKeyDown}
        className={cn(
          'fixed bottom-20 right-3 z-[1000] flex h-[min(38rem,calc(100dvh-7.5rem))] w-[min(25rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-pop transition duration-200 ease-out sm:right-6',
          open
            ? 'translate-y-0 scale-100 opacity-100'
            : 'pointer-events-none translate-y-2 scale-[0.99] opacity-0',
        )}
      >
        {/* Header */}
        <div className="flex items-center gap-3 border-b border-border bg-surface px-4 py-3">
          <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-brand-soft">
            <RobotMascot size={26} glow={false} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold leading-tight">AirGuard assistant</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-faint">
              <span className="size-1.5 rounded-full bg-brand" aria-hidden="true" />
              CAMS model data · answers are guidance, not official advice
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowSuggestions((value) => !value)}
            aria-label={showSuggestions ? 'Hide quick questions' : 'Show quick questions'}
            aria-pressed={showSuggestions}
            title="Quick questions"
            className="rounded-md p-1.5 text-muted transition-colors hover:bg-surface2 hover:text-ink"
          >
            <CircleHelp className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={clearChat}
            aria-label="Clear conversation"
            title="Clear conversation"
            className="rounded-md p-1.5 text-muted transition-colors hover:bg-surface2 hover:text-ink"
          >
            <Trash2 className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={closePanel}
            aria-label="Close AirGuard AI"
            title="Close"
            className="rounded-md p-1.5 text-muted transition-colors hover:bg-surface2 hover:text-ink"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        {/* Conversation */}
        <div
          ref={listRef}
          role="log"
          aria-label="Conversation with AirGuard AI"
          className="ag-scroll-slim flex-1 space-y-3 overflow-y-auto overscroll-contain bg-surface px-3.5 py-4"
        >
          <div className="flex items-start gap-2">
            <AssistantAvatar className="mt-0.5" />
            <div className="max-w-[85%] rounded-lg rounded-bl-sm border border-border bg-surface2 px-3.5 py-2.5 text-sm leading-relaxed">
              <RichText text={WELCOME} />
            </div>
          </div>

          {messages.map((message) =>
            message.role === 'user' ? (
              <div key={message.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-lg rounded-br-sm border border-brand/20 bg-brand-soft px-3.5 py-2.5 text-sm leading-relaxed text-ink">
                  {message.content}
                </div>
              </div>
            ) : (
              <div key={message.id} className="flex items-start gap-2">
                <AssistantAvatar className="mt-0.5" />
                <div className="max-w-[85%] rounded-lg rounded-bl-sm border border-border bg-surface2 px-3.5 py-2.5 text-sm leading-relaxed">
                  <RichText text={message.content} />
                </div>
              </div>
            ),
          )}

          {pending && <TypingBubble />}

          {error && (
            <div
              role="alert"
              className="ml-9 rounded-md border border-moderate/30 bg-moderate/5 px-3 py-2.5"
            >
              <p className="text-sm leading-relaxed text-ink">{error}</p>
              {lastPrompt ? (
                <button
                  type="button"
                  onClick={retry}
                  disabled={pending}
                  className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium text-brand hover:text-brand-strong disabled:opacity-50"
                >
                  <RotateCcw className="size-3" aria-hidden="true" />
                  Try again
                </button>
              ) : null}
            </div>
          )}
        </div>

        {/* Quick questions */}
        {showSuggestions && (
          <div className="ag-scroll-slim max-h-44 shrink-0 overflow-y-auto border-t border-border bg-surface px-3.5 py-2.5">
            <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-faint">
              <Sparkles className="size-3 text-brand" aria-hidden="true" />
              Suggested questions
            </p>
            <div className="grid grid-cols-1 gap-1.5">
              {QUICK_QUESTIONS.map((question) => (
                <button
                  key={question}
                  type="button"
                  onClick={() => submit(question)}
                  disabled={pending}
                  className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-left text-xs leading-snug text-muted transition-colors hover:border-border-strong hover:bg-surface2 hover:text-ink disabled:opacity-60"
                >
                  {question}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Quick actions */}
        <div className="flex shrink-0 flex-wrap gap-1.5 border-t border-border bg-surface px-3.5 py-2">
          {QUICK_ACTIONS.map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={() => submit(action.prompt)}
              disabled={pending}
              className="rounded-sm border border-border bg-surface px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:border-border-strong hover:bg-surface2 hover:text-ink disabled:opacity-60"
            >
              {action.label}
            </button>
          ))}
        </div>

        {/* Composer */}
        <div className="shrink-0 border-t border-border bg-surface px-3 pb-2.5 pt-2.5">
          <div className="flex items-end gap-2 rounded-md border border-border bg-bg/50 px-2.5 py-2 transition-colors focus-within:border-brand focus-within:bg-surface focus-within:ring-2 focus-within:ring-brand-soft">
            <textarea
              ref={inputRef}
              value={input}
              rows={1}
              maxLength={2000}
              onChange={(event) => {
                setInput(event.target.value)
                const el = event.currentTarget
                el.style.height = 'auto'
                el.style.height = `${Math.min(el.scrollHeight, 96)}px`
              }}
              onKeyDown={onComposerKeyDown}
              placeholder="Ask about air quality in Punjab…"
              aria-label="Message AirGuard AI"
              className="max-h-24 min-h-[22px] flex-1 resize-none bg-transparent text-sm leading-relaxed text-ink outline-none placeholder:text-faint"
            />
            <button
              type="button"
              onClick={() => submit()}
              disabled={!input.trim() || pending}
              aria-label="Send message"
              className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-brand text-white transition-colors hover:bg-brand-strong disabled:opacity-40"
            >
              <SendHorizontal className="size-4" aria-hidden="true" />
            </button>
          </div>
          <p className="mt-1.5 text-center text-xs leading-relaxed text-faint">
            Enter to send · Shift+Enter for a new line · CAMS model data, not station measurements
          </p>
        </div>
      </div>
    </>
  )
}
