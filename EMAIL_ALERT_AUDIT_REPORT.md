# AirGuard Punjab — Email Alert System Audit & Repair Report

**Audit date:** 2026-11-12  
**Scope:** Brevo integration, subscriptions, alert generation, queue/scheduler, templates, admin test email, delivery tracking  
**Mode:** Code inspection + offline/mocked tests + read-only provider probes  
**Live email sends during this audit:** **None**  
**`ALERT_EMAIL_SEND_PAUSED`:** **unchanged (`1`)**  
**Deployment / Git push:** not performed

## Final classification

**Partially working.**

The email pipeline is structurally sound and the code-level defects found in the previous audit are now fixed and covered by regression tests. However, **no live delivery through the current environment was verified** in this audit: sending is still paused, `APP_BASE_URL` is `http://localhost:5173`, no Brevo webhook is registered, there are **zero verified active subscribers**, the sender is on `gmail.com`, and the production-only encryption keys are missing. Treat the system as **ready for controlled pre-production testing, not yet verified in production**.

---

## 1. Existing architecture

The alert system is a server-side subsystem mounted under `/api/alerts` inside the same Node/Express process as the site API.

| Layer | Implementation |
| --- | --- |
| Subscription API | `server/alerts/routes.ts`: subscribe, verify, resend verification, manage preferences, unsubscribe, admin endpoints, Brevo webhook |
| Storage | SQLite via Node's built-in `node:sqlite` (`server/alerts/db.ts`): `subscribers`, `security_tokens`, `alert_events`, `digests`, `email_notifications`, `monitor_runs`, `provider_events`, `delivery_tests`, `gmail_credentials`, `admin_sessions`, `audit_log` |
| Monitoring | `server/alerts/monitor.ts`: hourly Open-Meteo/CAMS dataset, freshness and numeric validation, consecutive-reading confirmation, hysteresis, escalation, recovery, per-division cooldown, stable event fingerprints |
| Thresholds | Defaults: warning ≥ 151 US AQI, critical ≥ 201, 2 confirming readings, 10 AQI hysteresis, 6 h cooldown (`server/alerts/config.ts`) |
| Fan-out | `server/alerts/digests.ts`: division subscribers get only their division; All-Punjab subscribers get **one combined digest per batch**; unverified/inactive subscribers are skipped; per-event and per-digest dedupe |
| Queue | `server/alerts/emailService.ts`: encrypted rendered payloads at rest, `queued → sending → accepted → delivered` plus `retry_scheduled`, `bounced`, `rejected`, `failed`, `canceled`; bounded exponential backoff (2 min doubling, capped at 1 h, max 5 attempts), daily cap (default 300) |
| Provider | `server/alerts/providerBrevo.ts`: `POST https://api.brevo.com/v3/smtp/email` with server-side `api-key`; 201 = **acceptance only**, never delivery; 401/403 terminal, 400 terminal, 429/5xx/network retryable |
| Delivery tracking | `server/alerts/diagnostics.ts`: Brevo transactional webhook (`POST /api/alerts/webhook/brevo`, shared-secret header or bearer), event dedupe, status upgrades; optional read-only Gmail OAuth search for the unique test identifier |
| Admin test | `POST /api/alerts/admin/test-email` → one unique test to the pre-approved `ALERT_TEST_RECIPIENT`; polling endpoint only reads/searches |
| Scheduler | `server/alerts/runtime.ts`: monitor + fan-out + queue drain on an interval; queue pause leaves jobs untouched |
| Templates | `server/alerts/templates.ts`: table-based inline-CSS HTML plus full text alternative; all dynamic values HTML-escaped |
| Secrets | Read only from server environment; verification/unsubscribe tokens stored as HMAC hashes; queued payloads AES-256-GCM encrypted; Gmail tokens AES-256-GCM encrypted |

Safeguards retained: global send pause, admin bearer/session auth with CSRF, rate limits, recipient allowlist for tests, anti-enumeration responses, no credentials in the browser bundle.

---

## 2. Problems discovered

### Confirmed code defects (fixed in this audit)

