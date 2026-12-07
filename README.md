# AirGuard Punjab

**Air Quality Intelligence & Smog Forecasting for Punjab, Pakistan**

AirGuard Punjab is a React + Express application for exploring air quality across **ten Punjab divisions**. It combines live CAMS model data from the Open-Meteo Air Quality API with US EPA AQI calculations, charts, an interactive Leaflet map, history, a 48-hour forecast, local threshold alerts, an email-alert subscription system, and an AI assistant powered server-side by Gemini.

> **Data honesty:** every displayed concentration, AQI value and forecast is a **gridded CAMS model estimate/forecast retrieved from Open-Meteo**. It is **not** a measurement from a ground monitoring station and cannot resolve street-level variation. The app labels this in the UI. No synthetic readings or fake stations are included.

## Contents

```text
AirGuard-Punjab/       repository root
├── frontend/          React 19 + Vite 7 + Tailwind 4 + Recharts + Leaflet
│   ├── src/           pages, components, hooks, UI services
│   ├── public/
│   ├── index.html
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
├── backend/           Express 5 API, alert system, Gemini adapter, scripts
│   ├── server/
│   ├── scripts/
│   ├── package.json
│   └── tsconfig.json
├── shared/            business logic used by both sides (no frontend imports)
│   ├── types/
│   ├── data/          ten division definitions + dataset types
│   ├── lib/           US EPA AQI math and pollutant metadata
│   ├── services/      Open-Meteo client + typed service errors
│   └── tests/
├── tests/             credential-free endpoint smoke test
├── docs/              existing remote architecture/deployment/security docs
├── AirGuard-Demo-Package/  preserved 16-file demo and viva package
├── dist/              generated frontend build (after `npm run build`)
├── api/               generated Vercel function bundle (after build)
├── .env.example       complete environment reference with placeholders only
├── package.json       npm workspaces root
├── package-lock.json
├── render.yaml
├── vercel.json
├── vitest.config.ts
├── CLEANUP_REPORT.md
└── README.md
```

The backend imports only from `backend/server` and `shared/*`. It never imports `frontend/src`. Shared business logic lives in `shared/` so both sides use the same AQI math, division list and dataset types.

## Preserved repository documentation and assets

This branch keeps the repository's existing documentation and demo material alongside the redesigned application:

- [`AirGuard-Demo-Package/README.md`](AirGuard-Demo-Package/README.md) — preserved 16-file demo package, including the project walkthrough, presentation script, scene-by-scene guide, teacher viva Q&A, verification report and demo screenshots.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — system shape, modules, data flows and trust boundaries.
- [`docs/API.md`](docs/API.md) — assistant, health, alert and admin endpoints.
- [`docs/DATABASE.md`](docs/DATABASE.md) — SQLite schema, relationships, retention and backups.
- [`docs/EMAIL-CONFIGURATION.md`](docs/EMAIL-CONFIGURATION.md) — Brevo/Gmail setup, pause controls and delivery troubleshooting.
- [`docs/ALERTS.md`](docs/ALERTS.md) — alert-system design and security notes.
- [`docs/TESTING.md`](docs/TESTING.md) — test commands and suite layout.
- [`docs/PRODUCTION-DEPLOYMENT.md`](docs/PRODUCTION-DEPLOYMENT.md) — deployment runbook and launch gates.
- [`docs/AIRGUARD_UI_REDESIGN_FINAL_REPORT.md`](docs/AIRGUARD_UI_REDESIGN_FINAL_REPORT.md) — UI redesign scope, changes, verification and caveats.
- Root audit/readiness reports such as `FINAL_PROJECT_AUDIT_REPORT.md`, `DEPLOYMENT_READINESS_REPORT.md` and the email-alert review documents are retained unchanged.

Local-only study material such as the thesis, project report, viva preparation and screenshot working folders is preserved in the working tree but is intentionally outside the application runtime and import. It is not required to build or run AirGuard.

## Requirements

