# AirGuard Punjab

**Air Quality Intelligence & Smog Forecasting for Punjab, Pakistan**

AirGuard Punjab is a polished, production-oriented air-quality prediction and alert platform focused
on winter smog across Punjab. It covers the complete product experience —
dashboard, forecast explorer, division explorer, alerts, and methodology — on top of **live
air-quality model data** for the **ten administrative divisions of Punjab**, plus **AirGuard AI**, a
Gemini-backed assistant that answers from that same live data.

> **What the data is.** Air-quality values are retrieved live from the [Open-Meteo Air Quality
> API](https://open-meteo.com/en/docs/air-quality-api), which serves **CAMS** (Copernicus Atmosphere
> Monitoring Service) gridded model output. It is a model forecast/analysis for a grid cell tens of
> kilometres wide — **not** a measurement from a physical ground monitoring station. Every screen
> labels the values as CAMS model data. There is **no mock fallback**: if the API is unreachable, the
> app shows an error with a retry control.

> **AirGuard AI.** The floating assistant in the bottom-right corner answers questions about the ten
> divisions, current AQI, pollutants, 24-hour trends and forecasts. It is grounded in a server-built
> snapshot of the live CAMS data and calls Gemini from a small Express backend, so the API key never
> reaches the browser.

---

## Stack

- **React 19 + Vite 7 + TypeScript** (strict)
- **Tailwind CSS v4** with a token-based design system (semantic colors, light/dark themes)
- **Express 5** backend (TypeScript, run with `tsx`) for the AirGuard AI endpoint
- **SQLite (`node:sqlite`) + Brevo** for persistent opt-in email alerts and delivery diagnostics
- **Google Gemini Developer API** (`gemini-2.5-flash` by default, configurable)
- **Recharts** for data visualization
- **Leaflet** with standard OpenStreetMap tiles for the interactive Punjab map
- **Lucide React** iconography
- **React Router 7**
- **Vitest** for unit tests of AQI math, the Open-Meteo parser, the assistant backend and the chat UI

## Run it

```bash
npm install
cp .env.example .env    # then add GEMINI_API_KEY (PowerShell: Copy-Item .env.example .env)
npm run dev             # Vite on http://localhost:5173 + API on http://localhost:8787
```

`npm run dev` starts both processes with `concurrently`; Vite proxies `/api` to the backend, so the
browser always talks to the same origin.

```bash
npm run dev:web   # frontend only (assistant calls will fail without the API)
npm run dev:api   # backend only
npm run build     # type-check + production build (dist/)
npm start         # serve dist/ and the API from one Node process (build first)
npm run preview   # Vite preview of dist/ (API must be running separately)
npm test          # vitest (181 tests across 24 files)
```

### Documentation map

| Document | Contents |
| --- | --- |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System shape, modules, data flows, trust boundaries |
| [`docs/API.md`](docs/API.md) | Assistant, health, public alert and admin endpoints |
| [`docs/DATABASE.md`](docs/DATABASE.md) | SQLite schema, relationships, retention, backups |
| [`docs/EMAIL-CONFIGURATION.md`](docs/EMAIL-CONFIGURATION.md) | Brevo/Gmail setup, pause controls, delivery states, troubleshooting |
| [`docs/TESTING.md`](docs/TESTING.md) | Test commands, suite layout, mocked email verification |
| [`docs/ALERTS.md`](docs/ALERTS.md) | Deep alert-system design and security notes |
| [`docs/PRODUCTION-DEPLOYMENT.md`](docs/PRODUCTION-DEPLOYMENT.md) | Railway/SQLite/OAuth/webhook launch runbook |
| [`FINAL_PROJECT_AUDIT_REPORT.md`](FINAL_PROJECT_AUDIT_REPORT.md) | Final audit, cleanup, test evidence and handover |

### Email alerts quick start

Email alerts are optional. To run them locally without sending anything:

```ini
EMAIL_PROVIDER=brevo
EMAIL_API_KEY=<your Brevo key>
EMAIL_FROM_ADDRESS=<verified sender>
APP_BASE_URL=http://localhost:5173
EMAIL_VERIFICATION_TOKEN_SECRET=<32-byte hex>
EMAIL_UNSUBSCRIBE_TOKEN_SECRET=<32-byte hex>
ADMIN_TOKEN=<long random token>
ALERT_EMAIL_SEND_PAUSED=1   # keep paused until delivery is approved
```