| # | Severity | Problem |
| --- | --- | --- |
| 1 | High | **Queue claim was not atomic.** Two overlapping `processQueue()` passes could both send the same row, because each pass held a candidate snapshot across `await provider.send()` and then updated `status='sending'` unconditionally. Duplicate delivery was possible whenever ≥2 rows were queued. |
| 2 | Medium | **Recipient addresses could be stored/logged.** Raw provider error text was persisted to `email_notifications.error_message` and printed to logs; Brevo 400/network messages can echo the recipient address. |
| 3 | Medium | **Delivery-test webhook upgrade never matched.** `delivery_tests.provider_message_id` stores Brevo's bracketed `<...>` value, but the delivered-webhook update matched only the normalized value. Tests could remain `accepted` even after a real `delivered` event. |
| 4 | Medium | **Gmail reported `connected: true` from row existence alone.** If `GMAIL_TOKEN_ENCRYPTION_KEY` was missing or rotated, stored tokens could not be decrypted, yet the admin UI claimed the mailbox was connected and every search failed. |
| 5 | Medium | **Admin test email bypassed the global pause with only a request confirmation.** Unpausing just to test would also release real queued mail; there was no independent opt-in gate. |
| 6 | Low | **A failed test email was reused for 5 minutes.** `api_failed` records were treated like successful/in-flight tests, so an operator could not retry a transient failure without waiting for the full cooldown. |
| 7 | High | **A permanently failed digest blocked its events forever.** On permanent queue failure the digest stayed `pending`; digest dedupe then treated its events as already sent and the unique fingerprint blocked re-insertion. Those alerts could never be retried. |
| 8 | Low | **Webhook registration script mishandled an empty collection.** It accepted only HTTP 404 + `document_not_found`; the live account returns **HTTP 400 + `document_not_found`**, so registration aborted instead of creating the first webhook. |
| 9 | Low | **Documentation was inaccurate.** It claimed the admin test respected `ALERT_EMAIL_SEND_PAUSED`, which the code did not do, and it did not document the new independent test gate. |

### Environment / operational blockers (not code defects)

| # | Finding |
| --- | --- |
| 10 | `APP_BASE_URL=http://localhost:5173` — verification/unsubscribe links point at localhost and Brevo cannot reach the webhook. |
| 11 | No Brevo transactional webhook is registered (`GET /v3/webhooks?type=transactional` → HTTP 400 `document_not_found`). |
| 12 | Sender is active in Brevo but uses a `gmail.com` address; SPF/DKIM/DMARC alignment for the sending domain is not demonstrated. |
| 13 | `ALERT_PAYLOAD_ENCRYPTION_KEY` is missing; development falls back to a key derived from token secrets. Production startup correctly refuses to run in this state. |
| 14 | `GMAIL_TOKEN_ENCRYPTION_KEY` is missing, so the one stored Gmail credential cannot be decrypted; Gmail verification is unusable until the key is set and Gmail is reconnected. |
| 15 | `ALERT_TEST_RECIPIENT` and `ALERT_TEST_SEND_ENABLED` are unset. The test action is therefore correctly disabled. |
| 16 | Zero subscribers are simultaneously verified and active (8 total: 3 active but unverified, 5 inactive). No live alert can reach a subscriber today. |
| 17 | The paused queue contains 2 `welcome` rows (0 attempts) whose payloads were encrypted with the development fallback key and contain localhost links. They must not be released as-is. |
| 18 | Historical monitor runs are 31 failed / 81 success. This is a monitoring/data-source signal, not an email defect, but it affects how often alerts are generated. |

---

## 3. Root causes

1. **Duplicate sends:** a select-then-unconditional-update pattern across an `await`, with no compare-and-set on row state.
2. **PII in errors/logs:** provider/network exception messages were used verbatim; no redaction boundary existed.
3. **Bracketed ID mismatch:** Brevo returns message IDs as `<...>`; the queue stored them verbatim while the webhook handler normalized them. Email-row matching already tried both forms; the delivery-test update did not.
4. **False Gmail status:** `connected` was derived from `Boolean(row)` instead of proving the stored refresh token is decryptable under the current key.
5. **Test-send bypass:** the only guard was a client-supplied confirmation string; the global pause is intentionally not applied to the test path, so a separate server-side opt-in was missing.
6. **Digest deadlock:** failure handling updated only `email_notifications`; `digests.status` and digest-based dedupe were not part of the failure/recovery contract.
7. **Webhook script:** the empty-collection response shape differs by Brevo account/API version; only one variant was handled.
8. **Operational gaps:** local development configuration was never replaced with a public HTTPS deployment, verified sending domain, production keys, and an actual subscriber.

---

## 4. Files modified

### Code (this audit)

