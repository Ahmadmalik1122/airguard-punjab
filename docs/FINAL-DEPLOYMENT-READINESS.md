# AirGuard Punjab — Final Deployment Readiness Review

**Review date:** 10 November 2026  
**Review type:** Read-only pre-deployment readiness review after F-01–F-14 remediation  
**Scope:** local code, automated tests, production build, admin session/CSRF, encryption and migration, HTTPS/HSTS/proxy trust, SQLite persistence and backup, environment documentation, Brevo webhook helper, Gmail OAuth, production startup, Git/secret hygiene, and remaining manual deployment gates.

**Constraints honoured:** no deployment, no commit or push, no email sent, no webhook registered, no credential rotated, no subscriber record deleted, and `ALERT_EMAIL_SEND_PAUSED=1` was not changed. No external service was modified. The production startup and migration checks used temporary databases and test-only environment values.

---

## 1. Verdict

### **NO-GO for production go-live and subscriber email activation today.**

### **GO for deployment preparation only.**

The local code gate is green and the production configuration behaves correctly in a temporary production-mode startup test. However, the production environment itself has not been created or verified. There is no reviewed Git commit, no public HTTPS deployment, no Railway volume or service, no registered Brevo webhook, no production Gmail OAuth grant, no external monitoring, and no completed staging restore drill. The email queue must remain paused.

> **The correct description today is “deployment-prepared”, not “production-ready”.**

A production deployment can be approved only after every blocker in section 5 is closed and the operator explicitly authorizes the deployment. Subscriber email activation requires a separate, explicit approval to change `ALERT_EMAIL_SEND_PAUSED` from `1`.

---

## 2. Evidence summary

All checks below were executed locally against the current working tree. They do not prove that the future public deployment has the same properties.

| Check | Result | Evidence |
| --- | --- | --- |
| TypeScript | **Pass** | `npx tsc --noEmit` exited 0 |
| Automated tests | **Pass** | `npx vitest run`: **166 tests in 23 files passed** |
| Production build | **Pass** | `npm run build` completed; `dist/` produced |
| Dependency audit | **Pass** | `npm audit` and `npm audit --omit=dev`: **0 vulnerabilities** |
| Production startup | **Pass** | Temporary production-mode server started; `/api/health` returned `ok=true`, `alertsDatabase=ready` |
| Production fail-closed config | **Pass** | Startup exited non-zero and named the missing variable when `ALERT_PAYLOAD_ENCRYPTION_KEY` or `GMAIL_TOKEN_ENCRYPTION_KEY` was absent |
| Production preflight | **Pass (synthetic env)** | `production-preflight.mjs` passed in preparation and `--launch` modes with a production-like temporary environment |
| Legacy database migration | **Pass** | Copy of the 2026-11-08 backup migrated safely; original hash unchanged; row counts unchanged; all plaintext payloads resolved |
| Secret/PII scan | **Pass** | 158 files scanned; no `.env` secret values, credential formats, or real subscriber addresses found outside ignored data |
| Git exposure | **Pass, but deployment gate open** | `.env`, `data/`, `dist/`, and `node_modules/` are ignored; repository has **0 tracked files and no commits** |

**Important evidence limitation:** the production startup and preflight tests used fake credentials and a temporary database. They prove application behavior, not Railway connectivity, TLS, DNS, Brevo, Google OAuth, or delivery.

---

## 3. Production startup and admin-session evidence

A temporary server was started with `NODE_ENV=production`, `TRUST_PROXY_HOPS=1`, `SERVE_DIST=1`, `ALERT_PROCESS_ROLE=primary`, `ALERT_SCHEDULER_DISABLED=1`, `ALERT_EMAIL_SEND_PAUSED=1`, and a temporary SQLite file. No real Brevo, Google, or email request was made.

