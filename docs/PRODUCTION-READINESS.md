# AirGuard Punjab alerts — final local audit

Last audited: **8 Nov 2026** against the local development deployment and its
real `data/airguard-alerts.db`. External probes were live; automated tests used
in-memory databases and injected providers. Values under “live snapshot” are a
point-in-time observation and can change as the scheduler runs.

This report deliberately distinguishes provider acceptance from delivery and
does not claim any delivery, Gmail arrival, or alert that was not evidenced.
No credential or complete subscriber address is included.

## Audit result

The alert subsystem and protected admin dashboard pass the local automated
test/build gate. They are **deployment-prepared, not production-ready**. Email
queue sending remains intentionally disabled with `ALERT_EMAIL_SEND_PAUSED=1`;
no pending message was released during this audit.

Production deployment is **not complete** until a public HTTPS origin is set,
the Brevo webhook is registered, Gmail OAuth is connected to its dedicated test
mailbox, and the SQLite database/process are hosted and backed up persistently.

## Deployment-preparation update

After the audit snapshot below, the queue was safely cleaned under the send
pause. Five placeholder notifications and seven Gmail onboarding notifications
were canceled: five Gmail rows were superseded duplicates and the two newest
contained local-origin links that must never be sent from production. Five
reserved-domain subscribers were deactivated locally; neither real Gmail
subscriber was deleted or deactivated. Current state: **0 queued, 0 retry, 0
sending, 0 pending placeholder messages**. Both real subscribers remain active,
consented and unverified, requiring ownership confirmation plus one fresh
production-origin verification email each.

See `docs/PRODUCTION-DEPLOYMENT.md` for the prepared Railway plan and private,
validated deployment seed.

## Live verification snapshot (before queue cleanup)

Snapshot taken around **8 Nov 2026 01:08 PKT**:

| Area | Observed result | Verdict |
| --- | --- | --- |
| Scheduler | Running, enabled, 15-minute interval, no overlapping run. Last run finished successfully at 7 Nov 2026 20:07:37 UTC with 0 new events | Verified live |
| Brevo | API reachable, API key accepted, configured sender verified, free plan | Verified live |
| Gemini | `gemini-3.5-flash` reachable and available; probe latency 608 ms in this check | Verified live |
| Gmail | OAuth connected successfully to a dedicated mailbox with `gmail.readonly`; mailbox is masked in the UI | Verified live locally |
| Subscribers | 7 total; 6 active; 4 verified+active; 2 active/unverified; 1 unsubscribed | Verified from SQLite |
| Coverage | 4 verified division subscribers (Lahore 1, Multan 3); 0 verified All-Punjab subscribers; all 10 divisions returned, including zero rows | Verified from SQLite/API |
| Events | 15 total: 9 threshold, 2 escalation, 4 recovery; 5 active | Verified from SQLite/API |
| Alert rules | Warning 151–200, critical ≥201, recovery <141 (151 − 10 hysteresis), 2 confirming readings | Verified from runtime config |
| Event accuracy | All 15 stored events satisfy the configured rule for their type/severity; all identify US AQI and carry a source | Verified row-by-row |
| Email queue | Pause on; 12 queued, 0 retry, 0 sending; 4 accepted, 0 delivered/bounced/rejected/failed, 1 canceled | Verified from SQLite/API |
| Digests | 0 live rows, expected because there is no verified All-Punjab subscriber | Honest empty state |
| Delivery diagnostics | Read-only recheck of 2 existing tests: one unique id found in Gmail Inbox, one not found in this connected mailbox; 2 stored provider events are synthetic diagnostics | One Gmail arrival verified; no queue delivery claimed |
| Webhook readiness | Shared secret configured; callback still points to localhost HTTP, so it is not publicly reachable/registered | Deployment blocker |

### Pending-recipient audit at that snapshot

The 12 pending rows were grouped without publishing identities:

- **5 known placeholder/test rows at `example.com`**: 2 critical-alert, 2
  welcome, 1 unsubscribe-confirmation. These are likely to hard-bounce and must
  be canceled/removed before the queue is ever released.
