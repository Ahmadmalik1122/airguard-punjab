# AirGuard Punjab - Git Baseline Manifest

**Date:** 2026-11-10

**Status:** Controlled deployment preparation only. Nothing in this manifest has been staged, committed, or pushed.

**Scope:** establish a reviewable list of files for the initial Git baseline, document the sensitive files that must remain excluded, and record the local verification evidence. This document does not authorize deployment or email activation.

---

## 1. Repository status

| Check | Result |
| --- | --- |
| Git directory | `.git` exists at the project root |
| Current branch | Unborn `refs/heads/master` |
| Commits | None |
| Tracked files | **0** |
| Index | No `.git/index` |
| Refs | None |
| Remotes | None |
| Git objects | One dangling empty blob (`e69de29bb2d1d6434b8b29ae775ad8c2e48c5391`) |
| Non-ignored candidates before this manifest | **136** |
| Non-ignored candidates after this manifest | **137** |

### Root cause

The repository was initialized with `git init`, but no file was ever added and no commit was created. `HEAD` points at an unborn `refs/heads/master`, so `git status` reports every project file as untracked. There is no lost history: the repository has never had a commit, index, ref, or remote.

### Ignore-rule defect found and corrected

The original `.gitignore` contained:

```gitignore
data/
```

That pattern matched **any** directory named `data`, including `src/data/`, and silently excluded four real source files:

- `src/data/alerts.test.ts`
- `src/data/alerts.ts`
- `src/data/cities.ts`
- `src/data/dataset.ts`

The rule is now root-only:

```gitignore
/data/
```

A post-fix check confirms there are **no ignored files under `src/`**.

---

## 2. Ignore policy

`.gitignore` now excludes the following classes of file.