| File | Change |
| --- | --- |
| `server/alerts/emailService.ts` | Atomic conditional claim; redacted stored/logged errors; digest marked `failed` on permanent/payload failure; explicit acceptance log line (submission ≠ delivery) |
| `server/alerts/digests.ts` | Failed digests no longer count as prior coverage; same-fingerprint failed digest is reset and re-enqueued |
| `server/alerts/diagnostics.ts` | Default-off `ALERT_TEST_SEND_ENABLED` gate; 30 s `api_failed` retry cooldown; redacted errors/logs; bracketed delivery-test ID matching |
| `server/alerts/gmail.ts` | `connected` now requires a decryptable refresh token and configured OAuth client; actionable error message |
| `server/alerts/config.ts` | New `testSendEnabled` setting from `ALERT_TEST_SEND_ENABLED` (default false) |
| `server/alerts/providerBrevo.ts` | Network-error log redaction |
| `server/alerts/testing.ts` | Test config sets the test gate on (production default remains off) |
| `server/alerts/redact.ts` | **New** shared email/PII redaction helper |
| `scripts/register-brevo-webhook.mjs` | Treats HTTP 400 + `document_not_found` as an empty webhook collection |
| `.env.example` | Documents `ALERT_TEST_SEND_ENABLED` and its independence from the pause |
| `docs/EMAIL-CONFIGURATION.md` | Corrects the test-email behavior and documents the new gate |

### Tests added/updated

| File | Coverage |
| --- | --- |
| `server/alerts/providerBrevo.test.ts` | **New**: 201 acceptance + correlation header, 400/401 terminal, 429 backoff, 5xx/network retry, redaction, health probe |
| `server/alerts/diagnostics.test.ts` | Test gate off, error redaction, `api_failed` retry cooldown, bracketed delivery-test upgrade |
| `server/alerts/queueRecovery.test.ts` | Concurrent queue passes send each row exactly once |
| `server/alerts/digests.test.ts` | Permanently failed digest is retried by the next fanout |
| `server/alerts/config.test.ts` | Test gate default-off; Gmail `connected` false when the token cannot be decrypted |

### Deliverable

- `EMAIL_ALERT_AUDIT_REPORT.md` (this file)

No UI, dataset, AI assistant, or unrelated application code was changed in this audit.

---

## 5. Fixes implemented

1. **Atomic queue claim**
   - Rows are now claimed with a single conditional update:
     `... SET status='sending' WHERE id=? AND status IN ('queued','retry_scheduled') AND attempts < maxAttempts`.
   - A concurrent pass that holds a stale candidate snapshot gets `changes = 0` and skips the row.
   - Attempt counting and retry backoff semantics are unchanged.

2. **PII-safe error handling**
   - New `redactEmails()` / `redactError()` helper replaces every email address with `[redacted-email]`.
   - Applied to stored `error_message` values and all provider/Gmail error log lines.
   - Queue logs use row IDs, never addresses.

3. **Delivery-test status matching**
   - Delivered webhooks now match normalized, bracketed, and raw message IDs against `delivery_tests`.

4. **Honest Gmail status**
   - `connected` requires `config.gmail.enabled` **and** a refresh token that decrypts under the current key.
   - Undecryptable credentials now return a specific error instructing the operator to set `GMAIL_TOKEN_ENCRYPTION_KEY` and reconnect.

5. **Independent admin test gate**
   - `ALERT_TEST_SEND_ENABLED=1` is required; default is off.
   - This deliberately does not change or bypass `ALERT_EMAIL_SEND_PAUSED`, so testing never releases real queued mail.
   - The existing `SEND_ONE_APPROVED_TEST` confirmation and `ALERT_TEST_RECIPIENT` allowlist remain in force.

6. **Bounded retry of failed tests**
   - `api_failed` records no longer block the 5-minute success cooldown, but a 30-second failure cooldown prevents tight retry loops.

7. **Digest recovery**
   - Permanent failure (or invalid stored payload) marks the digest `failed`.
   - Failed digests are excluded from prior-coverage checks.
   - A later fanout with the same event set resets that digest to `pending` and enqueues it again; a different event set creates a new digest.
   - No duplicate successful digest is created.

8. **Provider submission vs delivery logging**
   - Every accepted send logs: “accepted by provider (submission only; delivery not yet confirmed)”.
   - A verified delivered webhook logs a separate per-row “delivery confirmed” line.
   - `delivered` is still only set by a verified webhook (or a real Gmail match).

9. **Webhook registration fix**
   - The script now handles both empty-collection response shapes (`404` and `400` with `document_not_found`) and still refuses any other non-2xx response.

10. **Documentation alignment**
    - `.env.example` and `docs/EMAIL-CONFIGURATION.md` now describe the real test-email behavior.

---

## 6. Test cases and results

### Commands run

