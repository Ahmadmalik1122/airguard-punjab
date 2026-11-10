# AirGuard Punjab — production deployment preparation

Prepared: **8 Nov 2026**. This is a deployment plan, not a production-readiness
claim. Production is not approved until the public HTTPS deployment, Brevo
webhook and one explicitly approved end-to-end email test all succeed.

## 1. Exact hosting recommendation

Use **Railway Hobby**, with:

- one Node.js service;
- exactly one replica;
- one persistent volume mounted at `/data`;
- `ALERTS_DB_FILE=/data/airguard-alerts.db`;
- Railway's generated HTTPS domain initially (a custom domain can replace it
  later, but changing origins requires updating Google OAuth and Brevo);
- scheduled daily and weekly volume backups.

Why this is the best fit:

- Railway runs a persistent Node process, unlike serverless functions.
- It provides an HTTPS domain and managed TLS.
- A volume survives deploys/restarts and supports SQLite backups.
- Railway prevents replicas and overlapping deployments on a service with a
  volume, which matches AirGuard's single-writer/single-scheduler design.
- The Hobby plan is currently USD $5/month including $5 usage; volume storage
  is metered at about $0.15/GB-month. Usage beyond the included credit costs
  extra. The free plan's $1 monthly credit is not a reliable always-on
  production budget.

Current official references:

- <https://railway.com/pricing>
- <https://docs.railway.com/reference/volumes>
- <https://docs.railway.com/volumes/backups>
- <https://docs.railway.com/guides/public-networking>

### Alternatives

| Host | Approximate entry cost | Suitability |
| --- | ---: | --- |
| Railway Hobby | $5 minimum + usage | **Recommended:** easiest managed Node + volume + HTTPS workflow |
| Render paid web service | $7/month + $0.25/GB disk | Good alternative; persistent disk is paid-only, forces one instance and includes daily snapshots |
| Fly.io | about $3.69/month for 512 MB + $0.15/GB volume, region-dependent | Low cost and capable, but requires more Docker/Fly operations and volume-backup work |
| DigitalOcean Basic Droplet | $6/month for 1 GB RAM/25 GB SSD | Predictable and flexible, but OS, firewall, TLS, PM2/systemd and backups are your responsibility |

Free web-service tiers that sleep or lack persistent disks are unsuitable: the
15-minute scheduler must remain alive and SQLite must survive every deploy.

## 2. Queue cleanup completed

The live local database was changed only under `ALERT_EMAIL_SEND_PAUSED=1` and
with guarded transactions:

- inspected 12 pending notifications;
- canceled exactly 5 queued `example.com` placeholder notifications;
- found 5 placeholder subscribers in total and deactivated the 4 that were
  still active (none was deleted);
- inspected 7 Gmail onboarding notifications across 2 active subscribers;
- found that one recipient had 6 messages but only the newest token could be
  valid and canceled the 5 superseded onboarding messages;
- found that the newest messages for both recipients contained local-origin
  verification links, so canceled those 2 before producing the deployment seed;
- did not delete or deactivate either Gmail subscriber.

Current safe queue state:

| Recipient alias | Pending | Subscriber state | Consent | Required action |
| --- | ---: | --- | --- | --- |
| G-1 | 0 (fresh production verification required) | active, unverified | recorded | Confirm ownership, then generate one fresh production-origin verification email |
| G-2 | 0 (fresh production verification required) | active, unverified | recorded | Confirm ownership, then generate one fresh production-origin verification email |

Both recipients still require ownership verification. Consent was captured by
the subscription flow, but an unverified mailbox is not proof that the person
controls the address. Addresses are intentionally omitted.

Final local state: **0 queued, 0 retry, 0 sending, 0 placeholder pending**.

## 3. Private SQLite deployment seed

A post-cleanup, consistent snapshot was previously created outside the
repository and passed `PRAGMA integrity_check = ok` with zero foreign-key
errors. That specific local file is not a deployment artifact. Generate and
verify a fresh snapshot immediately before deployment; do not reuse an older
local seed.