| Assertion | Observed |
| --- | --- |
| `/api/health` | `200`; `ok=true`; `service=airguard-punjab`; `alertsDatabase=ready` |
| Trusted HTTPS request (`X-Forwarded-Proto: https`) | HSTS present (`max-age=15552000`) |
| CSP | Present; includes `frame-ancestors 'none'` |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `same-origin` |
| Plain HTTP from a public host | `308` to the configured HTTPS origin |
| Plain HTTP `/api/health` (probe exemption) | `200` |
| Admin login | `200`; CSRF token returned |
| Session cookie | `HttpOnly`, `SameSite=Strict`, `Path=/api/alerts/admin`, `Secure`, `Max-Age` set |
| Admin stats with cookie but no CSRF header | `403`, code `csrf-invalid` |
| Admin stats with a wrong CSRF header | `403` |
| Admin stats with cookie + correct CSRF | `200` |
| Admin stats with Bearer token fallback | `200` |
| Logout | `200`; server-side session invalidated |
| Reuse of the old session after logout | `401` |

The startup fail-closed tests separately confirmed that production startup refuses to run when the payload key or Gmail token key is absent, and the error text names the variable without printing its value.

---

## 4. Remediation review (F-01–F-14)

| Finding | Review result | Evidence |
| --- | --- | --- |
| **F-01** Raw capability tokens in queued payloads | **Pass** | `payloadCrypto.ts` uses AES-256-GCM `enc:v1:` payloads; queue encrypts on enqueue; startup migrates legacy plaintext; terminal payloads are purged by retention |
| **F-02** HTTPS/HSTS enforcement | **Pass locally; external scan pending** | Numeric `TRUST_PROXY_HOPS`; production `308` redirect; HSTS only on trusted secure requests; health and loopback exemptions |
| **F-03** Browser hardening headers | **Pass** | CSP, `X-Frame-Options: DENY`, `nosniff`, referrer policy, permissions policy, COOP/CORP; applied to API and SPA responses |
| **F-04** Admin token storage and session lifetime | **Pass** | Memory-only server session; 32-byte session ID; HttpOnly `SameSite=Strict` path-scoped cookie; CSRF header; idle/absolute expiry; login rate limit; Bearer fallback for automation; UI no longer persists the token |
| **F-05** Test-email blast radius | **Pass** | `diagnostics.sendTestEmail` only accepts the pre-approved `ALERT_TEST_RECIPIENT`; other recipients return `403`; explicit confirmation phrase required |
| **F-06** Queue crash duplication | **Pass** | Stale `sending` rows are recovered with `duplicate_risk=1`; provider correlation key is set; queue is disabled while paused |
| **F-07** Webhook transactionality | **Pass** | Provider-event insert and derived status updates are in one SQLite transaction; duplicate event keys are ignored |
| **F-08** PII at rest, retention, deletion | **Pass locally** | Payload encryption, WAL/busy_timeout/secure_delete, `0600` best-effort permissions, retention purge, transactional subscriber deletion |
| **F-09** Enumeration and email bombing | **Pass** | Generic `202` signup outcomes; per-address and per-IP limits; anti-enumeration tests |
| **F-10** Link lifecycle | **Pass** | `GET /verify` validates only; `POST /verify` consumes once; shorter manage/unsubscribe TTLs |
| **F-11** Secret enforcement and Gmail key fallback | **Pass** | `assertSecureProductionConfig` fails closed; Gmail encryption has no deterministic fallback; dedicated key required when Gmail is enabled |
| **F-12** Rate limiting and proxy trust | **Pass locally; edge limiter pending** | Exact proxy-hop count; per-route limits; single-replica requirement documented |
| **F-13** Audit, backup, monitoring | **Partial** | Audit log and backup verification are implemented; **external monitoring and a staging restore drill are still outstanding** |
| **F-14** Dependency advisories | **Pass** | `vitest` upgraded; `npm audit` clean |

### 4.1 Legacy database migration evidence

A byte-for-byte copy of `data/backups/airguard-alerts-2026-11-08T02-06-16-330Z.db` (270,336 bytes) was opened through `openAlertsDatabase` and `createAlertsRuntime` with a production-style payload key. The original backup was never opened for writing.

