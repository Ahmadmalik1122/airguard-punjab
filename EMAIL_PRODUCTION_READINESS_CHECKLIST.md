# AirGuard Punjab — Email Production Readiness Checklist

**Prepared:** 2026-11-12  
**Scope:** Remaining infrastructure and configuration blockers only. Code-level fixes, regression tests, and the prior audit are complete and are not repeated here.  
**Status:** **Not production-ready.** Configuration and external services are incomplete, and no delivery has been verified in an inbox.  
**Safety invariants held during this preparation:**

- `ALERT_EMAIL_SEND_PAUSED=1` remains set.
- No real email was sent.
- No production sending was enabled.
- Nothing was deployed.
- No existing subscriber record was modified.
- No secret value appears in this document or in any command output used to produce it.

Related documents:

- [`EMAIL_ALERT_AUDIT_REPORT.md`](EMAIL_ALERT_AUDIT_REPORT.md) — prior code audit and findings.
- [`docs/EMAIL-CONFIGURATION.md`](docs/EMAIL-CONFIGURATION.md) — operator configuration guide.
- [`docs/RAILWAY-DEPLOYMENT-PLAN.md`](docs/RAILWAY-DEPLOYMENT-PLAN.md) — hosting plan.
- [`scripts/production-preflight.mjs`](scripts/production-preflight.mjs) — authoritative deployment gate.
- [`scripts/register-brevo-webhook.mjs`](scripts/register-brevo-webhook.mjs) — webhook registration.

---

## 0. Current state snapshot

| Item | Current state |
| --- | --- |
| Node runtime for production | Node.js **24.x** required; must be confirmed on the host |
| `NODE_ENV` | Not set (production preflight fails) |
| `EMAIL_PROVIDER` | `brevo` |
| `ALERT_EMAIL_SEND_PAUSED` | `1` (confirmed) |
| `APP_BASE_URL` | `http://localhost:5173` (invalid for production) |
| Sender address | Configured, but on a free-mail domain (`gmail.com`) that Brevo cannot authenticate |
| `ALERT_PAYLOAD_ENCRYPTION_KEY` | Missing |
| `GMAIL_TOKEN_ENCRYPTION_KEY` | Missing |
| `BREVO_WEBHOOK_SECRET` | Missing |
| `ALERT_TEST_RECIPIENT` | Missing |
| `ALERT_TEST_SEND_ENABLED` | Unset (default off) |
| `ALERTS_DB_FILE` | Unset (local default only) |
| `ALERT_PROCESS_ROLE` | Unset |
| `TRUST_PROXY_HOPS` | Unset |
| Public HTTPS origin | **None deployed** |
| Brevo transactional webhook | **0 registered** |
| Subscribers | 8 total, 3 active, **0 verified-active** |
| Notifications | 20 total: 4 `accepted`, 16 `canceled`, **0 pending** |
| Delivered notifications | **0** |
| Gmail credential rows | 1 stored, **not decryptable** without the missing key; reconnect required |
| Historical delivery tests | 1 `gmail_inbox`, 2 `gmail_not_found` (historical only; **not proof of current delivery**) |

### 0.1 Stale queue resolved during this preparation

