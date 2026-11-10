# Changes (audit + fixes)

## Production deployment preparation (8 Nov 2026)
- Audited the 12 paused pending notifications. Canceled 5 `example.com`
  placeholders, deactivated 4 still-active reserved-domain test subscribers,
  and left both real Gmail subscriber records active and intact.
- Found 6 onboarding messages for one Gmail recipient. Because each fresh token
  invalidates the earlier links, canceled 5 superseded messages and fixed both
  subscribe/resend paths to cancel older queued onboarding mail automatically.
  The two newest real-recipient messages were also canceled because their
  rendered links used localhost; production must create fresh HTTPS-origin
  verification mail after ownership approval. Queue is now 0 pending.
- Added a privacy-minimized SQLite deployment exporter. It requires the send
  pause, creates a consistent `VACUUM INTO` snapshot, validates integrity/FKs,
  and in deployment-seed mode strips local rendered email/token/digest history,
  placeholder subscribers, OAuth credentials and synthetic diagnostics from
  the copy only.
- Added `docs/PRODUCTION-DEPLOYMENT.md` with a Railway Hobby single-service +
  `/data` volume recommendation, exact environment matrix, SQLite upload and
  backup steps, Gmail redirect setup, scheduler role matrix, webhook workflow,
  final email evidence rules and launch checklist.
- Added a secret-safe `npm run deploy:preflight`, Node 24 pinning, a minimal
  `/api/health` readiness endpoint, and `ALERT_PROCESS_ROLE` fail-closed safety
  for API-only processes.
- Hardened the final diagnostic send: explicit approval, production-readiness
  UI gates, connected-mailbox match, and a five-minute all-status/concurrent
  dedupe guard. Polling remains read-only.
- Hardened Brevo registration: dry-run by default, explicit `--apply`, mandatory
  existing-webhook lookup, in-place update of events/header secret, no duplicate
  creation after lookup failure. No webhook was registered during preparation.
- Final preparation gate: **15 files / 118 tests passed**, TypeScript clean and
  the production build succeeded.

## Final alerts-admin production audit (8 Nov 2026)
- Rebuilt `/admin/alerts` into a responsive operational dashboard with
  30-second auto-refresh, manual refresh, loading skeletons, complete empty
  states, authenticated-session vs transient-network error handling, stale-data
  banners, scheduler timing, exact runtime alert rules, richer event/subscriber
  tables, queue safety warnings and Brevo webhook readiness.
- Added privacy-first queue inspection: recipient addresses are masked by
  default, explicit reveal lasts only in component state, known placeholder
  domains are marked as tests, inactive/unverified subscriber states are
  visible, and queued/retry/sending rows sort ahead of historical accepted rows.
- Expanded admin stats with scheduler-disabled and next-run state, verified and
  unverified counts for all 10 divisions, verified All-Punjab totals, event
  summaries, pending notifications grouped by type, known test-recipient count,
  Gmail-unavailable/test totals, last provider-event time, and webhook HTTPS /
  shared-secret readiness. No secret is returned by the API.
- Fixed All-Punjab recovery eligibility by resolving events previously covered
  through a combined digest; `delivered` notifications now count as prior alert
  evidence. Added per-event digest dedupe so an overlapping later batch cannot
  repeat an event already included for that subscriber.
- Fixed Brevo webhook mapping for `hardbounce`, `invalid_email` and
  `invalidemail`. Query-string webhook secrets are now rejected to prevent
  credential leakage through URL/access logs; custom-header or Bearer auth
  remains supported.
- Added `scripts/register-brevo-webhook.mjs` plus
  `npm run webhook:register`: validates a public HTTPS URL, refuses
  localhost/private hosts, redacts credentials, avoids duplicate callback URLs,
  and registers the transactional event set with a custom secret header.
- Added/expanded admin stats, digest, webhook and Gmail callback tests. Final
  gate at that audit stage: **15 files / 116 tests passed**; deployment
  preparation subsequently raised the current total to 118. TypeScript was clean and the production
  build successful. Full evidence and deployment blockers are in
  `docs/PRODUCTION-READINESS.md`.
