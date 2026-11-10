# AirGuard Punjab — Security Remediation Report

**Remediation date:** 9 November 2026  
**Source of truth:** `docs/SECURITY-AUDIT-REPORT.md` (original audit, 8 November 2026)  
**Scope:** Local code remediation of findings F-01 through F-14, plus automated tests and documentation.  
**Status:** All code findings remediated and re-tested locally. **No deployment, commit, push, queue release or real email send was performed.**

## 1. Safety constraints honoured

- `ALERT_EMAIL_SEND_PAUSED=1` was preserved; the queue was never released.
- No real subscriber email was sent.
- No real subscriber record was deleted or modified during remediation (the only deletion test used an isolated `:memory:` fixture).
- No secrets, credentials or subscriber PII are reproduced in this report.
- The live database was backed up before schema changes:
  `data/backups/airguard-alerts-2026-11-08T02-06-16-330Z.db` (270,336 bytes, created with `VACUUM INTO`).
- `.env`, `data/`, `dist/` and `node_modules/` remain git-ignored.
- No commit, push, production deployment or email-provider action was performed.
- Gmail OAuth, Brevo sending, the Gemini assistant and the alert scheduler were preserved.

## 2. Verification summary

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | Passed (no output) |
| `npx vitest run` | **166 tests passed across 23 files** |
| `npm run build` | Passed (`tsc --noEmit && vite build`, built in ~14 s) |
| `npm audit` | **0 vulnerabilities** |
| `npm audit --omit=dev` | **0 vulnerabilities** |
| `npm run backup:verify` | `integrity=ok`; 7 subscribers, 18 notifications, 13 tokens, 2 provider events, 3 delivery tests |
| Secret-pattern scan of `server/`, `src/`, `scripts/`, `docs/` | 0 matches for Google/Brevo/OpenAI/private-key patterns |
| Working-tree secret check | `.env`, `data`, `dist`, `node_modules` confirmed ignored |

## 3. Findings and changes

### F-01 — Raw capability tokens in queued email payloads (High)

- Added `server/alerts/payloadCrypto.ts` using AES-256-GCM.
- Stored payload format is `enc:v1:<base64(iv || ciphertext || authTag)>`; only encrypted payloads are written by `enqueue()`.
- `processQueue()` decrypts at send time; legacy plaintext rows are migrated by `migrateLegacyPayloads()`.
- Terminal payloads are purged by `purgeTerminalPayloads()` under retention.
- Added `duplicate_risk`, `audit_log`, SQLite `busy_timeout`, `secure_delete`, and 0600 permissions for DB/WAL/SHM.
- Brevo correlation key is sent as `X-Mailin-custom: airguard-notification:<row-id>`.
- **Evidence:** `server/alerts/subscriptions.test.ts` asserts stored payloads start with `enc:v1:` and contain no `verify-email?token=`/`unsubscribe?token=`; `server/alerts/digests.test.ts` asserts encrypted storage while the provider still receives the rendered HTML.

### F-02 — HTTPS/HSTS enforcement (High)

- Added `server/transportSecurity.ts`: `resolveTrustProxyHops`, `shouldEnforceHttps`, `isLocalHostname`, `resolveRedirectOrigin`, `isHttpsExemptPath`.
- Production HTTP requests are redirected to the configured public HTTPS origin with `308`; HSTS is emitted only for trusted secure requests. `/api/health` and localhost are exempt.
- `TRUST_PROXY_HOPS` is parsed as an integer; a legacy `TRUST_PROXY=1` maps to one hop with a warning. There is no blanket `trust proxy: true`.
- `.env.example` and `scripts/production-preflight.mjs` require the numeric hop count and `ALERT_PAYLOAD_ENCRYPTION_KEY`.
- **Evidence:** `server/transportSecurity.test.ts` (9 tests).

### F-03 — Browser hardening headers (Medium)

- Added `server/securityHeaders.ts` with an explicit CSP allowing only the integrations the app uses: Google Fonts, OpenStreetMap tiles, Open-Meteo, `data:`/`blob:` images, and the inline styles required by Leaflet/Tailwind.
- Added `X-Frame-Options: DENY`, `frame-ancestors 'none'`, Permissions-Policy, COOP/CORP, nosniff, referrer policy, DNS-prefetch off and Origin-Agent-Cluster.
- Mirrored headers in `vercel.json`, including HSTS.
- No COEP was added because it would break cross-origin map tiles and fonts.
- **Evidence:** `server/securityHeaders.test.ts` (4 tests).

### F-04 — Admin authentication and token storage (Medium)

