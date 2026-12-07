/**
 * Server-side configuration for the AirGuard AI assistant.
 *
 * The Gemini key is read from the process environment only. It is never sent to
 * the browser, baked into the bundle, or logged. `GEMINI_MODEL` keeps the
 * provider/model swappable without touching application code.
 */

export interface AssistantConfig {
  /** Server-only secret. `null` means the assistant is not configured. */
  apiKey: string | null
  /** Gemini model id, e.g. `gemini-2.5-flash` (free-tier Flash model). */
  model: string
  /** Gemini REST base URL. Overridable for tests or a compatible proxy. */
  baseUrl: string
  /** Hard timeout for one Gemini call. */
  timeoutMs: number
  /** Requests allowed per client IP per minute. */
  rateLimitPerMinute: number
  /** How long the server caches one Open-Meteo/CAMS snapshot. */
  dataCacheMs: number
  /**
   * Optional Gemini thinking budget. `null` leaves the provider default;
   * `0` disables thinking for faster, cheaper answers on Flash models.
   */
  thinkingBudget?: number | null
}

// The newer 3.5 Flash model is available to the project key, but its observed
// response latency can exceed the server's 45-second request budget even for a
// three-word answer. 2.5 Flash is stable on the free tier and responds in about
// one second for the same probe, so it is the safe production default.
const DEFAULT_MODEL = 'gemini-2.5-flash'
const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com'

function intFromEnv(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(value ?? '', 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function optionalInt(value: string | undefined, min: number, max: number): number | null {
  const raw = value?.trim()
  if (!raw) return null
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed)) return null
  return Math.min(max, Math.max(min, parsed))
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): AssistantConfig {
  const key = env.GEMINI_API_KEY?.trim()
  return {
    apiKey: key ? key : null,
    model: env.GEMINI_MODEL?.trim() || DEFAULT_MODEL,
    baseUrl: (env.GEMINI_API_BASE?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, ''),
    timeoutMs: intFromEnv(env.GEMINI_TIMEOUT_MS, 45_000, 3_000, 90_000),
    rateLimitPerMinute: intFromEnv(env.ASSISTANT_RATE_LIMIT, 15, 1, 240),
    dataCacheMs: intFromEnv(env.ASSISTANT_DATA_CACHE_MS, 5 * 60_000, 60_000, 30 * 60_000),
    thinkingBudget: optionalInt(env.GEMINI_THINKING_BUDGET, 0, 24_576),
  }
}