- Node.js **24.x** (`.nvmrc` = `24.14.0`)
- npm 10+

No database server, API key or email account is needed to run the app locally. Missing credentials degrade safely.

## Quick start

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

`npm run dev` starts both processes via `concurrently`:

- Frontend: <http://localhost:5173>
- Backend/API: <http://localhost:8787>
- Vite proxies `/api/*` to the backend, so browser secrets never enter the bundle.

To run only one side:

```powershell
npm run dev:web       # Vite only
npm run dev:api       # Express with watch only
```

## Production build / single-process run

```powershell
npm run build
npm start
```

`npm run build`:

1. Type-checks frontend and backend.
2. Builds the React app into `dist/`.
3. Bundles the Express app for Vercel into `api/index.js`.

`npm start` serves both the built SPA and `/api/*` from one Node process on `PORT` (default `8787`).

## Main features

- Overview dashboard with live CAMS AQI, pollutant cards, ranking, 24h/7d/14d/30d history charts, alerts and 24h forecast.
- Division dropdown for all ten divisions: Lahore, Rawalpindi, Gujrat, Gujranwala, Faisalabad, Sargodha, Multan, Sahiwal, Dera Ghazi Khan, Bahawalpur.
- Division detail page with pollutant breakdown, 30-day history, 48-hour outlook, pollutant AQI share, health actions and alerts.
- Cities explorer with search, metric sorting, comparison table and an interactive Leaflet map with ten markers.
- Forecast explorer with daily outlook, history-vs-forecast chart, pollutant trends and explicit model/forecast distinctions.
- Alerts center with locally derived active/history alerts, threshold settings and email subscription.
- AI assistant chat UI with quick questions, rich text, loading/error states and server-side Gemini integration.
- Email alerts: verification, manage preferences, unsubscribe, daily digest, admin dashboard, queue, retries, audit log and Brevo webhook.
- Light/dark themes, responsive layout, skeleton loading states, empty/error states and rate limiting.
- Security middleware: safe headers, HSTS on HTTPS, exact proxy-hop trust, strict JSON validation, admin sessions/CSRF, token HMAC and queued-payload encryption.

## Environment behaviour

`.env.example` is a complete reference: every variable read by the code is listed with purpose and requirement level. All secret values are empty placeholders. The live `.env` used by this checkout is ignored by Git and must never be committed.

- **No `GEMINI_API_KEY`:** assistant endpoints return a clear `assistant-not-configured` error and the UI displays a graceful message. The rest of the app works.
- **No email credentials and `EMAIL_PROVIDER=none`:** outbound email is disabled. Subscription APIs still validate input correctly. No email is sent and no delivery is claimed.
- **No `ADMIN_TOKEN`:** admin endpoints are disabled/protected; they do not expose subscriber data.
- **No database credentials:** the app uses the configured local SQLite path and creates an empty DB. In production, missing/invalid Turso settings fail with explicit variable-name diagnostics.
- **Production:** `assertSecureProductionConfig` fails closed with clear messages naming missing/weak variables. Never use `VITE_` for secrets.

Generate independent secrets with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

The placeholder `no-reply@airguard-punjab.local` is intentionally not a launch-ready sender; the production preflight rejects placeholder/test domains.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite + Express together |
| `npm run dev:web` / `npm run dev:api` | Start one side |
| `npm run typecheck` | TypeScript check for both workspaces |
| `npm test` | Full Vitest suite |
| `npm run test:frontend` | Frontend + shared tests |
| `npm run test:backend` | Backend tests |
| `npm run test:smoke` | Credential-free HTTP smoke checks against a running server |
| `npm run build` | Typecheck + frontend build + API bundle |
| `npm run build:web` / `npm run build:api` | Individual builds |
| `npm run db:export` | Export alert DB schema/data for migration (no data included in this repository) |
| `npm run backup:verify` | Verify a database backup |
| `npm run deploy:preflight` | Strict production environment preflight |
| `npm run webhook:register` | Register the Brevo webhook after deployment |
| `npm run verify:turso` | Verify a configured Turso connection |

