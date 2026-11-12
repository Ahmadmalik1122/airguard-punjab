# AirGuard Punjab — Railway Deployment Implementation Plan

**Prepared:** 10 November 2026  
**Source baseline:** `1b70465add8db06cb979ea81d42a88eddc4f6def`  
**Status:** **Planning only.** No Railway project was created, no CLI was installed, no Git remote was configured, no deployment or push occurred, no secrets were provisioned or changed, no database was exported or uploaded, no webhook was registered, no Gmail account was connected, no email was sent, the scheduler was not activated, and `ALERT_EMAIL_SEND_PAUSED=1` remains unchanged.

This plan replaces ad-hoc Railway steps with a controlled runbook. Every phase has a dashboard configuration, commands where applicable, an expected result, a verification method, and a rollback path. Commands are written for later execution only; nothing in this document authorizes a production action.

---

## 0. Scope, assumptions, and hard gates

### 0.1 Target architecture

| Item | Target |
| --- | --- |
| Host | Railway Hobby |
| Project | One project, one environment (`production`) |
| Service | One Node.js service named `airguard-punjab` |
| Region | `asia-southeast1-eqsg3a` (Singapore), chosen once |
| Replicas | **1**, no multi-region replicas |
| Runtime | Node.js 24.x (`.nvmrc` + `package.json` engines) |
| Build | `npm ci && npm run build` |
| Start | `npm start` |
| Health check | `/api/health` |
| Persistent volume | Exactly one, mounted at `/data` |
| Database | `/data/airguard-alerts.db` |
| Scheduler | Disabled for the first deployment; one primary only after approval |
| Email | `ALERT_EMAIL_SEND_PAUSED=1` throughout deployment and testing |
| Public origin | Stable Railway HTTPS domain, or a custom domain fixed before OAuth/webhook setup |

### 0.2 Current-state facts

- The reviewed baseline commit exists and the working tree was clean before this planning document was added.
- The repository has **no Git remote**, so Railway cannot yet pull from a hosted repository. Creating a remote is a separate approved action and is not part of this plan.
- The Railway CLI is **not installed** in this workspace. This plan does not install it.
- No Railway project, service, volume, domain, secret, webhook, or OAuth grant exists from this preparation.
- `ALERT_EMAIL_SEND_PAUSED=1` is the required state for every deployment phase in this plan.
- The first deployment must use `ALERT_SCHEDULER_DISABLED=1`.
- No subscriber data may be exported, uploaded, modified, or deleted until the seed phase is explicitly approved.

### 0.3 Prerequisites that require separate approval

- [ ] A reviewed Git remote and branch are available for Railway to deploy.
- [ ] A Railway Hobby account with billing, 2FA, and an owner separate from the daily operator where possible.
- [ ] A stable HTTPS origin is chosen before Google OAuth and Brevo registration.
- [ ] A secret manager is available for independent production secrets.
- [ ] A Brevo account, verified sender, and transactional API key are ready.
- [ ] A Google Cloud project and dedicated Gmail test mailbox are ready.
- [ ] An external uptime/error monitoring provider is selected.
- [ ] The G-1/G-2 mailbox-ownership and approved-test gates are understood.
- [ ] Privacy/security ownership accepts that the SQLite volume and backups contain subscriber PII.

### 0.4 Non-negotiable safety invariants

1. Exactly one service and one replica.
2. Exactly one volume mounted at `/data`.
3. `ALERTS_DB_FILE=/data/airguard-alerts.db` in production.
4. `TRUST_PROXY_HOPS=1`; never `TRUST_PROXY=true`.
5. `ALERT_EMAIL_SEND_PAUSED=1` until explicit launch approval.
6. `ALERT_SCHEDULER_DISABLED=1` for the first smoke deployment.
7. No `PORT` variable; Railway injects it.
8. No secret with a `VITE_` prefix.
9. No live SQLite copy or WAL/SHM trio uploaded.
10. No production email, webhook registration, or Gmail connection before the relevant phase is approved.

---

## 1. Railway project and Node.js service configuration

### 1.1 Exact Railway dashboard configuration

1. Open **Railway Dashboard → New Project**.
2. Choose **Empty Project** initially, so no source-triggered deployment starts before the volume and seed are ready.
3. Rename the project to `airguard-punjab-production`.
4. Confirm the environment is `production` (not a PR environment).
5. Create a service named `airguard-punjab`.
6. Open **Service → Settings → Region** and select **Southeast Asia Metal — Singapore (`asia-southeast1-eqsg3a`)**.
7. Leave the service on **one region**. Do not enable multi-region.
8. Do not connect the Git repository yet. The source connection happens after the volume and seed are staged.
9. Confirm there is no `Dockerfile`, `railway.json`, `railway.toml`, or `nixpacks.toml` being used. The repository does not currently contain one; this plan is dashboard-managed.
10. Leave any **Config-as-Code** or pre-deploy command blank. Railway config-as-code is deprecated in favour of Infrastructure as Code, and a pre-deploy command cannot rely on a mounted volume.

**Dashboard field summary**

| Dashboard area | Value |
| --- | --- |
| Project | `airguard-punjab-production` |
| Environment | `production` |
| Service | `airguard-punjab` |
| Region | `asia-southeast1-eqsg3a` (Singapore) |
| Builder | Railpack (default) |
| Root directory | `/` |
| Build command | `npm ci && npm run build` |
| Start command | `npm start` |
| Healthcheck path | `/api/health` |
| Healthcheck timeout | `300` seconds |
| Restart policy | `ON_FAILURE`, maximum 10 retries |
| Replicas | `1` |
| Volume mount | `/data` |
| Public networking | One HTTPS Railway domain; custom domain optional but must be final before OAuth/webhook setup |
| Pre-deploy command | Empty |
| Config-as-code file | None |

### 1.2 Commands where applicable

These commands are for the later execution phase. Do not install the CLI during planning.

```powershell
# Optional later CLI verification, only after approval and installation.
railway --version
railway login
railway link
railway status
```

If the dashboard-only path is used, these commands are not required.

### 1.3 Expected result

- A Railway Hobby project and one empty Node service exist.
- The service is in Singapore.
- No public deployment has started.
- No volume is attached yet.
- No production variables or secrets exist yet.

### 1.4 Verification method

- Dashboard: the project canvas shows one service and the correct environment.
- Service → Settings: region is Singapore, replicas are 1, and no source is connected.
- No deployment appears in the Deployments tab yet.
- Confirm no `PORT` variable exists in the Variables tab.

### 1.5 Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| Wrong region selected with a future volume | Choose Singapore now. Changing region later migrates the volume and causes downtime. Delete the empty service/project before data exists if the region is wrong. |
| Accidental first deploy starts before seed import | Use an Empty Project/Service and do not connect source yet. If a deploy starts, stop it before the volume or database is created. |
| Config-as-code overrides dashboard settings | Do not add `railway.json` or `railway.toml`. Verify the deployment details show the dashboard values. |
| Service naming drift | Keep `airguard-punjab` in all runbooks and monitoring labels. |

---

## 2. Build command: `npm ci && npm run build`

### 2.1 Exact Railway dashboard configuration

1. Open **Service → Settings → Build**.
2. Set **Builder** to `Railpack` (default).
3. Set **Build Command** exactly to:

   ```text
   npm ci && npm run build
   ```

4. Leave **Root Directory** at `/`.
5. Do not add a Dockerfile or build-command override file.
6. Keep watch paths at the default unless a later monorepo change requires otherwise.