The file contains private subscriber data. Never commit it, upload it to a
public artifact store, attach it to an issue, or send it over chat/email.

To generate a fresh consistent snapshot immediately before deployment:

```powershell
npm run db:export -- --deployment-seed --output="C:\private\airguard-alerts-production.db"
```

The exporter requires the send pause, uses SQLite `VACUUM INTO`, refuses to
overwrite files, and validates integrity and foreign keys. Deployment-seed mode
removes all local rendered email payloads, link-token hashes, digest rows,
Gmail OAuth credentials, delivery tests and provider diagnostics **from the
copy only**. Reserved-domain placeholder subscribers are removed from the copy;
the two real consent/profile rows and alert-event history remain. This forces
clean production-origin links and OAuth. Upload only this single
snapshot—not a live `.db`, `.db-wal` and `.db-shm` trio.

## 4. Production environment variables

Enter these in Railway's Variables panel. Values marked `<secret>` must be
copied privately from the approved secret manager or generated fresh. Never
prefix a secret with `VITE_`.

```ini
# Runtime / hosting
NODE_ENV=production
SERVE_DIST=1
TRUST_PROXY_HOPS=1
ALERT_PROCESS_ROLE=primary
ALERTS_DB_FILE=/data/airguard-alerts.db

# Initial smoke deploy only. Change to 0 on the sole primary after validation.
ALERT_SCHEDULER_DISABLED=1

# Must stay paused throughout deployment and the isolated final test.
ALERT_EMAIL_SEND_PAUSED=1

# Stable public HTTPS origin; no trailing slash/path/query.
APP_BASE_URL=https://<stable-domain>

# Gemini
GEMINI_API_KEY=<secret>
GEMINI_MODEL=gemini-3.5-flash
GEMINI_TIMEOUT_MS=45000
ASSISTANT_RATE_LIMIT=15
ASSISTANT_DATA_CACHE_MS=300000

# Brevo sender
EMAIL_PROVIDER=brevo
EMAIL_API_KEY=<secret>
EMAIL_FROM_ADDRESS=<verified-brevo-sender>
EMAIL_FROM_NAME=AirGuard Punjab
BREVO_WEBHOOK_SECRET=<random-secret-at-least-32-characters>

# Subscriber/admin token security
EMAIL_VERIFICATION_TOKEN_SECRET=<independent-32-byte-random-secret>
EMAIL_UNSUBSCRIBE_TOKEN_SECRET=<independent-32-byte-random-secret>
ADMIN_TOKEN=<independent-long-random-token>

# Gmail read-only verification
GMAIL_CLIENT_ID=<secret>
GMAIL_CLIENT_SECRET=<secret>
GMAIL_REDIRECT_URI=https://<stable-domain>/api/alerts/gmail/callback
GMAIL_TOKEN_ENCRYPTION_KEY=<independent-32-byte-random-secret>
ALERT_TEST_RECIPIENT=<approved-connected-gmail-mailbox>

# Pin the audited alert rules instead of relying only on defaults
ALERT_MONITOR_INTERVAL_MS=900000
ALERT_DATA_STALE_MS=10800000
ALERT_CONFIRM_READINGS=2
ALERT_WARNING_AQI=151
ALERT_CRITICAL_AQI=201
ALERT_HYSTERESIS_AQI=10
ALERT_COOLDOWN_MS=21600000
ALERT_MAX_ATTEMPTS=5
ALERT_DAILY_EMAIL_LIMIT=300
```

Do **not** define `PORT`; Railway injects it and the server already reads it.
Node.js is pinned to 24.x through `package.json` and `.nvmrc` because the app
uses the built-in `node:sqlite` API.

Generate independent secrets locally, then place them directly in Railway:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run this separately for every secret; never reuse one value for multiple roles.

## 5. Preflight commands

The preflight checks names/lengths and relationships without printing secret
values:

```powershell
# First smoke deployment; scheduler may still be disabled.
npm run deploy:preflight

# Final single-primary configuration; requires scheduler enabled.
npm run deploy:preflight -- --launch
```

For Railway shell validation after the volume is mounted, add
`--check-database`. Preflight also rejects HTTP/private origins, mismatched Gmail
redirects, an API role with the scheduler enabled, a database outside the
mounted volume, placeholder sender/test addresses, exposed `VITE_` secrets, or
an unpaused queue.

## 6. Step-by-step Railway deployment

### A. Prepare source control

The current repository reports project files as untracked. Before connecting a
host, create and review an initial commit. Confirm `.env`, `data/`, `dist/`,
private database snapshots and OAuth credentials remain ignored. This audit did
not stage, commit or publish anything.

### B. Create service and persistent storage

1. Create a Railway Hobby project and an empty service named `airguard-punjab`.
2. Generate one Railway HTTPS domain. Decide whether this or a custom domain is
   the permanent origin before configuring OAuth/webhooks.
3. Attach one volume to the service at `/data`:

   ```powershell
   railway volume add --mount-path /data
   ```

4. Keep the service at exactly one replica. Do not configure multi-region or
   horizontal scaling.
5. Link the CLI to the production project/environment:

   ```powershell
   railway login
   railway link
   railway volume list
   ```

   The Railway CLI is not installed in this workspace by default. Verify the
   commands against the installed version with `railway --help`, or perform the
   equivalent steps in the Railway dashboard.

### C. Seed SQLite before the app starts

Upload the private post-cleanup snapshot to the root of the `/data` volume:

```powershell
railway volume files --volume <volume-name> upload `
  "<path-to-verified-seed>.db" `
  /airguard-alerts.db
```

If a service has already opened `/data/airguard-alerts.db`, stop it before any
overwrite; never replace an open SQLite file. Confirm the remote file exists:

```powershell
railway volume files --volume <volume-name> list /
```

### D. Configure and deploy safely

1. Add all variables from section 4, initially with:
   `ALERT_SCHEDULER_DISABLED=1`, `ALERT_EMAIL_SEND_PAUSED=1`, and
   `ALERT_PROCESS_ROLE=primary`.
2. Connect the reviewed Git repository.
3. Set build command: `npm ci && npm run build`.
4. Set start command: `npm start`.
5. Set health check path: `/api/health`.
6. Deploy. Verify:

   ```text
   GET https://<stable-domain>/api/health
   → 200, ok=true, alertsDatabase=ready
   ```

7. Sign in to `/admin/alerts`; confirm the database shows 0 pending, sending is
   paused, Brevo/Gemini are healthy, Gmail is not falsely marked connected, and
   the callback URL uses the final HTTPS domain.
8. Enable Railway daily and weekly volume backups. Trigger one manual backup
   before changing scheduler/webhook settings.
9. On the **single** service only, set `ALERT_SCHEDULER_DISABLED=0`, run the
   launch preflight, and redeploy. Keep email sending paused.

### E. Scheduler/replica safety

Production primary:

```ini
ALERT_PROCESS_ROLE=primary
ALERT_SCHEDULER_DISABLED=0
```

Any future API-only process must use both:

```ini
ALERT_PROCESS_ROLE=api
ALERT_SCHEDULER_DISABLED=1
```

The server now refuses to start an `api` role with the scheduler enabled.
However, SQLite cannot safely support horizontally scaled application replicas,
and Railway volumes cannot be mounted to replicas. Do not add replicas at all
until the system is migrated to a network database and distributed scheduler
lock.

## 7. Gmail OAuth production setup

1. In Google Cloud, enable Gmail API.
2. Configure the OAuth consent screen and add the dedicated test mailbox as a
   test user while the app remains in Testing status.
3. Add this **exact** authorised redirect URI:

   ```text
   https://<stable-domain>/api/alerts/gmail/callback
   ```