Two stale `welcome` rows were quarantined. Details are in [Section 6](#6-safe-stale-queue-handling).

| Check | Result |
| --- | --- |
| Pre-quarantine backup created | `data/backups/airguard-alerts-pre-quarantine-2026-11-12T02-11-19-459Z.db` |
| Backup integrity | `ok`; foreign-key errors: `0` |
| Backup preserves the original queue | 2 pending rows retained in the snapshot |
| Rows quarantined | 2 (`canceled`, payload cleared, no retry scheduled) |
| Subscribers changed | **No** (8 total / 3 active / 0 verified-active before and after) |
| Audit records added | 2 (`notification.quarantine`) |
| Emails released or sent | **No** |
| Pending queue after operation | **0** |

### 0.2 Current preflight result (read-only)

`npm run deploy:preflight` currently fails with **10 expected errors**:

```text
ALERT_TEST_RECIPIENT is required.
ALERTS_DB_FILE is required.
ALERT_PROCESS_ROLE is required.
ALERT_PAYLOAD_ENCRYPTION_KEY is required.
GMAIL_TOKEN_ENCRYPTION_KEY is required.
NODE_ENV must be production.
TRUST_PROXY_HOPS must be set to the exact proxy hop count (1 behind Railway).
APP_BASE_URL must use https://.
APP_BASE_URL must use a public hostname.
ALERT_PROCESS_ROLE must be primary or api.
```

Warning: `RAILWAY_VOLUME_MOUNT_PATH` is unavailable; confirm a `/data` volume on the host.

Do not treat these as code defects. They are the remaining configuration work.

---

## 1. Required environment variables

The production preflight is the authoritative gate. The runtime also fails closed on insecure production configuration.

### 1.1 Mandatory for this repository's preflight

| Variable | Requirement / validation | Purpose |
| --- | --- | --- |
| `NODE_ENV` | Exactly `production` | Enables runtime production assertions |
| `EMAIL_PROVIDER` | `brevo` (case-insensitive) | Enables the Brevo transactional provider |
| `ALERT_EMAIL_SEND_PAUSED` | Must remain `1` during preparation | Blocks `processQueue()` from sending |
| `SERVE_DIST` | Must not be `0` | Serves the built frontend in production |
| `TRUST_PROXY_HOPS` | Integer `0`–`10`; use `1` behind Railway | Correct client IP/protocol handling |
| `GEMINI_API_KEY` | Non-empty | AI assistant |
| `EMAIL_API_KEY` | Non-empty | Brevo API key (server-side only) |
| `EMAIL_FROM_ADDRESS` | Valid address on an **authenticated** domain | Envelope/from sender |
| `EMAIL_FROM_NAME` | Non-empty | Display name |
| `APP_BASE_URL` | Absolute public `https://` origin, no path/query/fragment | Verification, unsubscribe, manage, OAuth, webhook base |
| `GMAIL_CLIENT_ID` | Non-empty | Gmail inbox verification |
| `GMAIL_CLIENT_SECRET` | Non-empty | Gmail inbox verification |
| `GMAIL_REDIRECT_URI` | Exactly `${APP_BASE_URL}/api/alerts/gmail/callback` | Gmail OAuth redirect |
| `ALERT_TEST_RECIPIENT` | Valid, non-placeholder mailbox you control | Only allowed test-email recipient |
| `ALERTS_DB_FILE` | Absolute path under the persistent volume | SQLite database |
| `ALERT_PROCESS_ROLE` | `primary` or `api` | Scheduler ownership |
| `EMAIL_VERIFICATION_TOKEN_SECRET` | ≥32 chars, ≥10 distinct | HMAC for verification tokens |
| `EMAIL_UNSUBSCRIBE_TOKEN_SECRET` | ≥32 chars, ≥10 distinct | HMAC for manage/unsubscribe tokens |
| `ADMIN_TOKEN` | ≥32 chars, ≥10 distinct | Admin API/session auth |
| `ALERT_PAYLOAD_ENCRYPTION_KEY` | ≥32 chars, ≥10 distinct, dedicated | AES-256-GCM key material for queued payloads |
| `BREVO_WEBHOOK_SECRET` | ≥32 chars, ≥10 distinct | Shared secret for delivery webhooks |
| `GMAIL_TOKEN_ENCRYPTION_KEY` | ≥32 chars, ≥10 distinct, dedicated | AES-256-GCM key material for Gmail OAuth tokens |

> **Important:** Gmail is an optional feature, but **this repository's preflight requires the Gmail variables unconditionally**. For this deployment they are mandatory unless the preflight/runtime logic is deliberately changed and reviewed. Do not populate them with fake values.

### 1.2 Platform-provided / strongly recommended

| Variable | Status | Notes |
| --- | --- | --- |
| `RAILWAY_VOLUME_MOUNT_PATH` | Platform-provided | Used to verify `ALERTS_DB_FILE` is inside the mounted volume |
| `ENFORCE_HTTPS` | Recommended | Leave default (`1`) unless the edge already redirects; `0` produces a preflight warning |
| `API_PORT` | Optional | Host-provided in most deployments |

### 1.3 Optional tuning (safe defaults exist)

These are optional. Change only with an operational reason.

| Variable | Default | Effect |
| --- | --- | --- |
| `ALERT_MONITOR_INTERVAL_MS` | 15 min | Monitoring cadence |
| `ALERT_DATA_STALE_MS` | 3 h | Ignore stale readings |
| `ALERT_CONFIRM_READINGS` | 2 | Consecutive readings required |
| `ALERT_WARNING_AQI` | 151 | Warning threshold |
| `ALERT_CRITICAL_AQI` | 201 | Critical threshold |
| `ALERT_HYSTERESIS_AQI` | 10 | Recovery hysteresis |
| `ALERT_COOLDOWN_MS` | 6 h | Per-division cooldown |
| `ALERT_MAX_ATTEMPTS` | 5 | Retry budget |
| `ALERT_DAILY_EMAIL_LIMIT` | 300 | Provider daily cap |
| `ALERT_SCHEDULER_DISABLED` | `0` | Set `1` only for API-only/smoke processes |
| `ALERT_VERIFY_TTL_MS` | 24 h | Verification link lifetime |
| `ALERT_MANAGE_TTL_MS` | 14 d | Manage link lifetime |
| `ALERT_UNSUBSCRIBE_TTL_MS` | 30 d | Unsubscribe link lifetime |
| `ALERT_RETENTION_DAYS` | 90 | Terminal payload retention; `0` disables |
| `ALERT_AUDIT_RETENTION_DAYS` | 365 | Audit retention; `0` disables |
| `ADMIN_SESSION_TTL_MS` | 8 h | Absolute admin session lifetime |
| `ADMIN_SESSION_IDLE_MS` | 30 min | Admin idle timeout |
| `ALERT_TEST_SEND_ENABLED` | off | Temporary gate for the admin test-email action only |

### 1.4 Forbidden variables

Never define any secret with a `VITE_` prefix. The preflight explicitly rejects `VITE_*` versions of every secret because they would be embedded in the browser bundle.

Never commit `.env`, `.env.*` (except `.env.example`), database files, backups, or secret exports.

---

## 2. Encryption keys — exact requirements

Both keys are production-critical and are validated at startup. Generate each one **separately**; never reuse a token secret, API key, or the other encryption key.

Recommended generation command (64 hex characters = 32 random bytes):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Equivalent alternative:

```bash
openssl rand -hex 32
```

Store the value directly in the hosting provider's secret manager. Never paste it into chat, tickets, logs, screenshots, CI output, or source control.

### 2.1 `ALERT_PAYLOAD_ENCRYPTION_KEY`

| Property | Requirement |
| --- | --- |
| Mandatory in production | **Yes** |
| Minimum validation | ≥32 characters and ≥10 distinct characters |
| Recommended value | 32 random bytes encoded as 64 hex characters |
| Algorithm | AES-256-GCM |
| Key derivation | `HMAC-SHA256("airguard-alert-payload-key-v1", keyMaterial)` → 32-byte key |
| Ciphertext format | `enc:v1:<base64(iv || ciphertext || authTag)>` |
| Development fallback | Derived from `EMAIL_VERIFICATION_TOKEN_SECRET` + `EMAIL_UNSUBSCRIBE_TOKEN_SECRET` |
| Production fallback | **None** — startup refuses to run without the dedicated key |
| Scope | Encrypted queued email payloads (rendered HTML/text containing capability links) |

**Rotation implications:**

- Changing this key makes every previously encrypted payload undecryptable.
- Pending (`queued` / `retry_scheduled` / `sending`) rows must be drained or quarantined **before** rotation.
- Terminal rows (`accepted`, `delivered`, `canceled`, `failed`, `bounced`, `rejected`) do not need decryption, so they are unaffected operationally.
- The two stale pending rows were quarantined on 2026-11-12, so the live queue now has **0 pending rows**. Introducing the dedicated key now is safe for the remaining terminal rows.
- The pre-quarantine backup still contains ciphertext made with the development fallback key. It is an audit/recovery artifact; it is not a source of live payloads.

### 2.2 `GMAIL_TOKEN_ENCRYPTION_KEY`

| Property | Requirement |
| --- | --- |
| Mandatory in production | **Yes** for this repository's preflight and runtime whenever Gmail client ID/secret are set |
| Minimum validation | ≥32 characters and ≥10 distinct characters |
| Recommended value | 32 random bytes encoded as 64 hex characters |
| Algorithm | AES-256-GCM |
| Key derivation | `SHA-256(keyMaterial)` → 32-byte key |
| Ciphertext format | `v1:<base64(iv || ciphertext || authTag)>` |
| Fallback | **None** — the client refuses to persist OAuth tokens without it |
| Scope | Gmail refresh/access tokens stored in `gmail_credentials` |

**Rotation implications:**

- Tokens encrypted with a different key cannot be decrypted.
- Setting a new key does **not** recover the existing stored Gmail credential.
- After setting the key, use the admin UI/API to **disconnect and reconnect** Gmail verification.
- Until reconnected, `connected` is false and Gmail inbox verification cannot be used.

### 2.3 Key custody checklist

- [ ] Generate each key independently with a CSPRNG.
- [ ] Store in the host's encrypted secret store, restricted to the smallest operator group.
- [ ] Confirm the values are not present in Git history, `.env.example`, build output, or browser bundles.
- [ ] Confirm no `VITE_` alias exists.
- [ ] Record only a non-reversible fingerprint (for example, first 8 characters of a SHA-256 hash) if an audit reference is required.
- [ ] Document who can rotate each key and the rotation procedure.
- [ ] Back up the database before any key rotation.

---

## 3. `APP_BASE_URL`, hosting, and HTTPS

### 3.1 Exact `APP_BASE_URL` rules

The preflight enforces all of the following:

- Absolute URL with protocol `https://`.
- Public hostname (rejects `localhost`, `127.*`, `10.*`, `192.168.*`, `172.16–31.*`, `*.local`, `::1`, `0.0.0.0`).
- Origin only — no path, query string, or fragment.
- Trailing slashes are stripped; do not rely on them.
- Must be stable before Google OAuth and Brevo webhook registration.

Correct:

```text
APP_BASE_URL=https://alerts.example.org
```

Incorrect:

```text
http://localhost:5173
https://alerts.example.org/app
https://alerts.example.org/?x=1
https://alerts.example.org/
```

### 3.2 Derived URLs

| Purpose | Value |
| --- | --- |
| Verification UI link | `${APP_BASE_URL}/verify-email?token=...` |
| API verification validate | `GET ${APP_BASE_URL}/api/alerts/verify?token=...` |
| API verification consume | `POST ${APP_BASE_URL}/api/alerts/verify` with `{ "token": "..." }` |
| Manage link | `${APP_BASE_URL}/manage?token=...` |
| Unsubscribe link | `${APP_BASE_URL}/unsubscribe?token=...` |
| Gmail OAuth callback | `${APP_BASE_URL}/api/alerts/gmail/callback` |
| Brevo webhook | `${APP_BASE_URL}/api/alerts/webhook/brevo` |

`GMAIL_REDIRECT_URI` must **exactly** equal the Gmail callback value. No trailing slash, no alternate host.

### 3.3 Hosting requirements

- [ ] Node.js **24.x** on the production host.
- [ ] A stable public HTTPS domain with a valid certificate.
- [ ] TLS terminated at the edge; exactly one trusted proxy hop (`TRUST_PROXY_HOPS=1` behind Railway).
- [ ] `ENFORCE_HTTPS` left enabled unless the edge already redirects.
- [ ] Health endpoint reachable over the private network without an HTTPS redirect loop.
- [ ] One persistent volume mounted at `/data`.
- [ ] Exactly **one** application replica. SQLite plus an in-process scheduler cannot support multiple writers.
- [ ] `ALERTS_DB_FILE` absolute and inside the volume, for example `/data/airguard-alerts.db`.
- [ ] `ALERT_PROCESS_ROLE=primary` for the single production service.
- [ ] For the first smoke deploy, `ALERT_SCHEDULER_DISABLED=1` is acceptable and produces a warning; the final launch requires the scheduler enabled.
- [ ] No production volume attached to staging or PR environments.
- [ ] Backups taken with `VACUUM INTO` (never by copying a live WAL database).

### 3.4 HTTPS verification

- [ ] `http://<domain>` redirects once to `https://<domain>` (except the health probe).
- [ ] `https://<domain>` serves the app and API without certificate errors.
- [ ] `Strict-Transport-Security` is present.
- [ ] Secure cookies work; admin sessions persist only over HTTPS.
- [ ] Verification, manage, and unsubscribe links open on the public origin.
- [ ] The webhook URL is reachable from the public internet (not localhost, not a private network).

**Current blocker:** no public HTTPS origin exists yet, so `APP_BASE_URL` and webhook reachability cannot be finalized.

---

## 4. Brevo sender authentication (Brevo code, SPF, DKIM, DMARC)

### 4.1 Sender-domain decision

The current sender uses a free-mail domain (`gmail.com`). Free-mail domains cannot be authenticated as sending domains in Brevo because the operator does not control their DNS or DMARC policy. A verified free-mail sender address may still be accepted by the API, but it cannot provide domain-level authentication and carries deliverability/alignment risk.

Use a domain or subdomain you control, for example:

```text
alerts.example.org
```

Then set `EMAIL_FROM_ADDRESS` to an address on that authenticated domain and keep `EMAIL_FROM_NAME` as the display name.

### 4.2 Brevo domain authentication steps

Perform these in the Brevo dashboard and the domain's DNS provider:

- [ ] Add the domain in Brevo (Senders, Domains & IPs → Domains → Authenticate).
- [ ] Add the **Brevo code** TXT record exactly as shown by Brevo.
- [ ] Add the **DKIM** record(s) exactly as shown by Brevo. Brevo may issue one TXT record or two CNAME records depending on the account/domain setup.
- [ ] Add a **DMARC** TXT record at `_dmarc.<domain>`, starting in monitoring mode:

  ```text
  v=DMARC1; p=none; rua=mailto:dmarc-reports@example.org
  ```

- [ ] Keep exactly **one** SPF TXT record for the domain if one already exists. Do not create a second SPF record.
- [ ] Confirm DNS propagation with the domain's resolver before clicking verify in Brevo.
- [ ] Confirm Brevo shows the domain/sender as authenticated.
- [ ] Confirm `EMAIL_FROM_ADDRESS` belongs to the authenticated domain.

### 4.3 SPF, DKIM, DMARC — what each does here

| Control | Role in this deployment |
| --- | --- |
| **Brevo code (TXT)** | Proves domain ownership to Brevo |
| **DKIM** | Cryptographically signs outbound mail; required for domain authentication |
| **DMARC** | Publishes policy and alignment/reporting; required by Brevo's authentication flow |
| **SPF** | Authorizes sending IPs. Brevo's shared-IP domain authentication does **not** require you to add an SPF record, but if the domain already has SPF, keep a single valid record. If you later use a dedicated IP or custom MAIL FROM, add the exact Brevo include shown in the dashboard/docs — do not copy a stale value from a third-party guide. |
| **MX** | Not required for sending/domain authentication |

Do not tighten DMARC to `quarantine` or `reject` until DKIM/SPF alignment has been observed on real test messages. Start with `p=none` and review aggregate reports.

### 4.4 Sender verification evidence

- [ ] Brevo domain status: authenticated.
- [ ] DNS records resolve publicly and match Brevo's values.
- [ ] A controlled test email passes DKIM and DMARC (inspect the received headers in the test inbox).
- [ ] SPF result is `pass` or is not applicable because no SPF record is published.
- [ ] No duplicate SPF records.
- [ ] `EMAIL_FROM_ADDRESS` is accepted by the Brevo account probe.

**Current blocker:** the configured sender is on a free-mail domain and no controlled sending domain has been authenticated.

---

## 5. Brevo delivery webhook setup

### 5.1 How authenticity actually works

This application does **not** verify an HMAC signature from Brevo. Authenticity is a **static shared secret** supplied in a custom request header. The handler accepts:

- `x-airguard-webhook-secret: <secret>` (preferred; used by the registration script)
- `x-brevo-webhook-secret: <secret>`
- `Authorization: Bearer <secret>`

Query-string secrets are deliberately rejected because URLs are commonly logged.

If `BREVO_WEBHOOK_SECRET` is unset, the endpoint returns `503`. A wrong/missing secret returns `401`.

### 5.2 Registration procedure

Preconditions:

- [ ] `APP_BASE_URL` is the final public HTTPS origin.
- [ ] `BREVO_WEBHOOK_SECRET` is set to a fresh random value of **at least 32 characters** (the registration script itself enforces ≥16; the preflight enforces ≥32).
- [ ] The server is deployed and healthy on that origin.
- [ ] `EMAIL_API_KEY` (or `BREVO_API_KEY`) is available to the script.
- [ ] The same `BREVO_WEBHOOK_SECRET` is set in the running server environment.

Commands:

```bash
# Validates configuration and prints a redacted plan. Makes no network call.
npm run webhook:register -- --dry-run

# Creates or updates the webhook. Run only after the deployment is healthy.
npm run webhook:register -- --apply
```

The script:

- Builds `https://<origin>/api/alerts/webhook/brevo`.
- Refuses non-HTTPS or private origins.
- Looks up existing transactional webhooks and **updates in place** if the callback URL already exists; otherwise creates one.
- Sends the secret in `x-airguard-webhook-secret` and redacts it from output.
- Subscribes these events:
  `delivered`, `hardBounce`, `softBounce`, `blocked`, `spam`, `invalid`, `deferred`, `opened`, `click`, `unsubscribed`.

### 5.3 Webhook verification checklist

- [ ] `GET /v3/webhooks?type=transactional` lists exactly one AirGuard callback with the expected URL.
- [ ] The event list matches the list above.
- [ ] The custom header `x-airguard-webhook-secret` is present in Brevo's configuration (value never printed).
- [ ] No duplicate webhook exists for the same URL.
- [ ] A request with no secret returns `401` (or `503` if the secret is unset).
- [ ] A request with the correct secret and a valid event is recorded.
- [ ] `provider_events` gains a row and duplicate events do not double-apply.
- [ ] A `delivered` event upgrades the matching queue/test row; `accepted` alone never does.
- [ ] Unknown/irrelevant events are recorded without downgrading status.
- [ ] Brevo's webhook delivery log shows successful 2xx responses.
- [ ] After rotating `BREVO_WEBHOOK_SECRET`, update the server and re-run `--apply` so Brevo sends the new value.

### 5.4 Status mapping reminder

| Event | Effect |
| --- | --- |
| `delivered` | Sets `delivered` (or preserves an existing Gmail inbox/spam status) |
| Hard bounce | Sets `bounced` |
| Invalid / blocked / spam | Sets `rejected` where applicable |
| `deferred`, `opened`, `click`, soft bounce | Recorded; no status downgrade |
| Duplicate `(provider, event_key)` | Ignored |

**Current blocker:** zero webhooks are registered and no public HTTPS origin exists.

---

## 6. Safe stale-queue handling

### 6.1 What was found

Two `welcome` rows were queued with **0 attempts**, no linked alert event or digest, encrypted payloads, and localhost links. Their subscribers were active but unverified. They must never be released, because the embedded verification links point at `http://localhost:5173` and the payloads were encrypted with the development fallback key.

| Row | Subscriber | Division | Prior status | Attempts | Payload |
| --- | --- | --- | --- | --- | --- |
| `52221b49-7b64-4f22-aea9-7c9fb1d7f720` | `8d2386a8-ad18-4330-87c0-406db8cbb854` | Lahore | `queued` | 0 | encrypted, localhost link |
| `6ef98802-3b0c-4a72-bda1-aced4a7785a4` | `f25579b4-dccb-493e-92ea-fc6a61923cf5` | Multan | `queued` | 0 | encrypted, localhost link |

### 6.2 What was done (completed)

1. Created a validated snapshot **before** any mutation:

   ```text
   data/backups/airguard-alerts-pre-quarantine-2026-11-12T02-11-19-459Z.db
   ```

   - `VACUUM INTO` snapshot, never a live WAL copy.
   - `PRAGMA integrity_check` → `ok`.
   - `PRAGMA foreign_key_check` → 0 errors.
   - Snapshot retains the original 2 pending rows and 0 audit rows, proving it is a true pre-quarantine state.

2. In one `BEGIN IMMEDIATE` transaction:
   - Re-validated both row IDs, subscriber IDs, type `welcome`, status `queued`, 0 attempts, no event/digest link, no scheduled retry.
   - Set `status='canceled'`.
   - Set `payload='{}'` so no stale capability links remain.
   - Set `next_attempt_at=NULL`.
   - Set `error_message='quarantined: stale pre-deployment welcome payload; never released'`.
   - Inserted one `audit_log` row per notification:
     - `actor='maintenance-cli'`
     - `action='notification.quarantine'`
     - `target=<notification id>`
     - `detail` contains only the subscriber ID, prior status/attempts, payload size, encryption flag, SHA-256 of the old ciphertext, backup filename, and `released:false`.
   - Committed only after every precondition matched.

3. Post-checks:
   - Pending queue: **0**.
   - Subscribers: **8 total / 3 active / 0 verified-active** (unchanged).
   - Notifications: **20** (unchanged; rows preserved for audit).
   - Audit rows: **2** added.
   - No provider call, no send, no subscriber mutation.
   - `ALERT_EMAIL_SEND_PAUSED` still `1`.

### 6.3 Why quarantine instead of delete or release

- **Not released:** the links are unusable outside the developer machine and were built for the wrong origin.
- **Not deleted:** the rows and audit records are needed to explain the queue history.
- **Not reactivated:** re-queuing would send a stale welcome email after deployment.
- **Subscribers untouched:** they remain unverified/inactive for alert purposes until they verify through a fresh signup or resend flow.

### 6.4 Procedure for any future stale queue

1. Keep `ALERT_EMAIL_SEND_PAUSED=1`.
2. Take a `VACUUM INTO` backup and verify integrity before touching rows.
3. Inspect rows read-only; do not print payloads or addresses.
4. In one transaction, cancel only the confirmed stale IDs; clear payloads; null the retry time; insert audit records.
5. Re-verify pending count, subscriber counts, and audit count.
6. Never delete audit history to make the queue look clean.
7. If a restore is ever required, restore from the verified backup into a separate database first; never overwrite the live database blindly.

Retention (`ALERT_RETENTION_DAYS`, default 90) eventually purges terminal payloads, but the audit trail is retained separately (`ALERT_AUDIT_RETENTION_DAYS`, default 365).

---

## 7. Controlled test subscription (create + verify an active subscriber)

Use a mailbox you control (`ALERT_TEST_RECIPIENT`). Never use an existing subscriber's address and never edit an existing subscriber row.

### 7.1 Recommended: isolated staging instance

This is the safest way to exercise the full flow without touching the production database:

1. Use a **separate staging service, separate volume, and separate secrets**.
2. Point `APP_BASE_URL` at the staging HTTPS origin.
3. Use the controlled test inbox.
4. Submit the subscription, receive the welcome email, click the link, and complete verification.
5. Confirm the subscriber becomes active and verified.
6. Discard the staging database/volume after the test.

Do not attach the production volume to staging.

### 7.2 Production while paused (no email release)

If the subscription must be verified in production before sending is enabled, the welcome email cannot be delivered because the queue is paused. Use this operator-only procedure. It requires a fresh test address that is **not already subscribed**, and it only works for rows queued **after** the dedicated `ALERT_PAYLOAD_ENCRYPTION_KEY` was configured (rows encrypted with an older key cannot be decrypted):

1. `POST ${APP_BASE_URL}/api/alerts/subscribe` with:

   ```json
   {
     "fullName": "AirGuard Test Inbox",
     "email": "<ALERT_TEST_RECIPIENT>",
     "coverageType": "division",
     "selectedDivision": "lahore",
     "severityLevels": ["warning", "critical"],
     "recoveryEnabled": true,
     "consent": true
   }
   ```

   Expected: `202` with the generic anti-enumeration message. A `welcome` row is queued but **not sent** because `ALERT_EMAIL_SEND_PAUSED=1`.

2. With an operator-only local script, read the queued row's decrypted payload using `ALERT_PAYLOAD_ENCRYPTION_KEY`, extract **only** the verification token, and never print or persist the payload or token. This requires direct database access and the production key; restrict it to a controlled maintenance window.

3. Validate the token:

   ```text
   GET ${APP_BASE_URL}/api/alerts/verify?token=<TOKEN>
   ```

   Expected: `{ "ok": true, "valid": true }`. This call does **not** consume the token.

4. Consume the token:

   ```text
   POST ${APP_BASE_URL}/api/alerts/verify
   Content-Type: application/json

   { "token": "<TOKEN>" }
   ```

   Expected: `{ "ok": true, "manageUrl": ..., "manageToken": ..., "profile": ... }`.

5. Confirm activation:

   ```text
   GET ${APP_BASE_URL}/api/alerts/admin/stats
   Authorization: Bearer <ADMIN_TOKEN>
   ```

   Check that the test subscriber is now verified and active, and that the verified-active count increased by exactly one.

6. Clean up the test artifacts:
   - Cancel any remaining queued welcome row for the test subscriber using the audited quarantine procedure.
   - Unsubscribe via the manage token, or erase the test subscriber through the admin API after recording the test evidence.
   - Do not leave a fake active subscriber in the production database.

### 7.3 What proves the subscription is active

- `email_verified=1` and `is_active=1` for the test subscriber.
- Admin stats show the test subscriber in the verified-active count.
- The manage endpoint returns the expected profile.
- No welcome/verification email was released from the paused production queue.

---

## 8. Controlled test-email procedure

This path is deliberately independent of `ALERT_EMAIL_SEND_PAUSED`. It never releases the real notification queue. **Keep the queue paused.**

### 8.1 Preconditions

- [ ] Brevo API key and authenticated sender are configured.
- [ ] `APP_BASE_URL` is the final public HTTPS origin.
- [ ] `ALERT_TEST_RECIPIENT` is a mailbox you control.
- [ ] `ALERT_TEST_SEND_ENABLED` is currently `0`/unset.
- [ ] `ALERT_EMAIL_SEND_PAUSED=1`.
- [ ] `BREVO_WEBHOOK_SECRET` is configured if you want delivery-event confirmation.
- [ ] Gmail verification is connected if you want an independent inbox check (optional).
- [ ] `ADMIN_TOKEN` is available to the operator.

### 8.2 Steps

1. Set only the test gate:

   ```text
   ALERT_TEST_SEND_ENABLED=1
   ```

   Keep `ALERT_EMAIL_SEND_PAUSED=1`. Restart the service.

2. Confirm the server sees the gate (admin health/stats or logs). Do not print secrets.

3. Send exactly one test:

   ```bash
   curl -X POST "https://<domain>/api/alerts/admin/test-email" \
     -H "Authorization: Bearer $ADMIN_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"confirmation":"SEND_ONE_APPROVED_TEST"}'
   ```

   - `recipient` is optional; if supplied it must equal `ALERT_TEST_RECIPIENT`.
   - Only one approved mailbox is allowed.
   - Expected HTTP `202` with a unique `test.id` and `test.identifier` (for example `AG-...`).
   - `test.status` is one of `not_sent`, `accepted`, or `api_failed`.

4. Poll the read-only status endpoint:

   ```bash
   curl "https://<domain>/api/alerts/admin/test-email/<test-id>" \
     -H "Authorization: Bearer $ADMIN_TOKEN"
   ```

   Statuses:

   | Status | Meaning |
   | --- | --- |
   | `not_sent` | Record created, provider call not yet completed |
   | `accepted` | Brevo accepted the request (**not delivery**) |
   | `api_failed` | Provider call failed; retryable after a 30-second cooldown |
   | `gmail_pending` | Not found yet; still within the pending window |
   | `gmail_inbox` | Gmail search found it in the inbox |
   | `gmail_spam` | Gmail search found it in spam |
   | `gmail_not_found` | Not found after the pending window |
   | `gmail_unavailable` | Gmail verification unavailable |
   | `delivered` | A verified Brevo webhook confirmed delivery |

5. Confirm actual inbox receipt manually:
   - [ ] The message arrived in the controlled inbox.
   - [ ] The unique identifier matches the `test.identifier` returned by the API.
   - [ ] It is in the inbox, not spam/junk.
   - [ ] DKIM and DMARC results are `pass` in the received headers.
   - [ ] The links use the public `APP_BASE_URL`.
   - [ ] Record the receipt time, mailbox, and provider message ID. **Inbox receipt is the only proof of delivery.**

6. Reset the test gate:

   ```text
   ALERT_TEST_SEND_ENABLED=0
   ```

   Restart the service. Confirm `ALERT_EMAIL_SEND_PAUSED=1` is still set.

### 8.3 Guardrails

- A 5-minute cooldown prevents duplicate test sends to the same recipient.
- A failed provider call has a 30-second retry cooldown.
- Do not use the test path to mail a real subscriber.
- Do not set `ALERT_EMAIL_SEND_PAUSED=0` to run this test.
- Do not report `accepted` as delivered.

---

## 9. Final production activation checklist

Complete every gate before changing the pause flag. Record evidence for each item.

### 9.1 Pre-activation gates (keep sending paused)

| # | Gate | Evidence required | Status |
| --- | --- | --- | --- |
| G1 | Node 24.x on the host | Runtime version in build/start logs | ☐ |
| G2 | Public HTTPS origin is live and stable | URL, certificate, redirect check | ☐ |
| G3 | `APP_BASE_URL` is the final origin only | Preflight prints the origin | ☐ |
| G4 | `GMAIL_REDIRECT_URI` exactly matches | Preflight has no redirect error | ☐ |
| G5 | Persistent volume mounted at `/data` | `ALERTS_DB_FILE` exists under the mount | ☐ |
| G6 | All mandatory secrets set (≥32 chars, distinct) | Preflight reports no secret errors; values never printed | ☐ |
| G7 | `ALERT_PAYLOAD_ENCRYPTION_KEY` set and stored securely | Preflight passes; key fingerprint recorded | ☐ |
| G8 | `GMAIL_TOKEN_ENCRYPTION_KEY` set; Gmail reconnected | Admin health shows a usable connection | ☐ |
| G9 | Sender domain authenticated (Brevo code + DKIM + DMARC) | Brevo status + DNS evidence | ☐ |
| G10 | `EMAIL_FROM_ADDRESS` on the authenticated domain | Brevo sender probe passes | ☐ |
| G11 | Brevo webhook registered with the shared header | Webhook list + test event | ☐ |
| G12 | Queue is empty or contains only approved rows | Pending count = 0 (or documented exceptions) | ☐ |
| G13 | Controlled test email received in the inbox | Identifier, timestamp, DKIM/DMARC headers | ☐ |
| G14 | Controlled test subscription verified (staging or paused production procedure) | Verified-active evidence; test artifacts cleaned | ☐ |
| G15 | Admin stats and health are clean | `GET /api/alerts/admin/health` and `/stats` | ☐ |
| G16 | Backups are verified and restore is documented | `backup:verify` output | ☐ |
| G17 | `npm test` passes | Test summary | ☐ |
| G18 | `npm run build` passes | Build output | ☐ |
| G19 | `npm run deploy:preflight -- --check-database` passes in preparation mode | Full preflight output | ☐ |
| G20 | Written client approval to enable live sending | Approval reference | ☐ |

### 9.2 Activation sequence (requires explicit approval)

1. Confirm `ALERT_EMAIL_SEND_PAUSED=1` and the scheduler state for the intended launch.
2. Set `ALERT_EMAIL_SEND_PAUSED=0` **only** at the approved change window.
3. Ensure exactly one `ALERT_PROCESS_ROLE=primary` process owns the scheduler.
4. Run the launch gate:

   ```bash
   npm run deploy:preflight -- --launch --check-database
   ```

5. Deploy/restart once.
6. Watch the first queue cycle:
   - Rows move `queued → sending → accepted`.
   - Brevo accepts the message and returns a message ID.
   - A verified webhook (or Gmail match) later moves the row to `delivered`.
7. Confirm a real verification link, manage link, and unsubscribe link work on the public origin.
8. Confirm the daily cap and retry behavior are as expected.
9. Confirm no duplicate sends and no unexpected recipients.

### 9.3 Rollback

- Immediate kill switch: set `ALERT_EMAIL_SEND_PAUSED=1` and restart.
- If the scheduler is misbehaving: set `ALERT_SCHEDULER_DISABLED=1`.
- If the webhook secret is wrong: fix the secret on both sides and re-register.
- If the sender/domain is misconfigured: pause, fix DNS/Brevo, then re-test.
- If the database is damaged: pause, stop the service, restore from a verified backup into a separate database, validate, then promote.
- Never delete the previous volume or backup during rollback.

### 9.4 Definition of done for delivery

An email is **delivered** only when:

- a verified Brevo `delivered` webhook updates the row, **or**
- Gmail verification finds the exact test message in the inbox/spam.

`accepted`, HTTP `201`, or `202` are acceptance signals only. They are never delivery.

---

## 10. Verification commands and evidence template

### 10.1 Read-only checks

```bash
# Deployment gate (preparation mode). Prints variable names/URLs, never values.
npm run deploy:preflight -- --check-database

# Launch gate. Run only when the scheduler is intentionally enabled.
npm run deploy:preflight -- --launch --check-database

# Backup integrity and non-PII row counts.
npm run backup:verify -- data/backups/<file>.db

# Create a new snapshot (refuses to overwrite; requires sending paused).
npm run db:export -- --output=data/backups/<new-file>.db

# Webhook plan (no network call).
npm run webhook:register -- --dry-run
```

### 10.2 Evidence record

| Item | Value / reference |
| --- | --- |
| Deployment date and operator | |
| Public origin | |
| Node version | |
| Preflight output reference | |
| Sender domain + Brevo status | |
| DKIM/DMARC evidence | |
| Webhook ID + event list | |
| Test email identifier | |
| Inbox receipt time + mailbox | |
| Test subscription ID (non-PII reference) | |
| Backup file + integrity result | |
| Pause state after test | `ALERT_EMAIL_SEND_PAUSED=1` |
| Client approval reference | |

---

## 11. Remaining blockers and explicitly out of scope

### 11.1 Remaining blockers

1. No public HTTPS origin; `APP_BASE_URL` is still localhost.
2. Sender domain is not authenticated (free-mail domain).
3. `ALERT_PAYLOAD_ENCRYPTION_KEY` is missing.
4. `GMAIL_TOKEN_ENCRYPTION_KEY` is missing; the stored Gmail credential must be reconnected.
5. `BREVO_WEBHOOK_SECRET` is missing and no webhook is registered.
6. `ALERT_TEST_RECIPIENT` and the production database/process variables are not configured.
7. No verified-active subscriber and no verified inbox delivery under the current configuration.
8. Production hosting, volume, and Node 24 runtime are not provisioned.

### 11.2 Not performed (by instruction)

- No real email was sent.
- No production sending was enabled.
- No deployment occurred.
- No existing subscriber was modified.
- No Brevo webhook was registered.
- No secret was printed, logged, or committed.

### 11.3 Safe next actions

1. Provision the public HTTPS host, volume, and Node 24 runtime.
2. Authenticate a controlled sending domain in Brevo.
3. Generate and store the two encryption keys and all mandatory secrets.
4. Configure the full environment and run `npm run deploy:preflight -- --check-database`.
5. Register the webhook after the deployment is healthy.
6. Run the controlled test-email procedure and confirm inbox receipt.
7. Verify a controlled test subscription in staging.
8. Obtain written approval before setting `ALERT_EMAIL_SEND_PAUSED=0`.

---

## Appendix A — Status glossary

| Term | Meaning |
| --- | --- |
| `queued` | Payload stored (encrypted), waiting for the queue |
| `sending` | Claimed by the worker; provider call in flight |
| `accepted` | Brevo returned a message ID; **not delivery** |
| `delivered` | Confirmed by a verified webhook or a real Gmail match |
| `retry_scheduled` | Transient failure with exponential backoff |
| `bounced` / `rejected` | Provider-reported hard failure |
| `failed` | Permanent failure or retry budget exhausted |
| `canceled` | Superseded onboarding email or explicit/quarantined cancellation |

## Appendix B — Quarantine audit reference

| Field | Value |
| --- | --- |
| Backup | `data/backups/airguard-alerts-pre-quarantine-2026-11-12T02-11-19-459Z.db` |
| Backup integrity | `ok` |
| Audit action | `notification.quarantine` |
| Audit actor | `maintenance-cli` |
| Rows affected | `52221b49-7b64-4f22-aea9-7c9fb1d7f720`, `6ef98802-3b0c-4a72-bda1-aced4a7785a4` |
| Payload handling | Replaced with `{}`; old ciphertext SHA-256 recorded in audit detail |
| Release state | `released: false` |
| Subscriber impact | None |
| Queue after | 0 pending |
| Sending pause after | `1` |