**Build-time npm caveat:** Railway makes service variables available to the build. If `NODE_ENV=production` is visible during `npm ci`, npm may omit devDependencies, but `tsc` and `vite` are devDependencies. Set the non-secret service variable `NPM_CONFIG_INCLUDE=dev` to ensure the required build command installs the build toolchain. If the build log shows `tsc` or `vite` missing, this is the first fix. Do not weaken the runtime `NODE_ENV=production`.

### 2.2 Commands where applicable

Local pre-check before any Railway build:

```powershell
npm ci
npm run build
```

Later Railway build log should show Node 24, `npm ci`, TypeScript checking, Vite bundling, and `dist/index.html`.

### 2.3 Expected result

- Build completes successfully.
- `dist/index.html` and hashed assets exist.
- No test suite runs during the production build; the release gate is separate.
- The build uses the lockfile, not a floating dependency resolution.

### 2.4 Verification method

- Railway build log ends with a successful deployable image.
- `dist/index.html` is present in the build output.
- The build log reports Node 24.x.
- Local `npm run build` has previously passed; repeat the local gate before the approved build.

### 2.5 Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| `NODE_ENV=production` omits devDependencies | Set `NPM_CONFIG_INCLUDE=dev`; verify build log. If still failing, use `npm ci --include=dev && npm run build` as a documented, reviewed deviation. |
| Lockfile drift or missing lockfile | Commit `package-lock.json`; `npm ci` is mandatory. Do not use `npm install` in Railway. |
| Build memory/time exhaustion | Check build logs; reduce build concurrency only if necessary. Do not remove TypeScript checking. |
| Bad build reaches deploy | `npm run build` failing prevents deployment. Roll back to the previous successful deployment if a build unexpectedly starts. |

---

## 3. Start command: `npm start`

### 3.1 Exact Railway dashboard configuration

1. Open **Service → Settings → Deploy**.
2. Set **Start Command** exactly to:

   ```text
   npm start
   ```

3. Leave **Pre-deploy Command** empty.
4. Leave **Custom Start Command** or any equivalent override unset elsewhere.
5. Do not set `PORT`; Railway injects it and the server reads `process.env.PORT`.
6. Set `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=15` in the Variables tab so the app receives SIGTERM and can close SQLite cleanly before Railway sends SIGKILL.

`npm start` runs `tsx server/index.ts`. `tsx` is a production dependency, so it remains available after `npm ci`.

### 3.2 Commands where applicable

Local equivalent after build:

```powershell
$env:NODE_ENV='production'
$env:PORT='8787'
npm start
```

Do not run the local production command against production secrets. Use local test values only.

### 3.3 Expected result

Deploy log should include:

```text
[api] AirGuard backend listening on http://localhost:<PORT>
[api] Gemini model: <model>
[api] Email alerts: provider=brevo configured role=primary scheduler=disabled/enabled
[api] Serving built frontend from .../dist
```

### 3.4 Verification method

- Railway deployment reaches `Active`, not `Crashed`.
- Log shows the injected `PORT`, not a hard-coded port.
- Log shows `role=primary`.
- Log shows `scheduler=disabled` for the first deployment.
- Health endpoint responds through the public HTTPS domain.
- On SIGTERM/restart, the log shows a clean shutdown and no SQLite corruption or lock error.

### 3.5 Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| Start command overridden by config file | Keep `railway.json`/`railway.toml` absent; verify deployment details. |
| App fails because `tsx` is missing | Confirm `tsx` is in `dependencies`, not only devDependencies; `npm ci` must install it. |
| Hard-coded port | Do not set `PORT`; verify log uses Railway's value. |
| Abrupt SIGKILL during write | Set `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=15`; the app has a 2-second shutdown guard. If corruption occurs, stop and restore a verified backup. |

---

## 4. Health check: `/api/health`

### 4.1 Exact Railway dashboard configuration

1. Open **Service → Settings → Deploy**.
2. Set **Healthcheck Path** to `/api/health`.
3. Set **Healthcheck Timeout** to `300` seconds.
4. Keep the healthcheck port on the Railway-injected `PORT`; do not set a custom target port unless a later architecture change requires it.
5. Do not use `/api/assistant/health` as the Railway health check.

Railway uses `healthcheck.railway.app` for deployment health checks. The app does not restrict that hostname.

### 4.2 Commands where applicable

```powershell
curl.exe -fsS https://<stable-domain>/api/health
curl.exe -sSI https://<stable-domain>/api/health
```

### 4.3 Expected result

HTTP `200` with JSON equivalent to:

```json
{
  "ok": true,
  "service": "airguard-punjab",
  "alertsDatabase": "ready"
}
```

The endpoint is intentionally minimal: no keys, addresses, queue counts, or scheduler details. A database failure returns `503` with `"alertsDatabase":"unavailable"`.

### 4.4 Verification method

- Railway marks the deployment `Active` only after a `2xx` health response.
- `curl.exe` returns `200` and `"alertsDatabase":"ready"`.
- Response includes `Cache-Control: no-store`.
- Response includes the security headers described in section 13.
- The health URL is exempt from the HTTP→HTTPS redirect, so the platform probe works over the private network.

### 4.5 Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| Health is green while the database is empty | Health only proves readability, not seed correctness. Verify admin counts in section 10. |
| Health returns `503` | Check DB path, volume mount, permissions, and startup logs. Do not route traffic to the new deployment; roll back to the previous deployment if needed. |
| Health check treated as continuous monitoring | Railway checks it only during deployment. Configure external monitoring in section 13. |
| Custom target port misconfigured | Leave the target port on `PORT`; do not hard-code 8787. |

---

## 5. Persistent volume mounted at `/data`

### 5.1 Exact Railway dashboard configuration

1. Open the project canvas.
2. Use **Command Palette (`Ctrl/Cmd + K`) → Create Volume**, or right-click the canvas and choose the volume option.
3. Attach the volume to `airguard-punjab`.
4. Set the **Mount Path** to `/data`.
5. Keep the default Hobby volume size for the initial deployment; resize later only after monitoring usage.
6. Do not create a second volume.
7. Do not attach the volume to more than one service.
8. Do not add replicas. Railway does not support replicas with volumes.
9. Confirm Railway exposes `RAILWAY_VOLUME_MOUNT_PATH=/data` automatically. Do not define it manually.

### 5.2 Commands where applicable

Later volume inspection, only after approval:

```powershell
railway volume list
railway volume files list /
railway volume browse /
```

If the CLI syntax differs, use the syntax shown by `railway volume --help` or the equivalent dashboard volume browser.

### 5.3 Expected result

- One volume is attached to `airguard-punjab`.
- Mount path is exactly `/data`.
- `RAILWAY_VOLUME_MOUNT_PATH=/data` is present at runtime.
- `/data` survives deploys and restarts.
- No database is written to `/app/data` or any ephemeral path.

### 5.4 Verification method

- Dashboard shows the volume attached to the service with mount path `/data`.
- In a service shell:

  ```bash
  echo "$RAILWAY_VOLUME_MOUNT_PATH"
  df -h /data
  ls -la /data
  ```

  Expected: `/data`, a mounted filesystem, and the database only after the seed import.
- Confirm the app log reads `ALERTS_DB_FILE=/data/airguard-alerts.db` indirectly via successful health and admin counts.

