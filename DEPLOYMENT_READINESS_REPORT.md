# AirGuard Punjab — Deployment Readiness Report

**Prepared:** 12 November 2026  
**Scope:** repository inspection, database identification, Render configuration, security review, and launch blockers.  
**Status:** **NOT READY TO DEPLOY.** The application builds and its test suite passes, but no Git remote, no hosting target, no production environment, and no authenticated email sender exist yet. Production email sending remains paused (`ALERT_EMAIL_SEND_PAUSED=1`).

> This report does not deploy anything, create a repository, migrate data, or change email flags. No secret values appear in this document.

---

## 0. Executive summary

| Area | Result |
|---|---|
| Application type | Single full-stack Node app: Express 5 API + Vite/React SPA served from `dist/` |
| Database | **SQLite**, file-based, via Node's built-in `node:sqlite` (`DatabaseSync`) |
| ORM / query builder | **None** — raw SQL with a hand-written schema and startup migrations |
| Build | `npm run build` — **passes** (TypeScript + Vite, 2,333 modules) |
| Tests | `npm test` — **passes** (24 files, 181 tests) |
| Deployment preflight | **FAILS with 10 configuration errors** (expected; production env not created) |
| Recommended host | **One Render Web Service** (paid compute) + **1 GB persistent disk** at `/var/data` |
| Separate frontend? | **No.** A Render Static Site would break `/api`, admin sessions, SQLite and the scheduler |
| Git remote | **None configured** (branch `master`, HEAD `1b70465`) |
| Verified-active subscribers | **0** |
| Pending email queue | **0** |
| Production email sending | **Paused by design** |

The correct deployment shape is **one process, one instance, one disk**. The app is deliberately single-writer: the in-process scheduler runs every 15 minutes, SQLite uses WAL, and admin sessions live in process memory.

---

## 1. Exact database technology

### Engine

- **SQLite 3**, embedded, file-based.
- Accessed through **Node.js built-in `node:sqlite`** (`DatabaseSync`), not `better-sqlite3` and not an external server.
- **No ORM, no query builder, no migration framework.** Raw SQL in `server/alerts/db.ts`.
- Requires **Node.js 24.x** (`package.json` engines `>=24 <25`, `.nvmrc` = `24`). `node:sqlite` is still flagged experimental and emits a warning at startup; this is expected.

### Packages

| Package | Role |
|---|---|
| `node:sqlite` (built-in) | SQLite driver |
| `node:crypto` (built-in) | AES-256-GCM payload/token encryption, HMAC token hashing, random IDs |
| `dotenv` | Loads `.env` locally; Render injects env vars directly |
| `express` 5 | HTTP server and API |

There is **no database connection string**, no host/port/user/password, and no database network service.

### Where the schema, migrations, and connection live

| Concern | Location |
|---|---|
| Connection open / pragmas | `server/alerts/db.ts` → `openAlertsDatabase()` |
| Schema DDL | `server/alerts/db.ts` → `SCHEMA` constant |
| Startup migrations | `server/alerts/db.ts` → migration block + `ensureColumn()` |
| Configuration | `server/alerts/config.ts` → `readAlertsConfig()` (`dbFile`) |
| Runtime wiring | `server/alerts/runtime.ts` → `createAlertsRuntime()` |
| Path default | `data/airguard-alerts.db` |
| Production path | `ALERTS_DB_FILE` (must be absolute; recommended `/var/data/airguard-alerts.db`) |

### Pragmas and durability settings

- `journal_mode = WAL`
- `foreign_keys = ON`
- `busy_timeout = 5000`
- `secure_delete = ON`
- Synchronous mode is SQLite's default (`FULL` for WAL unless changed); no async replication exists.

### Tables and what they store

| Table | Purpose |
|---|---|
| `subscribers` | Subscription profiles: name, email, verification state, coverage (division/all), preferences, consent, active flag |
| `email_notifications` | **Email queue and delivery ledger**: rendered payload (encrypted), status, attempts, provider message id, retry time |
| `delivery_tests` | Admin-triggered test-email results |
| `alert_events` | **Alert history**: threshold/escalation/recovery events, AQI, severity, division, status |
| `digests` | Per-subscriber digest records with unique fingerprint |
| `monitor_runs` | Scheduler/monitor execution history and failures |
| `provider_events` | Brevo webhook events (accepted/delivered/bounced/etc.) |
| `gmail_credentials` | Encrypted Gmail OAuth tokens (single row, read-only verification feature) |
| `security_tokens` | HMAC hashes of verification/unsubscribe/manage tokens |
| `audit_log` | Admin actions and security-relevant events |

### Current local database snapshot (read-only inspection)

File: `data/airguard-alerts.db` (~295 KB)

| Table | Rows |
|---|---:|
| `subscribers` | 8 |
| — active | 3 |
| — verified active | **0** |
| — unverified active | 3 |
| `alert_events` | 23 |
| `email_notifications` | 20 |
| — accepted | 4 |
| — canceled | 16 |
| — queued / retry / sending | **0** |
| `digests` | 0 |
| `security_tokens` | 14 |
| `monitor_runs` | 132 |
| `provider_events` | 2 |
| `delivery_tests` | 3 |
| `gmail_credentials` | 1 |
| `audit_log` | 2 |

The queue is clean: no pending rows remain after the earlier quarantine of two stale `welcome` messages.

### Local file vs remote connection

**Local file.** Production therefore needs a **persistent block disk**, not a managed database service. A Render Postgres/Key Value instance would require a code rewrite and is not compatible with this implementation.

### Is a data migration required?

**No, not for a functional launch.**

- On startup, `openAlertsDatabase()` creates the directory, opens/creates the file, applies the schema, and runs idempotent migrations.
- An empty production database is valid and will contain the correct schema immediately.
- Because there are **0 verified-active subscribers**, starting empty loses no confirmed audience.
- Preserving the 3 unverified subscribers and 23 alert events is **optional**. The existing export tool creates a validated logical snapshot:

```powershell
npm run db:export -- --output=data/backups/airguard-deployment-seed.db --deployment-seed
```

The `--deployment-seed` flag strips notification history, digests, security tokens, Gmail credentials, delivery tests, provider events, and placeholder-domain subscribers. It keeps subscriber consent/profile rows and alert-event history. The live database is untouched.

**Recommendation:** launch with an empty production database. Add the seed only if preserving the existing unverified profiles and history is a stated requirement. Never commit a `.db` file.

---

## 2. Project folder structure