- Added `server/alerts/adminSession.ts`: memory-only, short-lived server sessions.
- `POST /api/alerts/admin/session` exchanges `ADMIN_TOKEN` for an `HttpOnly`, `SameSite=Strict`, path-scoped cookie and returns a CSRF token held only in page memory.
- Cookie-authenticated requests require `x-airguard-csrf`; Bearer authentication remains supported for automation/backward compatibility.
- Login is rate-limited (5 / 15 min per IP); sessions enforce idle and absolute expiry.
- `AdminAlertsPage.tsx` no longer reads or writes `localStorage`; it restores the cookie session and clears state on sign-out. `alertsApi.ts` uses same-origin credentials and in-memory CSRF.
- **Evidence:** `server/alerts/adminSession.test.ts` (9 tests).

### F-05 — Test-email blast radius (Medium)

- `diagnostics.sendTestEmail` now allows only the configured `ALERT_TEST_RECIPIENT`; any other address returns `403 recipient-not-approved`.
- The configured address is validated before any send.
- **Evidence:** `server/alerts/diagnostics.test.ts` (arbitrary recipient rejected with zero provider calls; approved recipient accepted).

### F-06 — Queue crash duplication (Medium)

- Stale `sending` rows are recovered, marked `duplicate_risk=1`, and carry an explanatory error.
- The provider receives a stable correlation key so operators can reconcile a possible double delivery.
- The admin recent-email payload and UI expose a `duplicate risk` badge.
- **Evidence:** `server/alerts/queueRecovery.test.ts` (2 tests).

### F-07 — Webhook transactionality (Medium)

- Each Brevo event's `provider_events` insert and derived email/delivery-test status update run inside one `db.transaction`.
- A failure rolls back the event row, so a provider retry can process it instead of being treated as a duplicate.
- **Evidence:** `server/alerts/diagnostics.test.ts` uses a SQLite trigger to force failure, asserts rollback, then retries successfully.

### F-08 — PII at rest, retention and deletion (Medium)

- Queued payloads encrypted (F-01); DB/WAL/SHM permissions restricted.
- `diagnostics.purgeOldData()` removes old provider events and completed delivery tests; runtime retention runs at startup and each scheduler tick.
- `DELETE /api/alerts/admin/subscribers/:id` requires `confirmation: "DELETE_SUBSCRIBER"` and transactionally deletes tokens, digests, notifications and the subscriber.
- **Evidence:** `server/alerts/privacy.test.ts` (3 tests: confirmation/404, atomic erasure, retention keeps pending tests).

### F-09 — Enumeration and email bombing (Medium)

- `POST /subscribe` now returns the same generic `202` body for new, unverified, verified-active and re-subscribing addresses. An already-active subscriber is neither modified nor re-mailed.
- Per-address onboarding throttle (5 / hour) suppresses outbound mail while keeping the response identical.
- Per-IP limits added: resend 10/hour, verify 30/min, manage 60/min, unsubscribe 60/min, in addition to existing signup (8 / 10 min), test-email (6 / hour) and admin login (5 / 15 min).
- **Evidence:** `server/alerts/antiEnumeration.test.ts` (6 tests) and updated `subscriptions.test.ts`.

### F-10 — Link lifecycle and GET-consuming verification (Medium)

- `GET /api/alerts/verify?token=…` now validates only; it never consumes or activates. This protects the one-time token from email link scanners/prefetchers.
- New `POST /api/alerts/verify` consumes the token exactly once and returns the manage URL/profile.
- `VerifyEmailPage.tsx` now shows a confirmation step and POSTs on explicit click.
- Manage/unsubscribe token defaults were shortened to 14 days and 30 days respectively.
- **Evidence:** `subscriptions.test.ts` (repeated GET stays valid and unverified; one POST activates; second POST and GET fail), `antiEnumeration.test.ts` (verify rate limit).

### F-11 — Secret enforcement and Gmail key fallback (Medium)

- `assertSecureProductionConfig()` is now called at startup in `server/index.ts`.
- In production it requires ≥32-character, ≥10-distinct-character values for `ADMIN_TOKEN`, verification/unsubscribe secrets, webhook secret, payload key and (when Gmail is enabled) the Gmail key; it also requires an HTTPS `APP_BASE_URL` and a valid test recipient.
- Removed the deterministic Gmail key fallback in `server/alerts/gmail.ts`. Without `GMAIL_TOKEN_ENCRYPTION_KEY`, token persistence throws a clear error and decryption returns `null`; no key is derived from other secrets or a public constant.
- `.env.example` documents the dedicated key and required rotation hygiene.
- **Evidence:** `server/alerts/config.test.ts` (8 tests, including no-fallback token storage and encrypted round-trip).

### F-12 — Rate limiting and proxy trust (Medium)