### 5.5 Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| Volume mounted at `/app/data` or another path | The database would be ephemeral or outside the expected path. Stop, correct the mount path, and reseed. Do not continue. |
| Multiple volumes or services | Use one volume and one service. Detach/delete only after a verified backup. |
| Volume deletion | Railway queues deletion and can permanently remove it after 48 hours. Never delete the volume during rollback; restore from backup instead. |
| Replicas with a volume | Railway blocks this and SQLite cannot support it. Keep replicas at 1. |
| Permission error on the volume | If the deploy log shows `SQLITE_CANTOPEN` and the image runs as non-root, use Railway's documented `RAILWAY_RUN_UID=0` remedy only after review; record the security trade-off. |

---

## 6. SQLite database path: `/data/airguard-alerts.db`

### 6.1 Exact Railway dashboard configuration

1. Open **Service → Variables**.
2. Add:

   ```ini
   ALERTS_DB_FILE=/data/airguard-alerts.db
   ```

3. Do not set a relative path such as `data/airguard-alerts.db`.
4. Do not place the database under `/app`, `/tmp`, or a build-time directory.
5. Do not set `RAILWAY_VOLUME_MOUNT_PATH`; Railway provides it.
6. Do not upload `.db-wal` or `.db-shm` sidecars as part of the seed.

At runtime, SQLite creates `/data/airguard-alerts.db-wal` and `.db-shm` automatically. Those are expected sidecars, not separate deployment artifacts.

### 6.2 Commands where applicable

```bash
# Run in the Railway service shell after deployment.
printf '%s\n' "$ALERTS_DB_FILE"
ls -la /data
```

Expected while running: `airguard-alerts.db`, plus WAL/SHM sidecars. Before first start after import, only the single `.db` file should exist.

### 6.3 Expected result

- The app creates or opens exactly `/data/airguard-alerts.db`.
- The health endpoint reports `"alertsDatabase":"ready"`.
- Admin counts match the imported seed.
- No database file appears in ephemeral container paths.

### 6.4 Verification method

- `npm run deploy:preflight -- --check-database` in the service shell passes.
- The preflight verifies the path is absolute and under `RAILWAY_VOLUME_MOUNT_PATH`.
- `/data/airguard-alerts.db` exists and has non-zero size.
- `npm run backup:verify -- /data/airguard-alerts.db` opens it read-only and reports `integrity: "ok"`.
- Admin counts match the expected seed counts.

### 6.5 Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| Missing `ALERTS_DB_FILE` | The app falls back to `data/airguard-alerts.db` on ephemeral storage. Preflight must fail; do not deploy. Fix the variable and reseed. |
| Wrong absolute path | Creates a new empty database. Stop, correct the path, restore the verified seed or volume backup. |
| Database outside the volume | Data is lost on redeploy. Fix the mount/path before writing production data. |
| Manual live-file copy | Never copy a live WAL database. Use `VACUUM INTO` or a Railway volume backup. |
| Key rotation after data exists | Do not rotate `ALERT_PAYLOAD_ENCRYPTION_KEY` or `GMAIL_TOKEN_ENCRYPTION_KEY` without the documented rotation procedure; old queued payloads/tokens may become unreadable. |

---

## 7. Single-replica requirement

### 7.1 Exact Railway dashboard configuration

1. Open **Service → Settings → Scale**.
2. Set **Replicas** to `1`.
3. Do not add a second region.
4. Do not enable horizontal scaling.
5. Do not create a second service pointing at the same volume or database.
6. Do not use PR environments with the production volume.
7. Keep the production service on the sole `primary` role.

### 7.2 Commands where applicable

Later verification in the service shell:

```bash
ps -ef | grep -E 'tsx|node' | grep -v grep
```

Expected: one application process tree for the deployment, not multiple independent schedulers.

### 7.3 Expected result

- Exactly one application instance serves `/api/*` and the SPA.
- Exactly one scheduler owner when the scheduler is eventually enabled.
- Admin sessions, rate limiters, and the SQLite writer are not split across instances.

### 7.4 Verification method

- Dashboard shows `Replicas: 1`.
- Metrics show one service instance.
- Logs show one startup sequence per deployment.
- Admin stats show one scheduler state and one `lastAttemptAt` timeline.
- No duplicate email or scheduler log lines appear after a queue run.
- Railway volume constraints remain in place; no replica option is enabled.

### 7.5 Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| Accidental horizontal scaling | Immediately return replicas to 1, set scheduler disabled, and pause email. Verify no duplicate sends. |
| Two schedulers against one SQLite file | The in-flight guard is process-local, not distributed. Never run two scheduler-enabled instances. |
| Rate-limit/session inconsistency | In-memory limiters and sessions require one instance. Do not scale without a shared store and distributed scheduler lock. |
| PR environment using production data | Never attach the production volume to PR/staging. Use a separate staging volume and separate secrets. |

---

## 8. Production environment variables and secret requirements

### 8.1 Exact Railway dashboard configuration

1. Open **Service → Variables**.
2. Use **RAW Editor** for the initial bulk entry.
3. Add every required variable below.
4. After entry, use the three-dot menu on each secret and choose **Seal**. Sealed values are hidden from the UI and CLI output.
5. Keep a recoverable copy in the approved secret manager before sealing; sealed variables cannot be unsealed or retrieved later.
6. Do not add any `VITE_`-prefixed secret.
7. Do not add `PORT`.
8. Do not add `RAILWAY_VOLUME_MOUNT_PATH`.

**Required runtime and platform variables**

```ini
NODE_ENV=production
SERVE_DIST=1
TRUST_PROXY_HOPS=1
ALERT_PROCESS_ROLE=primary
ALERTS_DB_FILE=/data/airguard-alerts.db

# First smoke deployment only. Set to 0 only on the sole primary after approval.
ALERT_SCHEDULER_DISABLED=1

# Must remain 1 throughout deployment and testing.
ALERT_EMAIL_SEND_PAUSED=1

# Choose the final stable origin before OAuth/webhook registration.
APP_BASE_URL=https://<stable-domain>

# Railway platform tuning: allow a clean SIGTERM shutdown for SQLite.
RAILWAY_DEPLOYMENT_DRAINING_SECONDS=15

# Build-time guard: install devDependencies for tsc/vite even if NODE_ENV=production.
NPM_CONFIG_INCLUDE=dev
```

**Assistant and email provider**

```ini
GEMINI_API_KEY=<secret>
GEMINI_MODEL=gemini-3.5-flash
GEMINI_TIMEOUT_MS=45000
ASSISTANT_RATE_LIMIT=15
ASSISTANT_DATA_CACHE_MS=300000

EMAIL_PROVIDER=brevo
EMAIL_API_KEY=<secret>
EMAIL_FROM_ADDRESS=<verified-brevo-sender>
EMAIL_FROM_NAME=AirGuard Punjab
BREVO_WEBHOOK_SECRET=<independent-random-secret-at-least-32-characters>
```

**Independent security secrets**

```ini
EMAIL_VERIFICATION_TOKEN_SECRET=<independent-32-byte-random-secret>
EMAIL_UNSUBSCRIBE_TOKEN_SECRET=<independent-32-byte-random-secret>
ADMIN_TOKEN=<independent-long-random-token>
ALERT_PAYLOAD_ENCRYPTION_KEY=<independent-32-byte-random-secret>
```

`ALERT_PAYLOAD_ENCRYPTION_KEY` is required in production. Without it, production startup fails closed because queued payloads would otherwise be stored in plaintext.

**Gmail read-only verification**

```ini
GMAIL_CLIENT_ID=<secret>
GMAIL_CLIENT_SECRET=<secret>
GMAIL_REDIRECT_URI=https://<stable-domain>/api/alerts/gmail/callback
GMAIL_TOKEN_ENCRYPTION_KEY=<independent-32-byte-random-secret>
ALERT_TEST_RECIPIENT=<approved-connected-gmail-mailbox>
```