| Property | Before migration | After migration |
| --- | --- | --- |
| SHA-256 of the original backup | `bc0a50b3…16c331` | `bc0a50b3…16c331` (**unchanged**) |
| `audit_log` table | absent | present, 0 rows |
| `duplicate_risk` column | absent | present |
| Total rows across existing tables | 123 | 123 (**unchanged**) |
| Non-empty payload rows | 18 | 18 |
| Plaintext payload rows | 18 | **0** |
| Encrypted `enc:v1:` payload rows | 0 | **5** |
| Placeholder `{}` payload rows | 0 | 13 |
| `PRAGMA integrity_check` | `ok` | `ok` |
| Journal mode | `delete` | `wal` |

The 13 placeholder rows were canceled notifications whose terminal timestamps were null; the startup retention pass treats those as old and clears their payloads. The 5 encrypted rows (4 accepted + 1 queued) all decrypted successfully with the production key, and all 5 decrypted values were valid JSON. No row was deleted, no row count changed, and the original backup hash remained identical.

---

## 5. Remaining blockers and manual gates

These are deployment or external-evidence gaps, not confirmed code defects. Each must be closed before a production GO.

| ID | Blocker | Required evidence / action |
| --- | --- | --- |
| **B-01** | **No reviewed Git commit exists.** The repository has no commits and 0 tracked files. | Review and create the initial commit after explicit approval; confirm `.env`, `data/`, `dist/`, and `node_modules/` are absent from it; push to the deployment remote. |
| **B-02** | **No public HTTPS deployment exists.** | Create the Railway service, attach the `/data` volume, deploy, and verify the public domain, TLS certificate, redirect, HSTS, CSP, and health endpoint externally. |
| **B-03** | **Production secrets are not provisioned.** Local `.env` does not contain `ALERT_PAYLOAD_ENCRYPTION_KEY` or `GMAIL_TOKEN_ENCRYPTION_KEY`, and local values must not be reused blindly. | Generate independent 32-byte random values for every secret role; store them only in Railway/secret manager; run preflight with production values. |
| **B-04** | **No production seed snapshot has been created or uploaded in this review.** Local Gmail credentials cannot be carried over. | Export a fresh deployment seed with the queue paused, verify it, upload it to `/data/airguard-alerts.db`, and confirm the service was stopped before upload. |
| **B-05** | **Brevo webhook is not registered and no real event has been received.** | Run `npm run webhook:register -- --dry-run`, then `--apply` only after public HTTPS is healthy; send one approved test and confirm an authenticated Brevo event updates the delivery status. |
| **B-06** | **Production Gmail OAuth is not connected.** | Configure the exact production redirect URI, connect the dedicated mailbox with `gmail.readonly`, and confirm the admin panel reports the read-only scope with a masked mailbox. |
| **B-07** | **No external uptime/error/queue-depth monitoring is configured.** | Configure an external check on `/api/health` (alert after 2 failures), scheduler-staleness and queue-depth alerts, and audit-log review/retention. |
| **B-08** | **No staging restore drill has been completed.** | Verify a backup read-only, start the app against a restored copy in staging, confirm `alertsDatabase=ready`, verify a test subscriber, and record the result. Never restore over the live volume. |
| **B-09** | **G-1/G-2 subscriber ownership is unconfirmed and no end-to-end test has been approved.** | Confirm mailbox ownership, generate fresh production-origin verification links, and obtain explicit approval for one isolated test. Keep `ALERT_EMAIL_SEND_PAUSED=1` until then. |
| **B-10** | **Deployment configuration is manual.** No Railway CLI is installed locally, and there is no `railway.json`, `Dockerfile`, or `nixpacks.toml`. | Use the Railway dashboard (or install the CLI) and set build command `npm ci && npm run build`, start command `npm start`, health path `/api/health`, one replica, and Node 24.x. Verify CLI syntax against the installed version. |
| **B-11** | **Independent penetration test / external review is not complete.** | The security remediation report lists this as a deployment gate. Complete it before public launch, or record a formal risk acceptance. |
| **B-12** | **Documentation drift — corrected for operational docs.** | The corrections and residual minor items are recorded in section 7. No application or security behavior changed. |

