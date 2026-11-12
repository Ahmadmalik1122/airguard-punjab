# API Reference — AirGuard Punjab

Base URL: same origin as the SPA. In development Vite proxies `/api` to
`http://localhost:8787`.

All responses are JSON. Errors use:

```json
{ "error": { "code": "machine-code", "message": "Human-readable message." } }
```

`Cache-Control: no-store` is set on sensitive endpoints. JSON request bodies are
limited to 64 kB.

## 1. Health

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/health` | none | Readiness. Returns `{ ok, service, alertsDatabase }`; `alertsDatabase` is `ready` only when the SQLite read succeeds. |
| GET | `/api/assistant/health` | none | `{ ok, assistant: { configured, model } }` — never exposes the key. |

## 2. AirGuard AI

### `POST /api/assistant/chat`

```json
{
  "messages": [{ "role": "user", "content": "What is the AQI in Lahore?" }],
  "page": { "path": "/cities/lahore", "cityId": "lahore" }
}
```

Rules: 1–20 messages; last turn must be `user`; user text ≤ 2,000 chars;
assistant text ≤ 4,000; total ≤ 16,000. Only the last 12 turns are forwarded.

```json
{
  "reply": "…",
  "model": "gemini-3.5-flash",
  "dataUpdatedAt": 1793434751063,
  "dataSource": "Open-Meteo Air Quality API — CAMS global atmospheric composition model",
  "dataAvailable": true
}
```

| Status | Codes |
| --- | --- |
| 400 | `invalid-json`, `invalid-messages`, `invalid-role`, … |
| 413 | `request-too-large` |
| 422 | `assistant-blocked` |
| 429 | `rate-limited`, `assistant-quota` (with `Retry-After`) |
| 502 | `assistant-upstream` |
| 503 | `assistant-not-configured`, `assistant-misconfigured`, `assistant-model-unavailable` |
| 504 | `assistant-timeout` |

## 3. Public alert subscription API

Mounted under `/api/alerts`. Validation is server-side; the client cannot widen
its coverage beyond the stored consent.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/subscribe` | Create or re-subscribe. Always returns the same generic `202` to prevent enumeration. |
| GET | `/verify?token=…` | Validate a verification link **without consuming it** (safe for mail-scanner prefetch). |
| POST | `/verify` | Consume the one-time token and activate the subscription. Returns a manage token. |
| POST | `/resend-verification` | Generic response whether or not the address exists. Rate-limited per IP and per address. |
| GET | `/manage?token=…` | Read the current subscription profile. |
| PATCH | `/manage` | Update name/coverage/preferences. |
| POST | `/unsubscribe` | Disable the subscription and send a final confirmation. |
| POST | `/webhook/brevo` | Brevo delivery events. Requires `x-airguard-webhook-secret` (or `x-brevo-webhook-secret`, or bearer) matching `BREVO_WEBHOOK_SECRET`. |
| GET | `/gmail/callback` | Google OAuth redirect target for the optional Gmail verification flow. |

### Subscribe request

```json
{
  "fullName": "Example Subscriber",
  "email": "subscriber@example.com",
  "coverageType": "division",
  "selectedDivision": "lahore",
  "severityLevels": ["warning", "critical"],
  "recoveryEnabled": true,
  "consent": true
}
```

`coverageType` is `division` (requires a valid `selectedDivision` from the ten
divisions) or `all`. `severityLevels` must contain at least one of `warning`,
`critical`. `consent` must be `true`.

### Verification

```json
// POST /api/alerts/verify
{ "token": "<raw token from the email link>" }
```

```json
{
  "ok": true,
  "manageUrl": "https://…/manage?token=…",
  "manageToken": "…",
  "profile": { "id": "…", "emailVerified": true, "coverageType": "division", "…": "…" }
}
```

Tokens are single-use. An invalid, expired or already-used token returns `400`
with code `verification-failed`.

## 4. Admin API

Admin routes live under `/api/alerts/admin`. Two authentication modes are
accepted:

1. **Browser session (preferred):** `POST /api/alerts/admin/session` with the
   admin token creates an HttpOnly, `SameSite=Strict` cookie scoped to
   `/api/alerts/admin` and returns a CSRF token. State-changing requests must
   send `x-airguard-csrf: <token>`.
2. **Bearer (automation):** `Authorization: Bearer <ADMIN_TOKEN>`.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/admin/session` | Exchange `ADMIN_TOKEN` for a short-lived session + CSRF token. |
| GET | `/admin/session` | Session status (never returns the token). |
| DELETE | `/admin/session` | Log out and clear the cookie. |
| GET | `/admin/stats` | Subscriber, event, digest, queue and delivery summary. |
| DELETE | `/admin/subscribers/:id` | Remove a subscriber record (audited). |
| GET | `/admin/health` | Live Brevo account/sender probe + Gmail status. |
| POST | `/admin/test-email` | Queue one uniquely identified delivery test. |
| GET | `/admin/test-email/:id` | Poll the test and (when configured) search Gmail. |
| GET | `/admin/gmail/connect` | Return the Google OAuth consent URL. |
| POST | `/admin/gmail/disconnect` | Revoke the grant and delete stored tokens. |

### Test-email semantics

- The test is sent to `ALERT_TEST_RECIPIENT` (defaults to the verified sender).
- Each request gets a unique identifier embedded in the subject/body.
- A `202`/`201` from Brevo means **accepted**, not delivered.
- `delivered` requires a verified Brevo webhook event or a real Gmail match.
- The endpoint never sends while `ALERT_EMAIL_SEND_PAUSED=1`.

## 5. Rate limits (in-process)

| Area | Limit |
| --- | --- |
| Subscribe (per IP) | 8 / 10 min |
| Onboarding email (per address) | 5 / hour |
| Resend verification (per IP) | 10 / hour; 3 / hour per address |
| Verify (per IP) | 30 / min |
| Manage/unsubscribe (per IP) | 60 / min |
| Admin login (per IP) | 5 / 15 min |
| Assistant chat (per IP) | `ASSISTANT_RATE_LIMIT` (default 15 / min) |

Limits are per process. Run a single API replica or add a shared limiter/WAF
when scaling horizontally.