`GMAIL_TOKEN_ENCRYPTION_KEY` is required whenever Gmail verification is enabled, and the deployment preflight requires it. Do not reuse any other secret.

**Recommended pinned alert settings**

```ini
ALERT_MONITOR_INTERVAL_MS=900000
ALERT_DATA_STALE_MS=10800000
ALERT_CONFIRM_READINGS=2
ALERT_WARNING_AQI=151
ALERT_CRITICAL_AQI=201
ALERT_HYSTERESIS_AQI=10
ALERT_COOLDOWN_MS=21600000
ALERT_MAX_ATTEMPTS=5
ALERT_DAILY_EMAIL_LIMIT=300
ALERT_RETENTION_DAYS=90
ALERT_AUDIT_RETENTION_DAYS=365
ADMIN_SESSION_TTL_MS=28800000
ADMIN_SESSION_IDLE_MS=1800000
```

### 8.2 Secret generation and handling

Generate each secret independently:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run this separately for:

- `ADMIN_TOKEN`
- `EMAIL_VERIFICATION_TOKEN_SECRET`
- `EMAIL_UNSUBSCRIBE_TOKEN_SECRET`
- `BREVO_WEBHOOK_SECRET`
- `ALERT_PAYLOAD_ENCRYPTION_KEY`
- `GMAIL_TOKEN_ENCRYPTION_KEY`

Use the provider-issued values for:

- `EMAIL_API_KEY` (Brevo)
- `GEMINI_API_KEY` (Google AI Studio)
- `GMAIL_CLIENT_ID` / `GMAIL_CLIENT_SECRET` (Google Cloud OAuth client)

Never reuse a generated value across roles. Store each value with a label, creation date, owner, and rotation note in the secret manager.

### 8.3 Expected result

- All required variables are present in the `production` environment.
- Secrets are sealed and not visible in logs, the UI, or CLI output.
- `NODE_ENV=production`, `SERVE_DIST=1`, and `TRUST_PROXY_HOPS=1` are set.
- No `PORT` or `VITE_`-prefixed variable exists.
- `ALERT_EMAIL_SEND_PAUSED=1` and `ALERT_SCHEDULER_DISABLED=1` are set for the first deployment.

### 8.4 Verification method

Run in the Railway service shell after the first smoke deployment:

```powershell
npm run deploy:preflight -- --check-database
```

Expected for the smoke deployment:

- `Mode: preparation`
- valid public HTTPS origin
- `Scheduler: disabled`
- `TRUST_PROXY_HOPS` valid
- database exists under the Railway volume mount
- no placeholder sender/test address
- no `VITE_` secret
- `Preflight passed.`

Do not print variable values. The preflight prints names, state, and URLs only. For launch mode, run `npm run deploy:preflight -- --launch --check-database` only when the scheduler is intentionally enabled.

### 8.5 Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| Weak or reused secret | Runtime rejects secrets shorter than 32 characters or with fewer than 10 distinct characters. Regenerate independently before deploying. |
| `ALERT_PAYLOAD_ENCRYPTION_KEY` missing | Production startup fails closed. Add the key before deploy; do not disable the check. |
| Gmail enabled without its encryption key | Startup/preflight fails closed. Add the dedicated key or disable Gmail variables. |
| Build fails because devDependencies were omitted | Set `NPM_CONFIG_INCLUDE=dev`; verify the build log. |
| Sealed value lost | Restore from the secret manager. There is no Railway retrieval path. If lost and no backup exists, rotate the secret and accept the affected state. |
| Rotating payload/Gmail keys | Old queued payloads may become undecryptable and Gmail tokens must be reconnected. Do not rotate during deployment. |
| Secret appears in logs | Stop, treat as exposed, rotate the affected secret, and redeploy. Never paste secrets into tickets or chat. |

---

## 9. `TRUST_PROXY_HOPS` configuration

### 9.1 Exact Railway dashboard configuration

1. Open **Service → Variables**.
2. Set:

   ```ini
   TRUST_PROXY_HOPS=1
   ```

3. Do not set `TRUST_PROXY=true` or legacy `TRUST_PROXY=1`.
4. Do not set `TRUST_PROXY_HOPS=0` in production.
5. If another trusted proxy or CDN is added later, stop and recalculate the exact hop count before redeploying.

Railway terminates TLS at its edge and forwards the request. One numeric hop tells Express to trust that edge, not arbitrary client-supplied `X-Forwarded-*` headers. Health probes are exempt from the app-level HTTPS redirect so Railway can probe over its private network.

### 9.2 Commands where applicable

```powershell
curl.exe -sS -o NUL -D - http://<stable-domain>/api/assistant/health
curl.exe -sSI https://<stable-domain>/api/health
```

Expected:

- HTTP request returns `308` with the HTTPS origin.
- HTTPS health response includes `Strict-Transport-Security`.
- No redirect loop.
- Client IPs in admin audit/rate-limit behavior are public client addresses, not the Railway edge address.

### 9.3 Expected result

- HTTPS requests are recognized as secure.
- Plain HTTP requests redirect exactly once to HTTPS, except `/api/health`.
- Rate limiting sees individual clients, not one shared proxy IP.
- HSTS is emitted only on secure responses.

### 9.4 Verification method

- `curl.exe` checks above.
- Admin audit log shows `admin.login` / `admin.auth.failed` entries with a public client IP.
- A spoofed `X-Forwarded-For` header from the client does not reset the rate-limit identity.
- Browser network panel shows all application/API requests over HTTPS.
- `npm run deploy:preflight -- --check-database` accepts the hop count.

### 9.5 Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| `TRUST_PROXY_HOPS=0` | HTTPS requests may be seen as insecure, causing redirect loops and incorrect rate limiting. Restore `1`. |
| Blanket `true` | Allows client IP/protocol spoofing. Never use it. |
| Additional proxy/CDN | Hop count must change and be retested. If misconfigured, redeploy the known-good configuration. |
| Redirect loop after a bad change | Confirm Railway still serves HTTPS, temporarily set `ENFORCE_HTTPS=0` only as an emergency edge-enforced fallback, correct the hop count, redeploy, then remove the override. |
| HSTS `includeSubDomains` affects other subdomains | Confirm every subdomain of the chosen domain is HTTPS-only. Use a dedicated domain/subdomain if needed. |

---

## 10. Initial scheduler-disabled deployment

### 10.1 Exact Railway dashboard configuration

For the first smoke deployment:

```ini
ALERT_PROCESS_ROLE=primary
ALERT_SCHEDULER_DISABLED=1
ALERT_EMAIL_SEND_PAUSED=1
```

1. Keep the volume attached at `/data`.
2. Keep replicas at `1`.
3. Keep the healthcheck at `/api/health`.
4. Connect the reviewed Git repository only after the volume and seed are staged.
5. Trigger one deployment.
6. Do not enable the scheduler.
7. Do not change the send pause.

### 10.2 Commands where applicable

After the deployment is `Active`:

```powershell
curl.exe -fsS https://<stable-domain>/api/health
```

In the Railway service shell:

```bash
npm run deploy:preflight -- --check-database
```

### 10.3 Expected result

- Deployment reaches `Active`.
- `/api/health` returns `200` and `"alertsDatabase":"ready"`.
- Admin panel shows:
  - scheduler disabled
  - email queue paused
  - database ready
  - no Gmail connection unless section 14 has been completed
  - expected subscriber/event counts from the seed
  - no unexpected queued, sending, or retry rows
- Scheduler logs show no tick/run.
- No email is sent.

### 10.4 Verification method