### What is intentionally still paused

- `ALERT_EMAIL_SEND_PAUSED=1` is confirmed in the local `.env`.
- The scheduler is disabled for the first smoke deployment (`ALERT_SCHEDULER_DISABLED=1`).
- The final launch mode requires one primary process with the scheduler enabled, but only after the smoke deployment passes.
- Do not enable subscriber-queue sending merely because the test email succeeds. The diagnostic test is isolated from the subscriber queue.

---

## 6. Exact deployment preparation commands

The commands below are the intended sequence. They were **not executed** in this read-only review. Values in `<angle-brackets>` must be replaced privately. Never paste real secrets into a document, ticket, chat, or shell history.

### 6.1 Local release gate

```powershell
npx tsc --noEmit
npx vitest run
npm ci
npm run build
npm audit
npm audit --omit=dev
```

Expected: TypeScript clean, 166 tests passing, build succeeds, 0 vulnerabilities.

### 6.2 Generate independent secrets

Run this separately for each secret role. Do not reuse a value.

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Required independent values:

- `ADMIN_TOKEN`
- `EMAIL_VERIFICATION_TOKEN_SECRET`
- `EMAIL_UNSUBSCRIBE_TOKEN_SECRET`
- `BREVO_WEBHOOK_SECRET` (at least 32 characters)
- `ALERT_PAYLOAD_ENCRYPTION_KEY`
- `GMAIL_TOKEN_ENCRYPTION_KEY`
- `EMAIL_API_KEY` (from Brevo)
- `GEMINI_API_KEY` (from Google AI Studio)

Store them in the approved secret manager first, then enter them directly into Railway. Never commit them.

### 6.3 Export and verify a fresh deployment seed

The queue must remain paused. Choose a new output path that does not already exist.

```powershell
npm run db:export -- --output="$env:TEMP\airguard-alerts-production-seed-<YYYYMMDD-HHMM>.db" --deployment-seed
npm run backup:verify -- "$env:TEMP\airguard-alerts-production-seed-<YYYYMMDD-HHMM>.db"
```

The deployment-seed mode removes local rendered payloads, token hashes, digests, Gmail credentials, delivery tests, provider events, and reserved-domain placeholder subscribers **from the copy only**. It leaves real consent/profile rows and alert-event history. Treat the output as private PII; never commit it.

### 6.4 Create the Railway service and volume

This requires the Railway CLI or the Railway dashboard. The CLI was not installed during this review; verify syntax with `railway --help` after installation.

```powershell
# CLI installation option
npm install -g @railway/cli
railway --version

railway login
railway link
railway volume add --mount-path /data
railway volume list
```

Dashboard alternative: create a Railway Hobby project, one service named `airguard-punjab`, one replica only, and one volume mounted at `/data`.

### 6.5 Upload the seed before the app opens it

Stop the service before overwriting an existing database. Never replace an open SQLite file.

```powershell
railway volume files --volume <volume-name> upload `
  "<path-to-verified-seed>.db" `
  /airguard-alerts.db

railway volume files --volume <volume-name> list /
```

If the CLI syntax differs in the installed version, perform the upload through the Railway dashboard or use the command shown by `railway volume files --help`.

### 6.6 Configure Railway variables

Enter these in the Railway Variables panel. Start with the smoke-deploy values shown.