`SMOKE_BASE_URL` changes the smoke test target, e.g. `http://localhost:5173` to exercise the Vite proxy.

## Open-Meteo request facts

The shared client makes **one multi-location API call** for the ten division coordinates with:

- `past_days=31`
- `forecast_days=3`
- `timeformat=unixtime`
- `timezone=Asia/Karachi`
- 20-second timeout

The UI shows a 48-hour forecast slice. Units are:

- PM2.5 / PM10: **µg/m³**
- NO₂ / O₃ / SO₂: **ppb**
- CO: **ppm**
- US AQI / European AQI: index values on different scales (not directly comparable)

## Verification performed on 2026-11-26

These checks were run in the redesigned source package before synchronization.

| Check | Result |
| --- | --- |
| `npm install --no-audit --no-fund` | 247 packages added |
| `npm run typecheck` | passed |
| `npm run test:frontend` | 5 files / 28 tests passed |
| `npm run test:backend` | 26 files / 203 tests passed |
| `npm test` | 31 files / 231 tests passed |
| `npm run build` | passed; `dist/` and `api/index.js` produced |
| Backend production-style startup | passed with scheduler disabled and temp DB |
| Frontend Vite dev startup | passed; `/api` proxy verified |
| `npm run test:smoke` via backend | 10/10 passed |
| `npm run test:smoke` via Vite proxy | 10/10 passed |
| Real browser automation | dashboard, all 10 divisions, map, charts, history, detail, forecast, alerts, chat, theme toggle, validation, console/network checks |
| Live Open-Meteo/CAMS data | verified in browser with real values |
| Real Gemini generation | **not verified** — no `GEMINI_API_KEY`; graceful 503 verified |
| Real Brevo delivery | **not verified** — no credentials; no email was sent |
| Real Turso/Gmail | **not verified** — no accounts/credentials |

The only browser console error observed was the expected `503` from the assistant request when `GEMINI_API_KEY` is absent. No failed critical asset/API requests were found.

## Synchronization verification on 2026-12-07

The `unslop-ui-redesign` branch was validated after importing the workspace layout:

| Check | Result |
| --- | --- |
| `npm ci --no-audit --no-fund` | passed; 247 packages installed |
| `npm run typecheck` | passed for frontend and backend |
| `npm test` | 31 files / 231 tests passed |
| `npm run build` | passed; 29-file `dist/` and refreshed `api/index.js` produced |

The live `.env` remained untracked, ignored and byte-identical throughout. No commit, push or deployment was performed in this stage.

## Deployment notes

- `vercel.json` keeps the single daily cron `0 1 * * *` → `/api/alerts/cron/daily`, API rewrites, SPA fallback and security headers.
- `render.yaml` describes a safe API-only web service with email sending paused and generated secrets. It is a staging blueprint, not a final launch configuration.
- The strict `deploy:preflight` script conflicts with the deliberately safe Render blueprint (it expects Brevo, Gmail, absolute DB path and launch settings). This inherited mismatch is documented, not hidden.
- Several rate limiters are process-local; the email-sending endpoints also use shared database counters.
- The audit log stores raw IP addresses for security tracing. Consider hashing/truncating them if that conflicts with your privacy policy.
- `getHealthGuidance` remains an unused stub in the backend assistant code.
- A few inherited comments still mention a “no backend” mode or simulated local alert preferences; local preferences are indeed device-only, but live data always comes from the API.
- Ordered-list markdown in assistant replies may render with bullet markers because of the custom rich-text renderer.
- `ManagePage` may have a fetch race if a token changes while a previous request is in flight.

## Excluded from Git and the application import

The live `.env`, real credentials, SQLite databases and backups, `node_modules/`, `dist/`, generated `api/index.js`, caches, logs, generated screenshots and research datasets are not imported or committed. See `CLEANUP_REPORT.md` for the audit of the redesign package.