1. Health endpoint returns 200 and database ready.
2. Admin sign-in succeeds with the admin session flow.
3. Admin stats show `scheduler.disabled=true` and queue paused.
4. Counts match the reviewed seed, not an empty database.
5. `monitor_runs` has no new rows after the deployment window.
6. No Brevo send logs or queue attempt logs appear.
7. Railway logs show one process and one startup sequence.
8. `npm run deploy:preflight -- --check-database` passes with the expected disabled-scheduler warning.

### 10.5 Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| Empty database appears healthy | Stop and re-import the verified seed. Health alone is not proof of correct data. |
| Scheduler accidentally enabled | Set `ALERT_SCHEDULER_DISABLED=1`, keep email paused, redeploy, and verify no scheduler ticks occurred. |
| Unexpected queued/sending rows | Do not enable the scheduler. Inspect queue counts; preserve rows for investigation; restore the seed only if corruption is confirmed. |
| Wrong domain/health path | Fix the domain/path and redeploy. Do not proceed to OAuth/webhook setup. |
| Deployment crashes on startup | Read logs for missing/weak secrets or DB permissions. Roll back to the previous deployment; do not bypass production checks. |

---

## 11. Production seed export and secure import procedure

> **Do not execute this phase during planning.** It contains private subscriber data.

### 11.1 Exact Railway dashboard configuration

There is no dashboard setting for export. The import uses the service volume:

1. Keep the service **stopped** while replacing an existing database.
2. Open the volume's file-management interface, or use the later CLI volume file commands.
3. Upload only the single verified `.db` snapshot; do not upload `.db-wal`, `.db-shm`, a zip of the live database, or multiple snapshots.
4. Do not attach the seed to an issue, chat, email, public bucket, or repository.

### 11.2 Export and verify locally

Preconditions:

- `ALERT_EMAIL_SEND_PAUSED=1`.
- No subscriber or queue mutation is planned.
- The selected output path is outside the repository and does not already exist.
- The snapshot is treated as PII from the moment it is created.

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$seed = Join-Path $env:TEMP "airguard-alerts-production-seed-$stamp.db"

npm run db:export -- --deployment-seed --output="$seed"
npm run backup:verify -- "$seed"
Get-FileHash -Algorithm SHA256 "$seed"
```

Expected:

- Export prints `Deployment seed: yes`.
- `PRAGMA integrity_check = ok`.
- Foreign-key errors: 0.
- Pending email and pending placeholder counts: 0.
- Real consent/profile rows and alert-event history remain.
- Local rendered payloads, token hashes, digests, Gmail credentials, delivery tests, provider events, and reserved-domain placeholder subscribers are removed from the copy only.
- The live database is unchanged.

**Known residual issue:** deployment-seed mode currently retains `audit_log` and `monitor_runs` rows. Before import, either:

- perform a reviewed copy-only cleanup of those two tables, or
- record explicit risk acceptance that local admin/IP metadata will be present in production.

Example copy-only cleanup, after confirming the path is the seed copy and not the live database:

```powershell
node --input-type=module -e "import { DatabaseSync } from 'node:sqlite'; const p=process.env.AIRGUARD_SEED_PATH; const db=new DatabaseSync(p); db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE; DELETE FROM audit_log; DELETE FROM monitor_runs; COMMIT; VACUUM;'); db.close();"
```

Set `AIRGUARD_SEED_PATH` privately in the shell before running it. Re-run `npm run backup:verify -- "$seed"` afterward. Never run this against the live database.

### 11.3 Secure import

1. Confirm the Railway service is **stopped** and no process has the database open.
2. Confirm the destination is `/data/airguard-alerts.db` (volume-relative upload path `/airguard-alerts.db`).
3. Upload the verified snapshot:

   ```powershell
   railway volume files list /
   railway volume files upload "<path-to-verified-seed>.db" /airguard-alerts.db
   railway volume files list /
   ```

4. Do not upload sidecars.
5. Verify the remote file:

   ```bash
   # In the service shell, when available.
   ls -l /data/airguard-alerts.db
   sha256sum /data/airguard-alerts.db
   ```

   Compare the remote SHA-256 with the local `Get-FileHash` value. Do not paste hashes into public places if they are combined with PII metadata.

6. Start the service only after the file is present and verified.

### 11.4 Expected result

- One `/data/airguard-alerts.db` file exists on the volume.
- Its SHA-256 matches the verified local snapshot.
- No WAL/SHM files are uploaded.
- On first start, SQLite creates its own WAL/SHM sidecars.
- Health is ready and admin counts match the reviewed seed.

### 11.5 Verification method

- Local `npm run backup:verify -- "$seed"` passes.
- Remote `sha256sum` matches local hash.
- `GET /api/health` returns `"alertsDatabase":"ready"`.
- Admin subscriber/event counts match the expected values.
- Queue shows 0 pending/sending/retry rows.
- No placeholder subscriber or placeholder pending notification remains.
- No Gmail credential row is present in the imported seed.

### 11.6 Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| Uploading the live DB instead of a deployment seed | Stop; delete only the bad imported volume file after a backup; regenerate a proper seed. Never use a public channel. |
| Uploading WAL/SHM or a zipped live database | Stop; replace with the single verified `.db`; treat the upload as an incident if exposed. |
| Overwriting an open SQLite file | Keep the service stopped before upload. If already open, stop, preserve a backup, and re-import. |
| Seed retains unwanted audit/monitor metadata | Use the copy-only cleanup or record risk acceptance before import. |
| Wrong database imported | Stop, restore the previous volume backup, and import the correct seed. Do not delete subscribers. |
| PII exposure | Revoke access, delete exposed copies according to incident policy, rotate any exposed credentials, and record the incident. |

---

## 12. Backup and restore verification

### 12.1 Exact Railway dashboard configuration

1. Open **Service → Backups**.
2. Enable a **Daily** schedule. Railway keeps daily backups for 6 days.
3. Enable a **Weekly** schedule. Railway keeps weekly backups for 27 days.
4. Optionally enable **Monthly** for 89-day retention if the privacy policy permits.
5. Create one **manual backup** before the first scheduler/queue change and before every schema/migration change.
6. Confirm backups are stored in the same project and environment.
7. Do not delete the previous volume during a restore; Railway retains it while staging the restored volume.
8. Monitor volume usage; manual backups are limited to 50% of the volume capacity.

### 12.2 Logical backup command

Run in the Railway service shell while the app is running and email is paused:

```bash
mkdir -p /data/backups
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
npm run db:export -- --output="/data/backups/airguard-alerts-$STAMP.db"
npm run backup:verify -- "/data/backups/airguard-alerts-$STAMP.db"
```

`VACUUM INTO` creates a consistent snapshot without a plain live-file copy. Treat the output as PII. Do not run the deployment-seed flag for a backup; that mode is for deployment, not recovery.

### 12.3 Restore drill

Use a separate staging environment/service and a separate volume. Never point staging at the production database.

1. Download or copy a verified backup into the staging volume using a private channel.
2. Start staging with `ALERT_SCHEDULER_DISABLED=1` and `ALERT_EMAIL_SEND_PAUSED=1`.
3. Confirm `/api/health` reports `"alertsDatabase":"ready"`.
4. Verify table counts and a test subscriber record.
5. Do not send real email. Record the result without exposing PII.
6. Destroy the staging copy according to policy after the drill.

For a production restore, use **Service → Backups → Restore**, review the staged change, verify the new volume, and then deploy. Railway restores into the same project + environment; cross-environment restore is not supported.

### 12.4 Expected result

- Railway daily/weekly backups appear with recent timestamps.
- Logical backup verification prints `integrity: "ok"` and non-PII counts.
- Staging starts against the restored copy and reports database ready.
- A test subscriber can be verified in staging without any production email.
- Production queue remains paused throughout.

### 12.5 Verification method

- Dashboard backup list shows daily/weekly schedules and the manual backup.
- `npm run backup:verify -- "<path>"` reports `integrity: "ok"`.
- Restored staging `/api/health` is 200 and `alertsDatabase=ready`.
- Counts match the backup record.
- No production email or subscriber mutation occurred.
- Restore drill evidence records date, operator, backup timestamp, integrity result, counts, health result, and outcome.

### 12.6 Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| Restoring over the live volume | Never do this. Use Railway's staged restore or a separate staging volume. Keep the previous volume until verified. |
| Restoring a stale backup | Take a fresh manual backup before the restore and record the chosen backup timestamp. |
| Backup exceeds manual size limit | Resize the volume first or use a logical backup with `VACUUM INTO`. |
| Backup contains PII | Restrict access, encrypt at rest through the platform, and delete staging copies per policy. |
| Restore succeeds but app fails | Keep scheduler disabled and email paused; roll back to the previous volume; investigate before retrying. |
| Volume deletion | Do not delete the old volume during restore. Railway's retention is limited; keep it until verification is complete. |

---

## 13. HTTPS, security headers, and external monitoring

### 13.1 Exact Railway dashboard configuration

1. Open **Service → Settings → Networking → Public Networking**.
2. Click **Generate Domain** for the Railway-provided HTTPS domain.
3. Do not configure a public TCP proxy.
4. If using a custom domain, add it now:
   - Add the domain in Railway.
   - Create the required `CNAME` and `TXT` DNS records.
   - Wait for Railway's certificate to become active.
   - Set `APP_BASE_URL` and `GMAIL_REDIRECT_URI` to the final custom origin before OAuth/webhook setup.
5. Do not change the public origin after Gmail OAuth or Brevo registration without updating both providers.
6. Configure an external monitoring provider separately; Railway's healthcheck is deployment-time only and is **not** continuous monitoring.

### 13.2 HTTPS and header commands

```powershell
curl.exe -fsS https://<stable-domain>/api/health
curl.exe -sSI https://<stable-domain>/api/health
curl.exe -sS -o NUL -D - http://<stable-domain>/api/assistant/health
```

Expected:

- HTTPS health: `200`, `ok:true`, `alertsDatabase:ready`.
- HTTP non-health request: `308` to the HTTPS origin.
- HTTPS response includes:
  - `Strict-Transport-Security: max-age=15552000; includeSubDomains`
  - `Content-Security-Policy` with `default-src 'self'` and `frame-ancestors 'none'`
  - `X-Frame-Options: DENY`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: same-origin`
  - `Permissions-Policy` with camera/microphone/geolocation disabled
  - `Cross-Origin-Opener-Policy: same-origin`
  - `Cross-Origin-Resource-Policy: same-origin`
