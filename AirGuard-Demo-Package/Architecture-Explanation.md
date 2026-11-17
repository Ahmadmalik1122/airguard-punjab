# System Architecture Explanation

## 1. Architectural style

AirGuard Punjab is a TypeScript full-stack single-page application with two distinct data paths:

1. **Public visualization path:** React fetches keyless CAMS model data directly from Open-Meteo and renders dashboards, charts, comparisons, and the map.
2. **Protected automation path:** an Express serverless API handles Gemini, subscriptions, Turso persistence, Brevo email, webhooks, and scheduler jobs.

This split keeps the interactive dashboard fast while ensuring secrets and durable notification state remain server-side.

## 2. High-level component diagram

```mermaid
flowchart LR
    U[Public user browser]
    A[Admin browser]
    R[React 19 SPA<br/>Vite + TypeScript + Tailwind]
    E[Express 5 API<br/>Vercel serverless function]
    OM[Open-Meteo APIs<br/>CAMS air quality + weather]
    G[Google Gemini API<br/>gemini-2.5-flash]
    T[(Turso / libSQL)]
    B[Brevo transactional email]
    W[Brevo authenticated webhook]
    C[Vercel Cron<br/>daily at 01:00 UTC]
    OSM[OpenStreetMap tiles]
    M[Authorized mailbox]

    U --> R
    A --> R
    R -->|keyless air-quality request| OM
    R -->|map tiles| OSM
    R -->|assistant + alert APIs| E
    E -->|short cached CAMS snapshot| OM
    E -->|grounded prompt| G
    E <--> T
    E -->|send API| B
    B --> M
    B --> W --> E
    C -->|Bearer CRON_SECRET| E
```

## 3. Frontend structure

### Application shell

- Responsive sidebar on desktop and modal drawer on smaller screens.
- Header with route title, division selector on city-scoped pages, refresh button, theme control, and live clock.
- Floating AirGuard AI widget available across routes.
- React Router controls route-specific pages while preserving SPA interactions.

### Public pages

| Route | Main responsibility |
|---|---|
| `/` | Current AQI summary, six pollutants, all-ten ranking, history, forecast preview, alerts |
| `/cities` | Search/sort/compare all ten divisions, Leaflet map, weekly category distribution, table |
| `/cities/:cityId` | Division-specific current values, 30-day history, 48-hour forecast, health actions |
| `/forecast` | Pollutant/history controls, current and peak metrics, daily outlook, CAMS forecast charts |
| `/alerts` | Local alert centre, history, device settings, real email subscription form |
| `/methodology` | Data provenance, AQI interpretation, pollutant explanations, limitations |
| `/verify-email` | Scanner-safe validation followed by explicit activation POST |
| `/manage` | Token-protected subscription preferences |
| `/unsubscribe` | Immediate token-protected deactivation |
| `/admin/alerts` | Protected operational dashboard |

### Frontend state

- Selected division, theme, refresh cycle: React UI context plus local preference storage.
- Dashboard dataset: in-memory cache, 20-minute TTL, shared in-flight request.
- Alert acknowledgement/dismissal and public settings: localStorage.
- Assistant conversation: sessionStorage only.
- No API keys or provider secrets are bundled into browser JavaScript.

## 4. Public data flow

```mermaid
sequenceDiagram
    participant User
    participant React as React page
    participant Service as airQualityService
    participant OM as Open-Meteo Air Quality API

    User->>React: Open dashboard or change division/range
    React->>Service: Request view model
    Service->>Service: Check cycle + 20-minute cache
    alt cache is stale/missing
      Service->>OM: One request for 10 HQ coordinates
      OM-->>Service: Hourly CAMS model arrays
      Service->>Service: Validate, convert units, split history/forecast
    end
    Service-->>React: Typed dashboard/explorer/detail data
    React-->>User: AQI cards, charts, ranking, map, guidance
```

The response includes 31 days requested from the provider and up to 48 forecast hours used by AirGuard. Concurrent React consumers share one in-flight request. The refresh button increments a cycle counter, invalidating the cached snapshot.

## 5. AI assistant flow

```mermaid
sequenceDiagram
    participant User
    participant Widget
    participant API as POST /api/assistant/chat
    participant Context as Data-context loader
    participant OM as Open-Meteo/CAMS
    participant Gemini

    User->>Widget: Ask an air-quality question
    Widget->>API: Bounded conversation + page context
    API->>API: Validate roles, lengths, count; rate-limit IP
    API->>Context: Load cached live snapshot
    Context->>OM: 2-day / 48-hour dataset if cache expired
    OM-->>Context: CAMS model data
    Context-->>API: Structured ten-division JSON context
    API->>Gemini: Persona + strict rules + live context + recent turns
    alt transient 5xx/network failure
      API->>Gemini: Retry (up to 3 attempts total)
    end
    Gemini-->>API: Answer
    API-->>Widget: Reply, model, source, update time, availability
```

The prompt tells Gemini that the server-generated JSON is authoritative, prohibits invented readings/stations, limits scope to ten divisions, separates US and European AQI, requires timestamps/source, and restricts health content to general guidance.

If Open-Meteo fails and no recent cache is safe, Gemini receives an explicit unavailable context. It must say the data is unavailable instead of filling gaps.

## 6. Subscription and verification flow