4. Ensure it exactly equals `GMAIL_REDIRECT_URI` and uses the same origin as
   `APP_BASE_URL`.
5. From the production admin dashboard, connect the dedicated mailbox and
   approve only `gmail.readonly`.
6. Confirm the dashboard masks the mailbox and reports the read-only scope.

The prepared deployment seed intentionally contains no local OAuth credential
row. Reconnecting from the production origin is mandatory; no local refresh
token is transferred.

## 8. Brevo webhook preparation

Verified against Brevo's current `POST /v3/webhooks` contract:

- registration event names: `delivered`, `hardBounce`, `softBounce`, `blocked`,
  `spam`, `invalid`, `deferred`, `opened`, `click`, `unsubscribed`;
- incoming payload names include `delivered`, `hard_bounce`, `soft_bounce`,
  `invalid_email`, etc.; the backend normalizes those forms;
- authentication uses the custom `x-airguard-webhook-secret` header;
- the backend rejects query-string secrets;
- the helper first lists existing transactional webhooks, updates a matching
  callback in place (including the secret header/events), and otherwise creates
  one. Brevo's documented empty-account behavior (`404 document_not_found`) is
  treated as an empty list; every other lookup failure blocks creation.

Safe dry run—no Brevo request is made:

```powershell
npm run webhook:register -- --dry-run
```

The script is dry-run by default. Only after HTTPS health and callback checks:

```powershell
npm run webhook:register -- --apply
```

Do not run `--apply` before the real public deployment exists.

## 9. One approved final email test

Keep `ALERT_EMAIL_SEND_PAUSED=1`; the diagnostic test is isolated from the
subscriber queue.

Prerequisites displayed by the admin page:

1. Brevo configured and sender verified.
2. `APP_BASE_URL` is public HTTPS.
3. Webhook secret configured and Brevo webhook registered.
4. Dedicated Gmail mailbox connected with `gmail.readonly`.
5. Typed test recipient exactly matches that connected mailbox.
6. Operator checks the explicit one-test approval box.

Then click **Send & Verify Test Email exactly once**. The workflow has:

- explicit API confirmation;
- an authenticated admin session (HttpOnly cookie + CSRF) or Bearer fallback, and a rate limit;
- a five-minute per-recipient guard covering every status, including a
  concurrent `not_sent` row, Inbox/Spam/not-found and provider failures;
- read-only polling that never sends again.

Evidence must be reported independently:

1. **Accepted:** Brevo returns a message id. This is not delivery.
2. **Delivered/bounced/rejected:** an authenticated Brevo webhook matches that
   message id.
3. **Gmail Inbox/Spam/not-found:** Gmail finds (or does not find) the unique
   `AG-…` identifier in the connected mailbox.

Do not click again merely because one signal is delayed. After the five-minute
guard expires, any second test requires new explicit approval. Never promote
`accepted` to `delivered` without webhook evidence, and never claim Gmail
arrival without the unique identifier match.

## 10. Backup, restore and monitoring runbook

### Backup

- Keep the database on the persistent volume (`/data`), and enable the
  platform's daily **and** weekly volume backups.
- Take a manual logical backup before every schema/migration or scheduler
  change. On a running SQLite database use `VACUUM INTO` (never copy a live
  WAL database with a plain file copy):

  ```sql
  VACUUM INTO '/data/backups/airguard-alerts-<timestamp>.db';
  ```

- Backups inherit the at-rest protections only if the volume is encrypted and
  access-controlled. Treat every backup as containing PII.

### Restore drill (read-only verification)

Verify a backup **without** touching the live database:

```powershell
npm run backup:verify -- data/backups/<file>.db
# or verify the newest backup automatically:
npm run backup:verify
```

The script opens the file read-only, runs `PRAGMA integrity_check`, and prints
only table row counts (no names, emails, tokens or payloads). A restore drill
is complete when:

1. `integrity` is `ok`.
2. The core tables and expected row counts are present.
3. The app starts against a **restored copy** in staging and `/api/health`
   reports `alertsDatabase=ready`.