```ini
NODE_ENV=production
SERVE_DIST=1
TRUST_PROXY_HOPS=1
ALERT_PROCESS_ROLE=primary
ALERT_SCHEDULER_DISABLED=1
ALERT_EMAIL_SEND_PAUSED=1
ALERTS_DB_FILE=/data/airguard-alerts.db

APP_BASE_URL=https://<stable-domain>
GEMINI_API_KEY=<secret>
GEMINI_MODEL=gemini-3.5-flash

EMAIL_PROVIDER=brevo
EMAIL_API_KEY=<secret>
EMAIL_FROM_ADDRESS=<verified-brevo-sender>
EMAIL_FROM_NAME=AirGuard Punjab
BREVO_WEBHOOK_SECRET=<32+-character-random-secret>

EMAIL_VERIFICATION_TOKEN_SECRET=<independent-random-secret>
EMAIL_UNSUBSCRIBE_TOKEN_SECRET=<independent-random-secret>
ADMIN_TOKEN=<independent-long-random-token>
ALERT_PAYLOAD_ENCRYPTION_KEY=<independent-random-secret>

GMAIL_CLIENT_ID=<secret>
GMAIL_CLIENT_SECRET=<secret>
GMAIL_REDIRECT_URI=https://<stable-domain>/api/alerts/gmail/callback
GMAIL_TOKEN_ENCRYPTION_KEY=<independent-random-secret>
ALERT_TEST_RECIPIENT=<approved-connected-gmail-mailbox>
```

Confirm Railway exposes `RAILWAY_VOLUME_MOUNT_PATH=/data`; the preflight expects the database to be under that mount. Do not define `PORT`; Railway injects it. Do not add any secret with a `VITE_` prefix.

### 6.7 Set build, start, and health settings

In Railway service settings:

```text
Build command:  npm ci && npm run build
Start command:  npm start
Health check:   /api/health
Node version:   24.x  (package.json engines + .nvmrc)
Replicas:       1
Volume:         /data
```

### 6.8 Run production preflight

Run inside the Railway service shell after the variables and volume exist:

```powershell
npm run deploy:preflight -- --check-database
```

For the final launch configuration, after the smoke deployment is healthy and the scheduler is being enabled:

```powershell
npm run deploy:preflight -- --launch --check-database
```

The preflight checks names, lengths, origins, redirect URI, proxy hops, database location, provider placeholders, `VITE_` exposure, and the send pause without printing secret values.

### 6.9 Smoke checks after the first deployment

```powershell
curl.exe -fsS https://<stable-domain>/api/health
```

Expected JSON includes `"ok":true` and `"alertsDatabase":"ready"`.

```powershell
curl.exe -sSI https://<stable-domain>/api/health |
  Select-String -Pattern 'strict-transport-security','content-security-policy','x-frame-options'
```

Expected: HSTS, CSP with `frame-ancestors 'none'`, and `X-Frame-Options: DENY`.

```powershell
curl.exe -sS -o NUL -D - http://<stable-domain>/api/assistant/health
```

Expected: `308` redirect to the HTTPS origin.

Then open `https://<stable-domain>/admin/alerts` in a browser, sign in with `ADMIN_TOKEN`, confirm the database is ready, the queue is paused, the scheduler is disabled for the smoke deploy, and no sender/Gmail status is falsely reported as connected.

### 6.10 Register the Brevo webhook

Run where `APP_BASE_URL`, `EMAIL_API_KEY` (or `BREVO_API_KEY`), and `BREVO_WEBHOOK_SECRET` are available, such as the Railway shell.

```powershell
npm run webhook:register -- --dry-run
```

Review the printed callback URL and event list. The dry run sends nothing to Brevo.

```powershell
npm run webhook:register -- --apply
```

Run `--apply` only after public HTTPS is healthy. The helper lists existing transactional webhooks, updates a matching callback in place, or creates one; it redacts the secret header. A real authenticated event must then arrive at `/api/alerts/webhook/brevo` and update the matching delivery status.

### 6.11 Connect production Gmail OAuth

1. In Google Cloud, enable the Gmail API for the production project.
2. Configure the OAuth consent screen for the dedicated test mailbox.
3. Create a Web application OAuth client.
4. Add exactly: `https://<stable-domain>/api/alerts/gmail/callback`.
5. Set `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REDIRECT_URI`, and `GMAIL_TOKEN_ENCRYPTION_KEY`.
6. Open `/admin/alerts`, choose “Connect Gmail verification”, and approve only `gmail.readonly`.
7. Confirm the mailbox is masked and the read-only scope is displayed.
8. Ensure `ALERT_TEST_RECIPIENT` exactly matches the connected mailbox.

