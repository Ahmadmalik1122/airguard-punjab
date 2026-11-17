# API and Technology Stack Explanation

## Technology stack

| Layer | Technology | Role in AirGuard |
|---|---|---|
| UI | React 19 | Component-based single-page application |
| Language | TypeScript 5.9 | Shared types and compile-time validation across browser/server |
| Build | Vite 7 | Development server, code splitting, production bundle |
| Styling | Tailwind CSS 4 | Responsive, token-based light/dark UI |
| Routing | React Router 7 | Public pages and secure-link landing pages |
| Charts | Recharts 3 | AQI, pollutant, distribution, history, and forecast charts |
| Map | Leaflet 1.9 | Interactive division map |
| Map tiles | OpenStreetMap | Public basemap with attribution |
| Backend | Express 5 on Node.js 24 | Assistant and alert APIs |
| Production DB | Turso/libSQL | Durable SQLite-compatible state for serverless deployment |
| Local/test DB | `node:sqlite` | Local file and in-memory tests |
| AI | Google Gemini Developer API, `gemini-2.5-flash` | Data-grounded AirGuard AI answers |
| Air quality | Open-Meteo Air Quality API / CAMS | Hourly model history, current values, 48-hour forecast |
| Weather email context | Open-Meteo Forecast API | Temperature, humidity, wind, precipitation |
| Email | Brevo transactional API | Verification, welcome, report, alert, recovery, unsubscribe email |
| Hosting | Vercel | Static SPA, Express serverless function, daily cron |
| Tests | Vitest 5 | Unit/integration/security/regression suite |

## Browser data path

The public dashboard requests the Open-Meteo Air Quality API directly because it is keyless and allowed by the Content Security Policy. One multi-coordinate request covers all ten division headquarters. The result is validated, converted into shared TypeScript models, and cached in browser memory for 20 minutes.

No mock fallback is used. A provider failure produces an honest retry state.

## Backend data path

The Express server independently loads the same shared Open-Meteo client for:

- AI grounding.
- Threshold monitoring.
- Daily email construction.

Server-side loaders cache snapshots per process and share in-flight fetches. The assistant uses only two days/48 hours of history to keep the prompt and download smaller; the public dashboard requests up to 31 days.

## Air-quality variables

Open-Meteo request fields include:

- `pm2_5`
- `pm10`
- `nitrogen_dioxide`
- `ozone`
- `sulphur_dioxide`
- `carbon_monoxide`
- `us_aqi`
- `european_aqi`
- Optional per-pollutant US AQI sub-index fields

The application requests `timezone=Asia/Karachi`, Unix timestamps, 31 past days for the full dashboard, and three forecast days, then uses the first 48 forecast hours.

## AQI handling

- Headline US AQI is taken from Open-Meteo when supplied.
- Provider sub-indices are preferred because the provider applies EPA averaging windows.
- If a value is absent, local fallback helpers use documented US EPA breakpoints, including the 2024 PM2.5 breakpoints.
- Gases returned in µg/m³ are converted to ppb or ppm using 25 °C molar conversion constants.
- Overall fallback AQI is the maximum pollutant sub-index, clamped to 0–500.
- European AQI is displayed separately and never compared directly with US AQI bands.

## AirGuard API routes

### General and assistant

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/health` | Service and Turso readiness check |
| GET | `/api/assistant/health` | Assistant configuration/model name (not a generation test) |
| POST | `/api/assistant/chat` | Validated, rate-limited, data-grounded Gemini answer |

Assistant requests accept bounded `user`/`assistant` turns and optional page context. The backend injects an authoritative JSON snapshot into the system instruction. Gemini failures are normalized; transient 5xx/network failures are retried up to three attempts.

### Subscription lifecycle

| Method | Route | Purpose |
|---|---|---|
| POST | `/api/alerts/subscribe` | Validate consent, create/update pending subscriber, send verification |
| GET | `/api/alerts/verify` | Validate token without consuming it (safe against link prefetch) |
| POST | `/api/alerts/verify` | Explicitly consume token and activate subscription |
| POST | `/api/alerts/resend-verification` | Anti-enumeration verification resend |
| GET | `/api/alerts/manage` | Load profile through an expiring manage token |
| PATCH | `/api/alerts/manage` | Update coverage and email alert preferences |
| POST | `/api/alerts/unsubscribe` | Consume token, deactivate immediately, cancel pending mail, send confirmation |

### Scheduler and provider

| Method | Route | Purpose |
|---|---|---|
| GET/POST | `/api/alerts/cron` | Authenticated threshold-monitoring pass (`tick`) |
| GET/POST | `/api/alerts/cron/daily` | Authenticated daily report pass |
| POST | `/api/alerts/webhook/brevo` | Authenticated Brevo delivery/suppression events |

Cron authentication accepts a bearer secret or approved header; query-string secrets are intentionally rejected to avoid URL logging.

### Protected admin

| Method | Route | Purpose |
|---|---|---|
| POST/GET/DELETE | `/api/alerts/admin/session` | Login, inspect, and logout short-lived admin session |
| GET | `/api/alerts/admin/stats` | Queue, subscriber, event, digest, and scheduler statistics |
| GET | `/api/alerts/admin/health` | Live Brevo, Gemini, Gmail, DB, and webhook diagnostics |
| DELETE | `/api/alerts/admin/subscribers/:id` | Audited protected subscriber deletion workflow |
| POST | `/api/alerts/admin/test-email` | Send one pre-approved controlled diagnostic message |
| GET | `/api/alerts/admin/test-email/:id` | Read-only delivery/Gmail verification polling |
| GET | `/api/alerts/admin/gmail/connect` | Begin Gmail OAuth |
| POST | `/api/alerts/admin/gmail/disconnect` | Revoke stored Gmail verification credentials |
| GET | `/api/alerts/gmail/callback` | OAuth callback |

## Email provider semantics

Brevo's send endpoint returning `201` creates an `accepted` state only. Authenticated webhooks later move a message to `delivered`, `bounced`, or `rejected`. Opens and clicks are evidence events but do not replace delivery status.

Hard bounce, spam/complaint, provider unsubscribe, blocked, or invalid-address events deactivate the matching subscriber and cancel pending automated mail.

## Scheduler behavior

- `tick`: load CAMS → validate freshness → detect threshold/escalation/recovery → fan out → drain queue → retention.
- `daily`: build one Pakistan-day report per verified active subscriber → drain queue.
- Daily fingerprint: `daily:YYYY-MM-DD` in PKT.
- Vercel production schedule: `0 1 * * *` (nominally 06:00 PKT).

Current production caveat: only the daily Vercel cron is registered. The frequent `tick` endpoint is not continuously scheduled because the user selected Vercel-only operation on the Hobby plan.

## Security controls

- Strict request/body bounds and role validation for AI chat.
- In-memory and shared Turso rate limits for email-sending endpoints.
- HMAC-hashed verification/manage/unsubscribe tokens.
- AES-256-GCM encrypted queued payloads.
- HttpOnly/SameSite/CSRF-protected admin sessions.
- Constant-time secret comparisons.
- CSP, HSTS, frame denial, MIME sniffing protection, restrictive Permissions Policy.
- Authenticated webhook and cron endpoints.
- Anti-enumeration signup/resend responses.
- Emails only fan out to `email_verified=1 AND is_active=1`.
