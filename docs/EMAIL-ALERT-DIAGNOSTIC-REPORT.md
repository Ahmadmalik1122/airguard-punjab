# AirGuard Punjab Email Alert Diagnostic Report

**Audit date:** 2026-11-10  
**Mode:** Read-only diagnostic audit  
**Overall result:** **FAIL — the end-to-end email alert system is not production-ready**

## 1. Scope and safety record

This audit traced the complete email path through:

- AQI detection and threshold evaluation;
- scheduler execution and event generation;
- verified-subscriber selection, division routing, and All-Punjab digests;
- HTML/text template generation;
- queue insertion, encryption, processing, retries, limits, and duplicate prevention;
- Brevo request construction, error mapping, account/sender health, and message history;
- provider delivery events and webhook handling;
- the admin test-email endpoint and dashboard;
- Gmail OAuth and inbox/Spam verification;
- environment/configuration contracts; and
- the existing SQLite database, using aggregate/redacted queries only.

Safety restrictions were preserved:

- `ALERT_EMAIL_SEND_PAUSED=1` was not changed.
- No real email was sent by this audit.
- No real queue row was processed or released.
- No subscriber, token, credential, webhook, or database row was modified by an audit script.
- No Gmail OAuth flow was started.
- No webhook was registered or changed.
- No deployment, commit, or push was performed.
- Brevo calls were limited to read-only account, sender, message-history, and webhook-list probes.
- Mock tests used synthetic addresses and in-memory databases.
- No API key, OAuth token, subscriber address, full sender address, or capability token is included here.

An already-running local `npm run dev` process had the scheduler enabled because
`ALERT_SCHEDULER_DISABLED` was unset. The audit did not start or manually invoke that
scheduler. It continued writing monitor-run/event records while the audit was in progress,
so live monitor counts are time-sensitive. Email queue draining remained blocked by the
send pause.

## 2. Executive diagnosis

Brevo itself is reachable, the configured API key is valid, and Brevo recognizes the
configured sender as active. The application can construct a valid Brevo transactional
request, and Brevo has accepted previous messages. That is **not** equivalent to delivery.

The system is failing end-to-end for several independent reasons:

1. **No current subscriber is both active and verified.** Alert fanout deliberately selects
   only `is_active=1 AND email_verified=1`; the current eligible audience is therefore zero.
2. **The intentional send pause is holding the remaining onboarding email.** One welcome
   message is queued with zero attempts. Until a recipient receives and consumes a valid
   verification link, that subscriber cannot become alert-eligible.
3. **Gmail verification is currently unusable.** Gmail client credentials and a stored
   credential row exist, but `GMAIL_TOKEN_ENCRYPTION_KEY` is absent. Stored OAuth tokens
   cannot be decrypted, although the status API and UI incorrectly say “Connected.”
4. **The configured test recipient is wrong for the connected Gmail verifier.** With
   `ALERT_TEST_RECIPIENT` unset, the backend approves the sender address as the test
   recipient. That address is not the stored Gmail verification mailbox. The UI requires the
   typed recipient to match Gmail, while the API requires it to match the backend-approved
   recipient, making the current workflow contradictory even apart from the local-HTTP gate.
5. **There is no Brevo webhook.** The Brevo account’s transactional webhook lookup returned
   `document_not_found`, and the configured callback points to local HTTP. Consequently,
   accepted messages never receive authoritative delivered/bounced/rejected state locally.
6. **Real Brevo message IDs expose a delivery-test matching bug.** Brevo returns IDs wrapped
   in angle brackets. The webhook code normalizes incoming IDs but compares the normalized
   value only against the unnormalized `delivery_tests.provider_message_id`. All three stored
   test IDs are bracketed, so a real `delivered` webhook would not upgrade those test rows.
7. **The current sender is a `gmail.com` address used through a third-party ESP.** Brevo has
   verified the individual sender, but that does not establish SPF/DKIM/DMARC alignment for
   the `gmail.com` domain. This is a material spam/rejection risk and is consistent with the
   mixed Gmail-arrival evidence, although the missing webhook prevents proving the exact
   disposition of the missing message.