- Completed local Gmail OAuth with the read-only scope and rechecked the two
  existing delivery tests without sending again: one unique identifier was
  found in Inbox and the other was not found in that connected mailbox. The
  dashboard now masks the connected mailbox as well as test/subscriber
  recipients.
- Corrected dark-theme contrast for primary actions and admin information
  badges. Final browser audit: Lighthouse 100 accessibility, 100 best
  practices and 100 SEO; no console errors on the authenticated dashboard.

## Email alert system (new)
- Added a complete automated email alert subsystem: subscribe → verify → manage/unsubscribe →
  monitor → notify, for the same 10 Punjab divisions as the rest of the app.
  Backend in `server/alerts/` (config, SQLite schema via `node:sqlite`, HMAC tokens, monitor state
  machine, digest engine, persistent email queue, Brevo provider, scheduler, HTTP routes), mounted
  under `/api/alerts/*` with no change to existing behaviour. Full design, env vars, thresholds and
  deployment notes: `docs/ALERTS.md`.
- Division subscribers only ever receive their own division's events; All-Punjab subscribers get a
  single combined digest per batch (one card per division); unchanged conditions never re-email
  (event fingerprints + digest dedupe); escalation, recovery with hysteresis and a per-division
  cooldown. Unverified or unsubscribed emails are never sent — enforced server-side.
- Seven branded table-based HTML emails with text alternatives (welcome, verify resend, division
  alert, critical escalation, recovery, combined digest, unsubscribe confirmation). CAMS model data
  is labelled on every event and email.
- Frontend: subscribe form on the Alerts page (Email alerts tab, `/alerts#subscribe`), verification /
  manage / unsubscribe / admin pages (`/verify-email`, `/manage`, `/unsubscribe`, `/admin/alerts`),
  typed API client in `src/services/alertsApi.ts`, header titles for the new pages.
- Admin dashboard at `/admin/alerts` (Bearer `ADMIN_TOKEN` server-side): scheduler/provider/queue
  health, subscriber counters, recent events, digests, email log.
- Scheduler starts with the API process (`server/index.ts`), never overlaps runs and shuts down
  cleanly on SIGINT/SIGTERM. Note: needs a long-running host (not serverless); set
  `ALERT_SCHEDULER_DISABLED=1` to run the API without it.
- 34 new offline tests (subscription lifecycle, division filtering + digest scenarios, monitor edge
  cases) — full suite now 96 passing. Details and live-verification results in `docs/ALERTS.md`.

## Production repair pass (delivery, Gmail verification, AI, performance)
- Brevo: added live account + sender-verification health probe; test emails now carry a unique
  identifier; `accepted` vs `delivered` is tracked explicitly with an expanded status model
  (`queued/sending/accepted/delivered/bounced/rejected/failed/retry_scheduled/canceled`) and a
  non-destructive SQLite migration. Queue retries persist `next_attempt_at`.
- Brevo delivery webhook: `POST /api/alerts/webhook/brevo`, shared-secret authenticated, events
  stored once per `(provider, event_key)`, delivery is terminal (never downgraded).
- Gmail verification (optional): official OAuth 2.0 + Gmail API read-only; AES-256-GCM encrypted
  tokens at rest; admin connect/disconnect (with Google revoke); unique-identifier search across
  Inbox and Spam; honest inbox/spam/not-found/unavailable results. Brevo sending is independent of
  Gmail. Setup documented in `.env.example` and `docs/ALERTS.md`.
- Admin: new "Send & Verify Test Email" flow (one send, then read-only polling), live Brevo, Gemini
  and Gmail health tiles, division-wise verified subscriber counts, queue status breakdown.
- AI: verified `gemini-3.5-flash` availability against the live key; added a ListModels probe used by
  admin health; prompt now states the exact 10 supported divisions and distinguishes US AQI from
  European AQI. Chat UI already had Enter/Shift+Enter, loading, retry, dedupe and abort handling.
- Performance: shared CAMS/Open-Meteo snapshot cache across dashboard-equivalent server loader,
  assistant and monitor (single in-flight request); extra SQLite indexes for queue/webhook lookups;
  non-critical frontend routes are now lazy-loaded (code-split).
