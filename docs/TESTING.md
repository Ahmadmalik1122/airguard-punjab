# Testing Guide — AirGuard Punjab

## 1. Commands

```bash
npm test          # Vitest run (all suites)
npm run build     # tsc --noEmit && vite build (type-check + production build)
npm run dev       # frontend + backend with hot reload
npm start         # production-style server (run npm run build first)
```

There is no separate ESLint/Prettier configuration in this repository; the
project's static gate is `tsc --noEmit` (run by `npm run build`). Do not add a
formatter dependency just to reflow code.

## 2. Suite layout (24 files)

| Area | Files |
| --- | --- |
| Assistant backend | `server/app.test.ts`, `dataContext.test.ts`, `gemini.test.ts`, `validation.test.ts` |
| Transport/security | `server/securityHeaders.test.ts`, `transportSecurity.test.ts`, `rateLimit.test.ts` |
| Alerts — API/auth | `server/alerts/admin.test.ts`, `adminSession.test.ts`, `antiEnumeration.test.ts`, `audit.test.ts`, `subscriptions.test.ts`, `privacy.test.ts` |
| Alerts — engine | `server/alerts/monitor.test.ts`, `digests.test.ts`, `queueRecovery.test.ts`, `config.test.ts`, `diagnostics.test.ts`, `providerBrevo.test.ts` |
| Frontend | `src/lib/aqi.test.ts`, `src/data/alerts.test.ts`, `src/services/openMeteo.test.ts`, `src/services/assistant.test.ts`, `src/components/assistant/richText.test.tsx` |

The suites run fully offline: Open-Meteo, Gemini, Brevo and Gmail are injected or
mocked, and alert tests use an in-memory SQLite database with a fixed clock.

## 3. Coverage highlights

- US EPA AQI math, category boundaries and pollutant metadata.
- Open-Meteo multi-location parsing, unit conversion, error/timeout handling.
- Assistant request validation, size limits, rate limiting and error mapping.
- Security headers, HTTPS redirect/HSTS, proxy-hop trust.
- Subscription validation, anti-enumeration, token single-use, manage/update,
  unsubscribe and privacy retention.
- Admin bearer/session auth, CSRF, audit logging and rate limits.
- Monitor confirmation, escalation, hysteresis, recovery, cooldown and stale
  data rejection.
- Division-only fan-out, All-Punjab combined digest, duplicate suppression,
  recovery eligibility.
- Queue retry/backoff, crash recovery of stale `sending` rows, pause behavior.
- Brevo adapter mapping for 201/400/401/403/429/5xx/network/timeout.
- Webhook authenticity, de-duplication and delivered/bounce/reject transitions.
- Template rendering and HTML escaping.

## 4. Email workflow verification (mocked, no real sends)

The audit used a temporary harness (not shipped) that:

1. starts the real Express app with an in-memory SQLite database;
2. injects a fake `EmailProvider` that records payloads and returns fake ids;
3. subscribes one division subscriber and one All-Punjab subscriber over HTTP;
4. decrypts the queued welcome email, extracts the verification link and
   verifies both subscribers through `POST /api/alerts/verify`;
5. runs the monitor against a fixed scenario dataset (Lahore + Multan above the
   warning threshold);
6. fans out and drains the queue;
7. asserts one division email + one combined digest, correct recipients and no
   duplicates on a second fan-out;
8. feeds a `delivered` webhook and asserts the row upgrades from `accepted` to
   `delivered`, then checks duplicate webhook handling;
9. exercises transient retry/backoff and `ALERT_EMAIL_SEND_PAUSED=1`.

Result at audit time: **27/27 checks passed**. No request reached Brevo.

To repeat this kind of test, reuse `server/alerts/testing.ts`
(`makeAlertsConfig`, `makeScenarioDataset`, `TEST_NOW`) and inject a fake
provider into `createAlertsRuntime({ inject: { provider } })`.

## 5. What is intentionally not run automatically

These require external services or explicit approval and are **not** part of the
offline suite:

- Live Open-Meteo/CAMS fetch (network + provider rate limits).
- Live Gemini request (uses the real key/quota).
- Live Brevo account probe or send (provider side effects; sending requires
  client approval).
- Live Gmail OAuth connection/search (requires a real Google account).
- Production deployment, Railway, DNS/TLS and webhook registration.

The adapters are covered by mocked tests; do not claim live delivery from a
passing offline suite.

## 6. Baseline results

Recorded during the final audit:

| Check | Before cleanup | After cleanup |
| --- | --- | --- |
| `npm test` | 24 files / 181 tests passed | 24 files / 181 tests passed |
| `npm run build` | passed (tsc + Vite) | passed (tsc + Vite) |
| Backend startup (`/api/health`) | — | `ok`, `alertsDatabase=ready` |
| Mocked email E2E | — | 27/27 checks passed |
| `npm audit --omit=dev` | — | 0 vulnerabilities |

## 7. Adding tests

- Keep provider/network calls injectable; never call a real provider in a test.
- Use `:memory:` SQLite and the fixed `TEST_NOW` clock.
- Prefer asserting observable state (DB rows, HTTP status/body, recorded
  payloads) over implementation details.
- Do not weaken assertions to make a failing test pass; fix the regression.