8. **The live monitor’s upstream data dependency is intermittent.** Both successful runs and
   Open-Meteo/CAMS reachability failures occurred during the audit. This can prevent event
   creation independently of email delivery.

The most important distinction is:

> **Brevo API acceptance works; subscriber eligibility, delivery observability, Gmail
> verification, and production configuration do not.**

## 3. Exact findings and root causes

### RC-1 — Zero verified active subscribers

**Severity:** Critical  
**Confirmed:** Yes

Read-only database totals:

| Subscriber state | Count |
| --- | ---: |
| Total | 7 |
| Active | 2 |
| Active and verified | **0** |
| Active and unverified | 2 |
| Unsubscribed | 5 |

`server/alerts/digests.ts` selects only active, verified subscribers before applying division
or All-Punjab routing. With zero matching rows, detected events have no recipients and no
alert email is queued. A scheduler log observed during the audit confirmed zero fanout for a
run.

This is the exact reason current AQI events do not generate subscriber alert messages.

### RC-2 — The send pause blocks onboarding mail needed for verification

**Severity:** Critical operational blocker, intentional safety state  
**Confirmed:** Yes

`ALERT_EMAIL_SEND_PAUSED=1` causes `processQueue()` to return before any provider call.
Current queue state includes one `welcome` message with:

- status `queued`;
- zero attempts;
- an active but unverified subscriber; and
- an encrypted payload that was decryptable with the current development-derived payload
  key at audit time.

The queued verification URL matched the latest stored verification token and was unused and
unexpired at inspection time. It was not released. The pause is behaving correctly, but its
operational consequence is that onboarding cannot complete through this row and the eligible
alert audience remains zero.

### RC-3 — Gmail shows connected but cannot use its tokens

**Severity:** Critical diagnostic failure  
**Confirmed:** Yes

Current state:

- `GMAIL_CLIENT_ID` and `GMAIL_CLIENT_SECRET` are configured.
- One encrypted Gmail credential row exists.
- `GMAIL_TOKEN_ENCRYPTION_KEY` is absent.
- The stored access and refresh tokens use the expected encrypted `v1:` format.

`server/alerts/gmail.ts` deliberately returns no decryption key when
`GMAIL_TOKEN_ENCRYPTION_KEY` is missing. Therefore it cannot decrypt either stored token and
`search()` fails with “no usable OAuth token.” A no-network probe using the current config
confirmed this path.

However, `status().connected` is currently `Boolean(row)`. It does not verify that the token
can be decrypted or refreshed. The admin dashboard consequently renders a green
**Connected** Gmail tile even though inbox verification cannot run.

The same missing key also means a new OAuth callback would obtain tokens from Google and
then fail while trying to encrypt/store them. Production startup validation would reject this
configuration, but local development does not call that validation in fail-closed mode.

### RC-4 — Test-recipient and Gmail-mailbox configuration disagree

**Severity:** High  
**Confirmed:** Yes

`ALERT_TEST_RECIPIENT` is empty. `readAlertsConfig()` therefore defaults the approved test
recipient to `EMAIL_FROM_ADDRESS`. The resolved recipient:

- equals the configured sender;
- does **not** equal the mailbox stored in `gmail_credentials`.

This creates incompatible gates:

- the UI enables sending only when the typed recipient equals the connected Gmail mailbox;
- the backend rejects any recipient other than `config.testRecipient`; and
- `config.testRecipient` currently resolves to the different sender mailbox.

The local `APP_BASE_URL` is also HTTP/localhost, so the UI’s public-HTTPS webhook readiness
check currently disables the send button before this mismatch is reached.

### RC-5 — No working delivery webhook

**Severity:** Critical observability failure  
**Confirmed:** Yes

Evidence:

- Read-only `GET /v3/webhooks?type=transactional` returned Brevo
  `document_not_found`; no transactional webhook is registered.