| Command | Result |
| --- | --- |
| `npx vitest run server/alerts` | **12 files / 102 tests passed** |
| `npm test` | **24 files / 181 tests passed** (baseline before this audit: 23 files / 166 tests) |
| `npm run build` | **Passed** (`tsc --noEmit` + `vite build`) |

### New/updated regression cases

| Case | Expected | Result |
| --- | --- | --- |
| Two overlapping `processQueue()` passes with 2 queued rows | Each row sent once; 2 unique sends; 2 `accepted` | Pass |
| Brevo 201 response | Message ID recorded; `X-Mailin-custom` correlation header present | Pass |
| Brevo 400 | Terminal `invalid-request`; no retry; address redacted | Pass |
| Brevo 401/403 | Terminal `auth-failed` | Pass |
| Brevo 429 | Retryable; `Retry-After` honored (30 s) | Pass |
| Brevo 5xx / network failure | Retryable `transient` / `network`; address redacted | Pass |
| Provider health probe | Account + sender active reported | Pass |
| Admin test with `ALERT_TEST_SEND_ENABLED` off | `403 test-send-disabled`; zero provider calls | Pass |
| Admin test provider error containing an address | Stored as `[redacted-email]`; address absent | Pass |
| Failed test retry | Reused inside 30 s; fresh send allowed after | Pass |
| Delivered webhook for bracketed test ID | `delivery_tests.status = delivered` | Pass |
| Permanently failed digest | Digest `failed`; next fanout re-enqueues; later `accepted`/`sent` | Pass |
| Gmail token encrypted with another key | `connected: false` + decrypt error | Pass |
| Test gate config parsing | Default `false`; `ALERT_TEST_SEND_ENABLED=1` → `true` | Pass |
| Global pause | Rows remain `queued`, zero provider calls | Pass (existing Scenario E) |
| Division filtering / All-Punjab combined digest / dedupe | Existing scenarios still pass | Pass |

No test used a real provider or a real mailbox. All provider behavior was mocked in-process.

---

## 7. Brevo configuration status

Read-only probes were run against `https://api.brevo.com/v3` with the server-side key. Output was redacted; no email was sent.

| Check | Observed |
| --- | --- |
| API key / account | `GET /v3/account` → **HTTP 200**; plan **free**, **300 credits/day** |
| Configured sender | `GET /v3/senders` → **HTTP 200**, 1 sender, configured sender present and **active** |
| Sender domain | `gmail.com` (public mailbox domain; SPF/DKIM/DMARC alignment not demonstrated) |
| Transactional webhook | `GET /v3/webhooks?type=transactional` → **HTTP 400**, code `document_not_found`, **0 webhooks** |
| Webhook callback reachability | Not reachable: `APP_BASE_URL` is `http://localhost:5173` |
| Brevo submission path | Implemented and unit-tested; **no live submission attempted** |

Conclusion: Brevo authentication works and the configured sender is accepted by Brevo. Delivery-event tracking is **not configured**, and the current sender/domain setup carries deliverability risk.

---

## 8. Actual delivery verification status

**Not verified in this audit.**

- No email was sent during this audit; production sending was not enabled and `ALERT_EMAIL_SEND_PAUSED=1` was not changed.
- No Brevo webhook exists, so no new delivery event could be observed.
- Gmail verification cannot run because `GMAIL_TOKEN_ENCRYPTION_KEY` is missing and the stored credential cannot be decrypted.
- There are **zero verified active subscribers**, so no real subscriber alert could be produced.
- Database aggregates (read-only, no addresses):
  - `email_notifications`: 4 `accepted`, 14 `canceled`, 2 `queued` (both `welcome`, 0 attempts)
  - `delivery_tests`: 1 `gmail_inbox`, 2 `gmail_not_found`
  - `provider_events`: 2 `opened`
  - `digests`: none
- The single `gmail_inbox` result is **historical evidence** from before this audit; it does not verify the repaired code or the current configuration.

An HTTP 201/202 from Brevo is recorded only as **accepted**. It is not treated as inbox delivery anywhere in the system.

---

## 9. Remaining blockers

1. **No verified active subscribers** — 0 of 8 subscribers can receive an alert today.
2. **Global pause is on** — `ALERT_EMAIL_SEND_PAUSED=1`.
3. **Localhost base URL** — links are unusable outside the machine and Brevo cannot reach the webhook.
4. **No registered Brevo webhook** — delivery/bounce events are not captured.
5. **Sender domain risk** — `gmail.com` sender is active in Brevo but domain authentication is unproven.
6. **Missing `ALERT_PAYLOAD_ENCRYPTION_KEY`** — production startup is blocked; existing queued payloads use the development fallback key.
7. **Missing `GMAIL_TOKEN_ENCRYPTION_KEY`** — Gmail verification is disconnected until the key is set and Gmail is reconnected.
8. **Missing `ALERT_TEST_RECIPIENT` / `ALERT_TEST_SEND_ENABLED`** — the controlled test path is intentionally unavailable.
9. **Two stale queued welcome emails** — they contain localhost links and were encrypted with the dev fallback key; do not release them.
10. **No end-to-end delivery proof for the repaired code/current configuration** — only mocked-provider and historical evidence exists.