- **7 Gmail onboarding rows**: 5 welcome and 2 verification; all belong to
  active but not-yet-verified subscribers. A Gmail domain alone is not evidence
  that an address is a test account, so these are intentionally **not** labeled
  as tests without operator confirmation.
- Every pending row remained `queued`; the audit did not invoke queue sending.

## Bugs and reliability issues fixed

1. **Honest delivery semantics** — Brevo `202`/message-id responses are stored
   as `accepted`, never `delivered`. Only an authenticated Brevo webhook can
   mark delivered/bounced/rejected; a Gmail result requires a real unique-id
   match in Inbox or Spam.
2. **Paused-send safety** — `ALERT_EMAIL_SEND_PAUSED=1` keeps monitoring and
   fanout active but prevents the queue worker from calling Brevo. The pause is
   visible in API stats and the dashboard.
3. **Crash recovery** — a `sending` job stranded for over 15 minutes is safely
   requeued instead of remaining stuck forever.
4. **Brevo payload mapping** — incoming `hard_bounce`/`hardbounce` and
   `invalid_email`/`invalidemail` forms map correctly to bounced/rejected.
5. **Webhook privacy** — webhook secrets in URL query parameters are now
   rejected (401); only custom-header or Bearer authentication is accepted, so
   secrets cannot leak through normal access/referrer logs.
6. **Webhook idempotency and terminal evidence** — duplicate provider events
   are stored once, matched with normalized message IDs, and later negative
   events cannot erase existing delivered evidence.
7. **Digest recovery coverage** — All-Punjab recovery checks now resolve event
   ids from earlier combined digests. Delivered alerts also count as prior
   coverage, so valid recovery messages are no longer suppressed.
8. **Overlapping digest dedupe** — follow-up batches now remove every event id
   already included for that subscriber. `[old Lahore, new Multan]` therefore
   produces a digest containing only Multan rather than repeating Lahore.
9. **Admin statistics accuracy** — exact configured thresholds, scheduler
   disabled state, next-run fallback, verified All-Punjab/division counts,
   active+unverified division counts, event type totals, pending mail by type,
   known placeholder count, test totals and last provider-event time are all
   backed by runtime/SQLite data.
10. **Pending email visibility** — queued/retry/sending rows sort before old
    accepted rows despite the legacy notification table having no `created_at`
    column.
11. **Gmail callback validation** — denied, missing and tampered-state callback
    paths are tested; OAuth state is short-lived and HMAC-signed, tokens are
    encrypted at rest, and the callback never exposes them to the browser.
12. **Admin UX/privacy** — added 30-second auto-refresh, manual refresh, stale
    data banners, auth-vs-network error separation, loading skeletons, complete
    empty states, responsive tables, exact status legend, webhook readiness,
    queue safety warnings, all-ten-division tiles, test-address badges, and
    masked recipients with an explicit session-only reveal control. The
    connected Gmail mailbox is always masked too.
13. **Scheduler deployment claim corrected** — the no-overlap guard is
    process-local, not distributed. Documentation now requires exactly one
    scheduler-enabled process for a shared SQLite file.

## Status semantics

| Status | Evidence represented |
| --- | --- |
| `queued` | Persisted locally; not sent |
| `retry_scheduled` | A transient attempt failed; a future local retry exists |
| `sending` | Claimed by one worker; not acceptance or delivery evidence |
| `accepted` | Brevo accepted the API request and returned a message id only |
| `delivered` | Authenticated Brevo `delivered` webhook matched the message id |
| `bounced` | Authenticated hard-bounce webhook matched the message id |
| `rejected` | Authenticated invalid/blocked/error webhook matched the message id |
| `failed` | Permanent local/provider failure or retry budget exhausted |
| `canceled` | Notification intentionally stopped before provider acceptance |
| `gmail_inbox` / `gmail_spam` | Gmail API found that test's unique identifier in that location |
| `gmail_not_found` | Connected Gmail search completed after the wait period with no match |
| `gmail_unavailable` | Gmail was not connected or its search failed; not a delivery failure |

## Security/privacy verification

- Admin stats, health, test-email and Gmail-connect routes require either a
  short-lived `HttpOnly` `SameSite=Strict` session cookie plus a CSRF header or
  the Bearer fallback for automation, and return `Cache-Control: no-store`.