```mermaid
sequenceDiagram
    participant User
    participant Form
    participant API
    participant DB as Turso
    participant Brevo
    participant Mailbox

    User->>Form: Name, email, coverage, severity, consent
    Form->>API: POST /api/alerts/subscribe
    API->>API: Validate + rate-limit + anti-enumeration response policy
    API->>DB: Insert/update pending subscriber
    API->>DB: Store HMAC token hash; encrypted queued email
    API->>Brevo: Send verification email in-request
    Brevo-->>Mailbox: Verification message
    User->>API: GET /verify (validate only)
    User->>API: POST /verify (explicit activation)
    API->>DB: Mark token used + email_verified=1
    API->>Brevo: Send verified welcome
```

GET does not consume the verification token because security scanners and mail clients can prefetch links. Activation only occurs after the user's explicit button sends POST.

Existing verified-active duplicate subscriptions return the same generic response but do not mutate or send mail. An unsubscribed/suppressed address must complete fresh verification.

## 7. Threshold-monitoring architecture

```mermaid
flowchart TD
    S[Authenticated tick invocation]
    L[Load shared CAMS dataset]
    V{Fresh and finite?}
    C[Check consecutive readings]
    T{Threshold state}
    P[Persist unique event fingerprint]
    F[Fan out by verified subscriber coverage/preferences]
    Q[Durable encrypted email queue]
    B[Brevo send]
    H[Authenticated Brevo webhook]
    D[Delivered/bounced/rejected status]

    S --> L --> V
    V -- no --> X[Skip division; record stale/no-data]
    V -- yes --> C --> T
    T -- warning >=151 --> P
    T -- critical >=201 --> P
    T -- recovery below 141 with confirmation --> P
    P --> F --> Q --> B --> H --> D
```

Default controls:

- Warning: US AQI ≥151.
- Critical: US AQI ≥201.
- Confirmation: two consecutive hourly readings.
- Recovery: below warning minus 10 AQI for the confirmation count.
- Cooldown: six hours unless severity escalates.
- Stale cutoff: three hours.

The engine is idempotent, but current Vercel-only production does not continuously invoke the frequent tick endpoint. This is documented as a deployment limitation, not hidden.

## 8. Daily report flow

```mermaid
sequenceDiagram
    participant Cron as Vercel Cron 01:00 UTC
    participant API as /api/alerts/cron/daily
    participant Air as CAMS loader
    participant Weather as Open-Meteo weather
    participant DB as Turso
    participant Queue
    participant Brevo

    Cron->>API: Authorization: Bearer CRON_SECRET
    API->>Air: Load all-ten current/history/forecast
    API->>Weather: Load all-ten weather in parallel
    Air-->>API: Fresh AQI data
    Weather-->>API: Temperature/humidity/wind/rain or empty fallback
    API->>DB: Select verified active subscribers
    API->>DB: Insert unique daily:PKT-date digest
    API->>Queue: Enqueue one report per subscriber
    Queue->>Brevo: Bounded queue drain
```

A weather-provider failure does not withhold the air-quality report; the template states that weather is unavailable. A stale queued daily report is canceled rather than delivered days late.

## 9. Email queue and delivery

### Queue safety

- Durable rows survive function restarts.
- Atomic state transition prevents concurrent sends of one row.
- Transient Brevo failures use exponential backoff: two minutes, doubling, capped at one hour.
- Maximum attempts are configurable (default five).
- Daily accepted-email cap defaults to 300 for the Brevo free tier.
- A stale `sending` row is recovered after 15 minutes and marked `duplicate_risk` because exactly-once delivery cannot be guaranteed after a crash.

### Delivery truth

- `accepted`: Brevo API receipt only.
- `delivered`: authenticated webhook evidence.
- `bounced` / `rejected`: provider event.
- `opened` / `click`: engagement evidence, not a replacement for delivery.

## 10. Deployment architecture

```mermaid
flowchart TB
    Git[Private GitHub repository]
    V[Vercel production project]
    Static[Static Vite assets]
    Fn[api/index.js serverless Express bundle]
    Cron[Vercel daily cron]
    Turso[(Turso)]

    Git --> V
    V --> Static
    V --> Fn
    Cron --> Fn
    Fn <--> Turso
```

`vercel.json` rewrites `/api/*` to the Express function and all other routes to `index.html`, allowing React Router deep links. The function has a 60-second maximum duration and includes libSQL native dependencies.

## 11. Security architecture

### Secrets

Gemini, Brevo, Turso, HMAC, admin, encryption, webhook, and cron secrets are server environment variables. Production startup fails closed when security-critical values are missing or weak.

### Capability links

Verification, manage, and unsubscribe links use 32 random bytes. Only a purpose-separated HMAC is stored. Links expire; verification/unsubscribe are consumed as required, and old lifecycle links are revoked on re-subscription.

### Admin

`ADMIN_TOKEN` is exchanged for a short-lived in-memory session. The cookie is HttpOnly, SameSite=Strict, path-scoped, and Secure in production. Mutating requests also require a CSRF header token held only in page memory.

### Browser hardening

- Content Security Policy.
- HSTS.
- `X-Frame-Options: DENY` and `frame-ancestors 'none'`.
- MIME sniffing protection.
- Restrictive Permissions Policy.
- Same-origin opener/resource policies.
- Strict-origin referrer policy.

### Abuse controls

- Chat request limits and per-IP rate limit.
- In-memory plus Turso-shared signup/resend limits.
- Anti-enumeration subscription responses.
- Authenticated cron and webhook routes.
- Pre-approved exact recipient requirement for admin delivery tests.

## 12. Failure philosophy

AirGuard fails visibly and safely:

- No mock pollution values.
- No stale reading promoted to a new emergency event.
- No unverified/inactive subscriber fan-out.
- No acceptance receipt called delivery.
- No current value called a sensor reading.
- No shaded band called a validated confidence interval.
- No disabled or unscheduled monitor called real-time production alerting.