`ALERT_EMAIL_SEND_PAUSED=1` lets the monitor and queue run while sending nothing.
See [`docs/EMAIL-CONFIGURATION.md`](docs/EMAIL-CONFIGURATION.md) before enabling
delivery, registering the Brevo webhook or connecting Gmail verification.

Production is not yet claimed. The prepared Railway/SQLite/OAuth/webhook plan
and launch gates are documented in [`docs/PRODUCTION-DEPLOYMENT.md`](docs/PRODUCTION-DEPLOYMENT.md);
the alert-system design is in [`docs/ALERTS.md`](docs/ALERTS.md).

### Environment variables and API keys

Copy [`.env.example`](.env.example) to `.env`. `.env` is git-ignored; never commit real values.

| Variable | Required | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | **Yes, for the assistant** | Server-only Gemini Developer API key from [Google AI Studio](https://aistudio.google.com/app/apikey). Without it the widget stays visible but reports that the assistant is not configured. |
| `GEMINI_MODEL` | No | Gemini model id. Default `gemini-2.5-flash` (free-tier Flash model). Any text model that supports `generateContent` works, but should be latency-tested before production use. |
| `GEMINI_THINKING_BUDGET` | No | Optional Gemini thinking budget. `0` disables thinking for faster answers; omit to use the model default. |
| `GEMINI_API_BASE` | No | Gemini REST base URL (default `https://generativelanguage.googleapis.com`). Useful for a proxy or tests. |
| `GEMINI_TIMEOUT_MS` | No | Per-request Gemini timeout, default `45000` (3–90 s). |
| `ASSISTANT_RATE_LIMIT` | No | Chat requests per IP per minute, default `15` (1–240). |
| `ASSISTANT_DATA_CACHE_MS` | No | Live CAMS snapshot cache for the assistant, default `300000` (1–30 min). |
| `API_PORT` / `PORT` | No | Backend port, default `8787`. |
| `TRUST_PROXY_HOPS` | No | Exact number of trusted reverse-proxy hops (for example `1` behind Railway). Prefer this over legacy `TRUST_PROXY`; never use blanket `true`. |
| `TRUST_PROXY` | Legacy | Maps to one hop for backward compatibility. Use `TRUST_PROXY_HOPS` instead. |
| `SERVE_DIST` | No | Set to `0` to run the API without serving `dist/`. |

Variables must **not** be prefixed with `VITE_`: that would inline them into the browser bundle.
The browser never receives the Gemini key, and it is never written to localStorage/sessionStorage.

### CORS and rate limits

Open-Meteo supports browser (CORS) requests. The free tier is rate-limited per IP; if it returns
HTTP 429, the UI shows a clear "rate-limited — retry in a minute" message rather than serving fake
data. Requests time out after 20 seconds and are deduplicated while in flight.

The assistant endpoint has its own per-IP sliding-window limit (15 requests/minute by default) and a
64 kB JSON body cap. The browser sends only the conversation transcript and the current page; the
server adds the live data and the Gemini key.

---

## AirGuard AI

### UI

- Floating navy/blue robot launcher with a subtle pulse and an online dot, fixed bottom-right and
  mounted in `AppShell`, so it is present on every route and the conversation survives navigation.
- Chat popup with the required welcome message, user/assistant bubbles, a typing indicator while the
  server works, send button, clear and close controls, and smooth open/close transitions.
- **Enter** sends, **Shift+Enter** adds a newline, **Escape** closes the panel and returns focus to
  the launcher. The panel uses `role="dialog"`, `aria-modal="false"`, a labelled `role="log"`, and is
  `inert` while closed.
- 10 quick questions plus 4 action chips (**AQI Forecast**, **Health Tips**, **Compare Divisions**,
  **Punjab Air Quality**); clicking one sends it immediately.
- Transcripts persist in `sessionStorage` only (this browser tab), up to 40 messages. The clear
  button removes them. Closing the popup does not lose the conversation.
- Answers render **bold** values and `-` bullet lists through a small React renderer
  ([`src/components/assistant/richText.tsx`](src/components/assistant/richText.tsx)); model text is
  never injected as raw HTML.

### Backend endpoint

`POST /api/assistant/chat`

```json
{
  "messages": [{ "role": "user", "content": "What's the current AQI in Lahore?" }],
  "page": { "path": "/cities/lahore", "cityId": "lahore" }
}
```

Response:

```json
{
  "reply": "…markdown-lite answer…",
  "model": "gemini-3.5-flash",
  "dataUpdatedAt": 1793434751063,
  "dataSource": "Open-Meteo Air Quality API — CAMS global atmospheric composition model",
  "dataAvailable": true
}
```

Request rules: 1–20 messages, last turn must be `user`, user text ≤2,000 chars, assistant text
≤4,000, conversation ≤16,000; only the last 12 turns are forwarded to Gemini. `GET
/api/assistant/health` reports `{ configured, model }` without exposing the key.

### How answers are grounded

```
server/index.ts                  ← dotenv + process entry
server/app.ts                    ← routes, rate limit, error mapping, static SPA serving
server/assistant.ts              ← key check → live snapshot → Gemini
server/dataContext.ts            ← CAMS snapshot + compact JSON context + 5-min cache
server/prompt.ts                 ← required persona + operating rules + injected JSON
server/gemini.ts                 ← REST client (key in x-goog-api-key header), timeout, errors
server/validation.ts             ← request validation and size limits
```

The server calls the **same** `fetchAirDataset` used by the website (`src/services/openMeteo.ts`),
with a smaller two-day window for speed, and builds a compact snapshot for all ten divisions:

- current AQI, category, dominant pollutant and PM2.5 / PM10 / NO2 / SO2 / O3 / CO (value + unit +
  sub-index), local timestamp;
- last-24-hour change, min/max and average PM2.5;
- 24-hour forecast peak/range, per-day range and the next 12 hours;
- ranking worst→best, category guidance, provider/model labels, snapshot time (Asia/Karachi).

This JSON is wrapped between `=== LIVE DATA CONTEXT ===` markers in the system instruction, together
with the exact required persona and rules that forbid inventing readings, force model-vs-station
honesty, require timestamps, and prescribe the answer format. Missing data must be answered with:

> I don't currently have this information available in AirGuard Punjab's data.

If Open-Meteo fails, the request still runs with an explicit `dataAvailable: false` context and the
assistant says the data could not be loaded instead of guessing. A recent successful snapshot (up to
30 minutes old) is reused if a refresh fails, preserving its original timestamp.

### Error handling

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `invalid-json`, `invalid-messages`, `invalid-role`, … | Malformed request |
| 413 | `request-too-large` | JSON body over 64 kB |
| 422 | `assistant-blocked` | Gemini safety filter |
| 429 | `rate-limited`, `assistant-quota` | Local or Gemini rate limit (with `Retry-After`) |
| 502 | `assistant-upstream` | Gemini/network failure |
| 503 | `assistant-not-configured`, `assistant-misconfigured`, `assistant-model-unavailable` | Missing/rejected key or unknown model |
| 504 | `assistant-timeout` | Gemini exceeded `GEMINI_TIMEOUT_MS` |

The widget shows the server's message in an error bubble with a **Try again** action for retryable
failures; the key itself is never logged or returned.

## The ten divisions

Names and representative division-HQ coordinates live in **one file**:
[`src/data/cities.ts`](src/data/cities.ts). No other file hard-codes division coordinates.

| Division | HQ anchor (lat, lng) |
| --- | --- |
| Lahore | 31.5204, 74.3587 |
| Rawalpindi | 33.5651, 73.0169 |
| Gujrat | 32.5742, 74.0754 |
| Gujranwala | 32.1877, 74.1945 |
| Faisalabad | 31.4504, 73.1350 |
| Sargodha | 32.0836, 72.6711 |
| Multan | 30.1575, 71.5249 |
| Sahiwal | 30.6682, 73.1114 |
| Dera Ghazi Khan | 30.0561, 70.6348 |
| Bahawalpur | 29.3956, 71.6836 |

## Screens

| Route | Screen | Highlights |
| --- | --- | --- |
| `/` | **Overview Dashboard** | Hero AQI gauge (US AQI + European AQI), dominant pollutant, 6 pollutant tiles, 1-hour-grid cards for **all ten divisions**, trend chart (24h–30d), next-24h forecast, division ranking, active alerts, live-source badge and last-updated time |
| `/forecast` | **Forecast Explorer** | Model history vs. CAMS forecast with indicative band, pollutant selector, history-window selector, current European AQI chip, forecast-distinction notes |
| `/cities` | **Punjab Division Explorer** | Interactive Leaflet map with severity-scaled markers, search, metric filters, ranking, weekly severity distribution, full comparison table incl. EU AQI |
| `/cities/:cityId` | **Division Details** | Summary strip with 24h delta and EU AQI, pollutant tiles, 30-day history, 48-hour forecast, ranked pollutant breakdown, health guidance, division alerts |
| `/alerts` | **Alerts Center** | Active alerts with acknowledge/dismiss/restore, threshold breaches, history, local threshold configuration and notification preferences (persisted to localStorage), plus the opt-in email-alert subscription/manage flow (`/alerts#subscribe`) |
| `/methodology` | **Methodology & About** | AQI explainer, pollutant glossary, source attribution (Open-Meteo/CAMS in use), forecast distinctions, honest in-house-model status |

Global: responsive layout (sidebar collapses to an icon rail on desktop, drawer on mobile),
light/dark themes (including basemap swap), a refresh control that re-fetches the live snapshot,
404 route, keyboard-navigable controls with visible focus states.

## How the API integration works

```
src/services/openMeteo.ts        ← provider client: one batched request for all 10 coordinates
src/services/airQualityService.ts ← cache, data shaping, validation, error propagation
src/data/cities.ts               ← division names + coordinates (single source of truth)
src/data/dataset.ts              ← shared in-memory dataset/source types
src/data/alerts.ts               ← rule-based alerts over the live dataset
```

- **One request** covers all ten divisions: the API accepts comma-separated `latitude`/`longitude`
  values. Parameters: `hourly=pm2_5,pm10,nitrogen_dioxide,ozone,sulphur_dioxide,carbon_monoxide,us_aqi,european_aqi`,
  `past_days=31`, `forecast_days=3`, `timeformat=unixtime`, `timezone=Asia/Karachi`.
- **Units.** PM2.5/PM10 stay in µg/m³; gases are converted from the provider's µg/m³ using the US
  EPA standard 25 °C molar factors — NO₂/O₃/SO₂ in ppb, CO in ppm — so charts and tooltips carry
  correct units. US AQI uses the provider's `us_aqi` when present, otherwise the local EPA
  breakpoint interpolation. European AQI is stored/displayed separately and never conflated with US
  AQI.
- **Mapping.** Each response location is mapped onto the app's existing `AirDataset` →
  `CitySeries` → `Reading`/`ForecastPoint` types. Hours with every pollutant missing are dropped
  instead of being zero-filled; partially missing hours are zero-filled per field.
- **Caching.** Snapshots are cached in memory for 20 minutes and keyed by the refresh counter. The
  header refresh button invalidates the cache and re-fetches; concurrent callers share one in-flight
  request.
- **Failure handling.** Non-OK responses, 429 rate limits, timeouts, invalid JSON, and malformed
  multi-location results surface as typed service errors. Pages render their error state with a
  retry button — never mock data.

## Project structure

```
server/
├── index.ts           entry point (dotenv, port, static dist serving)
├── app.ts             Express routes, rate limit, error mapping, SPA fallback
├── assistant.ts       orchestrates key check → live snapshot → Gemini
├── dataContext.ts     CAMS snapshot → compact JSON context, cache + stale fallback
├── prompt.ts          required persona, operating rules, injected live data
├── gemini.ts          Gemini REST client (header key, timeout, normalised errors)
├── validation.ts      request validation and size limits
├── rateLimit.ts       per-IP sliding-window limiter
├── config.ts          environment configuration
├── transportSecurity.ts HTTPS redirect/HSTS/proxy-hop trust
├── securityHeaders.ts CSP and browser hardening
└── alerts/            subscription API, SQLite queue, monitor, Gmail OAuth, admin sessions
                       (offline fixtures in alerts/testing.ts)

src/
├── components/
│   ├── alerts/        SubscribeForm, AlertPreferences
│   ├── assistant/     AirGuardAssistant, quickQuestions.ts, richText.tsx
│   ├── layout/        AppSidebar, AppHeader, AppShell
│   ├── ui/            Button, Card, Badge, SegmentedControl, SelectField, TextField, States, DataSourceBadge
│   ├── charts/        AqiTrendChart, ForecastCombinedChart, PollutantBars, SeverityDistribution, ChartTooltip
│   └── ...            AqiSummaryCard, PollutantMetricCard, CityRankingList, PunjabMap, CitySelector, BrandMark
├── data/              cities.ts (ten divisions), alerts.ts, dataset.ts
├── hooks/             useServiceData.ts
├── lib/               aqi.ts (US EPA breakpoint math), format.ts, utils.ts
├── pages/             Dashboard, Forecast, Cities, CityDetail, Alerts, AdminAlerts, VerifyEmail, Manage, Unsubscribe, Methodology, NotFound
├── services/          openMeteo.ts, airQualityService.ts, assistant.ts, alertsApi.ts, errors.ts, preferences.ts, cycle.ts
├── state/             ui.tsx (theme, selected division, refresh cycle)
└── types/             domain types
```

## Data honesty

- All air-quality values are **CAMS model output**, explicitly labelled as model/forecast data —
  never presented as official ground-station measurements.
- No synthetic or mock values are served when the live API is unavailable; the UI surfaces an error
  plus retry, and keeps the last successfully fetched snapshot only within the cache TTL.
- AirGuard AI can only use the server-built snapshot. The system instruction forbids invented
  readings, requires model-vs-forecast labelling, and mandates the exact "I don't currently have
  this information available in AirGuard Punjab's data." response when a value is absent.
- AQI is computed with the **US EPA breakpoint tables**; provider US AQI is preferred when present,
  and the two scales (US vs European) are always labelled separately.
- The in-house ML forecast is a **planned later phase**. The Methodology page states plainly that no
  in-house model is trained, and metric slots remain placeholders (`—`).

## Known limitations

- CAMS is a gridded model (cells tens of km wide): it cannot represent street-level or within-division
  variation, and no monitoring station is claimed for any division.
- 48-hour forecast horizon (the app requests 3 days and shows the first 48 hours); hourly resolution.
- The free Open-Meteo tier is rate-limited per IP; heavy usage may require a commercial plan.
- AirGuard AI depends on the Gemini free tier: per-minute and per-day quotas apply, and the assistant
  reports quota/timeout errors rather than falling back to canned answers.
- The assistant rate limiter is in-memory and per process. Run one API instance or add a shared
  limiter/proxy rate limit when scaling horizontally.
- Email alerts use the optional Brevo + SQLite backend; sending remains paused until production approval. Browser alert preferences and local alert state are stored on-device.
- Map basemap tiles require internet access at runtime (markers and interactions still work offline).
- Fonts load from Google Fonts; the app degrades gracefully to system fonts offline.

## Deployment

`npm run build && npm start` serves the built SPA and the API from one Node process (default port
8787), with SPA fallback, so refreshing `/cities/lahore` works. Set `GEMINI_API_KEY` and
`GEMINI_MODEL` in the hosting provider's environment; do not commit `.env`.

The static deployment (`vercel.json`, `public/_redirects`) is suitable only for a read-only dashboard
preview. It **does not run the API, scheduler, SQLite database, admin sessions, or email alerts**.
The production alert system requires a persistent Node host with a durable volume, such as Railway;
`npm start` serves the SPA and API from one process. Set `TRUST_PROXY_HOPS` to the exact number of
trusted proxy hops (e.g. `1`) when a trusted proxy terminates TLS so rate limiting sees real client IPs.

## Next phase hooks

- Add a ground-truth layer (Punjab EPA / OpenAQ) to calibrate and cross-validate the CAMS model data.
- Train and evaluate an in-house ML forecast, then populate the Methodology metric slots.
- Stream assistant answers token-by-token and add conversation summarisation for long chats.
- Subscribe the refresh cycle to polling or a websocket feed.
- Complete the production alert launch gates: Brevo webhook, Gmail OAuth, monitoring, restore drill, and one approved end-to-end test.

## Attribution

Air-quality data © [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0), derived from the Copernicus
Atmosphere Monitoring Service (CAMS). Basemap tiles © OpenStreetMap contributors.