- Admin/health responses include `Cache-Control: no-store`.

### 13.3 External monitoring configuration

Configure an external HTTPS check and alerts for:

| Signal | Source | Threshold / action |
| --- | --- | --- |
| Service up | `https://<stable-domain>/api/health` | 1-minute interval, 30-second timeout, alert after 2 consecutive failures |
| TLS certificate | External monitor | Alert 30 days before expiry |
| Scheduler stale | Admin stats `scheduler.lastAttemptAt` / `lastRun` | Alert after 2× `ALERT_MONITOR_INTERVAL_MS` = 30 minutes |
| Queue depth | Admin stats `emails.queued`, `sending`, `retryScheduled` | Alert on sustained growth or stuck rows |
| Delivery failures | Admin stats `failed`, `bounced`, `rejected` | Alert on rising counts or one hard bounce requiring review |
| Webhook health | Admin diagnostics/provider events | Alert on 401 storm, stalled event timestamp, or failed webhook processing |
| Admin auth failures | `audit_log` action `admin.auth.failed` / `admin.login.failed` | Alert on repeated failures per IP |
| Rate-limit spikes | Access logs / 429 responses | Alert on sustained 429s |
| Volume usage | Railway metrics | Alert before 80% capacity; resize before backups exceed 50% |
| Backup freshness | Railway Backups tab | Alert if daily backup is older than 24 hours |

### 13.4 Expected result

- Public HTTPS is active with a valid certificate.
- Plain HTTP redirects except the health probe.
- All security headers are present.
- External monitoring is independent of Railway's deployment healthcheck.
- Alerts are routed to a monitored on-call destination, not a shared inbox with no owner.

### 13.5 Verification method

- `curl.exe` checks above.
- Browser opens the app and admin page with no mixed-content or CSP errors.
- Google Fonts, OpenStreetMap tiles, and Open-Meteo still load under the CSP.
- External monitor reports green and a test alert reaches the on-call destination.
- Admin health panel shows scheduler/queue/provider status.
- Confirm Railway healthcheck history is not used as the only monitoring signal.

### 13.6 Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| HSTS `includeSubDomains` breaks another subdomain | Use a dedicated domain/subdomain that is fully HTTPS. Do not relax HSTS casually. |
| CSP breaks a third-party resource | Verify browser console/network. Do not remove CSP; update the specific directive in a reviewed code change. |
| Wrong custom domain after OAuth | Revert DNS to the known-good domain, update `APP_BASE_URL`/Gmail redirect, reconnect Gmail, update Brevo webhook. |
| Monitoring misses an outage | Railway healthcheck is not continuous. Require an external check and alert test. |
| Alert secret leakage | Do not put secrets in monitoring URLs or alert bodies. Use generic status messages. |
| Redirect loop | Confirm `TRUST_PROXY_HOPS=1`; emergency `ENFORCE_HTTPS=0` only if the edge already enforces HTTPS. |

---

## 14. Production Gmail OAuth and Brevo webhook steps

### 14.1 Gmail OAuth

#### Dashboard and Google Cloud configuration

1. Open **Google Cloud Console → APIs & Services → Library**.
2. Enable the **Gmail API** for the production project.
3. Open **OAuth consent screen**:
   - User type: External (or Internal if the workspace policy permits).
   - Publishing status: Testing until verified, if applicable.
   - Add the dedicated Gmail test mailbox as a test user.
4. Open **Credentials → Create Credentials → OAuth client ID**.
5. Choose **Web application**.
6. Add exactly this authorised redirect URI:

   ```text
   https://<stable-domain>/api/alerts/gmail/callback
   ```

7. Set Railway variables:

   ```ini
   GMAIL_CLIENT_ID=<secret>
   GMAIL_CLIENT_SECRET=<secret>
   GMAIL_REDIRECT_URI=https://<stable-domain>/api/alerts/gmail/callback
   GMAIL_TOKEN_ENCRYPTION_KEY=<independent-32-byte-random-secret>
   ALERT_TEST_RECIPIENT=<approved-connected-gmail-mailbox>
   ```

8. Redeploy/restart so the new Gmail configuration is loaded.
9. Open `/admin/alerts` and choose **Connect Gmail verification**.
10. Approve **only** the `https://www.googleapis.com/auth/gmail.readonly` scope.

#### Commands

No CLI command is required. Use the Google Cloud console and the admin UI. For a read-only configuration check:

```powershell
# Do not print or paste token values.
curl.exe -sSI https://<stable-domain>/api/health
```

#### Expected result

