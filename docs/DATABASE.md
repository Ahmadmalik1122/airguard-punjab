# Database Structure — AirGuard Punjab alerts

The alert subsystem uses a single SQLite database via Node's built-in
`node:sqlite` (no native dependency). Default path: `data/airguard-alerts.db`
(override with `ALERTS_DB_FILE`). Tests use `:memory:`.

## 1. Connection settings

- WAL journal mode (concurrent reads while the scheduler writes).
- `PRAGMA foreign_keys = ON`.
- `PRAGMA busy_timeout = 5000`.
- `PRAGMA secure_delete = ON` (deleted page content is overwritten).
- Schema creation and additive migrations run automatically on startup.
- The database file is created with restrictive permissions where the OS
  supports it.

## 2. Tables

### `subscribers`

One row per opted-in address.

| Column | Notes |
| --- | --- |
| `id` TEXT PK | UUID |
| `full_name` TEXT | Display name |
| `email` TEXT UNIQUE | Normalised lowercase address |
| `email_verified` INTEGER | 0/1 |
| `verification_token_hash`, `verification_expires_at` | Legacy columns kept for compatibility; live tokens are in `security_tokens` |
| `coverage_type` TEXT | `division` or `all` |
| `selected_division` TEXT | Division id; NULL for `all` |
| `alert_preferences` TEXT | JSON `{ severityLevels, recoveryEnabled }` |
| `is_active` INTEGER | 0 after unsubscribe |
| `consent_accepted_at`, `created_at`, `updated_at` | Epoch milliseconds |

### `alert_events`

Persisted monitor findings with stable fingerprints.

| Column | Notes |
| --- | --- |
| `id` TEXT PK | UUID |
| `division_id` TEXT | One of the ten division ids |
| `event_type` TEXT | `threshold`, `escalation`, `recovery` |
| `severity` TEXT | `warning`, `critical` |
| `aqi_value` REAL | US AQI at detection |
| `aqi_standard` TEXT | `us` (default) or `eu` |
| `pollutant_readings` TEXT | JSON snapshot |
| `primary_pollutant` TEXT | Dominant pollutant key |
| `data_source` TEXT | Provider/model label |
| `observed_at`, `detected_at` | Epoch milliseconds |
| `event_fingerprint` TEXT UNIQUE | Prevents duplicate events for the same unchanged condition |
| `status` TEXT | `active` or `resolved` |
| `recovery_notified_at` | Epoch milliseconds |

### `email_notifications`

The durable outbound queue.

| Column | Notes |
| --- | --- |
| `id` TEXT PK | UUID; also used as the provider correlation key |
| `subscriber_id` FK | Owner |
| `alert_event_id` FK | Set for individual alerts/recoveries |
| `digest_id` FK | Set for combined All-Punjab digests |
| `notification_type` | `welcome`, `verify`, `division_alert`, `critical_alert`, `digest`, `recovery` |
| `provider_message_id` | Brevo acceptance id |
| `status` | `queued → sending → accepted → delivered`, plus `retry_scheduled`, `bounced`, `rejected`, `failed`, `canceled` |
| `attempts` | Failed attempts so far |
| `attempted_at`, `next_attempt_at` | Backoff scheduling |
| `accepted_at`, `delivered_at` | Provider acceptance vs confirmed delivery |
| `error_message` | Last error (truncated) |
| `duplicate_risk` | 1 when crash recovery may re-send |
| `payload` | AES-256-GCM ciphertext of the rendered email |

### `digests`

One combined email per All-Punjab subscriber per event batch.

| Column | Notes |
| --- | --- |
| `id` TEXT PK | UUID |
| `subscriber_id` FK | Owner |
| `digest_fingerprint` | SHA-256 of the sorted included event ids |
| `included_event_ids` | JSON array |
| `status` | `pending`, `sent`, `failed` |
| `created_at`, `sent_at` | Epoch milliseconds |

`UNIQUE (subscriber_id, digest_fingerprint)` makes duplicate digests
impossible even under concurrent runs.

### `security_tokens`

Verification, manage and unsubscribe capability tokens.

| Column | Notes |
| --- | --- |
| `id` TEXT PK | UUID |
| `subscriber_id` FK | Owner |
| `token_hash` TEXT UNIQUE | HMAC-SHA-256; the raw token is never stored |
| `purpose` | `verify`, `manage`, `unsubscribe` |
| `expires_at`, `used_at`, `created_at` | Epoch milliseconds |

### `monitor_runs`

Audit trail of scheduler passes: start/finish time, `running/success/failed`,
event count and a short note.

### `provider_events`

De-duplicated Brevo webhook events. `UNIQUE (provider, event_key)` prevents the
same provider event from being applied twice.

### `delivery_tests`

Admin "Send & Verify Test Email" records: unique identifier, recipient,
provider message id, status (`not_sent`, `api_failed`, `accepted`, `delivered`,
`gmail_inbox`, `gmail_spam`, `gmail_not_found`, `gmail_pending`,
`gmail_unavailable`) and Gmail check metadata.

### `gmail_credentials`

Single row (`id = 1`) for the optional read-only Gmail connection. Refresh and
access tokens are AES-256-GCM encrypted with `GMAIL_TOKEN_ENCRYPTION_KEY`; the
key has no fallback.

### `audit_log`

Append-only admin/security audit trail: actor, action, target, JSON detail, IP
and timestamp. Never contains tokens, secrets or full email addresses.

## 3. Relationships

```
subscribers 1───n email_notifications
subscribers 1───n digests
subscribers 1───n security_tokens
alert_events 1───n email_notifications (alert_event_id)
digests      1───n email_notifications (digest_id)
```

## 4. Lifecycle and retention

- Queued payloads survive restarts; stale `sending` rows are recovered after
  15 minutes and flagged `duplicate_risk` (at-least-once semantics).
- Terminal payloads are cleared after `ALERT_RETENTION_DAYS` (default 90).
- Old provider events and completed delivery tests are purged on the same
  schedule; both may contain recipient addresses.
- `ALERT_AUDIT_RETENTION_DAYS` (default 365) bounds the audit log.
- Set either retention value to `0` to disable that purge.

## 5. Backup and verification

- `npm run db:export` exports a consistent snapshot for handover/analysis.
- `npm run backup:verify -- <path>` checks a backup file's integrity.
- Never copy a live `.db` file while the server is writing; use the export
  script (it uses SQLite's backup mechanism) or stop the process first.
- `data/`, `*.db`, `*.db-wal`, `*.db-shm` are git-ignored.