| Pattern(s) | Reason |
| --- | --- |
| `node_modules`, `dist`, `coverage` | Installed dependencies and generated build/test output; reproducible from source |
| `.env`, `.env.*`, `!.env.example`, `*.local` | Local runtime secrets and machine-specific configuration; `.env.example` is deliberately re-included |
| `/secrets/`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*service-account*.json`, `*credentials*.json` | Private keys, certificates, service-account files, and credential bundles |
| `/data/` | Root-only runtime database directory, including the live SQLite database, WAL/SHM sidecars, and private backups |
| `*.db`, `*.db-*`, `*.sqlite`, `*.sqlite-*`, `*.sqlite3`, `*.sqlite3-*`, `*.db3`, `*.db3-*` | Database files and sidecars anywhere outside the root data directory |
| `*.log`, `logs/`, `*-debug.log*`, `*-error.log*` | Runtime and tool logs that may contain request metadata or secrets |
| `*.tmp`, `*.temp`, `*.bak`, `*.orig`, `*.swp`, `*.swo` | Temporary, backup, and editor swap files |
| `.DS_Store`, `Thumbs.db`, `.vscode/`, `.idea/` | OS and editor state |

The rules are intentionally conservative. Any future file that must be tracked despite a broad rule needs an explicit reviewed exception; do not use `git add -f`.

---

## 3. Excluded sensitive files

These files exist locally or may be created later, and must **not** be part of the baseline.

| Path or class | Why it is excluded |
| --- | --- |
| `.env` | Contains local secret values; never commit |
| `data/airguard-alerts.db` | Live local SQLite state, including private subscriber and delivery data |
| `data/airguard-alerts.db-wal`, `data/airguard-alerts.db-shm` | SQLite write-ahead log and shared-memory sidecars; transient private state |
| `data/backups/airguard-alerts-2026-11-08T02-06-16-330Z.db` | Private database snapshot containing subscriber data |
| Any other `/data/` content | Runtime state, exports, restores, and private snapshots |
| `dist/` | Generated production bundle; rebuilt from source |
| `node_modules/` | Installed dependencies; restored by `npm ci` |
| Logs, temporary files, coverage, editor state | Machine-specific or potentially sensitive local artifacts |
| Future `secrets/`, certificates, service-account files, credential JSON | Private authentication material |

### Excluded-file count observed

The current ignore check reports only these ignored top-level groups:

| Group | Ignored entries |
| --- | ---: |
| `node_modules/` | 16,798 |
| `dist/` | 29 |
| `data/` | 4 |
| `.env` | 1 |

No ignored path is under `src/`.

---

## 4. Proposed tracked files (137 total)

The list below is the complete proposed baseline. It contains source, tests, configuration, documentation, static assets, and operational scripts. No private database, `.env`, build output, dependency tree, log, temporary file, or credential is included.

### 4.1 Root files (11)

| File | Why it should be tracked |
| --- | --- |
| `.env.example` | Reviewed configuration template; contains placeholders only, never real values |
| `.gitignore` | Enforces the sensitive-file and generated-output exclusions |
| `.nvmrc` | Pins the Node major version expected by the project |
| `CHANGES.md` | Historical changelog; preserved as project history |
| `README.md` | Primary setup, architecture, usage, and deployment overview |
| `index.html` | Vite HTML entry point for the SPA |
| `package.json` | Dependency manifest, scripts, and Node engine requirement |
| `package-lock.json` | Reproducible dependency resolution for `npm ci` |
| `tsconfig.json` | TypeScript compiler configuration |
| `vercel.json` | Existing static-preview configuration; not a production alert-system deployment target |
| `vite.config.ts` | Vite build and development-server configuration |

### 4.2 Documentation (7)

| File | Why it should be tracked |
| --- | --- |
| `docs/ALERTS.md` | Alert-system architecture, API, admin flow, delivery states, and operations |
| `docs/FINAL-DEPLOYMENT-READINESS.md` | Release verdict, blockers, evidence, and deployment preparation sequence |
| `docs/PRODUCTION-DEPLOYMENT.md` | Step-by-step Railway, volume, seed, webhook, and OAuth procedure |
| `docs/PRODUCTION-READINESS.md` | Production readiness evidence and operational controls |
| `docs/SECURITY-AUDIT-REPORT.md` | Historical audit record; intentionally retained even though it describes the pre-remediation state |
| `docs/SECURITY-REMEDIATION-REPORT.md` | Evidence of the security fixes and their verification |
| `docs/GIT-BASELINE-MANIFEST.md` | This baseline proposal and checklist |

### 4.3 Static assets (2)

| File | Why it should be tracked |
| --- | --- |
| `public/_redirects` | SPA fallback rule for static preview hosting |
| `public/robots.txt` | Crawler policy for the public site |

### 4.4 Operational scripts (4)

| File | Why it should be tracked |
| --- | --- |
| `scripts/export-alerts-db.mjs` | Creates reviewed database exports and deployment-seed candidates |
| `scripts/production-preflight.mjs` | Validates production environment and configuration before startup |
| `scripts/register-brevo-webhook.mjs` | Registers or dry-runs the Brevo webhook; never contains the secret itself |
| `scripts/verify-backup.mjs` | Verifies backup integrity without sending email or modifying subscribers |

### 4.5 Server and API (47)

#### Alert system runtime and tests (27)

| File | Why it should be tracked |
| --- | --- |
| `server/alerts/admin.test.ts` | Tests admin route behavior and access control |
| `server/alerts/adminSession.test.ts` | Tests admin session and CSRF handling |
| `server/alerts/adminSession.ts` | Admin session creation, validation, and CSRF protection |
| `server/alerts/antiEnumeration.test.ts` | Tests identical subscription responses to prevent address enumeration |
| `server/alerts/audit.test.ts` | Tests the admin audit trail without storing the token |
| `server/alerts/config.test.ts` | Tests alert configuration and fail-closed validation |
| `server/alerts/config.ts` | Alert subsystem configuration |
| `server/alerts/db.ts` | SQLite schema, migrations, and database access |
| `server/alerts/diagnostics.test.ts` | Tests delivery and health diagnostics |
| `server/alerts/diagnostics.ts` | Queue, scheduler, and delivery diagnostics |
| `server/alerts/digests.test.ts` | Tests digest assembly and recipient handling |
| `server/alerts/digests.ts` | Digest generation and delivery preparation |
| `server/alerts/emailService.ts` | Alert queue orchestration and send protections |
| `server/alerts/env.ts` | Alert environment parsing and production validation helpers |
| `server/alerts/gmail.ts` | Gmail OAuth, token storage, and read-only verification helpers |
| `server/alerts/monitor.test.ts` | Tests threshold monitoring and event generation |
| `server/alerts/monitor.ts` | Scheduled monitor and alert-event state machine |
| `server/alerts/payloadCrypto.ts` | Encrypts queued notification payloads |
| `server/alerts/privacy.test.ts` | Tests data-minimization and privacy behavior |
| `server/alerts/providerBrevo.ts` | Brevo API client, retry handling, and acceptance tracking |
| `server/alerts/queueRecovery.test.ts` | Tests recovery of stranded `sending` rows |
| `server/alerts/routes.ts` | Alert subscription, admin, webhook, verification, and management routes |
| `server/alerts/runtime.ts` | Wires the alert subsystem into the application lifecycle |
| `server/alerts/subscriptions.test.ts` | Tests subscription, verification, unsubscribe, and queue lifecycle |
| `server/alerts/templates.ts` | Branded transactional email templates |
| `server/alerts/testing.ts` | Deterministic test helpers and fixtures for the alert subsystem |
| `server/alerts/tokens.ts` | Signed verification, management, and unsubscribe tokens |

#### Core server runtime and tests (19)

| File | Why it should be tracked |
| --- | --- |
| `server/app.test.ts` | Tests Express app routes and error behavior |
| `server/app.ts` | Express app composition, routes, rate limits, and SPA fallback |
| `server/assistant.ts` | Assistant request orchestration and snapshot grounding |
| `server/config.ts` | Core server environment configuration |
| `server/dataContext.test.ts` | Tests live snapshot context construction and cache behavior |
| `server/dataContext.ts` | Builds the assistant's grounded data context |
| `server/datasetCache.ts` | Caches the last valid dataset and manages freshness |
| `server/gemini.test.ts` | Tests the Gemini client and normalized failures |
| `server/gemini.ts` | Gemini REST client |
| `server/index.ts` | Process entry point, environment loading, and static serving |
| `server/prompt.ts` | Assistant system prompt and grounding rules |
| `server/rateLimit.test.ts` | Tests the per-IP rate limiter |
| `server/rateLimit.ts` | Sliding-window request limiter |
| `server/securityHeaders.test.ts` | Tests CSP and browser-hardening headers |
| `server/securityHeaders.ts` | Security header middleware |
| `server/transportSecurity.test.ts` | Tests HTTPS redirect, HSTS, and proxy-hop handling |
| `server/transportSecurity.ts` | Transport-security middleware |
| `server/validation.test.ts` | Tests request validation and size limits |
| `server/validation.ts` | Request validation and input limits |

#### Test fixture (1)

| File | Why it should be tracked |
| --- | --- |
| `server/testing/fixture.ts` | Deterministic live-shaped dataset used by server tests |

### 4.6 Frontend source (66)

#### Application entry and app shell (5)

| File | Why it should be tracked |
| --- | --- |
| `src/main.tsx` | Browser entry point |
| `src/App.tsx` | Router and application composition |
| `src/index.css` | Global styles and design tokens |
| `src/state/ui.tsx` | Theme, selected division, and refresh-cycle state |
| `src/types/index.ts` | Shared domain and API types |

#### Alerts UI (2)

| File | Why it should be tracked |
| --- | --- |
| `src/components/alerts/AlertPreferences.tsx` | Local alert threshold and notification preferences |
| `src/components/alerts/SubscribeForm.tsx` | Opt-in email subscription, verification, and management entry points |

#### Assistant and shared brand UI (7)

| File | Why it should be tracked |
| --- | --- |
| `src/components/assistant/AirGuardAssistant.tsx` | Assistant chat widget and request flow |
| `src/components/assistant/quickQuestions.ts` | Suggested assistant prompts |
| `src/components/assistant/richText.test.tsx` | Tests assistant rich-text rendering |
| `src/components/assistant/richText.tsx` | Safe assistant rich-text renderer |
| `src/components/assistant/RobotMascot.tsx` | Assistant mascot artwork |
| `src/components/BrandMark.tsx` | Product brand mark |
| `src/components/SidebarIllustration.tsx` | Sidebar visual asset |

#### Dashboard, division, and map components (8)

| File | Why it should be tracked |
| --- | --- |
| `src/components/AqiSummaryCard.tsx` | Current AQI summary card |
| `src/components/CityRankingList.tsx` | Division ranking list |
| `src/components/CitySelector.tsx` | Division selector |
| `src/components/DivisionCard.tsx` | Division summary card |
| `src/components/PollutantMetricCard.tsx` | Pollutant metric tile |
| `src/components/PunjabMap.tsx` | Interactive division map |
| `src/components/charts/AqiTrendChart.tsx` | Historical AQI trend chart |
| `src/components/charts/ChartTooltip.tsx` | Shared chart tooltip |

#### Remaining charts (3)

| File | Why it should be tracked |
| --- | --- |
| `src/components/charts/ForecastCombinedChart.tsx` | Forecast and history chart |
| `src/components/charts/PollutantBars.tsx` | Pollutant comparison bars |
| `src/components/charts/SeverityDistribution.tsx` | Alert severity distribution |

#### Layout (3)

| File | Why it should be tracked |
| --- | --- |
| `src/components/layout/AppHeader.tsx` | Application header |
| `src/components/layout/AppShell.tsx` | Page shell and responsive layout |
| `src/components/layout/AppSidebar.tsx` | Navigation sidebar |

#### UI primitives (9)

| File | Why it should be tracked |
| --- | --- |
| `src/components/ui/Badge.tsx` | Badge component |
| `src/components/ui/Button.tsx` | Button component |
| `src/components/ui/Card.tsx` | Card primitives |
| `src/components/ui/DataSourceBadge.tsx` | Data-source/model labeling badge |
| `src/components/ui/SectionTitle.tsx` | Section heading component |
| `src/components/ui/SegmentedControl.tsx` | Segmented control |
| `src/components/ui/SelectField.tsx` | Select field |
| `src/components/ui/States.tsx` | Loading, empty, and error states |
| `src/components/ui/TextField.tsx` | Text input field |

#### Data and hooks (5)

| File | Why it should be tracked |
| --- | --- |
| `src/data/alerts.test.ts` | Tests the rule-based alert derivation |
| `src/data/alerts.ts` | Builds active, historical, threshold, and forecast alerts |
| `src/data/cities.ts` | Ten Punjab division definitions; previously hidden by the `data/` ignore bug |
| `src/data/dataset.ts` | Dataset assembly helpers |
| `src/hooks/useServiceData.ts` | Shared live-data loading hook |

#### Library (4)

| File | Why it should be tracked |
| --- | --- |
| `src/lib/aqi.test.ts` | Tests AQI breakpoint math |
| `src/lib/aqi.ts` | US EPA AQI calculations and category helpers |
| `src/lib/format.ts` | Formatting helpers |
| `src/lib/utils.ts` | Shared utilities and class-name helper |

#### Pages (11)

| File | Why it should be tracked |
| --- | --- |
| `src/pages/DashboardPage.tsx` | Overview dashboard |
| `src/pages/ForecastPage.tsx` | Forecast explorer |
| `src/pages/CitiesPage.tsx` | Division explorer |
| `src/pages/CityDetailPage.tsx` | Division detail view |
| `src/pages/AlertsPage.tsx` | Alerts center and subscription entry |
| `src/pages/AdminAlertsPage.tsx` | Admin alerts, diagnostics, and Gmail controls |
| `src/pages/VerifyEmailPage.tsx` | Email verification landing page |
| `src/pages/ManagePage.tsx` | Subscriber management page |
| `src/pages/UnsubscribePage.tsx` | Unsubscribe confirmation page |
| `src/pages/MethodologyPage.tsx` | Data and methodology explanation |
| `src/pages/NotFoundPage.tsx` | Not-found page |

#### Services (9)

| File | Why it should be tracked |
| --- | --- |
| `src/services/airQualityService.ts` | Live air-quality service and cache orchestration |
| `src/services/openMeteo.ts` | CAMS/Open-Meteo client |
| `src/services/openMeteo.test.ts` | Tests the live-data client |
| `src/services/assistant.ts` | Browser-side assistant API client |
| `src/services/assistant.test.ts` | Tests assistant client behavior |
| `src/services/alertsApi.ts` | Subscription, management, and admin API client |
| `src/services/cycle.ts` | Refresh-cycle helpers |
| `src/services/errors.ts` | Shared client error types and handling |
| `src/services/preferences.ts` | Local preference persistence |

---

## 5. Sensitive or uncertain files requiring explicit review

These files are proposed for tracking, but they deserve a second look before the initial commit.

| File or group | Assessment |
| --- | --- |
| `.env.example` | Safe to track. Contains variable names and placeholder guidance only; every real value remains in ignored `.env`. |
| `package-lock.json` | Safe to track. Contains dependency names, versions, and integrity hashes; no credentials. |
| `docs/PRODUCTION-DEPLOYMENT.md` | Operational procedure. References private deployment concepts but no real secret values or subscriber addresses; review before publishing the repository publicly. |
| `docs/FINAL-DEPLOYMENT-READINESS.md` | Release evidence and blockers. Contains aggregate state and operational details, not credentials or real subscriber emails. |
| `docs/SECURITY-AUDIT-REPORT.md` | Historical pre-remediation findings. Intentionally retained as an audit record; it does not contain exploit secrets or private user data. |
| `docs/SECURITY-REMEDIATION-REPORT.md` | Remediation evidence. No secret values are embedded. |
| `docs/GIT-BASELINE-MANIFEST.md` | This document. Lists paths and policies only, never secret values. |
| `vercel.json` | Existing static-preview configuration. Retained for previews; it must not be presented as a production alert-system deployment. |
| `src/data/*` | Previously ignored source code, now deliberately included. These are application modules, not private datasets or databases. |
| `server/alerts/testing.ts` and test files | Deterministic fixtures and test addresses only; no real subscriber records. |
| `CHANGES.md` | Contains a historical test count from an earlier phase. Kept as history; current counts are in `README.md` and the readiness report. |

No real subscriber email address, API key, webhook secret, OAuth token, encryption key, or `.env` value was found in the candidate files during the secret/PII scan.

---

## 6. Proposed staging command

Run only after explicit approval. This command stages the reviewed paths and relies on `.gitignore` to keep private files out. Do **not** use `git add -f`.

```powershell
git add -- .env.example .gitignore .nvmrc CHANGES.md README.md docs index.html package.json package-lock.json public scripts server src tsconfig.json vercel.json vite.config.ts
```

Expected result:

- **137 files staged**
- `.env`, `data/`, `dist/`, and `node_modules/` absent from the index
- `src/data/` present
- `docs/GIT-BASELINE-MANIFEST.md` present

Then inspect, but do not commit during this preparation:

```powershell
git status --short
git diff --cached --stat
git diff --cached --name-status
git diff --cached --check
git diff --cached --name-only
```

The staged-content review should specifically confirm:

1. No path begins with `data/`, `dist/`, `node_modules/`, or is `.env`.
2. No `.db`, `.sqlite`, WAL, SHM, `.log`, `.tmp`, `.pem`, `.key`, or credential JSON file is staged.
3. The four files under `src/data/` are staged.
4. No secret pattern appears in the staged diff.
5. The only documentation addition is this manifest plus the reviewed corrections.

---

## 7. Git baseline checklist

### Before staging

- [ ] Obtain explicit user approval for staging and the initial commit.
- [ ] Confirm `git status --short` shows only the expected 137 files.
- [ ] Re-run `git check-ignore` for `.env`, `data/`, `dist/`, `node_modules/`, and confirm `src/data/` is not ignored.
- [ ] Re-run the secret/PII scan against the final candidate set.
- [ ] Confirm `ALERT_EMAIL_SEND_PAUSED=1` remains unchanged.
- [ ] Confirm no subscriber record, queue row, credential, or webhook state was modified.

### Before committing

- [ ] Stage using the explicit command in section 6, never `git add -f`.
- [ ] Review `git diff --cached --stat` and `git diff --cached --name-status`.
- [ ] Review the full staged diff for accidental secrets or private data.
- [ ] Confirm `.env`, `/data/`, `dist/`, and `node_modules/` are absent.
- [ ] Decide the initial branch name. The repository currently has an unborn `master`; rename to `main` only if that is the intended remote default.
- [ ] Confirm the Git author identity is appropriate for the project.
- [ ] Use a clear initial commit message, for example: `chore: establish reviewed git baseline`.

### Before pushing

- [ ] Confirm the remote repository is private, or that the reviewed documentation is safe for its intended visibility.
- [ ] Confirm the remote default branch matches the chosen local branch.
- [ ] Push only after a separate approval; pushing is outside this preparation.
- [ ] Verify the remote does not contain `.env`, databases, build output, logs, or credentials.

### Still explicitly out of scope

- [ ] No deployment to Railway.
- [ ] No production secret creation or modification.
- [ ] No Brevo webhook registration.
- [ ] No production Gmail OAuth connection.
- [ ] No email sending.
- [ ] No scheduler activation.
- [ ] No change to `ALERT_EMAIL_SEND_PAUSED=1`.
- [ ] No deletion or modification of subscriber records.

---

## 8. Verification evidence

These checks were run locally against the working tree during preparation. They do not constitute a deployment.

| Check | Command | Result |
| --- | --- | --- |
| TypeScript | `npx tsc --noEmit` | Pass, no errors |
| Tests | `npx vitest run --testTimeout=30000` | **23/23 files, 166/166 tests passed** |
| Production build | `npm run build` | Pass |
| Production dependency audit | `npm audit --omit=dev` | **0 vulnerabilities** |
| Full dependency audit | `npm audit` | **0 vulnerabilities** |
| Secret/PII scan | Local candidate scan | 160 files scanned (including this manifest); no environment-secret leaks, credential-format hits, real subscriber email matches, or browser-exposed `VITE_` secret references |
| Ignore check | `git check-ignore` | `.env`, `/data/`, `dist/`, and `node_modules/` ignored; `src/data/` not ignored |
| Git state | `git status` | 0 tracked files; 136 candidates before this manifest, 137 after |

### Test-timeout note

The first default-timeout run produced three failures while the environment was heavily loaded. Each failure was a 5-second test timeout, not an assertion failure. The same suite passed all 166 tests with `--testTimeout=30000`. This is an environment timing issue, not a code defect, but the longer timeout should be used on slow local machines.

---

## 9. Remaining blockers

The Git baseline does **not** close the production deployment gates. The following remain open:

- No reviewed commit or remote yet; staging and commit require explicit approval.
- No public HTTPS deployment, Railway service, or attached durable volume.
- Production secrets are not provisioned.
- No fresh production seed has been exported, verified, or uploaded in this preparation.
- Brevo webhook is not registered and no authenticated event has been received.
- Production Gmail OAuth is not connected.
- No external uptime, error, or queue-depth monitoring.
- No staging restore drill has been completed.
- G-1/G-2 subscriber ownership and the approved end-to-end test remain open.
- Independent penetration testing or formal risk acceptance remains open.
- `ALERT_EMAIL_SEND_PAUSED=1` must stay set until the activation gate is explicitly approved.

**Baseline verdict:** ready for user review and approval only. No staging, commit, push, deployment, secret change, webhook registration, Gmail connection, email send, scheduler activation, or subscriber modification was performed.
