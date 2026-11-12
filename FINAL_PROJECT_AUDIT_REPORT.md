# AirGuard Punjab — Final Project Audit Report

**Date:** 11 November 2026  
**Scope:** Final quality audit, email-system verification, safe code cleanup,
regression testing, documentation and client handover.  
**Constraints honoured:** no new features, no UI redesign, no deployment, no Git
push, no real email sends, no change to `ALERT_EMAIL_SEND_PAUSED`, verified Excel
dataset untouched.

---

## 1. Project structure overview

```
Air quallity project/
├── src/                     React 19 + Vite frontend
│   ├── pages/               Dashboard, Forecast, Cities, CityDetail, Alerts,
│   │                        AdminAlerts, VerifyEmail, Manage, Unsubscribe,
│   │                        Methodology, NotFound
│   ├── components/          layout, charts, map, UI, assistant, alert forms
│   ├── services/            Open-Meteo client, air-quality service, assistant,
│   │                        alerts API client
│   ├── data/                ten divisions, dataset types, local alert rules
│   ├── lib/                 US EPA AQI math, formatting, utilities
│   └── state/               theme, selected division, refresh cycle
├── server/                  Express 5 backend (TypeScript, tsx)
│   ├── app.ts, index.ts     routes, security headers, startup, SPA serving
│   ├── assistant.ts         Gemini orchestration
│   ├── dataContext.ts       live CAMS snapshot → compact context + cache
│   ├── gemini.ts            Gemini REST client with typed errors
│   ├── prompt.ts            persona + honesty rules
│   ├── validation.ts        chat request validation
│   ├── rateLimit.ts         in-process per-IP limiter
│   ├── transportSecurity.ts HTTPS/HSTS/proxy-hop trust
│   ├── securityHeaders.ts   CSP and hardening headers
│   └── alerts/              subscription API, SQLite queue, monitor, digests,
│                            Brevo adapter, templates, tokens, payload crypto,
│                            admin sessions, Gmail OAuth, diagnostics
├── scripts/                 DB export, backup verify, deployment preflight,
│                            Brevo webhook registration
├── docs/                    architecture, API, database, email, testing,
│                            alerts design, deployment and security reports
├── public/                  static assets, redirects, robots.txt
├── research_dataset/        verified Excel dataset, reports, proposal,
│                            generation scripts and config
├── data/                    runtime SQLite DB + backups (git-ignored)
├── dist/                    production build output (generated)
├── package.json             scripts, dependencies, Node 24 engine
├── .env.example             documented placeholders (no real values)
├── .gitignore               ignores env, DB, logs, caches, build output
├── README.md                setup, product and data-honesty guide
└── FINAL_PROJECT_AUDIT_REPORT.md   (this report)
```

**Git state:** branch `master`, baseline commit `1b70465`. A local safety branch
`backup/pre-cleanup` was created before edits. No commits or pushes were made.
The untracked `docs/` additions and `research_dataset/` were preserved.

---

## 2. Code cleanup changes

All changes are behaviour-preserving and were re-tested afterwards.

| File | Change | Reason |
| --- | --- | --- |
| `server/alerts/routes.ts` | Removed unused `readLimiter` and its `void` statement | Dead code; no route used it |
| `server/alerts/providerBrevo.ts` | Removed an empty `try/finally` around request-body construction | No-op control flow |
| `server/alerts/providerBrevo.ts` | Removed redundant parentheses in `401 || 403` check | Consistency/readability |
| `server/alerts/providerBrevo.ts` | Corrected the `log` option comment (it described rate limiting) | Stale comment |
| `server/alerts/gmail.ts` | Removed the unused `signal` parameter from `accessToken()` and its `void signal` | Dead parameter; refresh call never used it |
| `server/alerts/config.ts` | Corrected the Gmail encryption-key comment ("no fallback") | Comment contradicted the implemented fail-closed behaviour |
| `server/alerts/templates.ts` | Replaced a non-interpolating template literal with a string; removed trailing blank lines in the unsubscribe text | Consistency |

**Not changed:** UI, routes, data contracts, thresholds, scheduler behaviour,
database schema, verified Excel dataset, deployment configuration.

**Temporary artifacts:** the audit-only email harness (`_audit-email-e2e.ts`) and
temporary startup database were deleted after use. No debug logs or backups were
left in the source tree.

No new dependencies were added. No global replacements were performed.

---

## 3. Email system test results

The complete workflow was reviewed and exercised offline with an in-memory
SQLite database and a fake provider. **No request reached Brevo and no email was
sent to any real address.**

### 3.1 Configuration status — PASS (development-safe)