- `APP_BASE_URL` is a local HTTP origin, which Brevo cannot call.
- The database has only two `opened` provider-event rows.
- Neither provider event matches any known notification/test message ID.
- There are no recorded `delivered`, hard-bounce, blocked, or invalid-recipient events.
- Four subscriber notifications remain `accepted`, with zero rows marked `delivered`,
  `bounced`, or `rejected`.

The webhook endpoint’s authentication, deduplication, transactionality, and main status
mapping pass mocked tests. The deployed/operational webhook path does not exist.

There is also a registration-helper incompatibility: the current Brevo API returned HTTP 400
with code `document_not_found` for an empty webhook collection, while
`scripts/register-brevo-webhook.mjs` treats only HTTP 404 plus that code as an empty
collection. In the observed account/API behavior, a future approved `--apply` run would stop
at lookup rather than create the first webhook.

### RC-6 — Webhook cannot mark real delivery-test IDs delivered

**Severity:** High  
**Confirmed by code and stored data shape:** Yes

The handler normalizes an incoming message ID by removing surrounding `<...>`. For normal
subscriber notifications it searches all three forms, so those rows can be found. For
`delivery_tests`, it executes an exact comparison using only the normalized form.

All current Brevo message IDs in both `delivery_tests` and `email_notifications` are stored
with angle brackets. Therefore a real delivery event can update a subscriber notification,
but it cannot update the corresponding diagnostic test row as implemented.

The existing webhook test covers `email_notifications`; it does not create a bracketed
`delivery_tests` row, which is why the full test suite passes despite this defect.

### RC-7 — Sender identity is a deliverability risk

**Severity:** High risk; not sufficient evidence for a definitive historical disposition  
**Confirmed configuration:** Yes

The Brevo account contains one active sender, and its domain is `gmail.com`. The configured
sender is present and active. Brevo sender verification proves control of that address; it
does not authorize Brevo to authenticate mail as Google’s domain.

Production transactional mail should use a domain controlled by the project with Brevo DKIM
and SPF setup and a compatible DMARC policy. Until then, mailbox providers can route or
reject otherwise accepted messages. Because no delivery webhook existed, the exact final
SMTP disposition of the missing historical test cannot be recovered from local data.

### RC-8 — Upstream monitoring can fail before email generation

**Severity:** Medium  
**Confirmed:** Yes

The monitor correctly records failed runs instead of inventing AQI data. During the audit,
the database showed both successful detections and runs failing because the Open-Meteo
air-quality API could not be reached. The already-running scheduler continued adding runs,
so the latest run changed during inspection.

This is not the cause of every missed email—events do exist—but it can independently create
periods in which there is nothing to fan out.

## 4. Historical test-email reconstruction

There are three historical delivery tests. No addresses are shown here.

| Test | Backend recipient relationship | Brevo evidence | Gmail result | Conclusion |
| --- | --- | --- | --- | --- |
| 1 | Recipient did not match the connected Gmail mailbox | Exact message ID exists in Brevo history | Not found | The verifier searched a different mailbox from the recipient; this result cannot establish non-delivery. |
| 2 | Recipient matched the connected Gmail mailbox | Exact message ID exists in Brevo history | **Inbox** | One historical test did complete through Brevo and was found in Gmail. |
| 3 | Recipient matched the connected Gmail mailbox | Exact message ID exists in Brevo history | Not found | Brevo accepted/logged it, but final delivery vs. filtering/rejection cannot be determined because no webhook event exists. |

All three tests have a provider message ID, and all three exact IDs were found in Brevo’s
read-only transactional history. The history list response supplied message metadata and a
timestamp but no final status/event field. Therefore:

- “API did not receive the request” is ruled out;
- “Brevo rejected the send synchronously” is ruled out;
- test 1 used the wrong verification mailbox;
- test 2 is positive inbox evidence; and
- the exact downstream fate of test 3 remains unobservable.