- Google redirects back to the exact HTTPS callback.
- Admin panel reports Gmail connected with a masked mailbox.
- The displayed scope is read-only.
- `ALERT_TEST_RECIPIENT` exactly matches the connected mailbox.
- No local OAuth token or local callback is reused.

#### Verification method

- Admin health panel shows Gmail connected with the read-only scope.
- Browser address bar remains on the production HTTPS origin.
- No token, client secret, or full mailbox address appears in API responses or logs.
- Test-email prerequisites show Gmail as connected.
- A later approved test email is found by the unique identifier, not assumed from provider acceptance.

#### Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| Redirect URI mismatch | Correct the Google client and `GMAIL_REDIRECT_URI` so both exactly equal the production callback. |
| Wrong domain/local OAuth token | The deployment seed intentionally excludes Gmail credentials. Reconnect only from production. |
| Over-broad scope | Approve only `gmail.readonly`; never grant send/modify. |
| Testing-mode token expiry | Monitor connection health and reconnect according to Google policy; publish/verify the OAuth app if required. |
| Lost `GMAIL_TOKEN_ENCRYPTION_KEY` | Stored tokens become unusable; reconnect Gmail after restoring the key or intentionally rotating it. |
| Rollback | Use **Disconnect Gmail** in the admin UI to revoke the grant and delete stored tokens. Remove Gmail variables if disabling the feature; redeploy. Brevo sending is independent. |

### 14.2 Brevo webhook

#### Dashboard and Railway configuration

1. In Brevo, verify the sender address used by `EMAIL_FROM_ADDRESS`.
2. Confirm `EMAIL_API_KEY` is the transactional API key.
3. Set:

   ```ini
   APP_BASE_URL=https://<stable-domain>
   BREVO_WEBHOOK_SECRET=<independent-random-secret-at-least-32-characters>
   ```

   Use at least 32 characters even though the helper accepts 16; runtime and preflight require 32.

4. Keep `ALERT_EMAIL_SEND_PAUSED=1`.
5. Run the dry run first:

   ```powershell
   npm run webhook:register -- --dry-run
   ```

6. Review the callback:

   ```text
   https://<stable-domain>/api/alerts/webhook/brevo
   ```

7. Only after public HTTPS health, preflight, and explicit approval:

   ```powershell
   npm run webhook:register -- --apply
   ```

The helper lists existing transactional webhooks, updates a matching callback in place, or creates one. It sends the secret in the `x-airguard-webhook-secret` header and redacts the value from its output. Query-string secrets are rejected by the backend.

#### Expected result

- Brevo has one transactional webhook for the exact production callback.
- Events include delivered, hard bounce, soft bounce, blocked, spam, invalid, deferred, opened, click, and unsubscribed.
- The auth header is configured but never printed.
- A real authenticated event updates the matching delivery status once an approved test email is sent.
- No duplicate webhook is created.

#### Verification method

- Dry-run output shows the correct URL and events and no secret.
- Brevo dashboard shows the webhook and header configuration.
- A request without the secret returns `401`; a request with the correct secret and a valid event is accepted. Do not fabricate delivery events or claim delivery from a synthetic response.
- The real delivery outcome is verified only after the one approved test email, using the matching Brevo message ID.
- Admin diagnostics show webhook errors and last-event timestamps.

#### Risks and rollback

| Risk | Mitigation / rollback |
| --- | --- |
| Wrong origin or HTTP URL | Brevo cannot post to insecure/private origins. Fix `APP_BASE_URL` and redeploy before applying. |
| Secret mismatch/401 | Confirm the same `BREVO_WEBHOOK_SECRET` is in Railway and the Brevo webhook header. Do not print the value. |
| Duplicate webhooks | The helper updates the matching URL in place. Verify only one entry exists. |
| Query-string secret rejection | Always use the header; never put the secret in the URL. |
| Brevo outage or 401 storm | Keep email paused; disable the Brevo webhook, preserve logs, and investigate. Do not retry blindly. |
| Rollback | Disable/delete the webhook in Brevo, keep the app secret unchanged, and keep `ALERT_EMAIL_SEND_PAUSED=1`. Do not unset the secret in production because runtime requires it. |

---

## 15. Staged rollback procedure

### 15.1 Pre-deployment rollback staging

Before any deployment that changes code, configuration, schema, scheduler state, or external integrations:

1. Record the current deployment ID and commit hash.
2. Record the current variable names and non-secret values; never copy secrets into a ticket.
3. Create a manual Railway volume backup.
4. Create and verify a logical database backup.
5. Confirm `ALERT_EMAIL_SEND_PAUSED=1` and `ALERT_SCHEDULER_DISABLED=1`.
6. Confirm the previous deployment is healthy and available for rollback.
7. Record the current admin counts and health response without exposing PII.

### 15.2 Rollback decision matrix

| Trigger | First action | Then |
| --- | --- | --- |
| Build failure | No traffic switch expected; keep the previous deployment | Fix the build in a new commit; do not deploy a partial image |
| Health check failure | Railway should not route traffic; keep the previous deployment | Inspect DB/volume/secrets; roll back code if needed |
| Database integrity or migration failure | Set scheduler disabled and email paused immediately | Stop writes; restore a verified volume backup or logical backup |
| Redirect loop / HTTPS failure | Confirm Railway edge is HTTPS; emergency `ENFORCE_HTTPS=0` only if necessary | Correct `TRUST_PROXY_HOPS`; redeploy; remove emergency override |
| Unexpected email send | Set `ALERT_EMAIL_SEND_PAUSED=1` and `ALERT_SCHEDULER_DISABLED=1` | Disable Brevo webhook if relevant; inspect queue/audit; incident response |
| Gmail/Brevo integration failure | Keep email paused | Disconnect Gmail or disable the Brevo webhook; do not rotate unrelated secrets |
| Security header/CSP regression | Keep the previous deployment active if possible | Fix in code; do not disable headers to work around it |

### 15.3 Code rollback

1. Open **Railway → Service → Deployments**.
2. Select the last known-good deployment.
3. Choose **Rollback** or **Redeploy**.
4. Wait for `Active` and a successful healthcheck.
5. Verify the public HTTPS health response and admin login.
6. Because a volume is attached, expect a short downtime; Railway prevents two deployments from mounting the same volume.

### 15.4 Configuration rollback

1. Set `ALERT_SCHEDULER_DISABLED=1`.
2. Keep `ALERT_EMAIL_SEND_PAUSED=1`.
3. Restore the prior variable set, especially `TRUST_PROXY_HOPS`, `APP_BASE_URL`, and database path.
4. Do not rotate `ALERT_PAYLOAD_ENCRYPTION_KEY` or `GMAIL_TOKEN_ENCRYPTION_KEY` as a rollback measure.
5. Redeploy and re-run preflight.
6. Re-enable the scheduler only after a separate approval.

### 15.5 Data rollback

1. Stop the service before restoring a database.
2. Prefer Railway **Backups → Restore** with a staged change and review.
3. Keep the previous volume until the restored volume is verified.
4. Verify `integrity: "ok"`, expected counts, and `/api/health` ready with scheduler disabled.
5. Never delete subscriber rows as a rollback shortcut.
6. If only code/config failed, do not restore the database; restoring can discard newer legitimate data.

### 15.6 External rollback

- **Brevo:** disable or delete the webhook in Brevo; keep the app secret and email paused.
- **Gmail:** use **Disconnect Gmail** to revoke the grant and delete stored tokens; remove Gmail variables only if disabling the feature.
- **Custom domain:** revert DNS to the prior known-good origin, then update `APP_BASE_URL`, Gmail redirect, and Brevo callback before reconnecting.
- **Railway volume:** do not delete it during an incident. Keep the prior volume and backups until the restored state is verified.

