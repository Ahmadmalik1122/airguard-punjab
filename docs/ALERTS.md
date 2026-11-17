# AirGuard Punjab — Automated Email Alert System

Part 2 of the app: a complete subscription → verification → monitoring →
notification pipeline for the ten Punjab divisions. Everything lives in
`server/alerts/` (backend) plus a small set of frontend pages/components, and
mounts into the existing Express app without changing any existing behaviour.

## Feature summary

| Requirement | Implementation |
| --- | --- |
| Exactly the 10 Punjab divisions | Single source of truth `src/data/cities.ts`; subscribe API validates against it and `fanout()` double-guards before notifying |
| Division subscribers see only their division | Backend filter in `digests.ts` — events for other divisions are never turned into email for that subscriber |
| All-Punjab subscribers get one digest per batch | One `digest` row per subscriber per batch, one email, one card per division |
| No duplicate emails for unchanged conditions | Stable `event_fingerprint` per (division, type, severity) + monitor state machine (`active` events are not re-notified) |
| Escalation | Warning → critical crossing produces an `escalation` event and resolves the warning event |
| Recovery with hysteresis | Notification turns off below `warningAqi − hysteresisAqi`, requires `confirmReadings`; recovery emails only for divisions the subscriber was actually alerted about |
| Never email unverified / unsubscribed | Verified+active subscribers only, enforced in every send path; unsubscribe deactivates instantly and cancels queued mail |
| Post-verification welcome | `POST /verify` queues a one-time "your alerts are active" email (`welcome_verified`) with a manage link; the send is awaited so a serverless freeze cannot strand it |
| Daily air-quality digest | `dailyDigest.ts` sends one summary per subscriber per Pakistan calendar day, scoped to their coverage, only from fresh readings; opt-in via `ALERT_DAILY_DIGEST_ENABLED=1` |
| Bounce / complaint suppression | Brevo `spam`, `complaint`, `unsubscribed`, hard-bounce, blocked and invalid events deactivate the matching subscriber and cancel their queued mail |
| Serverless scheduling | `GET/POST /api/alerts/cron` runs exactly one scheduler pass (`tick` or `?job=daily`), authenticated by `CRON_SECRET`, with a database lock and `cron_runs` audit trail |
| Branded templates | 7 table-based HTML emails with text alternatives (see [Templates](#email-templates)) |
| Provider | Brevo transactional API with retries + exponential backoff; "accepted" ≠ "delivered" is tracked separately |
| Persistent queue | `email_notifications` rows survive restarts; payloads are stored so retries re-send identical content |
| Crash recovery | A `sending` row stranded by a crashed process is re-queued after 15 min instead of blocking forever |
| Rate limiting + anti-enumeration | Tight per-IP limits on signup/resend; resend answers identically whether or not the email exists |
| Admin | `/api/alerts/admin/*` authenticated by a short-lived `HttpOnly` `SameSite=Strict` session cookie plus a CSRF header (Bearer fallback for automation); responsive `/admin/alerts` UI with live probes, auto-refresh, stale-data errors, queue privacy controls and loading/empty states |

## Architecture

```
                    ┌───────────────────── Open-Meteo / CAMS (hourly) ────────────────────┐
                    │                                                                    │
  Browser ── HTTP ──► Express app (server/app.ts)                                        │
                    │   ├─ /api/alerts/subscribe     (POST, rate-limited)                │
                    │   ├─ /api/alerts/verify        (GET, one-time token)               │
                    │   ├─ /api/alerts/resend-verification (POST, per-IP + per-email)    │
                    │   ├─ /api/alerts/manage        (GET/PATCH, manage token)           │
                    │   ├─ /api/alerts/unsubscribe   (POST, unsubscribe token)           │
                    │   ├─ /api/alerts/webhook/brevo (POST, shared-secret header)       │
                    │   ├─ /api/alerts/admin/stats   (GET, admin auth)                 │
                    │   ├─ /api/alerts/admin/health  (GET, admin auth)                 │
                    │   ├─ /api/alerts/admin/test-email (POST/GET, admin auth)         │
                    │   └─ /api/alerts/gmail/callback (GET, signed OAuth state)          │
                    │                                                                    │
                    │  AlertsRuntime (server/alerts/runtime.ts)                          │
                    │   ├─ Monitor ── fetches dataset, evaluates each division           │
                    │   │    └─ writes alert_events + monitor_runs                       │
                    │   ├─ DigestEngine ── filters events per subscriber                 │
                    │   │    ├─ division subs → individual alert email                   │
                    │   │    └─ all subs    → one combined digest                        │
                    │   ├─ EmailService ── persistent queue, retries, daily cap          │
                    │   │    └─ Brevo provider (server/alerts/providerBrevo.ts)          │
                    │   ├─ TokenService ── HMAC verification/manage/unsubscribe tokens   │
                    │   └─ Scheduler ── setInterval, no overlapping runs,                │
                    │        graceful start/stop (SIGINT/SIGTERM handled in index.ts)    │
                    └────────────────────────────────────────────────────────────────────┘
                                        SQLite (node:sqlite, data/airguard-alerts.db)
```

Key point: the scheduler needs a **long-running host** (the Node server itself).
Serverless platforms (e.g. Vercel functions) cannot keep the interval running —
deploy with a persistent process (Railway, Fly.io, a VPS, Docker) or run the
API with `ALERT_SCHEDULER_DISABLED=1` and a separate worker process.

### Modules

| File | Responsibility |
| --- | --- |
| `server/alerts/config.ts` | Env parsing, thresholds, safe defaults |
| `server/alerts/env.ts` | Integer env parsing with clamping |
| `server/alerts/db.ts` | SQLite schema + row types (snake_case, mirroring columns) |
| `server/alerts/tokens.ts` | 32-byte URL-safe tokens, HMAC-SHA-256 hashes |
| `server/alerts/monitor.ts` | Event state machine (validation, staleness, confirmation, escalation, recovery, cooldown) |
| `server/alerts/digests.ts` | Per-subscriber filtering + combined digest + dedupe |
| `server/alerts/templates.ts` | 8 branded HTML/text email templates (incl. delivery test) |
| `server/alerts/emailService.ts` | Persistent queue, retry/backoff, daily cap |
| `server/alerts/providerBrevo.ts` | Brevo adapter + account/sender health probe |
| `server/alerts/gmail.ts` | Official Gmail OAuth 2.0 (read-only) + inbox/Spam search |
| `server/alerts/diagnostics.ts` | Test email, Gmail verification, Brevo webhook processing |
| `server/datasetCache.ts` | Shared Open-Meteo/CAMS snapshot cache (app + assistant + monitor) |
| `server/alerts/runtime.ts` | Wiring, token service, scheduler, admin stats |
| `server/alerts/routes.ts` | HTTP API, validation, rate limiting |
| `server/alerts/testing.ts` | Shared offline test fixtures |

## Database schema

Single SQLite file (`.gitignore`d under `data/`), accessed with the built-in
`node:sqlite` driver — no native addon, no ORM.

- **subscribers** — `id, full_name, email (unique), email_verified, verification_token_hash, verification_expires_at, coverage_type ('division'|'all'), selected_division (nullable), alert_preferences (JSON), is_active, consent_accepted_at, created_at, updated_at`
- **security_tokens** — `id, subscriber_id, token_hash, purpose ('verify'|'unsubscribe'|'manage'), expires_at, used_at, created_at`. Raw tokens are never stored — only HMAC hashes.
- **alert_events** — `id, division_id, event_type ('threshold'|'escalation'|'recovery'), severity ('warning'|'critical'), aqi_value, aqi_standard, pollutant_readings (JSON), primary_pollutant, data_source, observed_at, detected_at, event_fingerprint (unique), status ('active'|'resolved'), recovery_notified_at`
- **digests** — `id, subscriber_id, digest_fingerprint (unique per subscriber), included_event_ids (JSON), status ('pending'|'sent'|'failed'), created_at, sent_at`
- **email_notifications** — `id, subscriber_id, notification_type, provider_message_id, status ('queued'|'sending'|'accepted'|'delivered'|'bounced'|'rejected'|'failed'|'retry_scheduled'|'canceled'), attempts, attempted_at, next_attempt_at, accepted_at, delivered_at, last_event_at, error_message, payload (full rendered email — retries survive restarts)`
- **provider_events** — Brevo webhook history: `provider, event_key (unique with provider), message_id, event, email, reason, payload, received_at`. Duplicate webhook deliveries are stored once.
- **delivery_tests** — admin "Send & Verify" records: `id, identifier (unique), recipient, subject, provider_message_id, status, created_at, accepted_at, gmail_checked_at, gmail_found_at, gmail_location ('inbox'|'spam'), error_message`
- **gmail_credentials** — single row (id=1) with the OAuth mailbox email, AES-256-GCM encrypted refresh/access tokens, expiry, scope, timestamps. Tokens never leave the server.
- **monitor_runs** — `started_at, finished_at, status, events_detected, note`
- **cron_runs** — one row per scheduler-trigger invocation: `job ('tick'|'daily'), started_at, finished_at, status ('running'|'success'|'failed'|'skipped'), note`
- **job_locks** — best-effort cross-instance lock (`lock_key, locked_at, note`) so two cron invocations cannot overlap; a stale lock expires after 10 minutes
- **rate_limits** — shared fixed-window counters (`bucket_key, window_start, hits`) for the email-sending endpoints; expired windows are pruned by the retention pass

Row-shape types in `db.ts` are deliberately **snake_case** (they mirror the
columns); only the HTTP layer aliases them to camelCase for JSON output.

## Digest logic

On every scheduler tick with new events, `fanout(events)` runs:

1. Events for unsupported division ids are dropped (defensive never-notify guard).
2. Verified + active subscribers are loaded; each subscriber's preferences
   (`severityLevels`, `recoveryEnabled`) are applied **server-side**.
3. `coverage_type = 'division'`: only events for `selected_division` become
   one individual alert email (type `division_alert`/`critical_alert`).
4. `coverage_type = 'all'`: all warning/critical events of the batch collapse
   into **one** digest row + one email with one card per division.
   - Events whose fingerprint was already included in an earlier digest for
     that subscriber are skipped (no repeats for unchanged conditions).
    - Recovery events stay individual and are only sent when the subscriber
      actually received an alert for that division (never cold). For an
      All-Punjab subscriber, the lookup resolves the event ids stored in the
      earlier combined digest; queued, sending, accepted **and delivered**
      alerts all establish prior coverage.

## Thresholds & safety rails

| Knob | Env var | Default | Meaning |
| --- | --- | --- | --- |
| Warning threshold | `ALERT_WARNING_AQI` | **151** | US AQI — start of "Unhealthy"; events open here |
| Critical threshold | `ALERT_CRITICAL_AQI` | **201** | escalation to "Very Unhealthy" |
| Confirmation | `ALERT_CONFIRM_READINGS` | 2 | consecutive hourly readings ≥ threshold before alerting |
| Staleness | `ALERT_DATA_STALE_MS` | 3 h | older data never triggers alerts; also guards future timestamps |
| Hysteresis | `ALERT_HYSTERESIS_AQI` | 10 | recovery only below `warning − hysteresis` |
| Cooldown | `ALERT_COOLDOWN_MS` | 6 h | minimum between non-escalated alerts per division |
| Daily cap | `ALERT_DAILY_EMAIL_LIMIT` | 300 | Brevo free tier; extra sends stay queued |
| Retries | `ALERT_MAX_ATTEMPTS` | 5 | with exponential backoff (2 min × attempt) |
| Send pause | `ALERT_EMAIL_SEND_PAUSED` | off | `1` = keep monitoring but never drain the email queue |

CAMS data is **model data** — every event/email labels it, e.g.
`Open-Meteo — CAMS global model`. CAMS is always labelled as model data in the
UI and in alerts.

## Email templates

`server/alerts/templates.ts` — all table-based HTML (works in Gmail/Outlook),
all dynamic values HTML-escaped, every email carries an unsubscribe link and
the CAMS model-data label:

1. `welcomeEmail` — after subscribe (pre-verification), with verify link
2. `verificationEmail` — resend flow
3. `airQualityAlertEmail` — individual division alert (warning/critical)
4. `criticalAlertEmail` — escalation notices
5. `recoveryEmail` — condition improved
6. `combinedDigestEmail` — one card per division for "all Punjab" subscribers
7. `unsubscribeConfirmEmail` — confirmation
8. `testEmail` — admin delivery test with a unique `AG-…` identifier in the
   subject and body (used by Gmail verification; no subscriber data)

Templates are self-tested by the module (non-empty subject, both HTML and
text bodies) and exercised through the test suites.

## Delivery status model

| Status | Meaning |
| --- | --- |
| `queued` | Persisted, waiting for the next queue pass (pending) |
| `sending` | Claimed by the queue, provider request in flight |
| `accepted` | Brevo returned a message id — **not** proof of delivery |
| `delivered` | A verified Brevo webhook reported delivery |
| `bounced` | Hard bounce reported by Brevo |
| `rejected` | Provider rejected/blocked the message |
| `retry_scheduled` | Transient failure; `next_attempt_at` + backoff persisted |
| `failed` | Permanent failure or retry budget exhausted |
| `canceled` | Subscriber unsubscribed before the send |

`POST /api/alerts/webhook/brevo` requires `BREVO_WEBHOOK_SECRET` in either the
`x-airguard-webhook-secret` header (recommended) or an `Authorization: Bearer …`
header. Secrets in query strings are deliberately rejected because URLs are
commonly retained in proxy/access logs. Events are authenticated, stored once
per `(provider, event_key)`, and only upgrade status — a delivered row is never
downgraded by a later duplicate event. Brevo's registration API uses camelCase
names (`hardBounce`, `softBounce`), while incoming event payloads use snake_case
(`hard_bounce`, `invalid_email`); the processor handles those payload forms.

### Register the Brevo webhook after deployment

Do not register a localhost URL. Once `APP_BASE_URL` is the final public HTTPS
origin and the API has been restarted with `BREVO_WEBHOOK_SECRET`, run:

```powershell
# Validate the request without contacting Brevo. Secrets are redacted.
npm run webhook:register -- --dry-run

# Create or update once after explicit approval. The helper checks the URL first.
npm run webhook:register -- --apply
```

`scripts/register-brevo-webhook.mjs` is dry-run-only unless `--apply` is supplied,
refuses HTTP, localhost, `.local`, loopback
and private-network hosts. It sends the secret as
`x-airguard-webhook-secret`, never prints either credential, and subscribes to
delivery, hard/soft bounce, blocked, spam, invalid, deferred, open, click and
unsubscribe events. Registration requires `EMAIL_API_KEY` (or
`BREVO_API_KEY`), `BREVO_WEBHOOK_SECRET`, and a public HTTPS `APP_BASE_URL`.

## Gmail inbox verification

Optional read-only verification layer (`server/alerts/gmail.ts`):

- Official OAuth 2.0 with the **`gmail.readonly`** scope only. No password,
  2FA code, cookie extraction, or send/delete permission is ever requested.
- Tokens are AES-256-GCM encrypted at rest and never returned by any API.
- The admin panel sends ONE unique test email, records the Brevo message id,
  then polls a read-only verify endpoint (no repeated sends). The search uses
  the unique identifier with `includeSpamTrash=true`, requests metadata only,
  and reports Inbox / Spam / Not found / Unavailable honestly.
- A send requires explicit approval from the authenticated admin UI. The typed
  recipient must match the connected Gmail mailbox, and the UI remains disabled
  until the public-HTTPS webhook and Gmail prerequisites are ready. A five-minute
  per-recipient server guard covers concurrent/in-flight and completed statuses,
  so double clicks cannot produce duplicate tests.
- Disconnecting revokes the Google grant and deletes the stored tokens.
  Brevo sending continues to work with Gmail disconnected.

Setup: see `.env.example` (`GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`,
`GMAIL_REDIRECT_URI`, and `GMAIL_TOKEN_ENCRYPTION_KEY`, which is required when
Gmail verification is enabled) and the admin panel's built-in instructions.
Authorised redirect URI: `<APP_BASE_URL>/api/alerts/gmail/callback`.

The callback is intentionally public because Google redirects the browser to
it, but it accepts only a short-lived, HMAC-signed OAuth `state` value. Missing,
expired or tampered state is rejected and redirected back to the admin page as
a failure. The callback never returns tokens or credentials to the browser.

## Environment setup

Copy `.env.example` → `.env` (git-ignored):

```ini
GEMINI_API_KEY=...                  # existing assistant feature
EMAIL_PROVIDER=brevo
EMAIL_API_KEY=xkeysib-...           # https://app.brevo.com/settings/keys/api
EMAIL_FROM_ADDRESS=alerts@yourdomain.com   # must be a verified sender in Brevo
EMAIL_FROM_NAME=AirGuard Punjab
APP_BASE_URL=https://your-app.example.com  # links in emails; no trailing slash
EMAIL_VERIFICATION_TOKEN_SECRET=<32-byte hex>
EMAIL_UNSUBSCRIBE_TOKEN_SECRET=<32-byte hex>
ADMIN_TOKEN=<long random token>
ALERT_TEST_RECIPIENT=you@gmail.com            # optional test-email recipient
ALERT_EMAIL_SEND_PAUSED=0                     # 1 = monitor only, never drain the email queue
BREVO_WEBHOOK_SECRET=<random secret>          # optional until webhooks are configured
CRON_SECRET=<32-byte hex>                     # enables /api/alerts/cron (serverless scheduling)
ALERT_DAILY_DIGEST_ENABLED=0                  # 1 = one daily summary email per subscriber
GMAIL_CLIENT_ID=...                           # optional Gmail verification
GMAIL_CLIENT_SECRET=...
GMAIL_REDIRECT_URI=https://your-app.example.com/api/alerts/gmail/callback
```

Generate the secrets with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Notes:

- With `EMAIL_PROVIDER` empty (local dev default), the provider is `null`,
  emails **stay queued** (visible in the admin dashboard) and nothing goes out
  — safe for development.
- `ALERT_EMAIL_SEND_PAUSED=1` keeps the scheduler and monitoring active but
  makes every queue pass a no-op: rows stay `queued`/`retry_scheduled` with
  attempts untouched. Use it to stage a production Brevo key without sending
  the backlog; remove the flag (and restart the API) to release the queue.
  The admin dashboard shows an explicit "paused" state when set.
- Issuing a fresh verification token cancels older queued/retry welcome and
  verification messages for that subscriber. Older links are invalid after a
  new token is issued, so they must never be drained later.
- Secrets are read from the environment only by the server side; nothing is
  bundled into the browser. Never use `VITE_` prefixes for these values.

## Scheduler & deployment

### Serverless hosts (Vercel): external trigger

Vercel functions freeze between requests, so `setInterval` cannot drive the
15-minute pass. The same code runs one pass per HTTP call instead:

| Endpoint | Work performed | Recommended cadence |
| --- | --- | --- |
| `GET/POST /api/alerts/cron` | monitor → housekeeping → fan-out → queue drain → retention | every 15 min |
| `GET/POST /api/alerts/cron?job=daily` (or `/api/alerts/cron/daily`) | daily digest → queue drain | once a day (~09:00 PKT) |

- Authentication: `Authorization: Bearer $CRON_SECRET` (Vercel Cron sends this
  automatically) or a custom `x-cron-secret` header. With `CRON_SECRET` unset
  the endpoint answers `503 cron-disabled`, so deploying this code starts
  nothing. Secrets in the query string are rejected.
- Vercel Hobby cron jobs may run **only once per day** (±59 min jitter). That
  fits the `daily` job; it cannot drive the 15-minute `tick`.
- For the `tick`, use a free external scheduler (cron-job.org: 1-minute
  granularity, no monthly minute quota) or GitHub Actions (private repo:
  2,000 minutes/month ⇒ 30-minute interval minimum). Point it at the `tick`
  URL and send the secret header.
- Overlap and retries are safe: `job_locks` stops concurrent invocations and
  the data layer is idempotent (event fingerprints, per-subscriber digest
  fingerprints, atomic queue claim). Each run is written to `cron_runs` and
  surfaced in `/admin/alerts`.
- The daily digest is skipped entirely while `ALERT_EMAIL_SEND_PAUSED` is set,
  so unpausing later cannot deliver a backlog of stale summaries.
- While sending is paused, `housekeeping()` does **not** prune expired
  `security_tokens`: the paused queue can still hold rendered emails whose links
  point at those tokens, and a dry-run tick must never invalidate a pending
  subscriber link. Token pruning resumes as soon as sending is live.

#### Stage A — scheduler dry run (no sending)

This is the safe way to prove the scheduler works end to end before any email
can leave the system.

1. Add **only** `CRON_SECRET=<48–64 hex chars>` in Vercel → Project → Settings →
   Environment Variables (Production), then redeploy. Keep
   `ALERT_EMAIL_SEND_PAUSED=1` and `ALERT_DAILY_DIGEST_ENABLED=0`.
2. Register the 15-minute tick with cron-job.org (free):
   - URL: `https://<production-domain>/api/alerts/cron`
   - Schedule: every 15 minutes
   - Header: `x-cron-secret: <same CRON_SECRET value>`
3. Confirm the first authenticated call answers `200` and that `cron_runs` in
   `/admin/alerts` shows `success` rows. `job_locks` must be empty between runs.
4. Confirm nothing was sent: queued rows keep `attempts = 0`, subscribers keep
   `email_verified = 0`, and `security_tokens` is unchanged. Monitoring still
   records `monitor_runs`/`alert_events`; fan-out skips unverified subscribers.

#### Stage B — activate sending (separate approval)

1. Set `ALERT_EMAIL_SEND_PAUSED=0` (releases the queue) and, only if wanted,
   `ALERT_DAILY_DIGEST_ENABLED=1`; redeploy.
2. Register the daily job. Vercel Cron on Hobby runs once per day, anywhere in
   the chosen hour:
   ```json
   { "crons": [{ "path": "/api/alerts/cron/daily", "schedule": "0 4 * * *" }] }
   ```
   (04:00 UTC = 09:00 PKT.)
3. Confirm the first live queue drain and the delivery webhook events.

Do not add the `crons` array before Stage B: without `CRON_SECRET` the endpoint
returns `503` and nothing runs, which is the safe default.

### Long-running host

- `server/index.ts` starts the scheduler when alerts are configured and stops
  it on `SIGINT`/`SIGTERM` (drains the in-flight tick).
- Run on a persistent host: `npm run build && npm start` serves the SPA and
  the API (including `/api/alerts/*`) from one process on `API_PORT` (default 8787).
- To split roles: API-only host with `ALERT_SCHEDULER_DISABLED=1`, and exactly
  one worker process running the same image with `ALERT_SCHEDULER_DISABLED`
  unset. The in-flight guard prevents overlap **inside one process**; it is not
  a distributed lock. Never run two scheduler-enabled instances against the
  same SQLite file.
- Set `ALERT_PROCESS_ROLE=primary` on the sole scheduler owner. Any API-only
  process must use both `ALERT_PROCESS_ROLE=api` and
  `ALERT_SCHEDULER_DISABLED=1`; startup fails closed if that pair is unsafe.
- `GET /api/health` is the non-sensitive deployment health check and verifies a
  trivial SQLite read when alerts are mounted.
- Railway instructions, exact variables, persistent-volume seeding, preflight,
  webhook and final-test gates are in `docs/PRODUCTION-DEPLOYMENT.md`.

## Migration

`openAlertsDatabase()` runs `CREATE TABLE IF NOT EXISTS …` + idempotent column
additions on every boot, so an existing deployment upgrades on restart with no
manual step. Older databases whose `email_notifications` CHECK constraint did
not include the webhook statuses are rebuilt in a transaction and every
existing row is copied across — no data is deleted. The database file defaults
to `data/airguard-alerts.db`; back that directory up with any SQLite backup tool.

## Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| Subscribe answers `503 alerts-not-configured` | `EMAIL_VERIFICATION_TOKEN_SECRET` not set |
| Emails stay `queued` forever | No provider configured (`EMAIL_PROVIDER`/`EMAIL_API_KEY`) — expected in dev |
| `verified=0` but emails send anyway | Subscribers are gated on verified+active; check `/admin/alerts` |
| Verification link rejected (400) | Token expired (24 h default) or already used — resend from the subscribe form |
| Manage/unsubscribe link rejected (403) | Links expire (manage 14 days, unsubscribe 30 days by default) or were revoked by a fresh verification |
| No events detected | Data stale (>3 h), fewer than 2 consecutive readings ≥ threshold, or the CAMS fetch failed (see `monitor_runs.note` in admin) |
| Admin says `401` | Missing/invalid admin session or CSRF token, or a wrong Bearer token; `503` means `ADMIN_TOKEN` unset |
| Two processes double-send | The in-flight guard is process-local. Run exactly one scheduler-enabled process; set `ALERT_SCHEDULER_DISABLED=1` on every API-only instance |
| Brevo rejects the sender | `EMAIL_FROM_ADDRESS` must be a verified sender in the Brevo account |

## Security notes

- Tokens are random 32-byte URL-safe strings; only HMAC hashes are stored.
- Secrets, API keys and ADMIN_TOKEN are server-side only.
- Anti-enumeration: `POST /subscribe` returns the same generic `202` for new,
  unverified, already-verified and already-active addresses (an active address
  is never re-mailed or modified); `resend-verification` answers identically
  whether or not the email exists; expired/used verify tokens return a generic
  400.
- Verification lifecycle: `GET /verify?token=…` only validates, so link
  prefetchers/scanners cannot burn the one-time token. `POST /verify` with the
  token consumes it once and activates the subscription. The landing page asks
  the recipient to confirm before the POST.
- Rate limits: signup 8 / 10 min per IP plus 5 onboarding emails
  per address / hour; resend 10 / hour per IP and 3 / hour per email; verify
  30 / min per IP; manage 60 / min per IP; unsubscribe 60 / min per IP;
  test-email 6 / hour per IP; admin login 5 / 15 min per IP. The email-sending
  endpoints (subscribe, resend) enforce both an in-process limiter and a shared
  database counter, so cold starts and multiple serverless instances share the
  same budget. The remaining limiters are per process; behind a proxy set
  `TRUST_PROXY_HOPS` to the exact hop count (never a blanket `true`).
- Admin endpoints require a bearer token or a short-lived `HttpOnly`
  `SameSite=Strict` session cookie plus a CSRF header, and disable caching
  (`no-store`). The UI masks recipient addresses by default; revealing them is
  an explicit, session-only display choice. No API response includes
  ADMIN_TOKEN, provider keys, webhook secrets or Gmail OAuth tokens.
- Gmail OAuth tokens are encrypted at rest with a dedicated
  `GMAIL_TOKEN_ENCRYPTION_KEY`. There is no deterministic fallback: enabling
  Gmail without that key fails closed instead of deriving a weak/reused key.
- Webhook credentials are accepted only through headers, never URL query
  parameters, preventing accidental disclosure in access logs and referrers.
- Unsubscribe cancels queued (not yet delivered) email instantly — GDPR-style
  right to opt out is honoured in one click.
- Consent is required at subscribe time and timestamped.

## Tests

Every layer is tested offline (in-memory DB, injected dataset loader, injected
provider, fixed clock):

```powershell
npx vitest run server/alerts   # 131 alert tests
npx vitest run                 # whole repo (210 tests)
npx tsc --noEmit               # type check
npm run build                  # production build
```

Suites:

- `subscriptions.test.ts` — 12 HTTP lifecycle tests (validation, verify/reuse,
  expired token, post-verification welcome, verification gating, manage PATCH,
  unsubscribe canceling queued mail, admin auth, anti-enumeration)
- `cron.test.ts` — one-shot scheduler pass: tick orchestration, daily job,
  fresh/stale locks, failure logging, plus the `/api/alerts/cron` endpoint
  (503 without a secret, 401, invalid job, bearer and header auth)
- `dailyDigest.test.ts` — daily digest: opt-in gate, send-pause gate, coverage
  scoping, per-day dedupe, next-day delivery, stale-data omission, PKT day keys
- `rateLimitDb.test.ts` — shared fixed-window limiter: limit/deny, window
  rollover, namespace isolation, reset, pruning, fail-open behaviour
- `digests.test.ts` — 8 division-filtering scenarios + digest scenarios A–H,
  including send pause, stale-claim recovery, delivered-alert recovery and
  All-Punjab combined-digest recovery coverage
- `monitor.test.ts` — 11 monitoring edge cases (confirmation, staleness, future
  timestamps, outage, escalation, recovery, hysteresis, dedupe)
- `diagnostics.test.ts` — 11 delivery tests (single test-email send + five-minute
  all-status/concurrent dedupe guard, provider failure, unconfigured provider,
  Brevo webhook dedupe/terminal delivery, spam/hard-bounce suppression,
  snake_case invalid-email handling, encrypted Gmail OAuth tokens +
  Spam search + revoke, admin auth, callback failures, webhook secret)
- `admin.test.ts` — 4 admin-stats contract tests: all 10 divisions, verified
  counts, exact alert rules, pending-first queue ordering, known test-recipient
  counts, webhook readiness and secret non-disclosure

## Frontend

- `src/pages/AlertsPage.tsx` — Alerts Center; the **Email alerts** tab hosts the subscription form (`/alerts#subscribe`)
- `src/components/alerts/SubscribeForm.tsx` — subscribe section (Email alerts tab, `/alerts#subscribe`)
- `src/components/alerts/AlertPreferences.tsx` — manage form
- `src/pages/VerifyEmailPage.tsx` (`/verify-email`)
- `src/pages/ManagePage.tsx` (`/manage`)
- `src/pages/UnsubscribePage.tsx` (`/unsubscribe`)
- `src/pages/AdminAlertsPage.tsx` (`/admin/alerts`, prompts for the admin token)
- `src/services/alertsApi.ts` — typed client for all endpoints