- Tests: new delivery/Gmail/webhook suites and Gemini probe tests (107 passing).

## Brevo live verification + send safety
- Configured the backend adapter from the Brevo API key and verified the live
  `/v3/account` + `/v3/senders` probes (sender id 1 active). The official MCP
  endpoint was also verified independently; the MCP credential is separate
  from the backend key.
- Added `ALERT_EMAIL_SEND_PAUSED`: the scheduler keeps monitoring, but every
  queue pass is a no-op and rows stay `queued`/`retry_scheduled` with attempts
  untouched. Surfaced as `emails.paused` in admin stats/health and shown as
  "Email queue (paused)" in the dashboard.
- Added stale-claim recovery: a `sending` row stranded by a crashed process is
  re-queued after 15 minutes instead of blocking the queue forever.
- Sent exactly one admin test email after recipient confirmation; Brevo
  returned a provider message id (`accepted`). Delivery/bounce confirmation
  still requires a registered public webhook.
- At that pass the suite reached 109 tests; the final audit above now records
  118 passing tests, a clean TypeScript check and a successful production build.

## Map
- Fixed: a search with no matches unmounted the map container; clearing it never brought the map back.
- Map now always renders, even while data loads or the API fails (neutral grey markers).
- Basemap is standard OpenStreetMap (no API key, no watermark); visible notice + "Retry tiles" if tiles fail.
- Permanent division labels (name + AQI) so the map is readable without tiles.
- Legend moved below the map (it used to hide markers and, on phones, the zoom buttons). Duplicate attribution box removed.
- Removed `detectRetina` (double-retina), added ResizeObserver, fractional zoom, one-finger page scroll on touch.
- Search box no longer squeezed on phones.

## Data
- Alerts: logic was inverted (worsening air gave no alert, improving air gave "worsened to Good"). Fixed + tests.
- Dashboard: NO2/O3/SO2/CO tile sparklines were showing PM2.5 data. Fixed.
- AQI: local PM2.5 table was the pre-2024 EPA table; provider uses 2024. Updated. Pollutant tiles / dominant
  pollutant / breakdown now use the provider's per-pollutant US AQI (24 h PM, 8 h CO/O3) so they match the
  headline AQI. Auto-retry without them if the API returns 400.
- "Model hour" showed download time; now shows the model hour.
- Gauge scale 350 -> 500; pollutant bar axis no longer clips above 320.

## Deployment
- Added `public/_redirects` and `vercel.json` (SPA fallback so refreshing /cities does not 404).

## AirGuard AI assistant
- Added an Express 5 + TypeScript backend (`server/`) with `POST /api/assistant/chat`, `GET
  /api/assistant/health`, request validation, a 64 kB body cap, a 15/min per-IP rate limiter, timeout
  handling and normalized Gemini error codes. The Gemini key is read from `GEMINI_API_KEY` and never
  sent to the browser, logged or stored client-side.
- Added a floating robot launcher and chat popup (`src/components/assistant/`) on every route, with
  the required welcome message, 10 quick questions, 4 action chips, typing indicator, Enter/Shift+Enter
  handling, Escape-to-close, clear chat, session-only transcript persistence and a safe bold/bullet
  renderer (no raw HTML).
- Assistant answers are grounded in the same live Open-Meteo/CAMS service the site uses. The server
  builds a compact snapshot for all 10 divisions (current values + sub-indices, 24h trend, forecast,
  ranking, category guidance, provider and timestamp) and injects it into the required persona
  prompt. Missing data returns the exact "I don't currently have this information available in
  AirGuard Punjab's data." sentence; CAMS estimates and forecasts are always labelled as such.
- Added a two-day data window for the assistant (the dashboard keeps 31 days) and a 30-minute stale
  fallback so a transient provider failure does not blank the answer.
- Added 62 tests (validation, rate limiting, context building, cache/stale fallback, Gemini
  success/key/quota/model/blocked/timeout paths, HTTP status mapping, rich-text escaping, client
  errors) and updated README/.env.example. `npm run build` passes.