```
airguard-punjab/
├── index.html                  # Vite HTML entry
├── package.json                # scripts, deps, Node 24 engines
├── package-lock.json
├── tsconfig.json               # strict TS, includes src + server
├── vite.config.ts              # Vite build, /api dev proxy, manual chunks
├── vercel.json                 # STATIC-ONLY config — do not use for production
├── .nvmrc                      # 24
├── .env.example                # documented variable names (no secrets)
├── .gitignore                  # excludes .env, data, *.db, dist, keys
├── public/
│   ├── _redirects              # static-host SPA fallback (not used by Express)
│   └── robots.txt
├── src/                        # React 19 frontend
│   ├── main.tsx
│   ├── App.tsx
│   ├── index.css
│   ├── components/             # layout, charts, alerts, assistant, UI
│   ├── pages/                  # Dashboard, Cities, CityDetail, Forecast,
│   │                           # Alerts, AdminAlerts, Manage, Unsubscribe,
│   │                           # VerifyEmail, Methodology, NotFound
│   ├── services/               # openMeteo, assistant, alertsApi, preferences
│   ├── hooks/                  # useServiceData
│   ├── lib/                    # AQI math, formatting, utils
│   ├── state/                  # UI context
│   └── types/
├── server/                     # Express 5 backend
│   ├── index.ts                # entry point: config, runtime, listen, shutdown
│   ├── app.ts                  # Express app, health, API mount, SPA fallback
│   ├── config.ts               # Gemini/assistant config
│   ├── assistant.ts            # prompt + Gemini call
│   ├── gemini.ts               # provider client + probe
│   ├── dataContext.ts          # live CAMS context for the assistant
│   ├── datasetCache.ts         # shared Open-Meteo snapshot cache
│   ├── rateLimit.ts            # per-IP limiter
│   ├── validation.ts           # chat request validation
│   ├── securityHeaders.ts      # CSP and hardening headers
│   ├── transportSecurity.ts    # trust proxy, HTTPS redirect, HSTS
│   ├── alerts/
│   │   ├── db.ts               # SQLite schema, migrations, pragmas
│   │   ├── config.ts           # alert env parsing + production assertions
│   │   ├── runtime.ts          # DB + provider + monitor + scheduler wiring
│   │   ├── routes.ts           # public, admin, webhook, Gmail OAuth routes
│   │   ├── monitor.ts          # threshold/escalation/recovery detection
│   │   ├── digests.ts          # per-subscriber fan-out
│   │   ├── emailService.ts     # queue, retries, daily limit, delivery ledger
│   │   ├── providerBrevo.ts    # Brevo transactional API client
│   │   ├── templates.ts        # HTML/text email templates
│   │   ├── gmail.ts            # read-only inbox verification
│   │   ├── tokens.ts           # HMAC token issue/verify
│   │   ├── payloadCrypto.ts    # AES-256-GCM payload encryption
│   │   ├── adminSession.ts     # in-memory admin sessions + CSRF
│   │   ├── diagnostics.ts      # admin diagnostics
│   │   ├── redact.ts           # log redaction
│   │   ├── env.ts
│   │   └── *.test.ts
│   └── testing/fixture.ts
├── scripts/
│   ├── production-preflight.mjs    # deployment gate
│   ├── export-alerts-db.mjs        # VACUUM INTO snapshot / deployment seed
│   ├── verify-backup.mjs           # integrity verification
│   └── register-brevo-webhook.mjs  # webhook registration
├── docs/                       # architecture, API, DB, email, security, runbooks
├── data/                       # GITIGNORED: live SQLite DB + backups
├── dist/                       # GITIGNORED: Vite build output
├── research_dataset/           # separate Python research corpus (~114 MB)
├── node_modules/               # GITIGNORED
└── *.md                        # audit reports and handover docs
```

### Frontend / backend split

- **Frontend:** `src/` (React 19, Vite 7, TypeScript, React Router 7, Recharts, Leaflet).
- **Backend:** `server/` (Express 5, TypeScript executed by `tsx`).
- There is **one `package.json`** at the repository root. No workspaces, no separate backend package.

### Available scripts

| Script | Command | Use |
|---|---|---|
| `dev` | `concurrently` web + api | Local development |
| `dev:web` | `vite` | Frontend dev server (5173) |
| `dev:api` | `tsx watch server/index.ts` | API dev server (8787) |
| `server` / `start` | `tsx server/index.ts` | Production process |
| `build` | `tsc --noEmit && vite build` | Type-check + bundle |
| `preview` | `vite preview` | Local preview |
| `test` | `vitest run` | Full test suite |
| `deploy:preflight` | `node scripts/production-preflight.mjs` | Deployment gate |
| `db:export` | `node scripts/export-alerts-db.mjs` | Validated SQLite snapshot |
| `backup:verify` | `node scripts/verify-backup.mjs` | Backup integrity check |
| `webhook:register` | `node scripts/register-brevo-webhook.mjs` | Register Brevo webhook |

### Frontend build output

- **`dist/`** (Vite default).
- Contains `index.html`, `assets/*.js|*.css`, `robots.txt`, `_redirects`.
- `dist/` is **gitignored** and rebuilt on the host.

### How Express serves the frontend

- `server/index.ts` resolves `staticDir` to `../dist` unless `SERVE_DIST=0`.
- `server/app.ts`:
  - `express.static(staticDir, { index: false, maxAge: '1h' })`
  - SPA fallback: any non-`/api` GET/HEAD returns `dist/index.html` (so `/cities/lahore` refreshes correctly).
  - Unknown `/api/*` returns a JSON 404, never the SPA.
- The server logs `Serving built frontend from …` on startup.
- If `dist/index.html` is missing, the API still runs but no frontend is served.

### API base URL and CORS

- Frontend calls **relative paths** (`/api/...`) in `src/services/alertsApi.ts` and `src/services/assistant.ts`.
- Fetch uses `credentials: 'same-origin'` for admin cookies.
- **There is no CORS middleware** and no `Access-Control-Allow-Origin` header.
- Consequence: **the SPA and API must share one origin.** A split deployment (static frontend on Vercel + API on Render) would fail unless CORS is added and cookie settings are reworked. This is the decisive reason to use one Render Web Service.

### Port and host binding

- Port: `PORT ?? API_PORT ?? 8787`.
- **Render injects `PORT` (default 10000); do not set it.**
- `app.listen(port)` binds all interfaces (`0.0.0.0`), which satisfies Render's port-binding requirement.
- No HTTPS listener in-process; Render terminates TLS at its edge.

### Health-check endpoints