The admin test path calls Brevo directly and intentionally bypasses
`ALERT_EMAIL_SEND_PAUSED`. The queue pause therefore did **not** cause these historical test
messages to remain unsent.

## 5. Complete flow trace

| Stage | Implementation and evidence | Result |
| --- | --- | --- |
| Detection | `monitor.ts` validates numeric/fresh data, requires consecutive readings, uses warning AQI 151 and critical AQI 201, applies hysteresis/cooldown, and fingerprints events. Mock tests cover spikes, stale/future/missing data, outage, escalation, recovery, and duplicate events. | Logic works; live source is intermittent. |
| Scheduler | `runtime.ts` runs immediately and then every configured interval, prevents overlap within one process, calls monitor → housekeeping → fanout → queue → retention. | Enabled locally because disable flag is unset; pre-existing process was active. |
| Subscriber selection | `digests.ts` selects only verified active rows. Division matching is exact; All-Punjab batches supported events into one digest. | Code passes tests; production audience is zero. |
| Division routing | Division subscribers receive only matching supported divisions and selected severity levels. | Mock PASS; no currently eligible live recipient. |
| All-Punjab routing | New non-recovery events are combined into one digest; overlap and recovery cases are deduplicated. | Mock PASS; `digests` table has zero real rows. |
| Templates | Branded HTML and plain text are generated; dynamic data is escaped; relevant links and identifiers are included. | PASS. |
| Queue insertion | Rendered payload is encrypted and persisted before sending. | PASS; one current welcome row is safely queued. |
| Queue processing | Pause guard, daily cap, bounded batches, claim state, crash recovery, decryption, provider call, and acceptance recording are implemented. | Mechanism PASS; operational sending intentionally paused. |
| Retry handling | Retryable 429/5xx/network/timeout errors schedule exponential backoff; permanent/auth/input failures stop or fail appropriately. | PASS in mocked tests. |
| Duplicate prevention | Event notification checks, digest fingerprints, per-event digest filtering, and stale-send duplicate-risk marking exist. | PASS in mocked tests; delivery remains at-least-once after an ambiguous crash. |
| Brevo request | `POST https://api.brevo.com/v3/smtp/email`, `api-key` header, sender, recipient array, subject, HTML, text, and correlation header are correct. | PASS. |
| Provider acceptance | 201 response message ID is persisted as `accepted`, explicitly not `delivered`. | PASS. |
| Delivery tracking | Requires authenticated Brevo webhook events. | FAIL operationally; no webhook, plus test-ID normalization bug. |
| Admin test endpoint | Requires admin auth, CSRF for cookie sessions, explicit confirmation, fixed approved recipient, rate limit, and a five-minute reuse guard. Provider rejection is stored as `api_failed`. | Security controls pass; current recipient/readiness configuration fails. |
| Gmail verification | Searches the unique identifier with `includeSpamTrash=true`, requests metadata only, and distinguishes inbox/Spam/not-found/unavailable. | Implementation tests pass; current credentials are unusable. |

## 6. Brevo integration audit

### 6.1 Live read-only health

| Check | Result |
| --- | --- |
| API key configured | Yes; value not displayed |
| `GET /v3/account` | HTTP 200 |
| API key accepted | Yes |
| Plan | Free |
| Sender records | 1 |
| Configured sender found | Yes |
| Configured sender active | Yes |
| Sender domain | `gmail.com` |
| Transactional message history | All 3 diagnostic message IDs found |
| Transactional webhook | None (`document_not_found`) |

### 6.2 Request and error behavior

An isolated fetch mock exercised `providerBrevo.ts` without network delivery:

| Scenario | Observed mapping |
| --- | --- |
| HTTP 201 | Returns provider message ID; expected payload/header fields present |
| HTTP 401/403 | `auth-failed`, non-retryable |
| HTTP 400 unverified sender | `invalid-request`, non-retryable |
| HTTP 400 invalid recipient | `invalid-request`, non-retryable |
| HTTP 429 | `rate-limit-paused`, retryable; `Retry-After` honored |
| HTTP 500 | `transient`, retryable |
| Network exception | `network`, retryable |
| Abort/timeout | `transient`, retryable timeout |