4. A test subscriber can be verified and an approved test email is recorded
   (never against the live production volume).

The 2026-11-08 pre-remediation backup passed this check: `integrity=ok`,
7 subscribers, 18 email notifications, 13 security tokens, 2 provider events,
3 delivery tests. The `audit_log` table did not exist in that older snapshot;
it is created automatically on the next start.

### Monitoring and audit trail

Watch these signals (platform metrics/log alerts or an external uptime check):

| Signal | Source | Action threshold |
| --- | --- | --- |
| Service up | `GET /api/health` (200, `alertsDatabase=ready`) | Alert after 2 consecutive failures |
| Scheduler stale | admin stats `scheduler.lastAttemptAt` / `lastRun` | Alert if no successful run for 2× `ALERT_MONITOR_INTERVAL_MS` |
| Queue depth / failures | admin stats `emails.queued`, `retryScheduled`, `failed`, `bounced`, `rejected` | Investigate a rising `failed`/`bounced` count or a queue that never drains |
| Failed admin auth | `audit_log` action `admin.auth.failed` / `admin.login.failed` | Alert on repeated failures per IP |
| Webhook errors | admin diagnostics + provider events | Investigate signed 401s or a stalled last-event timestamp |
| Rate limiting | 429 responses in access logs | Alert on sustained 429 spikes (possible abuse) |
| Audit trail | `audit_log` (`admin.login`, `subscriber.delete`, `email.test.send`, `gmail.*`) | Review after any admin action or incident |

The audit log records actor/action/target identifiers and never tokens,
secrets or full email addresses. Query it read-only, for example:

```sql
SELECT created_at, actor, action, target FROM audit_log ORDER BY created_at DESC LIMIT 50;
```

Retention defaults: notification payloads/provider metadata 90 days
(`ALERT_RETENTION_DAYS`), audit log 365 days (`ALERT_AUDIT_RETENTION_DAYS`).
Logs are free-form console output today; configure the platform's log
retention/redaction and an external uptime/error alert before launch.

## 11. Production launch checklist

### Source and infrastructure

- [ ] Reviewed Git commit exists; `.env`, `data/`, `dist/` and snapshots absent.
- [ ] Railway Hobby service uses Node 24.x and one replica.
- [ ] `/data` persistent volume is attached.
- [ ] Clean SQLite snapshot uploaded before app startup.
- [ ] Daily + weekly Railway backups and one manual backup exist.
- [ ] Build, start and `/api/health` settings pass.

### Configuration/security

- [ ] Stable HTTPS `APP_BASE_URL` chosen; no trailing slash/path.
- [ ] All independent secrets stored only in Railway variables/secret manager.
- [ ] No secret has a `VITE_` prefix.
- [ ] `TRUST_PROXY_HOPS=1` (exact hop count; not legacy `TRUST_PROXY`),
      `SERVE_DIST=1`, database path under `/data`.
- [ ] Exactly one `primary` has scheduler enabled; no replicas exist.
- [ ] `ALERT_EMAIL_SEND_PAUSED=1` remains set.

### External services

- [ ] Brevo live probe green and sender verified.
- [ ] Google production redirect URI exact; dedicated Gmail connected read-only.
- [ ] Webhook dry run reviewed and `--apply` run only after HTTPS deployment.
- [ ] Real webhook request received and authenticated.
- [ ] One approved test: Brevo accepted + webhook outcome + Gmail outcome all
      recorded separately.

### Subscriber launch decision

- [ ] G-1 mailbox ownership confirmed.
- [ ] G-2 mailbox ownership confirmed.
- [ ] Exactly one fresh production-origin verification email is generated for
      each approved recipient; no local-origin payload is reused.
- [ ] Operator explicitly approves changing `ALERT_EMAIL_SEND_PAUSED` from `1`.

Until every applicable item is complete, AirGuard must be described as
**deployment-prepared**, not production-ready.
