# AirGuard Punjab — Security Audit Report

**Audit date:** 8 November 2026  
**Audit type:** Read-only source, configuration and local non-destructive verification  
**Scope:** AirGuard Punjab web application, alert subscription API, admin dashboard, email queue, provider integrations and deployment configuration  
**Report status:** Original read-only audit, updated with local remediation evidence on 9 November 2026. No production deployment, queue release or real email send has occurred.

## Overall verdict

> **REMEDIATION COMPLETE — DEPLOYMENT AND EMAIL ACTIVATION PENDING EXTERNAL VERIFICATION**

The original audit found material issues that had to be fixed before production email sending, public admin exposure, or a production launch. All findings **F-01 through F-14 have now been remediated in code and re-tested locally** (see the remediation section below and `docs/SECURITY-REMEDIATION-REPORT.md`). The verdict does **not** authorize deployment: public-HTTPS/TLS evidence, Brevo webhook registration, Gmail OAuth connection, an external penetration test and an explicitly approved end-to-end delivery test remain outstanding.

The application has several strong security primitives — server-side admin sessions with Bearer fallback, constant-time secret comparison, HMAC-hashed link tokens, AES-256-GCM encryption for queued payloads and Gmail OAuth tokens, server-side authorization for alert coverage, parameterized SQL and HTML-escaped email templates.

The most important issue is that rendered email payloads stored in the database contain **raw verification, manage and unsubscribe link tokens**. This weakens the “tokens are stored only as hashes” assurance and means a database or backup leak can expose usable links. Other significant gaps include missing browser/transport hardening headers, a long-lived admin token in `localStorage`, an admin test-email endpoint that accepts arbitrary recipients, and crash-consistency gaps in the queue, digest and webhook flows.

**This report does not claim that the application is 100% secure.** It records what was inspected, what was tested locally, and what remains unverified. Production deployment and external-provider checks were not performed.

---

## A. Executive summary

### What is working

- Admin API routes require a bearer token and reject missing/invalid credentials with `401`; unset admin configuration returns `503`.
- The Brevo webhook accepts secrets only via request headers, rejects query-string secrets, uses constant-time comparison and de-duplicates events by `(provider, event_key)`.
- Link tokens are generated from 32 cryptographically random bytes; only HMAC-SHA-256 hashes are stored in `security_tokens`.
- Verification tokens are one-time, expiring and invalidated when a fresh token is issued.
- Gmail OAuth requests only `gmail.readonly`; refresh/access tokens are encrypted with AES-256-GCM; disconnect revokes the grant.
- Alert coverage is enforced server-side against the ten supported Punjab divisions; unverified and inactive subscribers are skipped.
- Email HTML escapes dynamic content; React renders assistant output as text/nodes, not raw HTML.
- SQL statements are parameterized; no dangerous client-side HTML sinks (`dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function`, `document.write`) were found.
- After remediation, `npm audit` and `npm audit --omit=dev` report zero known vulnerabilities (the three dev-only `vitest` advisories were upgraded away).
- The email queue is paused with `ALERT_EMAIL_SEND_PAUSED=1`; no queued message was released during this audit.

### Key findings

| ID | Finding | Severity | Original | Remediation status |
| --- | --- | --- | --- | --- |
| F-01 | Raw verification/manage/unsubscribe tokens are stored inside rendered email payloads in SQLite | High | FAIL | **FIXED** — encrypted payloads + legacy migration + purge |
| F-02 | The app does not enforce HTTPS or emit HSTS; production TLS was not verified | High | NEEDS REVIEW | **FIXED (local)** — redirect/HSTS; external TLS scan pending |
| F-03 | Missing CSP, frame protection, Permissions-Policy and related browser hardening headers | Medium | FAIL | **FIXED** — CSP + headers in app and `vercel.json` |
| F-04 | Long-lived admin bearer token is stored in `localStorage` and has no expiry/rotation | Medium | FAIL | **FIXED** — HttpOnly session + CSRF; Bearer fallback |
| F-05 | Admin test-email API can send to an arbitrary recipient with only the shared admin token | Medium | NEEDS REVIEW | **FIXED** — approved recipient only |
| F-06 | Queue can duplicate an email if the process crashes after provider acceptance but before the DB update | Medium | FAIL | **FIXED** — stale recovery flags duplicate risk + correlation key |
| F-07 | Webhook event insert and email-status update are separate, non-transactional operations | Medium | FAIL | **FIXED** — single transaction with rollback test |
| F-08 | PII and email payloads are unencrypted; database file permissions, retention and deletion are not hardened | Medium | FAIL | **FIXED** — encryption, chmod, retention, confirmed erasure |
| F-09 | No per-email signup throttle; a `409` reveals whether a verified subscription exists | Medium | NEEDS REVIEW | **FIXED** — generic 202 + per-email/per-IP limits |
| F-10 | Manage/unsubscribe links are long-lived and reusable; verification is consumed by a GET request | Medium | NEEDS REVIEW | **FIXED** — GET validates, POST consumes; shorter TTLs |
| F-11 | Runtime does not enforce secret length/entropy; the Gmail encryption key has a deterministic fallback | Medium | NEEDS REVIEW | **FIXED** — startup fail-closed + dedicated Gmail key |
| F-12 | Rate limiting is process-local and incomplete; blanket `trust proxy` allows XFF spoofing if directly reachable | Medium | NEEDS REVIEW | **FIXED (local)** — numeric hops + limits; edge limiters pending |
| F-13 | No backup/restore test, external monitoring or security audit trail | Medium | NEEDS REVIEW | **FIXED (local)** — audit trail + backup verification; external monitoring pending |
| F-14 | Dev-only dependency advisories: `vitest`/`tinypool` critical, `@vitest/mocker` moderate | Low | NEEDS REVIEW | **FIXED** — `vitest@5.1.0`, `npm audit` clean |

### Status counts (after local remediation)

**All 14 findings have code fixes and automated test evidence.** Local verification: `npx tsc --noEmit` clean, `npx vitest run` **166 tests passed across 23 files**, `npm run build` succeeded, `npm audit` and `npm audit --omit=dev` report **0 vulnerabilities**, and the pre-remediation backup passed `PRAGMA integrity_check`.

External/operational items still pending: public HTTPS + TLS/header scan, Brevo webhook registration and replay test, Gmail OAuth connection to the final redirect URI, monitoring/alerting activation, a staging restore drill, and an independent penetration test. These are deployment gates, not code defects.

### Remediation evidence (9 November 2026)

| ID | Key changes | Automated evidence |
| --- | --- | --- |
| F-01 | `server/alerts/payloadCrypto.ts`; encrypted `enc:v1:` payloads; legacy migration; terminal-payload purge; SQLite pragmas/chmod; audit table | `server/alerts/subscriptions.test.ts` (no raw token in payload; decrypted queue read), `diagnostics.test.ts` (encrypted storage + provider HTML) |
| F-02 | `server/transportSecurity.ts`; numeric `TRUST_PROXY_HOPS`; production HTTP→HTTPS 308; HSTS on trusted secure requests; health/localhost exemptions | `server/transportSecurity.test.ts` (9 tests) |
| F-03 | `server/securityHeaders.ts`; CSP for Google Fonts/OSM/Open-Meteo; frame/COOP/CORP/permissions headers; `vercel.json` | `server/securityHeaders.test.ts` (4 tests) |
| F-04 | `server/alerts/adminSession.ts`; HttpOnly `SameSite=Strict` cookie; CSRF header; idle/absolute expiry; login rate limit; Bearer fallback; UI no longer uses `localStorage` | `server/alerts/adminSession.test.ts` (9 tests) |
| F-05 | `diagnostics.sendTestEmail` rejects any recipient other than `ALERT_TEST_RECIPIENT` | `server/alerts/diagnostics.test.ts` (approved recipient only; arbitrary recipient 403) |
| F-06 | Stale `sending` recovery sets `duplicate_risk=1`; provider correlation key `X-Mailin-custom`; admin badge | `server/alerts/queueRecovery.test.ts` (2 tests) |
| F-07 | Webhook event insert + status update in one `db.transaction`; rollback on failure | `server/alerts/diagnostics.test.ts` (forced-failure rollback + retry) |
| F-08 | Encryption at rest, DB/WAL/SHM permissions, retention purge, transactional confirmed subscriber deletion | `server/alerts/privacy.test.ts` (3 tests) |
| F-09 | Generic `202` for every signup outcome; per-address onboarding throttle; per-IP resend/verify/manage/unsubscribe limits | `server/alerts/antiEnumeration.test.ts` (6 tests) |
| F-10 | `GET /verify` validates only (non-consuming); `POST /verify` consumes once; confirmation UI; shorter manage/unsubscribe TTLs | `server/alerts/subscriptions.test.ts` (GET twice then POST once; reuse rejected), `antiEnumeration.test.ts` |
| F-11 | `assertSecureProductionConfig` at startup; no Gmail key fallback; dedicated key required when Gmail enabled; docs updated | `server/alerts/config.test.ts` (8 tests, incl. no-fallback token storage) |
| F-12 | Exact proxy hop count; limits on verify/manage/unsubscribe; documented process-local limiter + single-replica requirement | `server/transportSecurity.test.ts`, `antiEnumeration.test.ts` |
| F-13 | Append-only `audit_log` for login/auth failures, test-email, Gmail connect/disconnect, subscriber deletion; audit retention; backup verification script + runbook | `server/alerts/audit.test.ts` (4 tests); `npm run backup:verify` on the 2026-11-08 backup → `integrity=ok` |
| F-14 | Upgraded `vitest` to `^5.1.0` (patched `tinypool`/`@vitest/mocker`) | `npm audit` and `npm audit --omit=dev`: 0 vulnerabilities; full suite re-run |

