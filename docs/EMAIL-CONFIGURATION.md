# Email Configuration & Troubleshooting

AirGuard Punjab sends opt-in air-quality alerts through **Brevo** and stores the
outbound queue in **SQLite**. Delivery confirmation is separate from provider
acceptance. This guide covers configuration, the safety pause, delivery states,
webhooks, Gmail verification and common failures.

For the internal design see [`ALERTS.md`](ALERTS.md); for the historical
diagnostic report see [`EMAIL-ALERT-DIAGNOSTIC-REPORT.md`](EMAIL-ALERT-DIAGNOSTIC-REPORT.md).

## 1. Required configuration

Copy `.env.example` to `.env` (git-ignored) and set:

| Variable | Purpose |
| --- | --- |
| `EMAIL_PROVIDER` | `brevo` to enable sending; empty/`none` to disable |
| `EMAIL_API_KEY` | Brevo API key (server-side only) |
| `EMAIL_FROM_ADDRESS` | Verified sender in Brevo |
| `EMAIL_FROM_NAME` | Display name |
| `APP_BASE_URL` | Public origin used in verification/unsubscribe links |
| `EMAIL_VERIFICATION_TOKEN_SECRET` | HMAC secret for verification tokens |
| `EMAIL_UNSUBSCRIBE_TOKEN_SECRET` | HMAC secret for manage/unsubscribe tokens |
| `ALERT_PAYLOAD_ENCRYPTION_KEY` | AES-256-GCM key for queued payloads (required in production) |
| `ADMIN_TOKEN` | Admin API/session secret |
| `BREVO_WEBHOOK_SECRET` | Shared secret for delivery webhooks (optional until configured) |

Generate secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Production startup fails closed if these are missing/weak or if
`APP_BASE_URL` is not `https://`.

## 2. Safety pause and scheduler

| Variable | Effect |
| --- | --- |
| `ALERT_EMAIL_SEND_PAUSED=1` | The monitor and fan-out still run, but `processQueue()` sends nothing. Queued/retry rows are left untouched. |
| `ALERT_TEST_SEND_ENABLED=1` | Enables the admin "Send & Verify Test Email" action. Default **off**; the test path is independent of the queue pause so testing never requires releasing real mail. |
| `ALERT_SCHEDULER_DISABLED=1` | No background monitoring loop. Use for API-only/test processes. |
| `ALERT_PROCESS_ROLE=api` | Requires `ALERT_SCHEDULER_DISABLED=1`; prevents accidental double-scheduling. |
| `ALERT_DAILY_EMAIL_LIMIT` | Provider daily cap (default 300, Brevo free tier). Extra jobs stay queued. |

**Keep `ALERT_EMAIL_SEND_PAUSED=1` until the client explicitly approves live
sending.** Changing it is an operational decision, not a code change.

## 3. What "sent" means

| State | Meaning |
| --- | --- |
| `queued` | Rendered payload stored (encrypted), waiting for the queue |
| `sending` | Claimed by the worker; provider call in flight |
| `accepted` | Brevo returned a message id (HTTP 201). **Not delivery.** |
| `delivered` | A verified Brevo webhook or a real Gmail match confirmed arrival |
| `retry_scheduled` | Transient failure; exponential backoff (2 min doubling, cap 1 h) |
| `bounced` / `rejected` | Provider reported a hard failure |
| `failed` | Permanent failure or retry budget exhausted |
| `canceled` | Superseded onboarding email or explicit cancellation |

Never report `accepted` as "delivered". A `200/201/202` API response only proves
the provider accepted the request.

## 4. Delivery webhook (Brevo)

1. Deploy the API on public HTTPS.
2. Set `BREVO_WEBHOOK_SECRET` to a long random value.
3. Register the callback:

```bash
npm run webhook:register -- --dry-run   # validate without contacting Brevo
npm run webhook:register -- --apply     # create/update after approval
```

Callback URL: `https://<your-domain>/api/alerts/webhook/brevo`.

Brevo must send the shared secret in `x-airguard-webhook-secret` or
`x-brevo-webhook-secret` (a bearer token is also accepted). Query-string
secrets are deliberately rejected because URLs are logged.