No dedicated checked-in `providerBrevo.test.ts` exists. This audit used a temporary mock
harness outside the repository; adding permanent regression coverage requires approval.

### 6.3 Brevo readiness verdict

**Brevo API/account readiness: partial PASS.** The key, endpoint, request format, and active
sender are valid.  
**AirGuard production delivery readiness: FAIL.** A risky sender identity, missing webhook,
registration-helper incompatibility, message-ID matching defect, and unverified end-to-end
production flow remain.

## 7. Admin panel audit

### Correct behavior

- Admin APIs require either a valid bearer token or an HttpOnly session.
- Cookie-authenticated mutations require the CSRF header.
- Test send requires `confirmation: "SEND_ONE_APPROVED_TEST"`.
- An arbitrary recipient is rejected server-side.
- Provider acceptance is labeled **Accepted by Brevo**, not delivered.
- `api_failed` is returned in the body with `ok: false`, and the UI displays the provider
  error rather than claiming success.
- The UI explains that provider acceptance is not delivery.
- Subscriber addresses are masked by default.
- Queue counts and paused state are visible.

### Incorrect or misleading behavior

1. **False Gmail connection health:** row existence is shown as a green “Connected” state,
   even when no token can be decrypted.
2. **Misleading Gmail-arrivals tone:** the tile is green whenever Spam count is zero, even
   when there are Gmail-not-found or Gmail-unavailable tests. Current data therefore renders
   a reassuring tone despite two not-found results.
3. **Provider-events tone:** it can be green with only unmatched/open events and no delivery
   evidence.
4. **Recipient contract mismatch:** the UI validates against Gmail, but the API validates
   against a separate environment-derived address that is not exposed in readiness data.
5. **Pause bypass:** the test endpoint can send a real message while the global email safety
   pause is on. The UI discloses this, but it is still a hazardous default and was the reason
   this audit did not call the endpoint.
6. **Failed-test cooldown:** every recent status, including `api_failed`, is reused for five
   minutes. A corrected provider configuration cannot be re-tested immediately through the
   endpoint.
7. **Webhook-delivered test bug:** even a valid real webhook cannot update a bracketed test
   message ID, as described in RC-6.

## 8. Configuration and documentation audit

No values or addresses are included in this table.

| Variable/config | Current classification | Code behavior / impact |
| --- | --- | --- |
| `EMAIL_PROVIDER` | Set to Brevo | Correct |
| `EMAIL_API_KEY` | Present and live-validated | Correct; secret not displayed |
| `EMAIL_FROM_ADDRESS` | Present; `gmail.com` | Active in Brevo, but poor production authentication choice |
| `EMAIL_FROM_NAME` | Present | Correct |
| `ALERT_EMAIL_SEND_PAUSED` | `1` | Real queue remains untouched; must remain on during remediation |
| `ALERT_TEST_RECIPIENT` | Missing | Falls back to sender; does not match Gmail verifier |
| `APP_BASE_URL` | Local HTTP origin | Cannot receive Brevo webhook; fails production policy |
| `BREVO_WEBHOOK_SECRET` | Present | Route is configured, but no provider webhook reaches it |
| `GMAIL_CLIENT_ID/SECRET` | Present | Gmail integration is considered enabled |
| `GMAIL_REDIRECT_URI` | Local HTTP and matches local app host | Suitable only for local OAuth setup; not production |
| `GMAIL_TOKEN_ENCRYPTION_KEY` | Missing | Stored tokens unusable; OAuth persistence fails |
| `ALERT_PAYLOAD_ENCRYPTION_KEY` | Missing | Development fallback currently decrypts queue; production preflight fails and secret rotation could strand payloads |
| `ALERT_SCHEDULER_DISABLED` | Unset | Scheduler defaults to enabled |
| `ALERT_PROCESS_ROLE` | Unset | Runtime defaults to primary; production preflight requires explicit role |
| `ALERTS_DB_FILE` | Unset | Local relative default works; production preflight requires persistent absolute path |
| `NODE_ENV` | Unset | Production fail-closed config checks are not active |
| `TRUST_PROXY_HOPS` | Unset | Production preflight fails |