---

## 10. Exact steps required before production activation

1. **Deploy to a public HTTPS origin.**
   - Set `APP_BASE_URL=https://<your-domain>` (no trailing slash).
   - Confirm `/api/alerts/webhook/brevo` is publicly reachable over HTTPS.

2. **Set production environment.**
   - `NODE_ENV=production`
   - Absolute `ALERTS_DB_FILE` under the mounted volume
   - Strong `ADMIN_TOKEN`, `EMAIL_VERIFICATION_TOKEN_SECRET`, `EMAIL_UNSUBSCRIBE_TOKEN_SECRET`, `BREVO_WEBHOOK_SECRET`
   - Dedicated `ALERT_PAYLOAD_ENCRYPTION_KEY`
   - If using Gmail verification: `GMAIL_TOKEN_ENCRYPTION_KEY` plus `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, and a public `GMAIL_REDIRECT_URI`
   - Run `npm run deploy:preflight` and fix every reported item.

3. **Resolve the existing paused queue before rotating the payload key.**
   - The 2 `welcome` rows contain localhost links and were encrypted with the dev-derived key.
   - Cancel/purge them (do not send them); otherwise, introducing `ALERT_PAYLOAD_ENCRYPTION_KEY` will make them undecryptable and they will be marked failed.

4. **Fix sender authentication in Brevo.**
   - Prefer a domain you control, with SPF, DKIM, and DMARC configured.
   - Verify the sender/domain in Brevo and re-run the read-only sender probe until the intended sender is active.

5. **Register the delivery webhook.**
   - `npm run webhook:register -- --dry-run`
   - `npm run webhook:register -- --apply`
   - Confirm the script reports an existing webhook updated or a new one created.
   - Confirm `GET /v3/webhooks?type=transactional` now lists the callback with the expected events and a custom auth header.

6. **Configure the controlled test mailbox.**
   - Set `ALERT_TEST_RECIPIENT` to a mailbox you control.
   - Keep `ALERT_TEST_SEND_ENABLED=0` initially.
   - Reconnect Gmail verification after `GMAIL_TOKEN_ENCRYPTION_KEY` is set, if Gmail confirmation is required.

7. **Run a controlled test while the queue remains paused.**
   - Set `ALERT_TEST_SEND_ENABLED=1`.
   - Send exactly one admin test email.
   - Verify, in order:
     1. `accepted` (Brevo message ID recorded),
     2. `delivered` from the webhook (or `gmail_inbox` from Gmail),
     3. no duplicate test is created on repeated clicks.
   - Set `ALERT_TEST_SEND_ENABLED=0` again.

8. **Validate subscriptions and routing with a controlled user.**
   - Subscribe a test address, complete verification, confirm it becomes verified+active.
   - Confirm a division subscription only receives that division.
   - Confirm an All-Punjab subscription receives one combined digest when multiple divisions qualify.
   - Keep the queue paused for this step; inspect queued rows and dedupe instead of sending.

9. **Authorize and enable live sending.**
   - Only with explicit authorization, set `ALERT_EMAIL_SEND_PAUSED=0`.
   - Watch the first batches: `accepted → delivered`, bounce/rejection events, daily cap, and provider error logs (no addresses).
   - Confirm no duplicate sends for the same event and no duplicate digest for the same event set.

10. **Rollback plan.**
    - Immediately set `ALERT_EMAIL_SEND_PAUSED=1` if any duplicate, wrong-recipient, or repeated provider failure is observed.
    - Keep `ALERT_TEST_SEND_ENABLED=0` outside controlled tests.

11. **Operational hygiene.**
    - Keep `.env` server-side and out of Git.
    - Keep `ALERT_EMAIL_SEND_PAUSED=1` until the client explicitly approves live sending.

---

## Safety record

- `ALERT_EMAIL_SEND_PAUSED=1` was **not changed**.
- No real email was sent; no production queue was released.
- No API key, secret, or personal email address was printed in this report.
- Brevo probes were read-only (`account`, `senders`, `webhooks`).
- No deployment, dataset change, UI change, or Git push was performed.