The handler de-duplicates by `(provider, event_key)`, records the raw event, and
maps `delivered` / bounce / invalid events onto the queue row. Unknown event
types are recorded without downgrading status.

## 5. Optional Gmail inbox verification

This is **read-only** and only confirms that a test email arrived; Brevo remains
the send path.

1. Enable the Gmail API in a Google Cloud project.
2. Configure an External/Testing OAuth consent screen and add the test inbox.
3. Create a Web-application OAuth client.
4. Add the redirect URI:
   - Local: `http://localhost:5173/api/alerts/gmail/callback`
   - Production: `https://<your-domain>/api/alerts/gmail/callback`
5. Set `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REDIRECT_URI` and
   `GMAIL_TOKEN_ENCRYPTION_KEY`.
6. Restart, then use `/admin/alerts` → **Connect Gmail verification**.

Scope requested: `https://www.googleapis.com/auth/gmail.readonly`. No password
or 2FA code is requested. Tokens are encrypted at rest; there is **no key
fallback**. If `GMAIL_TOKEN_ENCRYPTION_KEY` is empty, connecting fails safely
instead of storing weakly protected tokens.

## 6. Admin test email

`POST /api/alerts/admin/test-email` queues one uniquely identified message to
`ALERT_TEST_RECIPIENT`. Poll `GET /api/alerts/admin/test-email/:id` to see:

- provider acceptance (`accepted`);
- Gmail match (`gmail_inbox` / `gmail_spam`) when connected;
- webhook confirmation (`delivered`).

The test path is gated by `ALERT_TEST_SEND_ENABLED=1` (default off) and does
**not** depend on `ALERT_EMAIL_SEND_PAUSED`; testing therefore never requires
releasing the real notification queue. It never re-sends while the UI is polling,
each request uses a fresh identifier, and a failed provider call can be retried
after a short 30-second cooldown.

## 7. Subscription and alert workflow

1. `POST /api/alerts/subscribe` stores an unverified subscriber and queues a
   welcome email containing a one-time verification link.
2. `POST /api/alerts/verify` activates the subscription (GET only validates, so
   mail scanners cannot burn the token).
3. The monitor detects a confirmed threshold breach for a division.
4. Division subscribers get one email for that division; All-Punjab subscribers
   get **one combined digest** for the batch.
5. Duplicate events are suppressed by event fingerprint, per-subscriber
   notification checks and a unique digest fingerprint.
6. Recovery emails are sent only if the subscriber enabled them and previously
   received an alert for that division.

## 8. Troubleshooting

| Symptom | Check |
| --- | --- |
| Emails stay `queued` | `ALERT_EMAIL_SEND_PAUSED=1`, provider not configured, daily cap reached, or no scheduler/worker |
| `auth-failed` | Brevo API key rejected (401/403); rotate the key |
| `invalid-request` | Sender not verified in Brevo, malformed recipient, or payload rejected (400) |
| Repeated `retry_scheduled` | Transient 429/5xx/network; inspect `error_message` and provider status |
| `accepted` but no inbox delivery | Normal until a webhook/Gmail match confirms; check spam, sender reputation, Brevo event log |
| Webhook returns 401 | Secret header mismatch; Brevo must send the exact `BREVO_WEBHOOK_SECRET` |
| Webhook returns 503 | `BREVO_WEBHOOK_SECRET` is not configured |
| Verification link says invalid | Token expired, already used, or the subscriber is already verified |
| Gmail connect fails | Missing client id/secret/redirect URI or `GMAIL_TOKEN_ENCRYPTION_KEY` |
| `duplicate_risk = 1` | The process crashed after claiming a job; the email may have been accepted already (at-least-once) |

Useful admin views: `/admin/alerts` (queue, events, delivery diagnostics) and
`GET /api/alerts/admin/health` (Brevo account/sender + Gmail status).

## 9. Operational rules

- Never send to real subscribers during testing. Use mocks or a controlled test
  inbox.
- Never log API keys, SMTP passwords, OAuth tokens or webhook secrets.
- Keep `ALERT_EMAIL_SEND_PAUSED=1` until explicit client approval.
- Run a single scheduler instance (`ALERT_PROCESS_ROLE=primary`) unless you add
  a shared lock; in-process limiters and the queue assume one writer.
- Back up the SQLite database before schema or provider changes.