### 15.7 Post-rollback verification

- [ ] `/api/health` returns 200 with `alertsDatabase=ready`.
- [ ] Railway deployment is `Active`.
- [ ] Scheduler is disabled.
- [ ] Email queue is paused.
- [ ] No new email was sent during or after rollback.
- [ ] Admin counts match the selected backup.
- [ ] Gmail/Brevo state matches the intended rollback state.
- [ ] The previous volume and backup remain available.
- [ ] Incident/rollback evidence is recorded without secrets or PII.

---

## 16. Deployment checklist

### 16.1 Preconditions and approvals

- [ ] Reviewed commit `1b70465add8db06cb979ea81d42a88eddc4f6def` is the deployment source.
- [ ] A reviewed Git remote/branch is available; no unreviewed local changes are deployed.
- [ ] Railway Hobby billing, 2FA, and owner access are confirmed.
- [ ] Stable HTTPS origin is chosen and documented.
- [ ] Secret manager and independent production secrets are ready.
- [ ] `ALERT_EMAIL_SEND_PAUSED=1` is confirmed.
- [ ] `ALERT_SCHEDULER_DISABLED=1` is confirmed for the first deployment.
- [ ] No production email, webhook, OAuth, or subscriber action is authorized yet.

### 16.2 Railway infrastructure

- [ ] One project, one `production` environment, one `airguard-punjab` service.
- [ ] Region `asia-southeast1-eqsg3a`, one region only.
- [ ] Railpack builder.
- [ ] Build command `npm ci && npm run build`.
- [ ] `NPM_CONFIG_INCLUDE=dev` set if the build omits devDependencies.
- [ ] Start command `npm start`.
- [ ] Healthcheck path `/api/health`, timeout 300 seconds.
- [ ] Restart policy `ON_FAILURE`, max 10 retries.
- [ ] One volume attached at `/data`.
- [ ] One replica, no multi-region.
- [ ] `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=15`.
- [ ] Public HTTPS domain generated; custom domain, if any, is final before OAuth/webhook setup.

### 16.3 Configuration and secrets

- [ ] `NODE_ENV=production`.
- [ ] `SERVE_DIST=1`.
- [ ] `TRUST_PROXY_HOPS=1`; no legacy `TRUST_PROXY`.
- [ ] `ALERT_PROCESS_ROLE=primary`.
- [ ] `ALERTS_DB_FILE=/data/airguard-alerts.db`.
- [ ] `ALERT_SCHEDULER_DISABLED=1` for smoke deployment.
- [ ] `ALERT_EMAIL_SEND_PAUSED=1`.
- [ ] `APP_BASE_URL` is a public HTTPS origin with no path/query/trailing slash.
- [ ] `ALERT_PAYLOAD_ENCRYPTION_KEY` is present and independent.
- [ ] `GMAIL_TOKEN_ENCRYPTION_KEY` is present if Gmail is enabled.
- [ ] `ADMIN_TOKEN`, verification secret, unsubscribe secret, and Brevo webhook secret are independent and at least 32 characters.
- [ ] `EMAIL_FROM_ADDRESS` and `ALERT_TEST_RECIPIENT` are real, verified addresses, not placeholder/test domains.
- [ ] No secret has a `VITE_` prefix.
- [ ] No `PORT` variable exists.
- [ ] All secrets are sealed in Railway and stored in the secret manager.

### 16.4 Seed and database

- [ ] Queue is paused before export.
- [ ] Fresh deployment seed created outside the repository.
- [ ] Seed integrity is `ok` and foreign-key errors are 0.
- [ ] Seed has 0 pending and 0 pending-placeholder notifications.
- [ ] `audit_log`/`monitor_runs` residual is cleaned or explicitly accepted.
- [ ] Seed SHA-256 recorded privately.
- [ ] Service is stopped before import.
- [ ] Only the single `.db` file is uploaded to `/data/airguard-alerts.db`.
- [ ] Remote hash matches local hash.
- [ ] No WAL/SHM or live database copy was uploaded.
- [ ] Admin counts match the reviewed seed after first start.

### 16.5 Smoke deployment

- [ ] Deployment is `Active`.
- [ ] `/api/health` returns 200 and `alertsDatabase=ready`.
- [ ] Admin login works.
- [ ] Scheduler shows disabled.
- [ ] Email queue shows paused.
- [ ] Gmail is not falsely marked connected.
- [ ] Brevo health is either configured or clearly unavailable, not falsely green.
- [ ] No monitor tick or queue attempt occurred.
- [ ] `npm run deploy:preflight -- --check-database` passes.
- [ ] Logs show one process and one startup sequence.

### 16.6 HTTPS and monitoring

- [ ] HTTPS certificate is valid.
- [ ] HTTP redirects to HTTPS except `/api/health`.
- [ ] HSTS is present on secure responses.
- [ ] CSP, `X-Frame-Options: DENY`, `nosniff`, referrer, permissions, COOP, and CORP headers are present.
- [ ] Browser console has no CSP/mixed-content errors.
- [ ] External uptime check is configured for `/api/health`.
- [ ] Alert after 2 consecutive failures is tested.
- [ ] TLS-expiry, scheduler-staleness, queue-depth, delivery-failure, auth-failure, webhook, 429, volume, and backup alerts are configured.

### 16.7 Backups

- [ ] Railway daily backup enabled.
- [ ] Railway weekly backup enabled.
- [ ] Optional monthly retention decided.
- [ ] Manual backup created before scheduler/webhook changes.
- [ ] Logical backup verified with `npm run backup:verify`.
- [ ] Restore drill completed in staging, never on the live volume.
- [ ] Backup access is restricted and treated as PII.

### 16.8 External integrations

- [ ] Gmail OAuth client uses the exact production redirect URI.
- [ ] Only `gmail.readonly` is granted.
- [ ] Gmail is connected from the production origin and shows a masked mailbox.
- [ ] `ALERT_TEST_RECIPIENT` matches the connected mailbox.
- [ ] Brevo sender is verified.
- [ ] Brevo webhook dry run reviewed.
- [ ] Brevo webhook applied only after HTTPS health and approval.
- [ ] Brevo callback uses the exact production origin and header secret.
- [ ] A real authenticated delivery event is verified only through the approved test.
- [ ] No production email is sent outside the approved test.

### 16.9 Final activation — not authorized by this plan

- [ ] G-1 mailbox ownership confirmed.
- [ ] G-2 mailbox ownership confirmed.
- [ ] Fresh production-origin verification emails approved for the intended recipients.
- [ ] One approved isolated diagnostic test completed: Brevo accepted, authenticated webhook outcome, and Gmail inbox/spam/not-found recorded separately.
- [ ] Monitoring and rollback drill passed.
- [ ] Explicit written approval obtained to change `ALERT_EMAIL_SEND_PAUSED` from `1`.
- [ ] Scheduler enabled on the sole primary only after that approval.

---

## 17. Approval gate

This document is a deployment **plan**, not an execution record. The following remain unauthorized:

- creating the Railway project, service, volume, domain, or deployment;
- installing or using the Railway CLI;
- configuring a Git remote or pushing;
- provisioning, copying, or rotating production secrets;
- exporting or uploading any subscriber database;
- registering the Brevo webhook;
- connecting production Gmail OAuth;
- sending any email;
- activating the scheduler;
- changing `ALERT_EMAIL_SEND_PAUSED=1`;
- modifying or deleting subscriber records.

**Awaiting explicit approval before any Railway or production action.**