| Item | Result |
| --- | --- |
| `EMAIL_PROVIDER` | `brevo` |
| `EMAIL_API_KEY` | Set (value never printed) |
| `EMAIL_FROM_ADDRESS` | Set, `gmail.com` domain |
| `EMAIL_FROM_NAME` | `AirGuard Punjab` |
| `ALERT_EMAIL_SEND_PAUSED` | `1` — unchanged and enforced |
| `APP_BASE_URL` | `http://localhost:5173` (development) |
| Verification/unsubscribe secrets | Set |
| `ADMIN_TOKEN` | Set |
| `BREVO_WEBHOOK_SECRET` | Set |
| `ALERT_PAYLOAD_ENCRYPTION_KEY` | **Empty** — development fallback derives a key; production startup would fail closed |
| `GMAIL_CLIENT_ID` / `SECRET` | Set |
| `GMAIL_TOKEN_ENCRYPTION_KEY` | **Empty** — Gmail token storage correctly refuses to run |
| Gmail account | Not connected |

### 3.2 Provider authentication — NOT LIVE-VERIFIED

No external call was made, by design. The Brevo adapter's 401/403 handling is
covered by unit tests, and `GET /api/alerts/admin/health` can perform a live
read-only account/sender probe. **Live authentication remains an explicit
operational gate**, not a claimed result.

### 3.3 API submission — VERIFIED AGAINST A MOCK ONLY

The adapter correctly builds the Brevo request (sender, recipient, subject, HTML
and text parts, correlation header), treats HTTP 201 as acceptance, and maps
400/401/403/429/5xx/network/timeout to typed retry-aware errors. A real Brevo
submission was **not** performed.

### 3.4 Queue processing — PASS

- Persistent encrypted queue; payloads survive restarts.
- `queued → sending → accepted` transition verified.
- Transient failure → `retry_scheduled` with exponential backoff; next pass
  succeeds.
- `ALERT_EMAIL_SEND_PAUSED=1` leaves jobs `queued` and untouched.
- Stale `sending` rows are recovered after 15 minutes and flagged
  `duplicate_risk` (covered by `queueRecovery.test.ts`).
- Daily cap and `maxAttempts` are enforced.

### 3.5 Actual delivery confirmation — NOT TESTED

No inbox delivery was attempted or claimed. Provider acceptance (`201` /
`accepted`) is explicitly **not** delivery. Delivery requires a verified Brevo
webhook or a real Gmail match; both are implemented but require production
configuration and explicit approval.

### 3.6 End-to-end subscription → alert workflow — PASS (mocked)

27/27 checks passed:

| Check | Result |
| --- | --- |
| Backend starts; `/api/health` reports DB ready | PASS |
| Division and All-Punjab subscribe return generic `202` | PASS |
| Subscriptions persisted unverified | PASS |
| Welcome payload encrypted at rest; correct coverage label | PASS |
| Verification link extracted from the rendered email | PASS |
| `POST /verify` activates both subscribers; token is single-use | PASS |
| Monitor detects both affected divisions | PASS |
| One division email + one combined All-Punjab digest | PASS |
| Combined digest lists both divisions | PASS |
| Re-running the same batch produces no duplicates | PASS |
| Queue records acceptance, not delivery | PASS |
| Webhook upgrades `accepted → delivered`; duplicate event ignored | PASS |
| Transient failure retries and later succeeds | PASS |
| Pause flag blocks queue processing | PASS |

---

## 4. Build and test results

| Check | Before cleanup | After cleanup |
| --- | --- | --- |
| `npm test` | 23 files / **166 tests passed** | 23 files / **166 tests passed** |
| `npm run build` (`tsc --noEmit` + Vite) | Passed | Passed |
| Backend startup + `/api/health` | — | `ok`, `alertsDatabase=ready` |
| `/api/assistant/health` | — | `configured: true`, model `gemini-3.5-flash` |
| Static SPA serving from `dist/` | — | Confirmed |
| Mocked email E2E | — | 27/27 checks passed |
| `npm audit --omit=dev` | — | 0 vulnerabilities |
| Dependency tree (`npm ls --depth=0`) | — | No missing/extraneous packages |

No failing test was hidden, skipped or weakened.

**Coverage areas:** AQI math, Open-Meteo parsing, assistant validation/errors,
security headers, HTTPS/proxy trust, subscription validation, anti-enumeration,
admin auth/CSRF/audit, monitor thresholds/confirmation/recovery, division and
All-Punjab fan-out, duplicate suppression, queue retry/recovery, Brevo error
mapping, webhook de-duplication, template rendering, privacy retention.

**Not run live (by design):** Open-Meteo/CAMS fetch, Gemini request, Brevo
send/probe, Gmail OAuth, deployment, webhook registration. These require network
side effects or explicit approval.

---

## 5. Security findings

| Finding | Status |
| --- | --- |
| Real `.env` committed or included in delivery | **No** — `.env` is git-ignored and excluded from the handover folder |
| Secret prefixes (`xkeysib-`, `AIza…`, `GOCSPX-`, `sk-…`) in source/docs | **None found** (only placeholder text in `docs/ALERTS.md`) |
| Secrets in `research_dataset/` | **None found** |
| Hard-coded credentials in `server/`/`src/` | Only test fixtures (`test-admin-token`, `wrong-secret-value`) |
| Production fail-closed checks | Present: weak/missing secrets, non-HTTPS `APP_BASE_URL`, invalid test recipient |
| Payload encryption at rest | AES-256-GCM; production requires `ALERT_PAYLOAD_ENCRYPTION_KEY` |
| Token storage | HMAC-SHA-256 hashes only; raw tokens never persisted |
| Admin auth | HttpOnly `SameSite=Strict` session + CSRF, or bearer token |
| Webhook auth | Shared secret in a header; query-string secrets rejected |
| Gmail tokens | AES-256-GCM, dedicated key required, no fallback |
| Rate limiting | In-process per-IP limits on subscribe/verify/manage/admin/chat |
| Dependency vulnerabilities | `npm audit --omit=dev`: 0 |