Detailed change list and residual risk: `docs/SECURITY-REMEDIATION-REPORT.md`.

---

## B. Scope, assets and methodology

### In scope

- Express application and API pipeline (`server/`).
- Alert routes, runtime, SQLite schema, queue, monitor, digest engine, templates and provider adapters (`server/alerts/`).
- Admin dashboard and client API wrappers (`src/pages/AdminAlertsPage.tsx`, `src/services/alertsApi.ts`).
- Subscription, verification, manage and unsubscribe pages.
- Configuration, environment documentation and preflight/deployment scripts.
- Local database state, dependency tree and built client bundle.

### Out of scope / not performed

- No production system, production database, production secrets or live subscriber data were accessed.
- No Brevo webhook was registered; no real delivery or bounce event was generated.
- No Gmail OAuth consent was completed and no Gmail mailbox was queried.
- No real email, SMS or notification was sent.
- No penetration test, external TLS scan, load test, backup restore test or cloud configuration review was performed.
- No intentional code, database, subscriber, queue or credential changes were made by this audit. The only workspace write was creating this report. The already-running local dev stack continued to update the live database independently; the audit did not start, stop or reconfigure it.
- No dependency upgrades, credential rotations, deployments or Git commits were performed.

### Evidence basis

| Evidence type | What was done |
| --- | --- |
| Source inspection | Reviewed the Express pipeline, alert routes, token service, SQLite schema/migrations, queue, monitor, digest engine, templates, Brevo/Gmail/Gemini clients, admin UI and client API. |
| Automated tests | Ran `npx vitest run --reporter=dot`: **15 test files / 118 tests passed**. |
| Dependency audit | `npm audit --omit=dev --json`: **0 production vulnerabilities**. Full `npm audit --json`: 3 dev-only findings (2 critical, 1 moderate). |
| Isolated HTTP checks | Started a local instance on `127.0.0.1:8799` with an in-memory database, scheduler disabled, email paused and provider `none`. Confirmed `/api/health` 200, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Cache-Control: no-store`, unauthenticated admin stats 401, malformed JSON 400, and foreign-origin `OPTIONS` 404 with no CORS headers. The isolated server was stopped after the checks. |
| Read-only database checks | Used a read-only SQLite connection to `data/airguard-alerts.db` for aggregate counts only. No subscriber addresses, tokens or payload contents were printed. |
| Git/config checks | Confirmed `.env` and `data/` are git-ignored. The repository has no commits; all project files are untracked. |
| External checks | Not performed: production HTTPS/TLS, Brevo webhook registration, Brevo delivery/bounce evidence, Gmail OAuth/mailbox search, SPF/DKIM/DMARC, penetration test. |

### Important evidence limitation: live database drift

A local development stack (`npm run dev`) was already running during the audit. I did not start or stop it. The live database changed while the audit was in progress (for example, alert-event counts increased), which is consistent with the monitor scheduler running. The queue remains paused: only the `ALERT_EMAIL_SEND_PAUSED` flag was read from `.env`, and it is enabled. **No queued message was released by this audit.** All database figures below are a point-in-time, read-only snapshot and may drift.

### Status definitions

| Status | Meaning |
| --- | --- |
| **PASS** | The control is implemented and was verified by source inspection plus automated tests or a local non-destructive check. |
| **FAIL** | The control is missing, incomplete or demonstrably ineffective in the inspected implementation. |
| **NEEDS REVIEW** | The control cannot be fully verified without production/external evidence, or it works but has material residual risk or configuration dependency. |
| **NOT APPLICABLE** | The surface does not exist. No check in this report was marked NOT APPLICABLE. |

### Severity definitions

- **Critical:** Immediate, practical compromise of the whole system or all subscriber data with little preconditions.
- **High:** Serious compromise of confidentiality, integrity or availability; or a direct path to account/subscription control.
- **Medium:** Material weakening of a control, requiring chaining, configuration error or a credible operational precondition.
- **Low:** Limited-impact issue, defense-in-depth gap, or dev-only/tooling risk.
- **Info:** Observation with no direct security impact.

No **Critical** application finding was confirmed. The two `critical` dependency advisories are **dev-only** and are classified Low in production impact; they were upgraded away during remediation.

> **Reading note:** Sections C–R preserve the original audit findings, locations and evidence. Their individual `Status:` lines describe the pre-remediation state. For the current state and test evidence, use the summary table and remediation-evidence table in section A as authoritative.

---

## C. Architecture and trust boundaries

### Main components

| Component | Role | Trust boundary |
| --- | --- | --- |
| Browser SPA | Dashboard, alerts UI, admin dashboard | Untrusted client. Must not receive server secrets. |
| Express API | Public subscribe/verify/manage/unsubscribe, admin API, webhook, assistant | Public internet boundary. |
| SQLite (`data/airguard-alerts.db`) | Subscribers, tokens, events, queue, digests, provider events, delivery tests, Gmail credentials | Sensitive data at rest. Single-writer process. |
| Brevo | Transactional email provider | Third-party processor; receives recipient and email content. |
| Gmail API | Read-only test-mailbox verification | Third-party processor; read-only scope. |
| Gemini API | AI assistant | Third-party processor; receives chat text and air-quality snapshot. |
| Open-Meteo/CAMS | Air-quality data source | Third-party data source; no API key. |
| Railway | Planned hosting, TLS and persistent volume | Deployment platform; configuration not verified in this audit. |

### Key trust rules observed in source

- The browser never receives `GEMINI_API_KEY`, `EMAIL_API_KEY`, `ADMIN_TOKEN`, `BREVO_WEBHOOK_SECRET`, token HMAC secrets or Gmail client secrets.
- Admin operations authenticate with an `Authorization: Bearer` header, not a cookie.
- Public mutation endpoints authorize with a token in the request body or query string; the token is the capability.
- Alert coverage is matched server-side against `CITIES`; the client cannot widen coverage.
- The queue records provider **acceptance**, not delivery. “Delivered” requires a provider webhook or a matching Gmail result.

---

## D. Authentication

### 1. Admin API authentication

- **Status:** PASS
- **Severity:** High (control)
- **Location:** `server/alerts/routes.ts:464-475`, `server/alerts/config.ts:94`, `src/services/alertsApi.ts:305`
- **Evidence:** The `/api/alerts/admin/*` middleware requires `Authorization: Bearer <token>`. Missing/invalid tokens receive `401` with `WWW-Authenticate: Bearer realm="airguard-alerts"`. If `ADMIN_TOKEN` is unset, admin routes return `503` rather than opening. Comparison uses a length check plus `timingSafeEqual`. The admin UI sends the token only in the `Authorization` header. An isolated local request without a token returned `401`.
- **Impact:** Unauthenticated users cannot read admin statistics, health, delivery tests or Gmail controls.
- **Remediation:** Keep the bearer requirement. Add startup minimum length/entropy validation (see check 18), token rotation, and an audit log for admin actions.
- **Safe verification:** Send a local request without a token and with a deliberately wrong token; expect `401`/`503`. Run `server/alerts/admin.test.ts`. Never use the production admin token for testing.

### 2. Brevo webhook authentication

- **Status:** PASS
- **Severity:** High (control)
- **Location:** `server/alerts/routes.ts:199-219`, `server/alerts/diagnostics.ts:370-455`
- **Evidence:** If `BREVO_WEBHOOK_SECRET` is unset, the route returns `503`. The secret is accepted only from `x-airguard-webhook-secret`, `x-brevo-webhook-secret` or `Authorization: Bearer`. Query-string secrets are not read. Comparison is constant-time. Invalid secrets receive `401`. Events are de-duplicated by `(provider, event_key)`.
- **Impact:** Unauthenticated parties cannot inject delivery/bounce events.
- **Remediation:** Keep the header-only secret. Add IP allowlisting/rate limiting and transactional event processing (see check 23).
- **Safe verification:** In an isolated test instance with a test secret, POST a wrong secret and expect `401`; POST a valid test event and confirm it is recorded once. Do not point a production webhook at a local/test instance.

### 3. Public token-based authorization

- **Status:** PASS
- **Severity:** High (control)
- **Location:** `server/alerts/tokens.ts:22-40`, `server/alerts/runtime.ts:173-216`, `server/alerts/routes.ts:312-460`
- **Evidence:** Tokens are 32 random bytes, URL-safe. The database stores only `HMAC-SHA-256(purpose:secret, token)` hashes. Verification tokens are one-time (`used_at`), expire, and are purpose-separated. Manage/unsubscribe lookups require an unused, unexpired token and an active subscriber. Invalid/expired/used verification tokens return a generic `400`.
- **Impact:** A database leak of the `security_tokens` table alone does not yield usable links, and token purposes cannot be swapped.
- **Remediation:** Keep the design. Shorten manage/unsubscribe lifetimes and rotate on use (see check 7). Address raw tokens in email payloads (F-01).
- **Safe verification:** Run token unit tests; replay a verification token twice in an isolated database and confirm the second use fails; inspect `security_tokens` and confirm only hashes are present.

### 4. Admin authorization and least privilege

- **Status:** NEEDS REVIEW
- **Severity:** Medium
- **Location:** `server/alerts/routes.ts:462-617`, `server/alerts/runtime.ts:411-421`, `server/alerts/providerBrevo.ts:160-173`
- **Evidence:** One shared `ADMIN_TOKEN` grants every admin capability: statistics, health, test-email, Gmail connect and Gmail disconnect. There are no roles, scopes, per-action permissions or admin audit trail. The admin health response includes the Brevo account email. The test-email endpoint accepts an arbitrary recipient. The admin UI masks subscriber emails by default, but the API returns full addresses to any holder of the token.
- **Impact:** Compromise of one long-lived token gives full control over diagnostics, email sending and Gmail connection/disconnection. The account email is unnecessary disclosure.
- **Remediation:** Introduce scoped/role-based admin credentials or separate tokens for read-only diagnostics, test-email and Gmail management. Remove the account email from the health payload or mask it. Add an append-only admin audit log. Require re-authentication for sensitive actions.
- **Safe verification:** Review the route map and enumerate capabilities per token. After implementing roles, test each role against every admin route. Do not test with production credentials.

---

## E. Authorization and session management

### 5. Browser credential storage and admin session lifetime

- **Status:** FAIL
- **Severity:** Medium
- **Location:** `src/pages/AdminAlertsPage.tsx:38`, `:130`, `:172`, `:232-240`; `src/services/alertsApi.ts:305`; `server/app.ts:137-141`
- **Evidence:** The admin token is read from and written to `window.localStorage` under `airguard-admin-token`. It persists across browser restarts and tabs. There is no expiry, idle timeout, rotation or server-side session revocation. “Sign out” only removes the local copy. Recipient reveal is correctly session-only and is not persisted, but the token itself is not. No CSP is present to reduce XSS impact.
- **Impact:** Any XSS, malicious browser extension, shared-device access or local profile compromise can steal a long-lived token that grants full admin control.
- **Remediation:** Move admin authentication to a short-lived, `HttpOnly`, `Secure`, `SameSite=Strict` session cookie, or keep the token in memory only and require re-entry. Add server-side expiry/rotation, a logout endpoint, and CSP. Consider WebAuthn or an identity provider for stronger admin authentication.
- **Safe verification:** Inspect Application → Local Storage in a local browser; confirm removal after the fix. Test cookie flags and session expiry after implementation. Do not paste a production token into a test browser.

### 6. Verification token lifecycle

- **Status:** PASS
- **Severity:** High (control)
- **Location:** `server/alerts/runtime.ts:151-196`, `server/alerts/tokens.ts:22-40`, `server/alerts/routes.ts:312-328`, `server/alerts/config.ts:103`
- **Evidence:** Verification tokens default to a 24-hour TTL. Issuing a new token deletes older unused verification tokens for that subscriber. Consumption looks up the hash by purpose, checks expiry, marks `used_at`, and activates the subscriber only if `is_active=1`. Invalid, used or expired tokens return a generic error. The token is not written to logs.
- **Impact:** Expired or replayed verification links cannot activate a subscription.
- **Remediation:** Keep one-time semantics. Consider a POST confirmation step so email scanners cannot consume the token (see check 10 / AirGuard B).
- **Safe verification:** Use the token unit tests. In an isolated database, consume a token twice and confirm the second response is a generic failure.

### 7. Manage and unsubscribe token lifecycle

- **Status:** NEEDS REVIEW
- **Severity:** Medium
- **Location:** `server/alerts/runtime.ts:125-149`, `:198-216`; `server/alerts/routes.ts:368-460`; `server/alerts/config.ts:104-109`; `src/services/alertsApi.ts:100-125`
- **Evidence:** Manage and unsubscribe tokens default to a 60-day TTL. They are reusable until expiry: `lookupToken` checks `used_at IS NULL` but never marks the row used. Raw tokens are cached in process memory and delivered in URLs. Unsubscribe deactivates the subscriber and cancels queued/sending/retry notifications; manage can change coverage/preferences but cannot reactivate. Tokens are not revoked when a subscriber unsubscribes, although `lookupToken` then fails because the subscriber is inactive.
- **Impact:** A leaked manage link gives long-lived control over subscription preferences; a leaked unsubscribe link can repeatedly unsubscribe. URLs can leak through browser history, email clients, proxies, referrer logs and support screenshots. Raw tokens are also present in stored email payloads (F-01).
- **Remediation:** Reduce TTLs, rotate tokens on use, bind links to a short-lived session or require a confirmation step, revoke tokens on unsubscribe, and stop storing raw tokens in rendered payloads.
- **Safe verification:** In an isolated database, test token reuse, expiry and revocation. Inspect `security_tokens` after unsubscribe and confirm the intended revocation behavior.

---

## F. Input validation and injection

### 8. Request validation and size limits

- **Status:** PASS
- **Severity:** Medium (control)
- **Location:** `server/app.ts:142`, `:266-278`; `server/alerts/routes.ts:59-111`, `:377-427`; `server/validation.ts:30-109`
- **Evidence:** `express.json({ limit: '64kb' })` bounds request bodies. Malformed JSON returns `400`; oversized bodies return `413`. Subscribe validates name length, email shape, coverage enum, division allowlist, severity values and explicit consent. Manage PATCH revalidates coverage/division/preferences. Chat validation bounds role, message count, per-message length, total length and page context. The isolated malformed-JSON request returned `400`.
- **Impact:** Basic injection and memory-exhaustion attempts are rejected before business logic.
- **Remediation:** Keep server-side validation. Consider a schema validator for consistency as the API grows; add tests for every new field.
- **Safe verification:** Send malformed JSON, oversized bodies and invalid enum values to an isolated instance; expect `400`/`413`. Run validation unit tests.

### 9. SQL injection resistance

- **Status:** PASS
- **Severity:** High (control)
- **Location:** `server/alerts/db.ts:399-408`; all alert queries
- **Evidence:** Queries use `prepare(...).get/all/run` with bound parameters. Dynamic SQL fragments are built from fixed placeholders/constants (for example, status lists and `IN (...)` placeholders); no user-controlled string is interpolated into SQL. Schema migration statements use fixed identifiers. `ensureColumn` interpolates only constant table/column names from code.
- **Impact:** Classic SQL injection is not present in the reviewed query paths.
- **Remediation:** Keep parameterization. Add a code-review rule that all new SQL uses bound parameters; do not add dynamic table/column names from user input.
- **Safe verification:** Source review and unit tests. Fuzz the public endpoints with quote/comment payloads in an isolated instance and confirm no SQL errors or data changes.

### 10. XSS and output encoding

- **Status:** PASS
- **Severity:** High (control)
- **Location:** `server/alerts/templates.ts:37-43`, `:131`, `:204`, `:250`; `src/components/assistant/richText.tsx:4-33`; `src/components/PunjabMap.tsx:185-197`
- **Evidence:** A repository-wide search found no `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `eval`, `new Function` or `document.write` in `src` or `server`. React escapes text by default. Assistant output is parsed into React nodes and rendered as text, not raw HTML. Email templates HTML-escape dynamic content (`&`, `<`, `>`, `"`, `'`). Leaflet tooltips use static city names and numeric AQI values, not user-supplied HTML.
- **Impact:** Stored/reflected XSS through subscriber names, email content, assistant answers or map labels is blocked at the rendering layer.
- **Remediation:** Keep escaping and the no-raw-HTML rule. Add the missing CSP (check 12) as defense in depth. Add regression tests with `<script>` and attribute-injection payloads in subscriber names and assistant output.
- **Safe verification:** Re-run the dangerous-sink search. In an isolated instance, submit `<img src=x onerror=...>` as a name and inspect the rendered admin/email output; confirm it is displayed literally or escaped. Do not send such a test to a real subscriber.

### 11. SSRF, open redirect and prompt-injection handling

- **Status:** NEEDS REVIEW
- **Severity:** Low
- **Location:** `src/services/openMeteo.ts:27`, `:252-278`; `server/gemini.ts:156`; `server/alerts/gmail.ts:29-33`; `server/alerts/routes.ts:602`; `server/prompt.ts`; `server/validation.ts:51-109`
- **Evidence:** Outbound URLs are fixed upstream endpoints (`open-meteo`, `generativelanguage.googleapis.com`, `api.brevo.com`, Google OAuth/Gmail). No endpoint fetches a user-supplied URL. Gmail search uses a server-generated identifier only as a query parameter to a fixed host. OAuth redirects go to `config.appBaseUrl + /admin/alerts`, not a user-supplied target. Chat text is forwarded to Gemini; the system instruction constrains it, but no adversarial prompt-injection testing was performed. The model has no tool access, so it cannot directly exfiltrate server secrets or fetch URLs.
- **Impact:** SSRF and open redirect risk is low. Prompt injection could produce misleading or policy-violating text, but not code execution or direct data access beyond the supplied snapshot.
- **Remediation:** Keep fixed upstream allowlists. Add prompt-injection tests and explicit refusal rules. Never give the model tool access to secrets, email sending or the database. Consider output moderation for public deployment.
- **Safe verification:** Review all `fetch` call sites and redirects. In staging, run a prompt-injection test suite and confirm no tool calls or secret disclosure. Do not test against production.

---

## G. Browser and transport security

### 12. Security headers and browser hardening

- **Status:** FAIL
- **Severity:** Medium
- **Location:** `server/app.ts:137-141`; `package.json:22-34`; `index.html`; `vercel.json`
- **Evidence:** The only application-set security headers are `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin`. The isolated HTTP response confirmed those two headers and no others. There is no `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options`, `frame-ancestors`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy` or `Cross-Origin-Embedder-Policy`. No `helmet` dependency or middleware exists. `index.html` has no CSP meta tag. `vercel.json` only rewrites routes to `index.html`; it does not add headers.
- **Impact:** Missing CSP weakens XSS mitigation (important because the admin token is in `localStorage`). Missing frame protection allows clickjacking. Missing HSTS permits protocol downgrade if HTTP is reachable. Missing Permissions-Policy leaves powerful browser features unrestricted.
- **Remediation:** Add a header middleware (for example, `helmet` or explicit Express headers) with a tested CSP, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, HSTS, `Referrer-Policy`, `Permissions-Policy` and appropriate cross-origin policies. CSP must account for the SPA, Leaflet tiles, inline styles and any nonce/hash requirements; test in report-only mode first. Apply headers at both the app and hosting edge.
- **Safe verification:** `curl -I` the local/preview app and inspect headers; check the browser console for CSP violations; run a CSP evaluator. After deployment, repeat against the public HTTPS origin.

### 13. HTTPS/TLS enforcement

- **Status:** NEEDS REVIEW
- **Severity:** High
- **Location:** `server/index.ts:42-55`; `server/app.ts:135`; `scripts/production-preflight.mjs:71`, `:85-90`; `docs/PRODUCTION-DEPLOYMENT.md`
- **Evidence:** The Node server listens on plain HTTP and sets no HTTPS redirect or HSTS header. The production preflight requires `APP_BASE_URL` to use `https://` and `TRUST_PROXY=1` behind Railway’s proxy, and the deployment plan relies on Railway-managed TLS. No production deployment exists yet, so the public HTTPS origin, certificate, redirect behavior, HSTS and direct-port exposure were not verified. Local checks were HTTP only.
- **Impact:** If the service is reachable over HTTP, tokens, admin credentials, subscriber PII and email content could be intercepted or modified. A misconfigured `trust proxy` can also let clients spoof their source IP for rate limiting.
- **Remediation:** Enforce HTTPS at the edge and in the app; redirect HTTP to HTTPS; add HSTS after verifying the domain and subdomains; restrict direct access to the Node port; set `trust proxy` to the known proxy hop count, not blanket `true`; use `Secure` cookies if cookies are introduced.
- **Safe verification:** After deployment, run an external TLS scan (for example, `testssl.sh` or Mozilla Observatory), confirm HTTP→HTTPS redirect and HSTS, and verify the origin port is not publicly reachable. Do not scan without authorization.

### 14. CORS policy

- **Status:** PASS
- **Severity:** Medium (control)
- **Location:** `server/app.ts` (no CORS middleware); `vite.config.ts:11-16`; isolated HTTP check
- **Evidence:** No `cors` dependency or `Access-Control-Allow-*` headers exist. The SPA is same-origin in development via the Vite `/api` proxy and in production via the same Node process. A foreign-origin `OPTIONS` preflight returned `404` with no CORS headers.
- **Impact:** Cross-origin browser reads/writes to the API are blocked by the same-origin policy; a malicious site cannot read admin responses or submit authenticated admin requests.
- **Remediation:** Keep same-origin deployment. If a cross-origin client is ever required, use an explicit allowlist of trusted origins and never combine wildcard origins with credentials.
- **Safe verification:** Send a preflight from a foreign `Origin` to a local/preview instance and confirm no CORS headers (already done). Re-test after any CORS change.

### 15. CSRF protection

- **Status:** PASS
- **Severity:** Medium (control)
- **Location:** `server/alerts/routes.ts:464-475`; public token routes; no cookie/session authentication
- **Evidence:** Admin authentication uses an `Authorization: Bearer` header, which a cross-site form cannot set. Public mutations require a token supplied in the body or query string; the token is the capability. No cookie-based session exists, so classic CSRF does not apply. CORS blocks cross-origin reads. The subscribe endpoint is unauthenticated but only creates/updates an unverified subscription and is rate-limited per IP.
- **Impact:** Classic CSRF against admin or subscriber state is not viable without token theft. Unauthenticated subscribe spam remains possible (see check 17).
- **Remediation:** Keep bearer/header auth. If admin auth moves to cookies, add CSRF tokens and `SameSite` cookies. Keep tokens out of URLs where possible to reduce leakage.
- **Safe verification:** From a foreign origin, submit a form POST without the admin header or a valid public token; expect `401`/`403`. Review after any auth change.

---

## H. Abuse resistance and enumeration

### 16. Rate limiting coverage

- **Status:** NEEDS REVIEW
- **Severity:** Medium
- **Location:** `server/rateLimit.ts:1-7`, `:22-64`; `server/alerts/routes.ts:118-120`, `:224-228`, `:341`, `:506`, `:523`; `server/app.ts:126-130`, `:194-206`, `:135`; `scripts/production-preflight.mjs:71`
- **Evidence:** Signup is limited to 8 attempts per 10 minutes per IP. Resend is limited to 3 per hour **per email only**. Test-email is limited to 6 per hour per IP. Chat is limited to the configured requests per minute per IP. There is no limiter on `/verify`, `/manage` or `/unsubscribe`; the `readLimiter` is created but unused. The limiter is an in-memory `Map`, so it is per process and resets on restart/redeploy. With `TRUST_PROXY=1`, `app.set('trust proxy', true)` trusts all proxies; if the Node port is directly reachable, a client can spoof `X-Forwarded-For` and evade per-IP limits.
- **Impact:** A distributed attacker can exceed per-IP limits; multiple replicas would each have an independent limiter. Token guessing remains impractical because tokens are 32 random bytes, but resource exhaustion, email spam and admin test-email abuse are easier. Blanket proxy trust can undermine IP-based controls.
- **Remediation:** Use a shared limiter (platform edge/WAF, Redis or similar) or explicitly enforce single-replica deployment. Add per-email and per-IP limits to signup/resend, add limits to verify/manage/unsubscribe, and set `trust proxy` to the exact number of trusted proxy hops. Monitor 429 rates and alert on abuse.
- **Safe verification:** Load-test only an isolated/staging instance. Behind the proxy, send requests with forged `X-Forwarded-For` and confirm they do not bypass limits after the fix. Test multi-replica behavior only in staging.

### 17. Enumeration and email-bombing resistance

- **Status:** NEEDS REVIEW
- **Severity:** Medium
- **Location:** `server/alerts/routes.ts:223-308` (`:250-251`), `:330-362` (`:341`); `docs/ALERTS.md:322`
- **Evidence:** `POST /subscribe` returns `409 already-subscribed` when the email is verified and active, which confirms that a verified subscription exists. Resend returns a generic `202` either way, but its limiter key is `email:<subscriber-id>` only; there is no per-IP limiter on that endpoint. The signup limiter is per-IP only, so an attacker with many IPs can send repeated verification emails to one address. The documentation claims resend is limited “per IP and per email” (`docs/ALERTS.md:322`), but the code implements only the per-email check.
- **Impact:** Attackers can confirm whether an address has a verified subscription and can cause verification-email flooding/nuisance. This is also a privacy leak.
- **Remediation:** Return a generic `202` for both new and existing verified addresses, and send an “already subscribed / manage your subscription” email only to the address owner. Add per-email cooldown plus per-IP and global caps for signup and resend. Add CAPTCHA or proof-of-work for public signup. Align the documentation with the implementation.
- **Safe verification:** In an isolated database, submit the same verified address from different simulated IPs and compare status/timing after the fix. Use only test addresses; do not bomb real mailboxes.

---

## I. Secrets and configuration

### 18. Secrets management and startup validation

- **Status:** NEEDS REVIEW
- **Severity:** High
- **Location:** `server/alerts/config.ts:91-140` (`:94`); `scripts/production-preflight.mjs:38-61`, `:67-71`, `:85-90`, `:139-151`; `.env.example`; `.gitignore:4`, `:8`; `server/alerts/gmail.ts:98-103`
- **Evidence:** Secrets are read from environment variables only; `.env` and `data/` are git-ignored. The production preflight requires 32-character minimums for token/admin/webhook/Gmail-encryption secrets, a public HTTPS `APP_BASE_URL`, `TRUST_PROXY=1`, `NODE_ENV=production` and rejects `VITE_`-prefixed secret names. However, the runtime accepts any non-empty `ADMIN_TOKEN`, webhook secret or HMAC secret; it does not enforce length/entropy or refuse to start when they are weak. `GMAIL_TOKEN_ENCRYPTION_KEY` is optional at runtime; `deriveKey()` falls back to `adminToken|verificationSecret|unsubscribeSecret|airguard-gmail-token-v1`, and if all are empty the fallback material is a public constant. Rotating any fallback secret makes existing encrypted Gmail tokens undecryptable. The local `.env` and live database are in a OneDrive-synced workspace, which is an operational exposure risk for the development copy.
- **Impact:** If the preflight is skipped or production env vars are weak/missing, admin/webhook secrets can be brute-forced, and Gmail OAuth tokens may be encrypted with a weak or publicly known key. Secret rotation without key versioning can break Gmail verification.
- **Remediation:** Fail closed at startup: enforce minimum length/entropy for every secret, require a dedicated `GMAIL_TOKEN_ENCRYPTION_KEY` in production, and refuse to enable Gmail without it. Use a secret manager, version encryption keys, document rotation, and keep local secrets/databases out of cloud-synced folders. Never print secret values in logs or diagnostics.
- **Safe verification:** Start a local instance with deliberately short secrets and confirm it refuses to start after the fix. Inspect only environment variable names and presence, never values. Run a repository secret scan.

### 19. Client bundle secret exposure

- **Status:** PASS
- **Severity:** High (control)
- **Location:** `vite.config.ts`; `package.json`; `scripts/production-preflight.mjs:139-151`; built `dist/`
- **Evidence:** Server secrets are read from non-`VITE_` environment variables and used only in `server/`. The preflight rejects any `VITE_`-prefixed secret name. A search of the built `dist/` bundle for `GEMINI_API_KEY`, `EMAIL_API_KEY`, `ADMIN_TOKEN`, `BREVO_WEBHOOK_SECRET`, `GMAIL_CLIENT_SECRET` and `EMAIL_VERIFICATION_TOKEN_SECRET` found only UI text referencing `ADMIN_TOKEN`, not a value. No server secret value was found in the client bundle.
- **Impact:** The browser bundle does not expose server credentials.
- **Remediation:** Keep server-only variables. Add a CI build-time secret scan and a rule preventing `VITE_` secrets. Re-check after every dependency/build change.
- **Safe verification:** Search the built assets for secret names and known test values; inspect the browser network bundle. Do not paste production secret values into search commands.

---

## J. Cryptography and data at rest

### 20. Token hashing and Gmail token encryption

- **Status:** NEEDS REVIEW
- **Severity:** Medium
- **Location:** `server/alerts/tokens.ts:22-40`; `server/alerts/gmail.ts:29`, `:98-126`, `:152-177`, `:298-346`
- **Evidence:** Link tokens are 32 random bytes and stored as HMAC-SHA-256 hashes with purpose separation. Gmail refresh/access tokens are encrypted with AES-256-GCM using a random 12-byte IV and authentication tag, stored with a `v1:` prefix. The OAuth scope is `gmail.readonly`; disconnect calls Google’s revoke endpoint and deletes stored tokens. The cryptographic primitives are appropriate. However, the encryption key is derived from a dedicated key if present, otherwise from other secrets, otherwise a public constant; runtime does not enforce a strong dedicated key, and there is no key-version/rotation scheme.
- **Impact:** The token table is resistant to offline link forgery. Gmail token confidentiality depends on correct key configuration; a misconfigured deployment could use a weak/deterministic key, and key rotation can make tokens undecryptable.
- **Remediation:** Require a dedicated 32-byte `GMAIL_TOKEN_ENCRYPTION_KEY` in production; fail closed if absent. Add key versioning and a rotation procedure. Consider encrypting other sensitive columns/payloads as well (F-01/F-08).
- **Safe verification:** Unit tests for encrypt/decrypt and wrong-key failure; inspect the stored `v1:` format without printing plaintext; perform a key-rotation drill in staging. Confirm Gmail status never returns tokens.

### 21. PII, email payload storage and database file protection

- **Status:** FAIL
- **Severity:** High
- **Location:** `server/alerts/db.ts:162-176`, `:198-215`, `:255-284`, `:287-296`, `:379-393`; `server/alerts/emailService.ts:117-139`; `server/alerts/templates.ts:131`, `:204`, `:250`; `server/alerts/runtime.ts:411-421`
- **Evidence:** SQLite stores subscriber full names and email addresses, provider-event email addresses and payloads, delivery-test recipients/subjects, and the full rendered HTML/text of queued emails in `email_notifications.payload`. Those payloads contain verification, manage and unsubscribe URLs with **raw tokens**. The database is opened with WAL and foreign keys, but no application-level encryption, no explicit file-permission hardening (`chmod`/ACL), no payload purge on terminal status, and no retention/deletion policy or subscriber deletion endpoint. The live database contains PII; no values were printed during the audit. `security_tokens` stores only hashes, but the payload storage bypasses that protection.
- **Impact:** A database file, volume snapshot or backup leak exposes subscriber PII and usable subscription-management links. Depending on link expiry (24 hours for verification; 60 days for manage/unsubscribe), an attacker could verify, change preferences or unsubscribe. This contradicts the broader assurance that raw tokens are never stored and increases privacy/compliance risk.
- **Remediation:** Stop storing rendered email HTML/text with raw links. Render the message at send time from a template plus a freshly issued token, or encrypt the payload at rest and purge it immediately after terminal status. Set restrictive database/volume permissions, encrypt backups, minimize stored PII, add a retention schedule and a subscriber deletion/export process. Consider encrypting sensitive columns and redacting provider-event payloads.
- **Safe verification:** Inspect the schema and a redacted sample to confirm payload contents; after the fix, assert that no payload contains a raw token and that terminal rows have no payload. Check file ACLs on the database/volume. Test retention/deletion in an isolated copy, never the live database.

---

## K. Database, queue and webhook integrity

### 22. Queue, digest and outbox consistency

- **Status:** FAIL
- **Severity:** Medium
- **Location:** `server/alerts/emailService.ts:142-161`, `:204-224`, `:229-255`; `server/alerts/digests.ts:248-276`; `server/alerts/monitor.ts:114-136`
- **Evidence:** The queue marks a row `sending` before calling the provider, then updates it to `accepted` with the provider message ID. If the process crashes after the provider accepts but before the database update, the row remains `sending`; after 15 minutes it is recovered to `queued` and sent again. There is no idempotency key or provider-side duplicate suppression. Separately, the digest row insert and the corresponding email enqueue are separate statements, and the monitor’s event insert and fan-out are separate operations; a crash between them can leave an event marked as digested/created but never emailed.
- **Impact:** At-least-once delivery is not explicitly designed or documented; crashes can produce duplicate emails (including critical alerts) or missed alerts. This affects user trust and deliverability.
- **Remediation:** Implement a transactional outbox: persist the notification and its intended send in one transaction, then have a worker claim it with a lease/idempotency key. Send an idempotency key to Brevo where supported, reconcile accepted message IDs, and make digest/event creation and enqueue atomic. Document the delivery guarantee (at-least-once vs exactly-once) and test crash recovery.
- **Safe verification:** In an isolated database/provider stub, kill the process between provider success and the DB update, then restart and observe whether a duplicate is sent. After the fix, assert idempotent behavior. Never perform fault injection against production.

### 23. Webhook transactionality and replay resistance

- **Status:** FAIL
- **Severity:** Medium
- **Location:** `server/alerts/diagnostics.ts:80-93`, `:370-455`; `server/alerts/db.ts:255-266`
- **Evidence:** The handler computes `event_key` from the event type, message ID, email, timestamp and reason, then executes `INSERT OR IGNORE INTO provider_events`. Only after that does it update `email_notifications` in a separate statement. There is no transaction around the insert and status update. A crash between them records the event but never applies the delivery/bounce status; a provider retry is then treated as a duplicate and skipped. The event key includes mutable fields (`ts`, `reason`), so a party with the webhook secret could produce a new key for the same underlying event. There is no webhook-specific rate limit or IP allowlist; the global JSON body limit is 64 KB.
- **Impact:** Delivery/bounce state can be lost or become inconsistent, and metrics may permanently under/over-count. A leaked webhook secret allows event flooding or key manipulation. Without a transaction, the system cannot reliably reconcile provider events.
- **Remediation:** Wrap event insertion and status update in a single SQLite transaction. Prefer an immutable provider event/message ID for dedupe, with an explicit replay window. Add a webhook rate limit/IP allowlist or gateway policy, cap events per request, and add reconciliation for messages stuck in `accepted`.
- **Safe verification:** In an isolated database, simulate a failure between the insert and update and confirm the fix applies both or neither. Replay the same event and confirm duplicate handling; send an altered event and confirm it is rejected or handled by policy. Test only with test secrets.

---

## L. Email and third-party integrations

### 24. Email provider security and delivery semantics

- **Status:** PASS
- **Severity:** High (control)
- **Location:** `server/alerts/providerBrevo.ts:191-271`; `server/alerts/diagnostics.ts:130-155`, `:204-288`, `:370-455`; `server/alerts/emailService.ts:7-19`; `src/pages/AdminAlertsPage.tsx:1603-1631`
- **Evidence:** Brevo sends with the API key in the `api-key` header, not the URL. The system consistently distinguishes provider acceptance (`201`/`accepted`) from delivery (`delivered`), and only a verified webhook or a unique Gmail match upgrades a test to delivered/inbox. A successful API call is never presented as delivery. Transient failures retry with exponential backoff; permanent/auth failures do not. A daily cap is enforced. Name validation collapses whitespace and email validation rejects whitespace, while subjects are server-generated, reducing email-header-injection risk. The admin UI’s status legend explicitly says “accepted — provider receipt only — NOT proof of delivery.”
- **Impact:** The application does not fabricate delivery evidence; operator decisions can rely on the status model.
- **Remediation:** Keep the semantics. Before launch, configure SPF, DKIM and DMARC, handle bounces/complaints, register the Brevo webhook on public HTTPS, and reconcile provider message IDs. Do not claim delivered without webhook/Gmail evidence.
- **Safe verification:** After public HTTPS and explicit approval, send one approved test email and verify the provider webhook and Gmail match. Until then, use provider logs and the isolated queue tests only.

### 25. Third-party integration scopes and data minimization

- **Status:** PASS
- **Severity:** Medium (control)
- **Location:** `server/alerts/gmail.ts:29`; `server/gemini.ts:156`; `src/services/openMeteo.ts:27`; `server/dataContext.ts`; `server/prompt.ts`
- **Evidence:** Gmail requests only `gmail.readonly` and searches metadata (Subject/From/To/Date) for a unique identifier; it does not download unrelated message bodies. Gemini receives the chat transcript plus a structured air-quality snapshot; the API key is sent in `x-goog-api-key`, not the URL or logs. Open-Meteo requires no key and receives only fixed division coordinates. Brevo receives the recipient and email content necessary to send. No unrelated subscriber data is sent to Gemini/Open-Meteo.
- **Impact:** Third-party data exposure is limited to the minimum needed for each function.
- **Remediation:** Keep the read-only Gmail scope and metadata-only search. Add a privacy notice and data-processing agreements for Brevo/Google, review scopes periodically, and minimize prompt data. Do not add write/send Gmail scopes.
- **Safe verification:** Review the OAuth consent screen and network calls; confirm the Gmail search requests only metadata; inspect the Gemini request body for unnecessary PII. Repeat after any integration change.

---

## M. Logging, monitoring and error handling

### 26. Logging, error handling and monitoring

- **Status:** NEEDS REVIEW
- **Severity:** Medium
- **Location:** `server/app.ts:51-61`, `:226-242`, `:266-278`; `server/index.ts:42-55`; alert module logs; no monitoring configuration
- **Evidence:** API errors return generic messages and codes; malformed JSON and oversized bodies are handled without stack traces. Logs reviewed in source include model/error kinds and provider failure messages; no tokens or full subscriber addresses were observed in the log statements. However, logs are free-form console output, with no structured request IDs, no failed-auth/webhook metrics, no admin-action audit trail, no log retention/redaction policy, no uptime/error alerting and no SIEM integration.
- **Impact:** Security-relevant events (failed admin auth, invalid webhook secrets, repeated rate limits, queue failures) may go unnoticed. Incident response and forensics would be slow. Provider error messages could contain sensitive details in some failure modes.
- **Remediation:** Add structured JSON logs with request IDs, actor/action for admin operations, failed-auth and webhook metrics, and explicit redaction rules. Add uptime, error-rate, queue-depth and delivery-failure alerts. Define retention and incident-response procedures. Do not log tokens, secrets or full email addresses.
- **Safe verification:** Inject authentication/webhook/queue failures in staging and confirm the expected structured events/alerts. Review a sample of logs for PII/secrets. Do not test alerting against production without approval.

---

## N. Dependency and supply chain

### 27. Dependency and supply-chain vulnerabilities

- **Status:** NEEDS REVIEW
- **Severity:** Low (dev-only)
- **Location:** `package.json:35-49`; `package-lock.json`; `npm audit`
- **Evidence:** `npm audit --omit=dev --json` reports **0 production vulnerabilities** across 119 production dependencies. The full `npm audit --json` reports **3 dev-only findings**: `vitest@3.2.7` (critical; path traversal/arbitrary file read), `tinypool@1.1.1` (critical; prototype-pollution gadget leading to RCE), and `@vitest/mocker@3.2.7` (moderate; path traversal and code injection). The installed tree is `vitest@3.2.7` → `@vitest/mocker@3.2.7`, `tinypool@1.1.1`. The suggested fix requires a major upgrade to `vitest@5.1.0` or later. There is no CI audit gate or automated dependency update configured.
- **Impact:** These packages are not shipped in the production bundle, so production runtime exposure is not indicated. However, running untrusted tests/mocks or a compromised dev dependency could execute code on a developer/CI machine.
- **Remediation:** Upgrade `vitest` and its transitive `tinypool`/`@vitest/mocker` to patched versions; run `npm ci` and the full test/build gate; add `npm audit` and a dependency-update bot to CI; restrict CI secrets and use a least-privilege test runner.
- **Safe verification:** After the upgrade, run `npm audit --omit=dev` and full `npm audit`, `npx vitest run`, and `npm run build`. Confirm the advisories are gone and tests still pass.

---

## O. AirGuard-specific checks

### A. Subscription, consent and verification workflow

- **Status:** PASS
- **Severity:** High (control)
- **Location:** `server/alerts/routes.ts:59-111`, `:223-308`; `server/alerts/digests.ts:177-179`; `server/alerts/runtime.ts:173-196`; `src/components/alerts/SubscribeForm.tsx:60-104`
- **Evidence:** The server validates full name, email shape, coverage type, division allowlist, severity levels and explicit consent. It normalizes email to lowercase and stores `consent_accepted_at`. A new or unverified subscriber cannot receive alerts until verification succeeds. The digest engine selects only `is_active=1 AND email_verified=1` subscribers. Verification activates only an active subscriber. Resend responds generically regardless of existence. The frontend mirrors validation but the server is authoritative.
- **Impact:** Only consenting, verified subscribers with a supported division/All-Punjab coverage receive alerts; the client cannot widen coverage.
- **Remediation:** Keep the server-side checks. Address the `409` enumeration and per-email signup throttle in check 17. Consider a double opt-in confirmation page with explicit consent text for privacy compliance.
- **Safe verification:** Run subscription/verification tests against an isolated database. Submit invalid divisions, missing consent and unverified subscriptions; confirm rejection or no delivery. Do not use real subscriber addresses.

### B. Manage, unsubscribe and link-token handling

- **Status:** NEEDS REVIEW
- **Severity:** Medium
- **Location:** `server/alerts/routes.ts:312-460`; `server/alerts/runtime.ts:125-216`; `server/alerts/templates.ts:131`, `:204`, `:250`; `src/services/alertsApi.ts:100-125`
- **Evidence:** Verification is one-time and short-lived, which is good. Manage/unsubscribe tokens are reusable for up to 60 days and are delivered in URLs. `/verify` is a GET that consumes the token, so an email security scanner or link preview can invalidate a verification link before the user clicks. Unsubscribe immediately deactivates the subscriber and cancels queued/sending/retry notifications. Manage cannot reactivate an inactive subscriber. Raw tokens are also present in stored email payloads.
- **Impact:** Link leakage has a long window; automated link scanners can break verification; a leaked manage link gives preference control for up to 60 days.
- **Remediation:** Prefer a GET landing page plus an explicit POST action for verification/unsubscribe. Shorten manage/unsubscribe TTLs, rotate on use, bind to a short-lived session, revoke on unsubscribe, and stop storing raw links in payloads (F-01).
- **Safe verification:** In an isolated database, replay and expire tokens; simulate a link scanner by fetching the verification URL without user action and confirm the post-fix behavior. Do not test with a real subscriber’s link.

### C. Alert monitor and digest fan-out

- **Status:** PASS
- **Severity:** High (control)
- **Location:** `server/alerts/monitor.ts:176-279`; `server/alerts/digests.ts:168-299`; `server/alerts/db.ts:179-232`
- **Evidence:** The monitor iterates only `CITIES` (the ten supported divisions), rejects missing/non-finite readings, rejects stale data older than `ALERT_DATA_STALE_MS`, requires consecutive confirmed readings, applies hysteresis and cooldown, and persists stable event fingerprints. The digest engine filters division events against each subscriber’s stored `selected_division` and severity preferences, never sends events from other divisions, and sends All-Punjab subscribers one combined digest per batch. It skips unverified/inactive subscribers, dedupes by event and digest fingerprint, and only sends recovery emails after a prior alert. No duplicate email for an unchanged event was found in the logic.
- **Impact:** Alert targeting and dedupe logic meet the stated product/security requirements; the backend, not the client, enforces coverage.
- **Remediation:** Keep the logic. Address crash consistency between event/digest creation and enqueue (check 22) so the at-least-once behavior is explicit.
- **Safe verification:** Run monitor/digest tests with isolated event fixtures; simulate a Lahore event for a Multan subscriber and confirm no email; simulate All-Punjab and confirm one combined digest; repeat the same event and confirm no duplicate. Do not use live subscribers.

### D. Delivery status, queue and provider evidence

- **Status:** NEEDS REVIEW
- **Severity:** Medium
- **Location:** `server/alerts/emailService.ts`; `server/alerts/diagnostics.ts`; `server/alerts/runtime.ts:411-421`; live database snapshot
- **Evidence:** The status model correctly separates `accepted` from `delivered`. The live database snapshot (read-only, point-in-time) showed: 1 `queued` welcome, 0 `retry_scheduled`, 0 `sending`, 4 `accepted` (3 welcome, 1 critical alert), 0 `delivered`, 3 delivery tests and 2 provider events. `ALERT_EMAIL_SEND_PAUSED=1` was confirmed. There is no production webhook registration or production Gmail match; the three historical tests (one Gmail Inbox result, two not found) are not production delivery evidence. The queue can duplicate after a crash (F-06), and webhook processing is non-transactional (F-07).
- **Impact:** The system cannot claim production delivery, and crash windows could cause duplicate or missed emails. The queue must remain paused until the integrity fixes and production evidence are complete.
- **Remediation:** Keep `ALERT_EMAIL_SEND_PAUSED=1`. Fix F-06/F-07, register the Brevo webhook only after public HTTPS, perform one explicitly approved end-to-end test, and reconcile delivered/bounced events. Do not release the queue as part of the audit.
- **Safe verification:** Use an isolated queue/provider stub for crash and duplicate tests. After deployment and approval, send one test email, confirm provider acceptance plus webhook/Gmail evidence, and only then discuss queue release. No subscriber queue release without explicit approval.

### E. Admin dashboard, test-email and Gmail verification controls

- **Status:** NEEDS REVIEW
- **Severity:** Medium
- **Location:** `src/pages/AdminAlertsPage.tsx`; `server/alerts/routes.ts:464-617`; `server/alerts/diagnostics.ts:204-288`; `server/alerts/providerBrevo.ts:160-173`; `server/alerts/gmail.ts:187-209`, `:298-346`
- **Evidence:** Admin routes are bearer-protected, responses are `no-store`, and the UI masks subscriber emails by default with a session-only reveal. Test-email requires the literal confirmation string `SEND_ONE_APPROVED_TEST`, but the API also accepts an arbitrary `recipient`; with the shared admin token, an operator or token thief can send a message from the verified sender to any address. The health response exposes the Brevo account email. Gmail OAuth state is HMAC-signed and expires after 15 minutes, but it is not one-time or bound to an admin session. Gmail tokens are AES-256-GCM encrypted and the scope is read-only; disconnect revokes the grant.
- **Impact:** A compromised admin token can send provider-branded email to arbitrary recipients and connect/disconnect Gmail. Unnecessary account-email disclosure and non-one-time OAuth state increase the blast radius. The risk is admin-token-dependent, not unauthenticated.
- **Remediation:** Use a short-lived/scoped admin session, restrict test-email recipients to an explicit allowlist (or require a per-recipient one-time approval), remove/mask the account email in health, bind OAuth state to the admin session and make it one-time, and add admin-action audit logs. Keep the read-only Gmail scope and token encryption.
- **Safe verification:** Run admin tests with a test token and test recipient allowlist. Replay an OAuth state value and confirm rejection after the fix. Inspect the health payload and confirm no account email. Never print or reuse the production admin token.

---

## P. Findings register by severity

| ID | Finding | Severity | Status | Check(s) |
| --- | --- | --- | --- | --- |
| F-01 | Raw verification/manage/unsubscribe tokens stored in rendered email payloads | High | FAIL | 21 |
| F-02 | HTTPS/HSTS not enforced by the app; production TLS unverified | High | NEEDS REVIEW | 13, 18 |
| F-03 | Missing CSP, frame protection, HSTS and Permissions-Policy | Medium | FAIL | 12 |
| F-04 | Long-lived admin token in `localStorage`; no expiry/rotation | Medium | FAIL | 5 |
| F-05 | Admin test-email allows arbitrary recipients with the shared token | Medium | NEEDS REVIEW | 4, E |
| F-06 | Queue can duplicate after a crash between provider acceptance and DB update | Medium | FAIL | 22 |
| F-07 | Webhook event insert and status update are not transactional | Medium | FAIL | 23 |
| F-08 | PII/payloads unencrypted; DB permissions, retention and deletion not hardened | Medium | FAIL | 21 |
| F-09 | No per-email signup throttle; `409` reveals verified subscription existence | Medium | NEEDS REVIEW | 17 |
| F-10 | Long-lived reusable manage/unsubscribe URLs; GET verification consumption | Medium | NEEDS REVIEW | 7, B |
| F-11 | Runtime secret length/entropy not enforced; Gmail key deterministic fallback | Medium | NEEDS REVIEW | 18, 20 |
| F-12 | Process-local/incomplete rate limiting; blanket `trust proxy` | Medium | NEEDS REVIEW | 16 |
| F-13 | No backup/restore test, external monitoring or audit trail | Medium | NEEDS REVIEW | 26, R |
| F-14 | Dev-only dependency advisories (vitest/tinypool critical, @vitest/mocker moderate) | Low | NEEDS REVIEW | 27 |

### Notes on severity

- **F-01/F-08** are related: F-01 is the specific raw-token exposure in payloads; F-08 covers the broader PII/database-at-rest gap.
- **F-06/F-07** are integrity/reliability findings, not confidentiality findings, but they directly affect whether an “alert” was actually sent once or at all.
- **F-14** is dev-only; the production dependency audit is clean. It is not classified as a production Critical finding.

---

## Q. Recommended remediation plan

The items below are recommendations only. **No fix was implemented during this audit.** Any code, database or configuration change requires explicit approval.

### P0 — before any production email release or public admin exposure

1. **Remove raw tokens from stored email payloads.** Render at send time or encrypt payloads; purge payloads on terminal status; reduce token TTLs. (F-01)
2. **Enforce transport security.** HTTPS redirect at the edge/app, HSTS after validation, no direct public Node port, and a correct `trust proxy` hop count. (F-02, F-12)
3. **Add browser hardening headers.** CSP, `frame-ancestors 'none'`, `X-Frame-Options`, HSTS, `Permissions-Policy`, appropriate cross-origin policies; test in report-only first. (F-03)
4. **Replace the long-lived admin token in `localStorage`.** Use a short-lived `HttpOnly`/`Secure`/`SameSite` session or memory-only credential with re-auth; add rotation and logout. (F-04)
5. **Restrict test-email.** Allowlist recipients or require a per-recipient one-time approval; remove the Brevo account email from health; add admin audit logs. (F-05)
6. **Make queue/digest/webhook processing transactional.** Use an outbox, idempotency keys and lease/claim semantics; wrap webhook insert+update in a transaction. (F-06, F-07)
7. **Harden the database.** Restrict file/volume permissions, encrypt backups, minimize/retain PII, add deletion/export, and remove rendered payloads. (F-08)
8. **Fix enumeration and email bombing.** Generic `202` for existing verified addresses, per-email + per-IP + global throttles, CAPTCHA/proof-of-work. (F-09)
9. **Enforce secrets at startup.** Minimum 32-character/entropy checks, dedicated Gmail encryption key, fail-closed behavior, key versioning. (F-11)
10. **Add backup/restore, monitoring and an audit trail.** Test a restore, alert on queue depth/failed auth/webhook errors, and retain redacted logs. (F-13)

### P1 — before general public launch

- Shorten and rotate manage/unsubscribe links; use POST confirmation for verification/unsubscribe. (F-10)
- Add verify/manage/unsubscribe rate limits and shared/edge rate limiting; monitor 429s. (F-12)
- Upgrade `vitest`/`tinypool`/`@vitest/mocker` and add CI audit/update automation. (F-14)
- Configure SPF, DKIM and DMARC; add bounce/complaint handling and provider reconciliation. (F-05, F-06)
- Add privacy notice, data-processing agreements and a retention policy for Brevo/Google/Gemini. (F-08)

### P2 — external assurance

- Independent penetration test of the public HTTPS deployment, including admin auth, webhook replay and rate-limit bypass.
- External TLS/header scan (for example, `testssl.sh`, Mozilla Observatory, CSP evaluator).
- Brevo webhook registration and delivery/bounce evidence on the final public HTTPS origin.
- Gmail OAuth connection to the dedicated test mailbox with the exact production redirect URI and a unique test identifier.
- Backup restore drill and incident-response tabletop.
- Re-audit after fixes; do not rely on this report as a permanent assurance.

---

## R. Deployment readiness and residual risk

### Current deployment position

The previously prepared Railway plan remains a **plan**, not an approval. The intended deployment is one Node.js service, exactly one replica, a persistent `/data` volume, `ALERTS_DB_FILE=/data/airguard-alerts.db`, Node.js 24.x, Railway-managed HTTPS, scheduled backups, and a final HTTPS origin. Those controls address some risks (single writer, persistent SQLite, managed TLS) but do not replace the application fixes above.

### Current queue and subscriber snapshot (read-only, point-in-time)

At the audit snapshot:

- 7 subscribers total: 0 verified active, 2 active unverified (Gmail subscribers G-1/G-2), 5 inactive placeholders.
- Email queue: 1 `queued` welcome, 0 `retry_scheduled`, 0 `sending`, 4 `accepted`, 0 `delivered`.
- 3 delivery tests; 2 provider events.
- 18 alert events total, 8 active.
- `ALERT_EMAIL_SEND_PAUSED=1` confirmed.

The live database changed during the audit because a local development stack was running; these figures are not a frozen production state. No subscriber was deleted, no email was sent, and no queue item was released.

### Deployment blockers (after local remediation)

All code-level findings F-01–F-14 are fixed and re-tested locally. The remaining
blockers are external or operational:

- No public HTTPS origin yet, so the app-level redirect/HSTS and CSP cannot be
  confirmed by an external TLS/header scan.
- Brevo webhook is not registered on the final HTTPS origin; replay, dedupe and
  transactional behavior are proven only with local test events.
- Gmail OAuth is not connected to the production redirect URI; only the
  mocked-endpoint tests have run.
- External monitoring/alerting and a staging restore drill are documented but
  not active.
- Subscriber ownership verification for G-1/G-2 remains outstanding.
- Queue release remains unauthorized while `ALERT_EMAIL_SEND_PAUSED=1`.
- No independent penetration test has been performed.

### Residual risk after the recommended fixes

Even after remediation, residual risk remains: third-party providers can be compromised or misconfigured; email is not a confidential channel; a determined attacker with admin credentials can abuse legitimate functionality; AI output can be misleading; and no system is 100% secure. A production decision should include monitoring, incident response, privacy review and external assurance.

---

## S. Audit verdict, evidence limits and sign-off conditions

### Verdict

> **REMEDIATION COMPLETE — DEPLOYMENT AND EMAIL ACTIVATION PENDING EXTERNAL VERIFICATION**

All High/Medium findings (F-01 through F-13) and the low dev-only F-14 have
code fixes with automated evidence. This does **not** authorize deployment,
queue release, email sending or public admin exposure. The remaining gates are
external (below).

### What would change the verdict

The verdict can move to **SECURITY REVIEWED — DEPLOYMENT PENDING** only after:

1. ~~All High/Medium findings (F-01 through F-13) are remediated and re-tested.~~ (done locally)
2. The public HTTPS deployment exists and passes an external TLS/header scan.
3. The Brevo webhook is registered on the final HTTPS origin and replay/dedupe/transactionality are verified with test events.
4. Gmail OAuth is connected to the dedicated test mailbox with the exact redirect URI, read-only scope, and a unique test identifier.
5. A staging restore drill is completed; monitoring/alerting and the admin audit trail are active. (audit trail is implemented and tested locally)
6. The queue remains paused until one explicitly approved end-to-end test has provider/Gmail evidence and the operator authorizes release.
7. An independent penetration test or external security review is completed.

The verdict can move to **SECURITY CONTROLS VERIFIED — SUBJECT TO EXTERNAL REVIEW** only after the external review is complete and its findings are addressed. **No report should ever claim 100% security.**

### Evidence limits

- The original audit was read-only and non-destructive; remediation evidence is from local automated tests, not production.
- No production database, production secrets, real subscriber mailbox or live provider account was accessed.
- The live database drifted during the audit because a local dev stack was running; counts are point-in-time.
- A read-only backup integrity check was performed, but no full staging restore, load test, TLS scan, deliverability test or real Gmail OAuth connection has been performed.
- Source inspection can miss runtime/configuration issues; external review is still required.

### Sign-off

**Audit completed:** 8 November 2026  
**Remediation completed (local):** 9 November 2026  
**Fixes applied:** F-01 through F-14 (see remediation evidence table)  
**Application files changed:** Yes — alert backend, security middleware, admin UI/API, tests, deployment docs and dependency manifest  
**Queue release:** Not performed  
**Emails sent:** None (`ALERT_EMAIL_SEND_PAUSED=1` preserved)  
**Production access:** None  
**Deployment/commit:** Not performed  
**Next action:** Await explicit approval before production deployment or email activation.