Production preflight was run without changing configuration. It failed with 10 errors:

- missing `ALERT_TEST_RECIPIENT`;
- missing `ALERTS_DB_FILE`;
- missing `ALERT_PROCESS_ROLE`;
- missing `ALERT_PAYLOAD_ENCRYPTION_KEY`;
- missing `GMAIL_TOKEN_ENCRYPTION_KEY`;
- `NODE_ENV` not set to production;
- missing `TRUST_PROXY_HOPS`;
- non-HTTPS `APP_BASE_URL`;
- non-public `APP_BASE_URL`; and
- invalid/missing process role.

### Contract/documentation mismatches

- `docs/ALERTS.md` labels `ALERT_TEST_RECIPIENT` optional, while the production preflight
  requires it and the implicit sender fallback is unsafe for Gmail verification.
- The main environment example correctly documents the dedicated Gmail and payload keys,
  but the abbreviated environment block in `docs/ALERTS.md` omits both required encryption
  keys.
- The `AlertsConfig` interface comment says the Gmail encryption key is derived when absent;
  the implementation correctly has **no** fallback. The stale comment should be fixed.
- Documentation describes retry timing as “2 min × attempt” while the implementation uses
  exponential 2, 4, 8, … minute delays capped at one hour.
- An extra Brevo-related MCP token variable exists locally but is not consumed by the email
  alert code and is not part of this integration’s required contract.

## 9. Existing database and queue snapshot

This is a read-only aggregate snapshot. The pre-existing scheduler could change monitor/event
counts after capture.

### Email notifications

| Status | Count |
| --- | ---: |
| Accepted by provider | 4 |
| Canceled | 14 |
| Queued | 1 |
| Retry scheduled | 0 |
| Sending | 0 |
| Delivered | 0 |
| Bounced | 0 |
| Rejected | 0 |
| Failed | 0 |

- The sole pending row is a `welcome` email with zero attempts.
- There are no active retry failures or provider error categories in the queue.
- The 14 error-bearing rows are canceled rows, not provider failures.
- Four rows have provider message IDs but only acceptance state.
- The sole historical critical-alert send is accepted, not delivered; its subscriber is now
  inactive.

### Delivery diagnostics

| Diagnostic state | Count |
| --- | ---: |
| Gmail inbox | 1 |
| Gmail Spam | 0 |
| Gmail not found | 2 |
| Gmail unavailable | 0 stored final rows |
| Total tests | 3 |

The current Gmail status should nevertheless be treated as unavailable because its stored
tokens cannot be decrypted.

### Provider events and digests

- Provider events: 2, both `opened`, neither matching a known stored message ID.
- Delivered/bounce/rejection provider events: 0.
- Real digest rows: 0.
- Therefore All-Punjab combined delivery is covered only by mocked tests, not production
  evidence.

## 10. Test evidence

### Repository test suite

Command:

```text
npx vitest run server/alerts --testTimeout=30000 --reporter=dot
```

Result:

```text
Test Files  11 passed (11)
Tests       87 passed (87)
Duration    76.63s
```

Coverage includes:

- threshold confirmation, escalation, recovery, stale/missing/future data, and outage;
- verification gating;
- division-specific routing;
- one-email All-Punjab digests and overlap deduplication;
- provider-failure retry and pause behavior;
- stale-send crash recovery;
- one-test-email/concurrency controls and provider rejection;
- webhook auth, deduplication, transactionality, and status mapping;
- Gmail OAuth encryption/search/Spam behavior with mocked Google endpoints; and
- admin authentication and CSRF.

