# Database Explanation

## Why AirGuard uses Turso/libSQL

Vercel functions are stateless and may start in different regions or instances. A local SQLite file would not provide reliable persistence across invocations. Production therefore uses **Turso**, a hosted libSQL database with SQLite-compatible SQL. Development and tests use a local SQLite file or `:memory:` through Node's built-in `node:sqlite`.

The alert subsystem exposes one small synchronous database abstraction, so the same SQL and business logic operate against both drivers.

## What is and is not stored

### Stored in Turso

- Subscriber identity, consent timestamp, verification state, coverage, and email preferences.
- Threshold, escalation, and recovery events.
- Persistent email queue and delivery lifecycle.
- Digest idempotency records.
- Hashed capability-token records.
- Monitoring and cron execution history.
- Brevo webhook events.
- Admin delivery-test records.
- Optional encrypted Gmail OAuth credentials.
- Admin audit records, job locks, and shared rate-limit counters.

### Not stored as a long-term air-quality database

Public 30-day history and 48-hour forecasts are requested from Open-Meteo. Turso stores alert-system state, not every hourly CAMS value displayed by the public dashboard.

## Entity relationship overview

```mermaid
erDiagram
    SUBSCRIBERS ||--o{ SECURITY_TOKENS : owns
    SUBSCRIBERS ||--o{ EMAIL_NOTIFICATIONS : receives
    SUBSCRIBERS ||--o{ DIGESTS : receives
    ALERT_EVENTS ||--o{ EMAIL_NOTIFICATIONS : may_trigger
    DIGESTS ||--o{ EMAIL_NOTIFICATIONS : rendered_as

    SUBSCRIBERS {
      text id PK
      text email UK
      integer email_verified
      text coverage_type
      text selected_division
      text alert_preferences
      integer is_active
      integer consent_accepted_at
    }
    ALERT_EVENTS {
      text id PK
      text division_id
      text event_type
      text severity
      real aqi_value
      text event_fingerprint UK
      text status
    }
    EMAIL_NOTIFICATIONS {
      text id PK
      text subscriber_id FK
      text alert_event_id FK
      text digest_id FK
      text notification_type
      text status
      integer attempts
      text provider_message_id
      text payload
    }
    DIGESTS {
      text id PK
      text subscriber_id FK
      text digest_fingerprint
      text included_event_ids
      text status
    }
    SECURITY_TOKENS {
      text id PK
      text subscriber_id FK
      text token_hash UK
      text purpose
      integer expires_at
      integer used_at
    }
```

## Table-by-table explanation

### `subscribers`

One row per normalized unique email address.

Important columns:

- `email_verified`: only `1` allows alert/digest fan-out.
- `is_active`: becomes `0` immediately after unsubscribe or provider suppression.
- `coverage_type`: `division` or `all`.
- `selected_division`: required for division coverage, `NULL` for all-Punjab coverage.
- `alert_preferences`: JSON containing warning/critical selections and recovery preference.
- `consent_accepted_at`: audit evidence for the explicit form consent.

An unsubscribed or provider-suppressed address is not silently restored. A later explicit subscription resets it to pending verification, revokes old capability links, and requires a fresh email confirmation.

### `alert_events`

Stores confirmed server-side events:

- `threshold`: a division crosses warning or critical.
- `escalation`: an active warning rises to critical.
- `recovery`: consecutive values fall below the recovery boundary.

`event_fingerprint` is unique, preventing repeated scheduler runs from creating the same event again. Events also carry source, observed time, detection time, pollutant snapshot, and status.

### `email_notifications`

This is the durable queue and delivery ledger.

Lifecycle:

```text
queued → sending → accepted → delivered
                   ↘ bounced / rejected
failure → retry_scheduled → sending
                     ↘ failed
queued/sending/retry_scheduled → canceled
```

`accepted` means Brevo accepted the API submission; it does **not** mean the mailbox received it. `delivered` requires an authenticated Brevo webhook. The rendered payload is AES-256-GCM encrypted because it may contain capability URLs.

### `digests`

Provides one-per-batch and one-per-day idempotency.

- Alert batch digests hash the included event IDs per subscriber.
- Daily reports use `daily:YYYY-MM-DD` in Pakistan Standard Time.
- `UNIQUE(subscriber_id, digest_fingerprint)` blocks duplicates even if cron calls overlap or retry.

### `security_tokens`

Stores verification, manage, and unsubscribe token metadata. Raw token values are never persisted. The database stores a purpose-separated HMAC-SHA-256 hash, expiry, and use timestamp.

### `monitor_runs` and `cron_runs`

- `monitor_runs` records the result of each CAMS threshold evaluation.
- `cron_runs` records authenticated serverless job invocations, including success, failure, or overlap skip.

These tables provide operational evidence that a scheduler endpoint returned more than a superficial HTTP 200.

### `provider_events`

Stores deduplicated Brevo webhook events using a unique `(provider, event_key)` pair. Delivery, hard bounce, spam complaint, click, open, and provider unsubscribe events can be audited without treating acceptance as delivery.

### `delivery_tests`

Records the admin “Send & Verify Test Email” workflow. Polling reads the existing row; it does not re-send. Status distinguishes accepted, delivered, Gmail inbox, Gmail spam, not found, and unavailable.

### `gmail_credentials`

Optional single-row OAuth credential storage. Refresh/access tokens are encrypted. Gmail access is read-only and is used only for controlled delivery diagnostics.

### `audit_log`

Records protected administrative actions with actor, action, target, detail, IP, and timestamp.

### `job_locks`

A best-effort cross-instance lock prevents overlapping cron runs. The lock has a ten-minute stale timeout; idempotency constraints remain the second line of defence.

### `rate_limits`

Shared fixed-window counters protect email-sending endpoints across serverless instances. IP/email keys are SHA-256-derived bucket identifiers, so raw addresses are not stored in this table.

## Data-integrity mechanisms

1. Unique subscriber email constraint.
2. Unique event fingerprint.
3. Unique digest fingerprint per subscriber.
4. Atomic queue claim before calling Brevo.
5. Retry timestamps and maximum-attempt checks.
6. Webhook event deduplication.
7. Cross-instance cron lock.
8. Verification/active gating in every fan-out query.
9. Stale-data rejection before event creation.
10. Retention passes that purge old sensitive payloads and diagnostics.

## Privacy and security

- Tokens: random 32-byte URL-safe values; only HMAC hashes stored.
- Queue payloads: AES-256-GCM encryption at rest.
- Admin recipient addresses: masked by default.
- Admin sessions: HttpOnly, Secure in production, SameSite=Strict, CSRF header.
- Production secrets: environment variables, never browser bundle or logs.
- Rate-limit keys: hashed before persistence.