| Endpoint | Response |
|---|---|
| `GET /api/health` | `{ ok: true, service: "airguard-punjab", alertsDatabase: "ready" }`; returns **503** if the SQLite readiness query fails |
| `GET /api/assistant/health` | `{ ok: true, assistant: { configured, model } }` (no key exposed) |

**Use `/api/health` as the Render health check path.** It performs a real `SELECT 1` against SQLite, so a broken disk/mount fails the deploy instead of serving traffic.

### Existing deployment configuration

| File | What it does | Verdict |
|---|---|---|
| `vercel.json` | SPA rewrites + security headers, static only | **Do not use for production.** No API, SQLite, scheduler, admin sessions, or email |
| `public/_redirects` | `/* /index.html 200` for static hosts | Static-only fallback; Express already handles SPA routing |
| `docs/PRODUCTION-DEPLOYMENT.md` | Railway-oriented runbook (volume, seed, OAuth, webhook, backups) | Mostly portable to Render; path/volume names differ |
| `render.yaml` | **Absent** | Optional; dashboard configuration is sufficient |

`vercel.json` remains useful only as a read-only dashboard preview. Leaving it in the repo is harmless as long as no one deploys the project as a Static Site.

---

## 3. Frontend deployment configuration (Render)

### Decision: do **not** create a separate frontend service

Use **one Render Web Service** that builds the SPA and serves it through Express. Reasons:

1. No CORS middleware; the API and SPA must be same-origin.
2. Admin auth uses `HttpOnly`, `SameSite=Strict`, `Secure` cookies with a CSRF header.
3. All API calls are relative (`/api/...`).
4. The scheduler and SQLite must run in the same long-lived process.

### Frontend build

| Setting | Value |
|---|---|
| Build command (combined) | `npm ci --include=dev && npm run build` |
| Build output | `dist/` (served by Express) |
| Publish directory | **Leave blank** — this is a Web Service, not a Static Site |
| Framework preset | Node (no static preset) |
| Install command | Handled by the build command (`npm ci`) |

`--include=dev` is deliberate: `tsc` and `vite` are devDependencies, and a production `NODE_ENV` install can omit them, causing `npm run build` to fail.

### SPA routing

Express's fallback handles deep links (`/cities/lahore`, `/verify-email`, `/manage`, `/admin/alerts`). Do not add a Render rewrite rule; `/api/*` must remain untouched.

### Frontend runtime dependencies

- **Open-Meteo/CAMS** is called **directly from the browser** (`https://air-quality-api.open-meteo.com`). No proxy is needed, and the CSP already allows it.
- **OpenStreetMap tiles** and **Google Fonts** load cross-origin. The CSP allows both; offline degradation is graceful.
- The Gemini key never reaches the browser; only `/api/assistant/chat` uses it.

### Do not do this

- Do not deploy `dist/` as a Render Static Site.
- Do not add `VITE_API_URL` or any `VITE_`-prefixed secret. Preflight rejects `VITE_` secret names.
- Do not point the frontend at a different origin without adding CORS and revisiting cookie policy.

---

## 4. Backend deployment configuration (Render)

### Exact Render service configuration

