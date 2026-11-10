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
      <div className="flex items-center gap-2 rounded-2xl rounded-bl-md border border-border/70 bg-surface2 px-3.5 py-2.5">
        <span className="flex items-center gap-1" aria-hidden="true">
          <span className="ag-typing-dot size-1.5 rounded-full bg-brand" />
          <span className="ag-typing-dot size-1.5 rounded-full bg-brand [animation-delay:150ms]" />
          <span className="ag-typing-dot size-1.5 rounded-full bg-brand [animation-delay:300ms]" />
        </span>
        <span className="text-[11.5px] text-muted">Checking live CAMS data…</span>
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
        className="fixed bottom-5 right-4 z-[1010] flex size-16 items-center justify-center rounded-full text-white shadow-[0_18px_40px_-14px_rgba(16,43,80,0.75)] transition-transform duration-200 hover:scale-105 active:scale-95 sm:bottom-6 sm:right-6"
        style={{ background: 'linear-gradient(135deg, #102B50 0%, #1765E8 100%)' }}
      >
        <span
          className={cn(
            'ag-assistant-pulse pointer-events-none absolute inset-0 rounded-full',
            open && 'hidden',
          )}
          aria-hidden="true"
        />
        <RobotMascot size={40} glow={false} className="drop-shadow-[0_2px_6px_rgba(8,20,38,0.35)]" />
        <span
          className="absolute right-1 top-1 size-3.5 rounded-full border-2 border-white bg-accent"
          aria-hidden="true"
        />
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
          'fixed bottom-24 right-3 z-[1000] flex h-[min(38rem,calc(100dvh-7.5rem))] w-[min(25rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-3xl border border-border bg-surface shadow-[0_30px_80px_-26px_rgba(16,43,80,0.65)] transition-all duration-200 ease-out sm:right-6',
          open
            ? 'translate-y-0 scale-100 opacity-100'
            : 'pointer-events-none translate-y-3 scale-[0.98] opacity-0',
        )}
      >
        {/* Header */}
        <div
          className="relative flex items-center gap-3 px-4 py-3.5 text-white"
          style={{ background: 'linear-gradient(120deg, #102B50 0%, #124a9b 48%, #1765E8 100%)' }}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-40"
            style={{
              background:
                'radial-gradient(240px 120px at 100% 0%, rgba(39,183,101,0.35), transparent 65%)',
            }}
          />
          <span className="relative flex size-11 shrink-0 items-center justify-center rounded-2xl bg-white/95 shadow-[0_8px_20px_-8px_rgba(8,20,38,0.6)] ring-1 ring-white/60">
            <RobotMascot size={34} glow={false} />
            <span
              className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-[#124a9b] bg-accent"
              aria-hidden="true"
            />
          </span>
          <div className="relative min-w-0 flex-1">
            <p className="font-display text-[15px] font-bold leading-tight tracking-tight">AirGuard AI</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-blue-100">
              <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
              Online · live CAMS data
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowSuggestions((value) => !value)}
            aria-label={showSuggestions ? 'Hide quick questions' : 'Show quick questions'}
            aria-pressed={showSuggestions}
            title="Quick questions"
            className="relative rounded-lg p-1.5 text-white/85 transition-colors hover:bg-white/15 hover:text-white"
          >
            <CircleHelp className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={clearChat}
            aria-label="Clear conversation"
            title="Clear conversation"
            className="relative rounded-lg p-1.5 text-white/85 transition-colors hover:bg-white/15 hover:text-white"
          >
            <Trash2 className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={closePanel}
            aria-label="Close AirGuard AI"
            title="Close"
            className="relative rounded-lg p-1.5 text-white/85 transition-colors hover:bg-white/15 hover:text-white"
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
            <div className="max-w-[85%] rounded-2xl rounded-bl-md border border-border/70 bg-surface2 px-3.5 py-2.5">
              <RichText text={WELCOME} />
            </div>
          </div>

          {messages.map((message) =>
            message.role === 'user' ? (
              <div key={message.id} className="flex justify-end">
                <div
                  className="max-w-[85%] rounded-2xl rounded-br-md px-3.5 py-2.5 text-[13px] leading-relaxed text-white shadow-[0_8px_18px_-12px_rgba(23,101,232,0.9)]"
                  style={{ background: 'linear-gradient(135deg, #1765E8 0%, #0E4FC4 100%)' }}
                >
                  {message.content}
                </div>
              </div>
            ) : (
              <div key={message.id} className="flex items-start gap-2">
                <AssistantAvatar className="mt-0.5" />
                <div className="max-w-[85%] rounded-2xl rounded-bl-md border border-border/70 bg-surface2 px-3.5 py-2.5">
                  <RichText text={message.content} />
                </div>
              </div>
            ),
          )}

          {pending && <TypingBubble />}

          {error && (
            <div
              role="alert"
              className="ml-9 rounded-xl border border-[color-mix(in_srgb,var(--ag-moderate)_35%,transparent)] bg-[color-mix(in_srgb,var(--ag-moderate)_8%,transparent)] px-3 py-2.5"
            >
              <p className="text-[12.5px] leading-relaxed text-ink">{error}</p>
              {lastPrompt ? (
                <button
                  type="button"
                  onClick={retry}
                  disabled={pending}
                  className="mt-1.5 inline-flex items-center gap-1.5 text-[12px] font-semibold text-brand hover:underline disabled:opacity-50"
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
            <p className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-faint">
              <Sparkles className="size-3 text-brand" aria-hidden="true" />
              Quick questions
            </p>
            <div className="grid grid-cols-1 gap-1.5">
              {QUICK_QUESTIONS.map((question) => (
                <button
                  key={question}
                  type="button"
                  onClick={() => submit(question)}
                  disabled={pending}
                  className="rounded-xl border border-border bg-surface px-2.5 py-1.5 text-left text-[12px] leading-snug text-muted transition-colors hover:border-[color-mix(in_srgb,var(--ag-brand)_35%,transparent)] hover:bg-brand-soft/60 hover:text-ink disabled:opacity-60"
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
              className="rounded-full border border-[color-mix(in_srgb,var(--ag-brand)_30%,transparent)] bg-brand-soft/50 px-2.5 py-1 text-[11.5px] font-semibold text-brand transition-colors hover:border-brand hover:bg-brand-soft disabled:opacity-60"
            >
              {action.label}
            </button>
          ))}
        </div>

        {/* Composer */}
        <div className="shrink-0 border-t border-border bg-surface px-3 pb-2.5 pt-2.5">
          <div className="flex items-end gap-2 rounded-2xl border border-border bg-bg/50 px-2.5 py-2 transition-colors focus-within:border-brand focus-within:bg-surface focus-within:shadow-[0_0_0_3px_var(--ag-brand-soft)]">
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
              className="max-h-24 min-h-[22px] flex-1 resize-none bg-transparent text-[13px] leading-relaxed text-ink outline-none placeholder:text-faint"
            />
            <button
              type="button"
              onClick={() => submit()}
              disabled={!input.trim() || pending}
              aria-label="Send message"
              className="flex size-9 shrink-0 items-center justify-center rounded-xl text-white shadow-[0_8px_18px_-10px_rgba(23,101,232,0.95)] transition-all duration-200 hover:brightness-110 disabled:opacity-40"
              style={{ background: 'linear-gradient(135deg, #1765E8 0%, #0E4FC4 100%)' }}
            >
              <SendHorizontal className="size-4" aria-hidden="true" />
            </button>
          </div>
          <p className="mt-1.5 text-center text-[10px] leading-relaxed text-faint">
            Enter to send · Shift+Enter for a new line · CAMS model data, not station measurements
          </p>
        </div>
      </div>
    </>
  )
}