- Session IDs and Bearer comparisons are timing-safe; no response returns
  ADMIN_TOKEN, API keys, webhook secrets, Gmail client secrets or OAuth tokens.
- Subscriber addresses are available only through authenticated admin data and
  are masked by default in the UI. This report exposes domains/counts only.
- Verification/manage/unsubscribe tokens are random; only HMAC hashes are
  stored. Gmail refresh/access tokens use AES-256-GCM encryption at rest.
- The public Gmail callback is protected by signed, expiring OAuth state. The
  public Brevo route is disabled without its configured secret and rejects
  unauthenticated requests.
- Dynamic email fields are escaped; no credential is bundled under a `VITE_`
  environment variable.

## Remaining deployment/manual requirements

### 1. Review the queue before unpausing

Keep `ALERT_EMAIL_SEND_PAUSED=1`. Placeholder and stale local-origin queue rows
are now canceled, but G-1 and G-2 still require mailbox ownership confirmation.
After the final HTTPS origin is live, generate exactly one fresh verification
email for each approved recipient. Only after successful deployment/webhook/test
evidence and a separate operator decision may the pause be reconsidered.

### 2. Public HTTPS + Brevo webhook

1. Deploy the Node API and SPA at one persistent public HTTPS origin.
2. Set `APP_BASE_URL=https://<real-domain>` and restart.
3. Confirm the dashboard marks webhook secret + public HTTPS as ready.
4. Run `npm run webhook:register -- --dry-run`, inspect the redacted request,
   then run `npm run webhook:register -- --apply` once.
5. Trigger a separately approved delivery test and wait for a real provider
   event before claiming delivered/bounced status.

The registration helper refuses localhost/private/HTTP URLs, sends
`x-airguard-webhook-secret`, redacts secrets, and avoids duplicate URL
registrations.

### 3. Gmail OAuth production configuration

Local OAuth is now connected and the read-only search path is proven: one
existing unique test identifier was found in Inbox and the other was honestly
reported not found. This did not send a new email. Before production, confirm:

1. Gmail API enabled.
2. OAuth consent screen configured (External/Testing if not published).
3. Dedicated verification mailbox added as a test user.
4. Web OAuth client has the exact authorised redirect URI:
   `https://<real-domain>/api/alerts/gmail/callback`.
5. Production values for `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`,
   `GMAIL_REDIRECT_URI`, and preferably a dedicated
   `GMAIL_TOKEN_ENCRYPTION_KEY` are present before restart.
6. If the production redirect/origin differs, reconnect from the production
   admin page and grant only `gmail.readonly`. Run any new delivery test only
   with separate operator approval.

### 4. Persistent operations

- Run exactly one scheduler-enabled long-lived Node process (systemd, PM2 or a
  single worker container). Serverless functions cannot own the interval.
- Set `ALERT_SCHEDULER_DISABLED=1` on every API-only replica; SQLite and the
  scheduler are not a multi-instance distributed queue.
- Persist and back up `data/airguard-alerts.db` plus its WAL safely.
- Set `TRUST_PROXY_HOPS` to the exact trusted-proxy hop count (1 behind
  Railway), never a blanket `true`, so IP-based limits remain meaningful.
- Add uptime/error monitoring for the Node process, scheduler last-run age,
  queue depth, failed rows and provider/webhook health.

## What remains unverified and must not be claimed

- Real delivery/bounce tracking (webhook is not registered on public HTTPS).
- Gmail Spam behavior and verification for the earlier test sent to a different
  mailbox. One existing unique test **was** verified in the connected Inbox;
  the other was not found there.
- Rendering/deliverability in real Gmail/Outlook clients.
- Any queued subscriber alert sent end-to-end; none was released.
- Production load, process-manager restart behavior and long-running stability.
- Multi-instance queue safety; this design intentionally targets one SQLite
  writer/scheduler deployment.

## Quality gate

Final local gate after the fixes:

```text
npx vitest run     23 files / 166 tests passed
npx tsc --noEmit   passed
npm run build      passed (production Vite bundle)
Lighthouse         100 accessibility / 100 best practices / 100 SEO
```

The only runtime warning during tests is Node's expected experimental warning
for the built-in `node:sqlite` API; it is not a failed assertion.