Passing tests do not prove real delivery. They also do not cover the real bracketed-message-ID
case for `delivery_tests`.

### Additional isolated mock evidence

Temporary harnesses outside the repository confirmed:

- a paused queue never called the provider and left its row queued;
- a transient queue failure became `retry_scheduled`, then `accepted` after backoff;
- event deduplication remained true after acceptance;
- a wrong test recipient returned 403 `recipient-not-approved`;
- provider rejection produced `api_failed`;
- the test path still called the provider when `emailSendPaused=true`; and
- current Gmail status reports connected while search fails before any Gmail network request.

## 11. Required fixes in priority order

No fix in this list was applied.

### P0 — Must fix before any further real send

1. **Keep `ALERT_EMAIL_SEND_PAUSED=1`.** Do not release the existing queue during diagnosis.
2. **Fix Gmail key and health semantics.** Configure a dedicated
   `GMAIL_TOKEN_ENCRYPTION_KEY`. If the original key cannot be recovered, the existing token
   ciphertext cannot be salvaged; reconnect the dedicated mailbox only after approval. Make
   `connected` require usable/decryptable token state and expose a safe error otherwise.
3. **Set one explicit approved test mailbox.** `ALERT_TEST_RECIPIENT` must exactly match the
   dedicated Gmail OAuth mailbox and must not silently default to the sender.
4. **Fix webhook message-ID matching.** Normalize both stored and incoming IDs, or query all
   bracketed/unbracketed forms for `delivery_tests`, then add a real-shape regression test.
5. **Fix first-webhook registration.** Safely recognize the observed HTTP 400
   `document_not_found` empty-collection response as well as the documented variant.
6. **Use a project-controlled sender domain.** Authenticate it in Brevo with SPF/DKIM and
   verify DMARC alignment before production testing.
7. **Deploy a public HTTPS callback, then register exactly one authenticated webhook only
   after explicit approval.** Verify delivered, bounce, blocked, and invalid mappings with
   signed mock requests before any real test.

### P1 — Required for reliable operation

8. Add a separate default-off gate for admin test sends, or make the global pause block test
   sends unless a second explicit server-side override is enabled. UI text alone is not a
   sufficient safety boundary.
9. Do not reuse an `api_failed` delivery test for the full cooldown after configuration has
   been corrected; preserve concurrency protection without masking a deliberate retry.
10. Make admin readiness compare the approved backend recipient with the Gmail mailbox, not
    only the typed browser value.
11. Make Gmail-arrival and provider-event health tones warn on not-found, unavailable, no
    matching delivery events, and unusable credentials.
12. Stabilize or retry the Open-Meteo/CAMS fetch and alert clearly on consecutive monitor
    failures.
13. Explicitly configure one scheduler owner (`ALERT_PROCESS_ROLE=primary`) and disable the
    scheduler on every API-only replica.

### P2 — Hardening and documentation

14. Add checked-in Brevo-adapter unit tests for every mocked HTTP/network case used in this
    audit.
15. Add a webhook integration test with bracketed Brevo IDs in both notification and
    diagnostic tables.
16. Align `.env.example`, `docs/ALERTS.md`, config comments, and preflight requirements.
17. Configure a dedicated production payload-encryption key before creating any production
    queue row; document rotation/migration behavior.
18. Review the one existing queued welcome row before any future queue release. Do not send
    an expired or superseded capability link.

## 12. Safe verification plan after approval

### Phase A — Still no real email

1. Apply the P0 code/config fixes while retaining `ALERT_EMAIL_SEND_PAUSED=1`.
2. Use an isolated staging database; do not copy or process the current subscriber queue.
3. Run the full tests plus new message-ID, Gmail-health, and registration-response tests.
4. Run production preflight until it passes without printing secret values.
5. Send signed synthetic webhook payloads to staging and verify status transitions,
   deduplication, rejection, and bounce behavior.
6. Verify the Brevo account, authenticated sender domain, webhook URL, and Gmail token health
   using read-only probes.