- Exact proxy-hop handling (`TRUST_PROXY_HOPS`) and no blanket proxy trust (see F-02).
- Added limits to verify/manage/unsubscribe and per-IP resend; documented the process-local nature of the limiter and the single-replica requirement.
- Updated `docs/ALERTS.md` and `docs/PRODUCTION-DEPLOYMENT.md`.
- **Evidence:** `server/transportSecurity.test.ts`, `antiEnumeration.test.ts` (manage/unsubscribe limit tests).

### F-13 — Audit trail, backup and monitoring (Medium)

- Added append-only audit records for admin login success/failure, unauthorized admin access, test-email sends, Gmail connect/disconnect outcomes and confirmed subscriber deletion. Records store action/actor/target identifiers and never tokens, secrets or full email addresses.
- Audit retention is enforced by `ALERT_AUDIT_RETENTION_DAYS`.
- Added `scripts/verify-backup.mjs` and `npm run backup:verify`: opens a backup read-only, runs `PRAGMA integrity_check`, and prints only non-PII row counts.
- Added a backup/restore and monitoring runbook to `docs/PRODUCTION-DEPLOYMENT.md`.
- **Evidence:** `server/alerts/audit.test.ts` (4 tests); backup verification on the 2026-11-08 snapshot returned `integrity=ok`.
- **Still outstanding:** external uptime/error alerting and a full staging restore drill.

### F-14 — Dev-only dependency advisories (Low)

- Upgraded `vitest` from `^3.2.0` (resolved 3.2.7) to `^5.1.0`, removing the `tinypool`/`@vitest/mocker` advisories.
- **Evidence:** `npm audit` and `npm audit --omit=dev` both report `found 0 vulnerabilities`; the full suite re-ran under Vitest 5.1.0.

## 4. Compatibility and preserved behaviour

- Existing Bearer-based admin automation still works; session cookies are additive.
- Admin API response shapes are unchanged (a `duplicate_risk` field was added to recent-email rows).
- Subscribe success remains `202`; only the message/status for the verified-active case changed from `409` to the generic `202` required by the audit.
- `GET /verify` still exists for compatibility but is now non-consuming; clients that need activation must POST (the shipped UI does).
- Gmail OAuth, Brevo sending, Gemini assistant, scheduler and digest fan-out remain wired and tested.

## 5. Residual risk and deployment gates

The following are **not** code defects and were intentionally left for the deployment phase:

1. Public HTTPS must exist; run an external TLS/header scan to confirm redirect, HSTS and CSP.
2. Register the Brevo webhook on the final HTTPS origin and verify replay/dedupe/transactionality with test events.
3. Connect Gmail OAuth using the final redirect URI and read-only scope.
4. Enable external uptime/error/queue-depth monitoring and complete a staging restore drill.
5. Confirm ownership of subscribers G-1/G-2.
6. Keep `ALERT_EMAIL_SEND_PAUSED=1` until one explicitly approved end-to-end test has provider and Gmail evidence.
7. Complete an independent penetration test/external review.

Residual risk after remediation: provider compromise/misconfiguration, email not being a confidential channel, abuse by a holder of valid admin credentials, and AI output limitations. No system is 100% secure.

## 6. Files added or changed

**Added**

- `server/alerts/payloadCrypto.ts`
- `server/alerts/adminSession.ts`
- `server/transportSecurity.ts`
- `server/securityHeaders.ts`
- `scripts/verify-backup.mjs`
- `server/alerts/adminSession.test.ts`
- `server/alerts/queueRecovery.test.ts`
- `server/alerts/privacy.test.ts`
- `server/alerts/antiEnumeration.test.ts`
- `server/alerts/config.test.ts`
- `server/alerts/audit.test.ts`
- `docs/SECURITY-REMEDIATION-REPORT.md`

**Changed (main)**

- `server/alerts/{routes,runtime,config,db,emailService,diagnostics,gmail,tokens}.ts`
- `server/alerts/{subscriptions,diagnostics,testing}.test.ts`
- `server/{app,index}.ts`
- `src/services/alertsApi.ts`
- `src/pages/{AdminAlertsPage,VerifyEmailPage}.tsx`
- `scripts/production-preflight.mjs`
- `vercel.json`, `.env.example`, `package.json`, `package-lock.json`
- `docs/SECURITY-AUDIT-REPORT.md`, `docs/ALERTS.md`, `docs/PRODUCTION-DEPLOYMENT.md`

## 7. Approval state

Remediation is complete locally and verified. **Deployment, repository commit/push and email activation remain unauthorized and were not performed.** Await explicit approval before any production deployment or changing `ALERT_EMAIL_SEND_PAUSED`.
