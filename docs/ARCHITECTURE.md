# Architecture — AirGuard Punjab

This document describes how the delivered system is put together. It complements
[`ALERTS.md`](ALERTS.md) (deep alert-system design) and [`../README.md`](../README.md)
(product/setup guide).

## 1. High-level shape

```
Browser (React 19 + Vite)
  │  same-origin fetch /api/*
  ▼
Node 24 process (Express 5, TypeScript via tsx)
  ├── /api/assistant/*   Gemini-backed AirGuard AI
  ├── /api/alerts/*      subscriptions, admin, Brevo webhook, Gmail callback
  ├── /api/health        readiness (includes a SQLite read)
  └── dist/              production SPA (built by Vite)
        │
        ├── Open-Meteo / CAMS (live air-quality model data)
        ├── Google Gemini (assistant answers)
        ├── Brevo (transactional email)
        ├── Gmail API (optional read-only delivery verification)
        └── SQLite `data/airguard-alerts.db` (node:sqlite)
```

There is one deployable Node process. In development, Vite runs separately on
5173 and proxies `/api` to the API on 8787. In production, `npm run build` then
`npm start` serves both the SPA and the API from the same process.

## 2. Frontend (`src/`)

| Area | Responsibility |
| --- | --- |
| `pages/` | Dashboard, Forecast, Division Explorer, Division Detail, Alerts, Admin Alerts, Verify Email, Manage, Unsubscribe, Methodology, 404 |
| `components/` | Layout, charts, map, UI primitives, assistant widget, alert forms |
| `services/openMeteo.ts` | One batched Open-Meteo request for all ten divisions |
| `services/airQualityService.ts` | Validation, shaping, 20-minute cache, typed errors |
| `services/assistant.ts` | Thin client for `POST /api/assistant/chat` |
| `services/alertsApi.ts` | Thin typed client for `/api/alerts/*` |
| `state/ui.tsx` | Theme, selected division, refresh cycle |
| `data/cities.ts` | Single source of truth for the ten division names/coordinates |
| `lib/aqi.ts` | US EPA breakpoint math, categories, pollutant metadata |

The browser never receives provider keys or alert secrets. All privileged work
(Open-Meteo grounding, Gemini, Brevo, SQLite, Gmail OAuth) happens server-side.

## 3. Backend (`server/`)

| File | Responsibility |
| --- | --- |
| `index.ts` | dotenv, production fail-closed assertion, port, static `dist/`, scheduler lifecycle, graceful shutdown |
| `app.ts` | Express app, security headers, HTTPS/HSTS, JSON limit, health endpoints, assistant route, static SPA fallback |
| `assistant.ts` | Key check → live data snapshot → Gemini call |
| `dataContext.ts` | Builds compact live-data context, caches it, stale fallback |
| `prompt.ts` | Persona + honesty rules + injected data context |
| `gemini.ts` | Gemini REST client, timeout, typed errors |
| `validation.ts` | Chat request validation and size limits |
| `rateLimit.ts` | In-process per-IP sliding-window limiter |
| `config.ts` | Assistant environment configuration |
| `transportSecurity.ts` | HTTPS redirect, HSTS, proxy-hop trust |
| `securityHeaders.ts` | CSP and browser hardening headers |
| `alerts/` | Full email-alert subsystem (see below) |

### Alerts subsystem modules

| Module | Responsibility |
| --- | --- |
| `config.ts` | Env parsing, defaults, `assertSecureProductionConfig` |
| `db.ts` | SQLite schema, migrations, WAL, `secure_delete`, transactions |
| `monitor.ts` | Loads one CAMS dataset, validates freshness, applies confirmation/hysteresis/cooldown, persists events |
| `digests.ts` | Division fan-out, All-Punjab combined digest, per-event dedupe |
| `emailService.ts` | Persistent encrypted queue, retries/backoff, crash recovery, daily cap, pause |
| `providerBrevo.ts` | Brevo adapter with typed, retry-aware errors |
| `templates.ts` | HTML/text templates, escaping, AQI advice |
| `tokens.ts` | HMAC-hashed verification/manage/unsubscribe tokens |
| `payloadCrypto.ts` | AES-256-GCM payload encryption at rest |
| `adminSession.ts` | In-memory admin sessions, CSRF, cookies |
| `diagnostics.ts` | Provider health, test email, Gmail search, webhook processing |
| `gmail.ts` | Optional read-only Gmail OAuth verification |
| `routes.ts` | Public + admin HTTP API |
| `runtime.ts` | Wires DB, provider, queue, monitor, digests, diagnostics, scheduler |
| `testing.ts` | Offline fixtures (`:memory:` DB, fixed clock, scenario datasets) |

## 4. Data flows

### Live air-quality dashboard

1. `airQualityService` calls `openMeteo.ts` once for all ten division coordinates.
2. The response is validated and mapped to `AirDataset → CitySeries → Reading`.
3. Pages render current conditions, history and forecast; failures surface an
   error with retry — no mock fallback.

### AI assistant

1. Browser posts the transcript and current page to `POST /api/assistant/chat`.
2. The server rate-limits and validates the request.
3. `dataContext` loads (or reuses) a live CAMS snapshot and serialises it.
4. `prompt` wraps the snapshot in the persona/honesty rules.
5. `gemini` calls Gemini with the server-only key; typed errors are mapped to
   safe HTTP responses.

### Alert monitoring and email

1. The scheduler (or `runtime.monitor.runOnce()`) loads one CAMS dataset.
2. `monitor` validates freshness and numeric sanity, then applies consecutive
   reading confirmation, hysteresis, escalation, recovery and cooldowns.
3. New `alert_events` rows are passed to `digests.fanout`.
4. Division subscribers get one email per matching event; All-Punjab
   subscribers get one combined digest per batch.
5. `emailService` stores the rendered payload encrypted, then drains the queue.
6. Brevo returns a message id → row becomes `accepted`.
7. Only a verified Brevo webhook (or a matching Gmail search) upgrades a row to
   `delivered`.

## 5. Trust boundaries and secrets

- Secrets are read from the process environment only; `.env` is git-ignored.
- No secret uses a `VITE_` prefix, so none is inlined into the browser bundle.
- Admin endpoints require a short-lived HttpOnly session cookie + CSRF header,
  or a bearer `ADMIN_TOKEN` for automation.
- Verification/unsubscribe/manage tokens are random and stored only as HMAC
  hashes. Queued email payloads are AES-256-GCM encrypted at rest.
- Production startup refuses weak/missing secrets and a non-HTTPS `APP_BASE_URL`.
- Logs contain variable names and operational metadata, never key material.