### Phase B — One explicitly approved delivery test

Only after separate approval for a real send:

1. Keep the subscriber queue paused.
2. Enable only the dedicated test-send gate.
3. Send one unique test to the explicit dedicated mailbox.
4. Require all three pieces of evidence:
   - Brevo returned a message ID;
   - an authenticated webhook recorded `delivered` for the same normalized ID; and
   - Gmail found the unique identifier in Inbox or Spam.
5. Confirm the admin UI shows acceptance and delivery as separate states.
6. Disable the test-send gate again.

### Phase C — Isolated alert-flow validation

1. In staging, create one non-PII test subscriber and complete verification normally.
2. Trigger synthetic division and All-Punjab event fixtures.
3. First use a mock provider to prove exact fanout, digest, retry, and deduplication behavior.
4. If separately approved, send at most one controlled real division alert and one controlled
   digest to the dedicated mailbox.
5. Do not unpause or drain the current real queue until every pending row is individually
   reviewed.

## 13. Final subsystem verdicts

No fixes have been applied. Approval is required before changing code, credentials, OAuth,
webhooks, subscriber state, scheduler state, or queue state.

| Subsystem | Result | Reason |
| --- | --- | --- |
| AQI threshold/detection logic | **PASS** | Comprehensive mocked behavior passes and events are persisted without fabricated data. |
| Live Open-Meteo/CAMS monitoring | **NEEDS REVIEW** | Successful runs occur, but intermittent upstream failures were recorded. |
| Scheduler wiring | **NEEDS REVIEW** | Logic works, but local scheduler is implicitly enabled and production role is unset. |
| Subscriber verification/eligibility | **FAIL** | Zero verified active subscribers; no current alert audience. |
| Division-specific fanout | **PASS** | Exact routing passes tests; no eligible live recipient exists for production proof. |
| All-Punjab combined digest | **NEEDS REVIEW** | Mock scenarios pass; no real digest has ever been created or delivered. |
| Email templates | **PASS** | HTML/text generation, escaping, links, and identifiers are covered. |
| Queue persistence/encryption | **PASS** | Current payload is encrypted/decryptable and queue state persists. |
| Queue retry/deduplication/recovery | **PASS** | Mocked transient retry, duplicate prevention, pause, and crash recovery pass. |
| Current queue operation | **NEEDS REVIEW** | Pause works as intended; one onboarding row remains pending and must not be released blindly. |
| Brevo API adapter/request format | **PASS** | Live key/sender health and isolated request/error mappings are correct. |
| Brevo sender deliverability | **NEEDS REVIEW** | Active sender exists, but `gmail.com` third-party sending is not production-grade authentication. |
| Brevo delivery webhook deployment | **FAIL** | No webhook is registered; callback is local HTTP; registration helper mishandles observed empty-list response. |
| Delivery/bounce status tracking | **FAIL** | No authoritative events, no delivered rows, and diagnostic message-ID matching is broken. |
| Admin authentication and CSRF | **PASS** | Session/bearer/CSRF and explicit-confirmation controls pass tests. |
| Admin test-email workflow | **FAIL** | Recipient contracts conflict, local readiness blocks UI, pause is bypassed, and delivered test matching fails. |
| Admin health/status accuracy | **FAIL** | Gmail and arrival/provider-event tiles can report reassuring states without usable delivery evidence. |
| Gmail OAuth token storage/search | **FAIL** | Missing encryption key makes stored tokens unusable while status falsely says connected. |
| Environment/preflight readiness | **FAIL** | Production preflight has 10 blocking errors. |
| Documentation/config consistency | **NEEDS REVIEW** | Several required/default/key/retry descriptions disagree. |
| Privacy and secret handling | **PASS** | Server-side secret boundaries, encrypted payloads/tokens, masking, and audit redaction are well designed. |
| End-to-end production readiness | **FAIL** | Acceptance is proven, but eligible recipients, delivery evidence, Gmail verification, sender authentication, and production config are not ready. |