The deployment seed contains no local OAuth credential row. Reconnecting from the production origin is mandatory.

### 6.12 Monitoring and restore drill

Configure:

- external HTTPS uptime check on `/api/health`, alert after 2 consecutive failures;
- scheduler-staleness alert if no successful run for 2× `ALERT_MONITOR_INTERVAL_MS`;
- queue-depth / failed / bounced / rejected alerts from the admin stats;
- repeated `admin.auth.failed` alerting from `audit_log`;
- Railway daily and weekly volume backups, plus one manual backup.

Restore drill in staging, never against the live volume:

```powershell
npm run backup:verify -- "<restored-backup>.db"
# Start staging with ALERTS_DB_FILE pointed at the restored copy.
# Confirm /api/health reports alertsDatabase=ready.
# Verify a test subscriber and record the result without sending to real subscribers.
```

### 6.13 Final activation — only after explicit approval

1. Confirm all section 5 blockers are closed.
2. Keep the queue paused while running one approved diagnostic test.
3. Record three independent signals: Brevo accepted, authenticated webhook outcome, and Gmail inbox/spam/not-found.
4. Obtain explicit approval to activate subscriber sending.
5. Only then set `ALERT_EMAIL_SEND_PAUSED=0` on the sole primary and enable the scheduler for final launch.
6. Monitor queue depth, failures, webhook events, and audit entries continuously after activation.

---

## 7. Documentation corrections and residual minor items

### 7.1 Corrections applied during Git baseline preparation

These corrections changed documentation only; no application or security behavior was modified.

| Location | Correction |
| --- | --- |
| `docs/ALERTS.md` | Admin table/diagram/troubleshooting now describe the HttpOnly session + CSRF flow instead of Bearer-only authentication. The webhook’s `Authorization: Bearer` fallback remains documented because it is intentional. |
| `docs/ALERTS.md` | `GMAIL_TOKEN_ENCRYPTION_KEY` is now documented as required whenever Gmail verification is enabled. |
| `.env.example` | `ALERTS_DB_FILE` now shows the production absolute path `/data/airguard-alerts.db` and explains the local default. |
| `README.md` | Added `TRUST_PROXY_HOPS` as the authoritative setting and marked `TRUST_PROXY` legacy. Corrected the test count, alert-center description, project tree, stale “simulated notification” claim, and static-hosting warning. |
| `docs/PRODUCTION-DEPLOYMENT.md` | Removed the dated private seed path; deployment now instructs operators to generate and verify a fresh seed. Added a note that the Railway CLI syntax must be verified or the dashboard used. Corrected the final-test admin-auth description. |
| `docs/PRODUCTION-READINESS.md` | Admin route authentication now documents the session + CSRF flow with Bearer fallback. |

### 7.2 Residual minor items (not deployment blockers by themselves)

| Location | Finding | Recommendation |
| --- | --- | --- |
| `scripts/export-alerts-db.mjs` | Deployment-seed mode strips notification/token/OAuth/diagnostic history but retains local `audit_log` and `monitor_runs` rows. | Either delete local `audit_log`/`monitor_runs` from the copy, or explicitly confirm that local admin/IP metadata is acceptable in production. Low risk, but unnecessary history. |
| `scripts/register-brevo-webhook.mjs` | Accepts `BREVO_WEBHOOK_SECRET` at 16 characters while runtime/preflight require 32. | Use at least 32 characters everywhere; consider aligning the helper threshold. |
| Local `.env` | Missing `ALERT_PAYLOAD_ENCRYPTION_KEY` and `GMAIL_TOKEN_ENCRYPTION_KEY`. | Local payload encryption falls back to token secrets; local Gmail token persistence fails closed. Add both keys locally if Gmail verification is needed during development. Do not copy these values to production. |
| `vercel.json` | Static SPA rewrites/headers remain, but the full app needs a persistent Node process. | Keep only if a static preview is still intended; do not deploy the production alert system to static hosting. |
| `CHANGES.md` | Contains an older historical test count (118 tests) from an earlier phase. | Historical changelog entry; leave as history. The current README and readiness report state 166 tests. |
| `docs/SECURITY-AUDIT-REPORT.md` | Some pre-remediation findings still describe Bearer-only admin auth and blanket proxy trust. | Historical audit evidence; intentionally not rewritten. The remediation section and current operational docs describe the fixed behavior. |