**Residual security notes**

- In-process limiters and admin sessions assume a single API replica. Multi-replica
  deployments need a shared limiter/store.
- Development `.env` would fail production startup by design (empty payload key,
  HTTP base URL). This is expected and should not be "fixed" by weakening checks.
- Gmail verification is unavailable until `GMAIL_TOKEN_ENCRYPTION_KEY` is set and
  an account is connected.

---

## 6. Remaining bugs and limitations

1. **Live provider/delivery not verified.** Brevo authentication, real API
   submission and inbox delivery require explicit approval and production
   configuration.
2. **Gmail verification not connected.** Client id/secret exist, but the token
   encryption key is empty and no account is linked.
3. **Production deployment not performed.** Railway/SQLite/OAuth/webhook steps
   remain launch gates in `docs/PRODUCTION-DEPLOYMENT.md`.
4. **No browser E2E framework.** Dashboard/division filtering is covered by unit
   tests, type-checking and the production build, not an automated browser suite.
5. **No ESLint/Prettier configuration.** `tsc --noEmit` is the static gate.
6. **Single-process assumptions** for rate limits, admin sessions and the
   scheduler.
7. **CAMS is gridded model output**, not ground-station measurement; the UI and
   emails label this explicitly.
8. **`dist/` is not included in the handover** because it is generated; run
   `npm run build`.
9. **`research_dataset/` is not Git-tracked**; it is delivered as files in the
   handover folder.

No known functional regression was introduced by cleanup.

---

## 7. Exact instructions to run the project

**Prerequisites:** Node.js 24.x (`>=24 <25`), npm 11.x.

```bash
# 1. Install dependencies
npm install

# 2. Create the environment file
cp .env.example .env          # PowerShell: Copy-Item .env.example .env

# 3. Edit .env:
#    GEMINI_API_KEY=<your key>            (assistant)
#    EMAIL_* / ADMIN_TOKEN / secrets      (optional email alerts)
#    Keep ALERT_EMAIL_SEND_PAUSED=1 until delivery is approved.

# 4. Development (Vite 5173 + API 8787)
npm run dev

# 5. Production-style local run
npm run build
npm start                     # serves dist/ + API on PORT/API_PORT (default 8787)

# 6. Verification
npm test                      # 23 files / 166 tests
npm run build                 # type-check + production build
```

**Useful commands**

```bash
npm run dev:web               # frontend only
npm run dev:api               # backend only
npm run db:export             # export a consistent SQLite snapshot
npm run backup:verify -- <file>
npm run deploy:preflight      # deployment configuration checks
npm run webhook:register -- --dry-run
```

**Health checks**

- `GET http://localhost:8787/api/health`
- `GET http://localhost:8787/api/assistant/health`

**Email safety:** do not set `ALERT_EMAIL_SEND_PAUSED=0` or register the Brevo
webhook until the client approves live delivery. See
`docs/EMAIL-CONFIGURATION.md`.

---

## 8. Final delivery folder location

```
<handover-folder>
```

Contents: **189 files, ~50.9 MB**.

**Included**

- Complete frontend and backend source (`src/`, `server/`)
- Tests (`*.test.ts`, `*.test.tsx`)
- Scripts (`scripts/`)
- Documentation (`README.md`, `docs/`, `CHANGES.md`)
- `.env.example` with placeholders only
- Build/config files (`package.json`, `package-lock.json`, `tsconfig.json`,
  `vite.config.ts`, `index.html`, `vercel.json`, `.nvmrc`, `.gitignore`)
- `public/`
- `research_dataset/` including the verified
  `output/AirGuard_Punjab_Combined_Dataset.xlsx`, reports and the final proposal
  PDF/DOCX
- This report (`FINAL_PROJECT_AUDIT_REPORT.md`)

**Excluded**

- `node_modules/`, `dist/`, `.git/`
- `.env` and all real secrets
- `data/` (runtime database and internal backups)
- `research_dataset/cache/` and `__pycache__/`
- Logs, temporary files and the audit harness

**Integrity notes**

- The verified Excel dataset was not modified.
- No Git push or publication occurred.
- No real email was sent; `ALERT_EMAIL_SEND_PAUSED` remains `1`.
- The local safety branch `backup/pre-cleanup` exists only in the source
  repository and is not part of the delivery folder.

---

**Verdict:** The project is clean, documented and reproducible, with 166/166
tests and a clean production build. Email queueing, fan-out, deduplication,
retries, pause behaviour and webhook state transitions are verified offline.
Live provider authentication and inbox delivery remain explicit, approval-gated
operational steps and are not claimed as complete.