| Setting | Exact value |
|---|---|
| Service type | **Web Service** |
| Runtime | **Node** |
| Name | `airguard-punjab` (or your chosen name) |
| Region | **Singapore** (closest to Punjab; Oregon/Frankfurt also valid) |
| Branch | **`master`** |
| Root directory | *(blank — repo root)* |
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm start` |
| Health check path | `/api/health` |
| Pre-deploy command | **None** (disk is unavailable during pre-deploy) |
| Instance type | **`1c-2g`** (1 CPU / 2 GB, $25/mo) recommended; `0.5c-512mb` (less than 1 CPU / 512 MB, $7/mo) as a budget option |
| Instances | **Exactly 1** (a disk prevents scaling) |
| Persistent disk | Mount **`/var/data`**, size **1 GB** ($0.25/GB/mo) |
| Auto-deploy | On commit to `master` (or manual, your choice) |
| Workspace plan | Hobby ($0 + compute) is sufficient |
| `PORT` | **Do not set** — Render injects it |
| `NODE_VERSION` | `24` |

**Why `1c-2g`:** `npm ci` + TypeScript + Vite is memory-hungry, and the scheduler plus SQLite benefit from headroom. The `0.5c-512mb` instance can work but may OOM during builds or concurrent monitoring.

### Node version

Render's current default for new services is Node 24.22.1, but pin explicitly:

- `NODE_VERSION=24`, and/or
- `.nvmrc` containing `24` (already present), and
- `package.json` engines `>=24 <25` (already present).

Node 24 is mandatory because `node:sqlite` is used. Node 22 or 20 will fail at import time.

### Commands and behavior

- **Build:** type-checks `src` + `server`, then bundles to `dist/`.
- **Start:** `tsx server/index.ts` reads env, validates production config, opens SQLite, mounts the API, serves `dist/`, and optionally starts the scheduler.
- **Startup fails closed** in production if `assertSecureProductionConfig()` finds missing/short secrets or a non-HTTPS `APP_BASE_URL`. Error messages name variables only.
- **Shutdown:** `SIGTERM`/`SIGINT` stops the scheduler, closes SQLite, and exits within 2 seconds.

### Static frontend + API from one process

```
Browser ──HTTPS──▶ Render edge (TLS, 1 proxy hop)
                      │
                      ▼
              Express 5 (PORT=10000, 0.0.0.0)
                ├── /api/*        → API, alerts, admin, webhooks
                ├── /assets/*     → dist/ static files
                ├── SPA fallback  → dist/index.html
                └── scheduler     → every 15 min (single instance)
                      │
                      ▼
              /var/data/airguard-alerts.db (persistent disk)
```

### HTTPS / proxy / CORS

- `TRUST_PROXY_HOPS=1` (Render terminates TLS and forwards one hop). Never use blanket `true`.
- `NODE_ENV=production` enables the HTTP→HTTPS redirect, HSTS, and `Secure` cookies.
- `APP_BASE_URL=https://<service>.onrender.com` (no trailing slash, no path).
- **No CORS changes are required** for the single-origin design.
- Health checks are exempt from the HTTPS redirect, so Render probes work.

### Background worker / scheduler

- There is **no separate worker**. The scheduler is in-process (`server/alerts/runtime.ts`).
- Every 15 minutes (`ALERT_MONITOR_INTERVAL_MS=900000`), with an immediate first tick:
  1. Fetch the shared Open-Meteo/CAMS snapshot.
  2. Detect threshold/escalation/recovery events with confirmation readings.
  3. Fan out digests to matching verified subscribers.
  4. Drain the email queue in bounded batches.
  5. Apply retention/housekeeping.
- **One instance only.** Multiple instances would duplicate alerts, race on SQLite, and double-send. The disk enforces this.
- `ALERT_SCHEDULER_DISABLED=1` runs API-only; `0` enables the scheduler.
- `ALERT_PROCESS_ROLE=primary` for the single instance. `api` is only for API-only replicas and requires the scheduler disabled.

### Deploy behavior with a disk

Render's documented behavior for a disk-backed service:

- Adding a disk **disables zero-downtime deploys**.
- On redeploy, Render **stops the old instance before starting the new one** — a few seconds of unavailability.
- The disk is **not available during build, pre-deploy, or one-off jobs**.
- Disk snapshots are daily and retained 7 days, but Render warns against restoring a disk snapshot for a custom database. Use logical `VACUUM INTO` backups instead.

### Health and startup sequence

1. Render builds on separate compute.
2. New instance starts, opens `/var/data/airguard-alerts.db`, applies schema.
3. Render probes `GET /api/health`; it must return 2xx within 5 seconds.
4. Traffic switches only after health passes (except during the disk swap window described above).

---

## 5. Database hosting requirements

### Required

| Requirement | Detail |
|---|---|
| Persistent block storage | Render persistent disk, **1 GB** minimum, mounted at **`/var/data`** |
| Absolute DB path | `ALERTS_DB_FILE=/var/data/airguard-alerts.db` |
| Single writer / single instance | SQLite + WAL + in-process scheduler; never scale horizontally |
| Long-lived process | No serverless functions; the scheduler and WAL need a stable process |
| Durable filesystem semantics | Local SSD/block disk; **not** NFS/SMB/object storage |
| Writable directory | The app creates the parent directory and sets restrictive permissions |
| Backups | Logical snapshots via `npm run db:export` (VACUUM INTO), verified with `npm run backup:verify` |
| Disk headroom | 1 GB is ample for the current ~295 KB DB and years of alerts |

### Why not Render Postgres / Key Value

The code uses `node:sqlite` and raw SQLite SQL (`PRAGMA`, `VACUUM INTO`, `lastInsertRowid`, WAL). A managed Postgres/Redis instance would require a full data-access rewrite. That is out of scope and unnecessary at this scale.

### Why not a Render Static Site

Static hosting has no process, no filesystem, no SQLite, no scheduler, no admin sessions, and no webhook endpoint.

### Backups and restore policy

- **Do not** restore a Render disk snapshot for SQLite recovery; Render explicitly warns this can corrupt a custom database.
- Use:

```powershell
npm run db:export -- --output=data/backups/airguard-<timestamp>.db
npm run backup:verify -- data/backups/airguard-<timestamp>.db
```

- The export script:
  - Requires `ALERT_EMAIL_SEND_PAUSED=1`.
  - Refuses to overwrite an existing snapshot.
  - Uses `VACUUM INTO` for a consistent copy.
  - Validates `PRAGMA integrity_check` and `PRAGMA foreign_key_check`.
  - Never prints subscriber data.
- Store snapshots off-platform (encrypted private storage). Never commit them.

### Data migration decision

| Option | When to choose |
|---|---|
| **Empty production DB (recommended)** | Default. Schema auto-creates; 0 verified-active subscribers means no confirmed audience is lost |
| Deployment seed | Only if preserving the 3 unverified subscribers and 23 alert events is required |

Seeding on Render is awkward because the disk is unavailable during build/pre-deploy and the DB is open at runtime. If required, the safe advanced procedure is:

1. Temporarily set the start command to a no-op (e.g. `sleep 600`) and disable the health check.
2. Deploy, open the Render Shell, and copy the validated snapshot to `/var/data/airguard-alerts.db` via SCP.
3. Restore `npm start`, re-enable the health check, and redeploy.
4. Never overwrite a database that an app process has open.

Given the current data, this complexity is not justified for the first launch.

---

## 6. Required environment variable names

**Names only. No values are listed here, and none should be committed.**

### Core runtime / hosting

| Name | Required | Notes |
|---|---|---|
| `NODE_ENV` | Yes | Must be `production` |
| `NODE_VERSION` | Recommended | `24` (Render also reads `.nvmrc`) |
| `ALERTS_DB_FILE` | Yes | Absolute: `/var/data/airguard-alerts.db` |
| `ALERT_PROCESS_ROLE` | Yes | `primary` |
| `TRUST_PROXY_HOPS` | Yes | `1` on Render |
| `ALERT_SCHEDULER_DISABLED` | Yes | `1` for smoke deploy; `0` for launch |
| `ALERT_EMAIL_SEND_PAUSED` | Yes | **`1` throughout deployment and testing** |
| `APP_BASE_URL` | Yes | `https://<service>.onrender.com` (no trailing slash) |
| `SERVE_DIST` | No | Leave unset (or `1`) to serve `dist/` |
| `PORT` | **Do not set** | Render injects it |
| `ENFORCE_HTTPS` | No | Leave unset; app redirects HTTP→HTTPS |

### Gemini / assistant

| Name | Required | Notes |
|---|---|---|
| `GEMINI_API_KEY` | Yes | Server-only secret |
| `GEMINI_MODEL` | Recommended | e.g. `gemini-3.5-flash` |
| `GEMINI_TIMEOUT_MS` | Optional | Default 45 s |
| `GEMINI_API_BASE` | Optional | Provider base URL override |
| `GEMINI_THINKING_BUDGET` | Optional | `0` disables thinking |
| `ASSISTANT_RATE_LIMIT` | Optional | Per-IP requests/minute |
| `ASSISTANT_DATA_CACHE_MS` | Optional | CAMS snapshot cache |

### Brevo / email

| Name | Required | Notes |
|---|---|---|
| `EMAIL_PROVIDER` | Yes | Must be `brevo` |
| `EMAIL_API_KEY` | Yes | Brevo API key (secret) |
| `EMAIL_FROM_ADDRESS` | Yes | **Must be a Brevo-verified sender on a domain you control** |
| `EMAIL_FROM_NAME` | Yes | Display name |
| `BREVO_WEBHOOK_SECRET` | Yes | ≥32 chars, shared header secret |
| `ALERT_TEST_RECIPIENT` | Yes | Valid, non-placeholder mailbox |
| `ALERT_TEST_SEND_ENABLED` | No | `1` only for the approved test; default off |

### Token / payload / admin security

| Name | Required | Notes |
|---|---|---|
| `EMAIL_VERIFICATION_TOKEN_SECRET` | Yes | ≥32 chars, high entropy, unique |
| `EMAIL_UNSUBSCRIBE_TOKEN_SECRET` | Yes | ≥32 chars, high entropy, unique |
| `ADMIN_TOKEN` | Yes | ≥32 chars, high entropy |
| `ALERT_PAYLOAD_ENCRYPTION_KEY` | Yes | ≥32 chars, ≥10 distinct; AES-256-GCM; no fallback |
| `ADMIN_SESSION_TTL_MS` | Optional | Default 8 h |
| `ADMIN_SESSION_IDLE_MS` | Optional | Default 30 min |

### Gmail read-only verification (optional feature, but required by preflight)

| Name | Required | Notes |
|---|---|---|
| `GMAIL_CLIENT_ID` | Yes* | *Required by preflight even though Gmail is optional |
| `GMAIL_CLIENT_SECRET` | Yes* | *Required by preflight |
| `GMAIL_REDIRECT_URI` | Yes* | Must exactly equal `APP_BASE_URL + /api/alerts/gmail/callback` |
| `GMAIL_TOKEN_ENCRYPTION_KEY` | Yes* | ≥32 chars, ≥10 distinct; AES-256-GCM; no fallback |

If `GMAIL_CLIENT_ID` and `GMAIL_CLIENT_SECRET` are both unset, the **runtime** disables Gmail and does not require the encryption key. The **preflight** still requires all four. To pass the gate with Gmail disabled, either configure the four variables or amend the preflight policy deliberately (not recommended before launch).

### Alert tuning (optional; defaults shown)

`ALERT_MONITOR_INTERVAL_MS` (900000), `ALERT_DATA_STALE_MS` (10800000), `ALERT_CONFIRM_READINGS` (2), `ALERT_WARNING_AQI` (151), `ALERT_CRITICAL_AQI` (201), `ALERT_HYSTERESIS_AQI` (10), `ALERT_COOLDOWN_MS` (21600000), `ALERT_MAX_ATTEMPTS` (5), `ALERT_DAILY_EMAIL_LIMIT` (300), `ALERT_VERIFY_TTL_MS`, `ALERT_MANAGE_TTL_MS`, `ALERT_UNSUBSCRIBE_TTL_MS`, `ALERT_RETENTION_DAYS` (90), `ALERT_AUDIT_RETENTION_DAYS` (365).

### Never define

- Any `VITE_`-prefixed copy of a secret (`VITE_GEMINI_API_KEY`, `VITE_EMAIL_API_KEY`, `VITE_ADMIN_TOKEN`, etc.). Preflight fails if any exist.
- `PORT` on Render.
- `RAILWAY_VOLUME_MOUNT_PATH` on Render (Railway-specific; preflight warns if absent, which is harmless).
- `TRUST_PROXY=true` (legacy and unsafe).

### Current local status (names only)

Present locally: `EMAIL_PROVIDER`, `GEMINI_API_KEY`, `EMAIL_API_KEY`, `EMAIL_FROM_NAME`, `EMAIL_FROM_ADDRESS` (on `gmail.com`), verification/unsubscribe secrets, `ADMIN_TOKEN`, `BREVO_WEBHOOK_SECRET`, Gmail client ID/secret/redirect.

Missing: `NODE_ENV`, `ALERTS_DB_FILE`, `ALERT_PROCESS_ROLE`, `TRUST_PROXY_HOPS`, `ALERT_TEST_RECIPIENT`, `ALERT_PAYLOAD_ENCRYPTION_KEY`, `GMAIL_TOKEN_ENCRYPTION_KEY`.

Non-production: `APP_BASE_URL` is still `http://localhost:5173`.

Unset (defaults apply): `ALERT_TEST_SEND_ENABLED`, `ALERT_SCHEDULER_DISABLED`, `SERVE_DIST`.

---

## 7. Email alert production requirements

### Sending path

```
Scheduler → monitor detects event → digest engine → email_notifications (queued,
encrypted payload) → Brevo API → accepted → Brevo webhook → delivered
```

- Provider: **Brevo transactional email API** (free tier: 300/day).
- Queue is durable in SQLite; queued payloads survive restarts.
- Retries: up to 5 attempts with backoff.
- `accepted` is a provider receipt, **not** proof of delivery. Only a verified Brevo webhook (or a matched Gmail test) upgrades a row to `delivered`.
- Daily send cap defaults to 300 (`ALERT_DAILY_EMAIL_LIMIT`).

### Sender domain (hard requirement)

`EMAIL_FROM_ADDRESS` is currently on **`gmail.com`**. Brevo cannot authenticate `gmail.com` for you: you cannot publish SPF/DKIM/DMARC records for a domain you do not control. Production delivery requires:

1. A domain you control (e.g. `airguardpunjab.org`).
2. Brevo domain authentication: SPF, DKIM, and preferably DMARC.
3. A verified sender address on that domain.
4. `EMAIL_FROM_ADDRESS` changed to that address.

Without this, Brevo may reject sends or recipients may see spoofing warnings. This is a **launch blocker for real email**.

### Brevo webhook (required for delivery status)

- Endpoint: `POST https://<service>.onrender.com/api/alerts/webhook/brevo`
- Auth: shared secret header (`x-airguard-webhook-secret`, `x-brevo-webhook-secret`, or `Authorization: Bearer`), **not** an HMAC signature.
- Secret: `BREVO_WEBHOOK_SECRET` (≥32 chars).
- Register with:

```powershell
npm run webhook:register -- --dry-run
npm run webhook:register -- --apply
```

- Without the webhook, notifications remain `accepted`; bounces/complaints are not recorded, and the admin dashboard cannot show true delivery.

### Gmail read-only verification (optional, but currently gated)

- Google Cloud project + Gmail API enabled.
- OAuth consent screen (External/Testing) with the test mailbox as a test user.
- OAuth client type: **Web application**.
- Authorized redirect URI: `https://<service>.onrender.com/api/alerts/gmail/callback` (exact match).
- Scope: `https://www.googleapis.com/auth/gmail.readonly`.
- `GMAIL_TOKEN_ENCRYPTION_KEY` must be set before connecting.
- **The stored local Gmail credential cannot be decrypted with a new key.** A new key requires reconnecting Gmail in the production admin UI. Do not copy the local credential.
- Gmail is only for verifying test-email arrival; Brevo remains the send path.

### Production email safety gates

| Gate | Required state |
|---|---|
| `ALERT_EMAIL_SEND_PAUSED` | **`1`** during deployment and the isolated test |
| `ALERT_TEST_SEND_ENABLED` | `1` only for the approved test, then `0` |
| `ALERT_SCHEDULER_DISABLED` | `1` for smoke deploy; `0` for launch |
| One approved test recipient | `ALERT_TEST_RECIPIENT` must be a real mailbox you control |
| Verified inbox delivery | Required before unpausing |
| Brevo webhook | Registered and receiving events |
| Verified-active subscriber | Required before claiming real audience delivery |

**Important preflight nuance:** `npm run deploy:preflight` **always requires `ALERT_EMAIL_SEND_PAUSED=1`**, including `--launch`. Unpausing is a separate, explicit post-launch action after the delivery gate passes, not part of the preflight-approved configuration.

### Unpausing procedure (do not do this yet)

Only after all of the following:

1. Public HTTPS deployment healthy.
2. Brevo sender domain authenticated.
3. Webhook registered and verified.
4. One approved test email delivered and confirmed in the inbox.
5. Scheduler running as `primary` with `ALERT_SCHEDULER_DISABLED=0`.
6. Queue has no stuck `sending` rows.
7. At least one verified-active subscriber (if claiming real audience delivery).

Then set `ALERT_EMAIL_SEND_PAUSED=0` in a separate change, watch the queue and provider events, and be ready to set it back to `1`.

---

## 8. Deployment blockers

### Hard blockers (must be resolved first)

| # | Blocker | Evidence | Resolution |
|---|---|---|---|
| 1 | **No Git remote / GitHub repository** | `git remote` returns nothing; branch `master`, HEAD `1b70465` | Create a **private** GitHub repo and push reviewed source |
| 2 | **No Render service, disk, or public domain** | No `render.yaml`, no service | Create the Web Service + 1 GB disk at `/var/data` |
| 3 | **Preflight fails with 10 errors** | See list below | Provide production env values |
| 4 | **`APP_BASE_URL` is localhost** | `http://localhost:5173` | Set to the final `https://…onrender.com` origin |
| 5 | **Sender uses `gmail.com`** | `EMAIL_FROM_ADDRESS` domain is `gmail.com` | Authenticate a domain you control in Brevo and change the sender |
| 6 | **Gmail credential is undecryptable** | `GMAIL_TOKEN_ENCRYPTION_KEY` missing | Set a new key and reconnect Gmail in production |
| 7 | **No Brevo webhook registered** | No provider events for production | Register after the domain is live |
| 8 | **0 verified-active subscribers; no verified inbox delivery** | DB: 3 active, 0 verified | Do not claim production email readiness until a verified test passes |
| 9 | **Uncommitted / untracked work** | ~30 modified files, new reports/docs, ~114 MB `research_dataset/` | Review, test, and commit intentionally |

### The 10 preflight errors (current, exact)

1. `ALERT_TEST_RECIPIENT is required.`
2. `ALERTS_DB_FILE is required.`
3. `ALERT_PROCESS_ROLE is required.`
4. `ALERT_PAYLOAD_ENCRYPTION_KEY is required.`
5. `GMAIL_TOKEN_ENCRYPTION_KEY is required.`
6. `NODE_ENV must be production.`
7. `TRUST_PROXY_HOPS must be set to the exact proxy hop count (1 behind Railway).`
8. `APP_BASE_URL must use https://.`
9. `APP_BASE_URL must use a public hostname.`
10. `ALERT_PROCESS_ROLE must be primary or api.`

Plus a warning: `RAILWAY_VOLUME_MOUNT_PATH is unavailable; confirm a /data volume in Railway.` This is **Railway-specific and harmless on Render**; the real disk path is `/var/data`.

### Platform / configuration risks

| Risk | Impact | Mitigation |
|---|---|---|
| Render disk requires **paid compute** | Free plan cannot attach a disk; data would be lost on every deploy | Use `0.5c-512mb` minimum ($7/mo) or `1c-2g` ($25/mo) |
| Disk forces **single instance** and **brief downtime** on deploy | No horizontal scaling; seconds of unavailability during redeploy | Accept for this workload; schedule deploys during low-traffic hours |
| Disk unavailable during **build/pre-deploy/one-off jobs** | Cannot seed or inspect the DB in those phases | Seed only via the advanced runtime procedure, or start empty |
| Render warns against **disk snapshot restore** for custom DBs | Potential SQLite corruption | Use `VACUUM INTO` logical backups |
| **Node 24 required** | Node 20/22 fails on `node:sqlite` | `NODE_VERSION=24` + `.nvmrc` + engines |
| **No CORS** | Split frontend/API deployment fails | Keep one origin |
| `vercel.json` present | Someone may deploy static-only and lose all backend features | Document clearly; do not create a Static Site |
| Preflight requires **Gmail vars** even though Gmail is optional | Blocks launch if Gmail is intentionally disabled | Configure all four, or consciously change the gate |
| Preflight requires **paused email** | `--launch` cannot run with sending enabled | Keep paused through launch; unpause separately |
| **Uncommitted changes** | Deploying HEAD would ship stale code; deploying working tree is unreviewed | Commit and test the exact tree you deploy |
| `research_dataset/` ~114 MB, ~12 MB after its ignores | Bloats the repo and build context | Exclude it or add `research_dataset/cache/` to `.gitignore` |
| Secrets exist only in local `.env` | Must be re-entered on Render | Generate fresh production secrets; never commit them |
| Admin sessions are **in-memory** | Restarts sign admins out | Expected; no action |
| Scheduler runs **in-process** | A crashed process pauses alerts until restart | Render restarts unhealthy instances; monitor `/api/health` |

### What is *not* a blocker

- The application builds and all 181 tests pass.
- The SQLite schema auto-migrates; no manual migration is required.
- The queue is empty (0 pending); no stuck sends.
- `.gitignore` correctly excludes secrets, databases, `dist/`, and `node_modules`.
- No high-confidence secret patterns were found in tracked source.
- `dist/` builds successfully (2,333 modules).
- Health endpoints exist and are suitable for Render.

---

## 9. Recommended deployment sequence

> Execute in order. Do not skip the preflight gates. Keep `ALERT_EMAIL_SEND_PAUSED=1` until the final, explicit approval step.

### Phase A — Freeze and verify the source

1. Review the uncommitted changes and run the full suite:

```powershell
npm run build
npm test
npm run deploy:preflight   # expected to fail locally until production env exists
```

2. Confirm no secrets or databases are staged:

```powershell
git status --short
git status --ignored --short
git check-ignore -v .env data/airguard-alerts.db dist node_modules
```

3. Decide on `research_dataset/`:
   - Recommended: exclude it from the deployment repository (it is a separate research corpus).
   - If keeping it, add `research_dataset/cache/` to its `.gitignore` first; otherwise ~12 MB of gzipped cache is committed.
4. Do **not** commit `.env`, `data/`, any `*.db`, backups, or `dist/`.

### Phase B — Create the private repository (manual, user action)

```powershell
git add <reviewed files>
git status
git commit -m "Prepare AirGuard Punjab for production deployment"
git remote add origin https://github.com/<your-account>/airguard-punjab.git
git push -u origin master
```

- Repository must be **private**.
- Verify on GitHub that `.env`, `data/`, and database files are absent.
- Enable 2FA on the GitHub account.

### Phase C — Create the Render Web Service

1. Render Dashboard → **New → Web Service** → connect the private repo.
2. Configure exactly:
   - Name: `airguard-punjab`
   - Region: **Singapore**
   - Branch: **`master`**
   - Runtime: **Node**
   - Build command: `npm ci --include=dev && npm run build`
   - Start command: `npm start`
   - Instance: **`1c-2g`** (recommended) or `0.5c-512mb`
   - Health check path: **`/api/health`**
   - Instances: **1**
3. Under **Advanced**, attach a **persistent disk**:
   - Mount path: **`/var/data`**
   - Size: **1 GB**
4. Add environment variables **before the first deploy** (names in section 6), starting with:
   - `NODE_ENV=production`
   - `NODE_VERSION=24`
   - `ALERTS_DB_FILE=/var/data/airguard-alerts.db`
   - `ALERT_PROCESS_ROLE=primary`
   - `TRUST_PROXY_HOPS=1`
   - `ALERT_SCHEDULER_DISABLED=1` (smoke deploy)
   - `ALERT_EMAIL_SEND_PAUSED=1`
   - `APP_BASE_URL=https://<service-name>.onrender.com`
   - `GMAIL_REDIRECT_URI=https://<service-name>.onrender.com/api/alerts/gmail/callback`
   - All required secrets and Brevo/Gemini values.
5. Do **not** set `PORT`.
6. Deploy.

### Phase D — Verify the smoke deployment

1. Open `https://<service-name>.onrender.com/api/health`:

```json
{ "ok": true, "service": "airguard-punjab", "alertsDatabase": "ready" }
```

2. Open `/api/assistant/health` and confirm `configured: true` and the expected model.
3. Load the SPA and a deep link (`/cities/lahore`) to confirm SPA fallback.
4. Confirm the Render logs show:
   - `Serving built frontend from …/dist`
   - `Email alerts: provider=brevo configured · role=primary · scheduler=disabled`
5. Confirm the disk is mounted and the DB exists:

```text
Render Shell: ls -la /var/data
```

6. Run the gate inside Render Shell (production env is present there):

```powershell
npm run deploy:preflight -- --check-database
```

7. Optional data seed: only if preserving history is required. Follow the stopped-app procedure in section 5; otherwise skip.

### Phase E — Configure the public origin and integrations

1. If you later add a custom domain, update `APP_BASE_URL` and `GMAIL_REDIRECT_URI` **together**, then redeploy. Preflight rejects mismatches.
2. Register the Brevo webhook:

```powershell
npm run webhook:register -- --dry-run
npm run webhook:register -- --apply
```

3. Configure Gmail OAuth:
   - Add the exact production redirect URI in Google Cloud.
   - In `/admin/alerts`, click **Connect Gmail verification**.
   - Confirm the stored credential is encrypted with the new `GMAIL_TOKEN_ENCRYPTION_KEY`.

### Phase F — One approved email test

1. Ensure `ALERT_EMAIL_SEND_PAUSED=1`.
2. Set `ALERT_TEST_SEND_ENABLED=1`.
3. Set `ALERT_TEST_RECIPIENT` to a mailbox you control.
4. Trigger **Send & Verify Test Email** in `/admin/alerts`.
5. Confirm:
   - Brevo accepts the message.
   - The webhook records `delivered`.
   - Gmail verification matches the message (if configured).
6. Set `ALERT_TEST_SEND_ENABLED=0`.

### Phase G — Launch the scheduler

1. Set `ALERT_SCHEDULER_DISABLED=0`.
2. Run the launch gate:

```powershell
npm run deploy:preflight -- --launch
```

This requires `ALERT_PROCESS_ROLE=primary`, scheduler enabled, and email still paused.
3. Redeploy and confirm logs show `scheduler=enabled` and the first tick completes.
4. Watch `monitor_runs`, the queue, and `/api/health` for one full cycle.

### Phase H — Enable sending (separate approval)

Only after Phase F and G pass:

1. Set `ALERT_EMAIL_SEND_PAUSED=0`.
2. Redeploy.
3. Watch the queue, provider events, and bounce/complaint rates.
4. Keep the previous paused configuration ready to restore.

### Phase I — Operations

- Daily: check `/api/health`, queue depth, `monitor_runs` failures, provider events.
- Weekly: logical backup with `npm run db:export` + `npm run backup:verify`; store off-platform.
- Monthly: review secrets, rotate where practical, confirm Brevo sender authentication and webhook health.
- Never scale beyond one instance while SQLite and the in-process scheduler are in use.
- Never restore a Render disk snapshot for SQLite; restore from a verified logical backup instead.

---

## 10. Security review

### `.gitignore` — verified correct

| Pattern | Protects |
|---|---|
| `.env`, `.env.*`, `!.env.example` | Local secrets |
| `*.local` | Local overrides |
| `/secrets/` | Secret files |
| `*.pem`, `*.key`, `*.p12`, `*.pfx` | Keys/certificates |
| `*service-account*.json`, `*credentials*.json` | Cloud credentials |
| `/data/` | Live DB and backups |
| `*.db`, `*.db-*`, `*.sqlite*`, `*.db3*` | Database files and WAL/SHM |
| `dist`, `node_modules`, `coverage` | Build/dependency output |
| `*.log`, `logs/` | Logs that may contain data |
| `.vscode/`, `.idea/`, OS files | Editor/OS state |

The root-scoped `/data/` rule is deliberate so `src/data/` remains trackable.

### Secret-exposure checks — passed

- `git check-ignore` confirms `.env`, `data/airguard-alerts.db`, the backup DB, `dist/`, and `node_modules/` are ignored.
- No tracked file matches secret/database patterns; only `.env.example` is tracked.
- A source scan for Google/Brevo/GitHub/AWS keys, private-key blocks, DB URLs with passwords, and assigned passwords found **no high-confidence secret patterns**.
- No `VITE_`-prefixed secret exists; preflight rejects them.

### Application security posture

- **Secrets server-side only**; Gemini and Brevo keys never enter the bundle.
- **AES-256-GCM** encryption for queued payloads and Gmail tokens; no production fallback key.
- **HMAC-SHA-256** token hashing; raw verification/unsubscribe tokens never stored.
- **Admin auth:** `HttpOnly`, `SameSite=Strict`, `Secure` in production; CSRF header required; absolute and idle session timeouts; in-memory sessions.
- **Rate limiting** on assistant and sensitive alert endpoints; anti-enumeration responses.
- **Security headers:** explicit CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS in production.
- **Proxy safety:** exact hop count, no blanket `trust proxy`.
- **Input limits:** JSON body capped at 64 KB.
- **Audit log** for admin/security events with retention.
- **Webhook auth** is a shared secret header; this is weaker than an HMAC signature but acceptable if the secret is strong and rotated.

### Security actions before pushing

1. Confirm `.env` is not staged: `git status --ignored --short`.
2. Use **fresh, independent** production secrets for each variable; never reuse local values.
3. Do not paste secrets into issues, chat, commits, or this report.
4. Store production secrets in Render's environment variables (or a secret manager), not in a committed file.
5. Rotate any credential that has ever been shared or exported.
6. Keep the repository private; enable 2FA.
7. After the first deploy, confirm the site is HTTPS-only and that `/api/health` does not expose internals.

### Residual risks

| Risk | Notes |
|---|---|
| SQLite on a single disk | No HA; disk failure requires restore from logical backup |
| In-memory admin sessions | Restart signs admins out (acceptable) |
| Shared-secret webhook auth | No HMAC/replay protection beyond the secret |
| `gmail.com` sender | Cannot be authenticated; must change before real sending |
| Experimental `node:sqlite` | Stable enough for this use, but API may change across Node majors; pin Node 24 |
| Brief downtime on deploy | Inherent to Render's disk-backed deploy model |
| Preflight/Gmail coupling | Optional Gmail feature is currently mandatory at the gate |

---

## 11. Verification evidence (current)

| Check | Command | Result |
|---|---|---|
| Production build | `npm run build` | **Passed** — `tsc --noEmit` clean; Vite 7.3.7; 2,333 modules; `dist/` written |
| Test suite | `npm test` | **Passed** — 24 files, 181 tests |
| Deployment preflight | `npm run deploy:preflight` | **Failed with 10 expected configuration errors** |
| Node version | `node -v` | `v24.14.0` (matches required 24.x) |
| DB integrity | read-only queries | Schema present; 0 pending emails; 0 verified-active subscribers |
| Secret scan | custom regex scan | No high-confidence secrets in source |
| Git ignore | `git check-ignore` | `.env`, DBs, `dist`, `node_modules` ignored |
| Git remote | `git remote` | **None** |
| Git state | `git status --short` | Many modified + untracked files; review before commit |

### Current DB counts (read-only)

8 subscribers (3 active, **0 verified-active**), 23 alert events, 20 notifications (4 accepted, 16 canceled, **0 pending**), 0 digests, 14 security tokens, 132 monitor runs, 2 provider events, 3 delivery tests, 1 Gmail credential, 2 audit records; ~295 KB.

---

## 12. Next deployment step — exact instructions

The next step is **source control**, not deployment. Render cannot connect to a repository that does not exist.

### Step 1 — Review and commit the exact tree you intend to deploy

```powershell
# From: <project-root>

npm run build
npm test
git status --short
git status --ignored --short
```

Confirm:

- `.env` is **not** listed as staged.
- `data/` and any `*.db` are **not** staged.
- `dist/` and `node_modules/` are **not** staged.
- `research_dataset/` is either excluded or its `cache/` directory is ignored.

Then stage intentionally (replace the placeholder with the files you reviewed):

```powershell
git add <reviewed files and directories>
git status
git commit -m "Prepare AirGuard Punjab for production deployment"
```

### Step 2 — Create a private GitHub repository (manual)

On GitHub: **New repository → Private → do not initialize with a README**.

Then:

```powershell
git remote add origin https://github.com/<your-account>/airguard-punjab.git
git push -u origin master
```

Verify in GitHub's web UI that `.env`, `data/`, `*.db`, and `dist/` are absent.

### Step 3 — Create the Render Web Service

In the Render Dashboard:

1. **New → Web Service** → connect `airguard-punjab` (private repo).
2. Set:
   - **Region:** Singapore
   - **Branch:** `master`
   - **Build command:** `npm ci --include=dev && npm run build`
   - **Start command:** `npm start`
   - **Instance type:** `1c-2g` (recommended) or `0.5c-512mb`
   - **Health check path:** `/api/health`
3. Under **Advanced**, add a **persistent disk**:
   - **Mount path:** `/var/data`
   - **Size:** 1 GB
4. Add the environment variables from section 6. Start with:
   - `NODE_ENV=production`
   - `NODE_VERSION=24`
   - `ALERTS_DB_FILE=/var/data/airguard-alerts.db`
   - `ALERT_PROCESS_ROLE=primary`
   - `TRUST_PROXY_HOPS=1`
   - `ALERT_SCHEDULER_DISABLED=1`
   - `ALERT_EMAIL_SEND_PAUSED=1`
   - `APP_BASE_URL=https://<service-name>.onrender.com`
   - `GMAIL_REDIRECT_URI=https://<service-name>.onrender.com/api/alerts/gmail/callback`
   - plus Gemini, Brevo, token, admin, payload-key, and Gmail values.
5. **Do not set `PORT`.**
6. Deploy.

### Step 4 — Verify immediately after the first deploy

```text
GET https://<service-name>.onrender.com/api/health
→ 200 { "ok": true, "service": "airguard-punjab", "alertsDatabase": "ready" }
```

Then, in Render Shell:

```powershell
npm run deploy:preflight -- --check-database
```

Do not enable the scheduler or unpause email until the verification and email gates in sections 7 and 9 are complete.

**Stop here and report back with:** the Render service URL, the `/api/health` response, and the preflight output. The next approved action will be Brevo webhook registration and the single test email.

---

*End of report. No secrets were printed, copied, or modified. No deployment, repository, migration, or email-flag change was performed.*