---

## 8. Residual risks and operational cautions

1. **Key custody and rotation.** There is no key-versioning or automatic re-encryption. Changing `ALERT_PAYLOAD_ENCRYPTION_KEY` makes existing queued payloads undecryptable; the queue marks them failed when drained. Changing `GMAIL_TOKEN_ENCRYPTION_KEY` invalidates stored Gmail tokens and requires reconnecting OAuth. Generate both keys once, store them durably, and define a rotation procedure before launch. With the queue paused today, a key change is recoverable, but undocumented rotation is not.
2. **Single replica only.** Admin sessions and rate limiters are in memory, and SQLite does not support horizontal application replicas. Railway’s volume constraint happens to enforce one replica; do not add replicas or multi-region scaling.
3. **Backup consistency.** Use `VACUUM INTO` or the Railway volume backup, not a plain copy of a live WAL database. Treat every snapshot as PII. Verify restore on a staging copy, never over the live volume.
4. **Proxy assumptions.** `TRUST_PROXY_HOPS=1` is correct only if Railway is the single trusted proxy hop. Confirm the production request is seen as secure and that client IPs/rate limits are correct. If another proxy is added, revisit the hop count and re-test redirect/HSTS behavior.
5. **HSTS scope.** The current HSTS value includes `includeSubDomains`. Confirm the final domain’s subdomain set is HTTPS-only before relying on it; changing domains later affects OAuth and Brevo registrations.
6. **External dependencies.** CSP permits Google Fonts, OpenStreetMap tiles, and Open-Meteo. Verify the production browser console and network panel after deployment; a third-party change could break the UI without a server error.
7. **Provider semantics.** Brevo “accepted” is not “delivered”. Never claim delivery without an authenticated webhook event, and never claim Gmail arrival without the unique test identifier match.
8. **Local plaintext edge case.** `migrateLegacyPayloads` migrates valid JSON payloads and leaves invalid ones for the queue to mark failed. The tested backup had 18 valid JSON payloads and migrated cleanly. For any other legacy database, run a read-only pre-check and confirm that after first production start there are no non-empty plaintext payloads:
   `SELECT COUNT(*) FROM email_notifications WHERE payload NOT LIKE 'enc:v1:%' AND payload NOT IN ('','{}');`
9. **Runtime validation scope.** Production startup validates the admin, token, webhook, payload, and Gmail keys plus `APP_BASE_URL`; it does not validate Brevo/Gemini credentials, `EMAIL_FROM_ADDRESS`, exact Gmail redirect equality, or proxy hops. The preflight script covers those, so the preflight is mandatory, not optional.
10. **Monitoring is not code.** The audit trail and health endpoint exist, but no external alerting was configured in this review. A production launch without uptime, queue-depth, and scheduler-staleness alerts would be operationally unsafe.

---

## 9. Final recommendation and approval gate

**Recommendation: NO-GO for production go-live and subscriber email activation at this time. GO only for controlled deployment preparation.**

The code remediation is credible and locally verified. The remaining work is external deployment evidence and operational setup, not a reason to rewrite the application. The queue must stay paused and no production email may be sent until every blocker in section 5 is closed and the operator gives explicit approval.

**Awaiting approval before any of the following:**

- creating the initial commit or pushing the repository;
- creating or deploying the Railway service;
- uploading the production seed;
- registering the Brevo webhook;
- connecting production Gmail OAuth;
- sending any email;
- changing `ALERT_EMAIL_SEND_PAUSED` from `1`.

No deployment, commit, push, email, webhook registration, credential rotation, or subscriber deletion was performed during this review.
