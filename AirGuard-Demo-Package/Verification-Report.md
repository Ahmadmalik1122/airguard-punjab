# Production Verification Report

**Verification date:** 17 November 2026 (PKT)  
**Production URL:** <https://airguard-punjab.vercel.app>  
**Verified application code commit:** `b0e238d`  
**Production deployment:** `airguard-punjab-1y2dzj2ij-…`  
**Deployment status:** Ready; production alias attached

## 1. Build and automated tests

| Check | Result |
|---|---|
| TypeScript + Vite + Vercel API build | Passed |
| Vitest files | 31 passed |
| Vitest tests | 231 passed |
| Local generated API bundle | Built successfully |
| Git push of application code | `origin/master` matched `b0e238d` before documentation work |

## 2. Public route verification

The following pages were opened on the actual production domain, waited for their live content, checked for browser console errors, and inspected for expected controls/content.

| Route | Verified evidence | Console errors |
|---|---|---:|
| `/` | Current AQI summary, six pollutant cards, all-ten cards, trend, ranking, forecast preview, recent alerts | 0 |
| `/cities` | Ten cards/links, search/filter, metric switch, weekly distribution, comparison table, map | 0 |
| `/cities/lahore` | Summary, pollutant cards, 30-day history, 48-hour outlook, health actions | 0 |
| `/forecast` | Daily outlook, AQI/PM charts, PM2.5 and 24-hour control change, forecast distinctions | 0 |
| `/alerts` | Active, History, Settings, Email alerts, local simulations clearly labelled | 0 |
| `/methodology` | Source pipeline, ten divisions, AQI table, pollutants, forecast honesty, limitations | 0 |
| `/admin/alerts` | Protected access gate; no private rows rendered while unauthenticated | 0 |
| `/verify-email` without token | Safe “Verification failed / missing token” state | 0 |
| `/manage` without token | Safe invalid-link state | 0 |
| `/unsubscribe` without token | Safe invalid-link state | 0 |

## 3. Live Open-Meteo and map verification

- Production Open-Meteo Air Quality requests returned HTTP 200.
- The request contained the ten headquarters coordinates.
- Division explorer displayed ten unique division routes.
- Search for Multan reduced both the card list and map to one result; clearing restored ten.
- Leaflet created ten interactive vector points.
- Twelve visible OSM tile images loaded successfully during the map check.
- Clicking a point navigated to a real division detail page.

## 4. Interactive controls

| Control | Verified result |
|---|---|
| Dashboard range | `24h` became the selected radio option |
| Dashboard ranking metric | `PM2.5` became selected |
| Theme | Root theme changed from light to dark |
| Cities search | One Multan result/map point; then ten restored |
| Cities metric | PM2.5 ranking selected |
| Forecast metric | PM2.5 main chart loaded |
| Forecast history | Past 24h selected |
| Alerts History | Past alerts rendered |
| Alerts Settings | Threshold fields and three local switches rendered |
| Email alerts | Real subscription form and ten-division dropdown rendered |
| Form validation | Empty submit showed validation; no network email send occurred |
| All-Punjab coverage preview | Summary changed to “All Punjab divisions” |

## 5. AirGuard AI verification

### Browser E2E question

> Compare Lahore and Multan using the current AQI and PM2.5 values. Mention the source.

### Result

- Production request: `POST /api/assistant/chat`.
- HTTP status: 200.
- Browser-observed duration: approximately 2.25 seconds.
- Response included Lahore, Multan, US AQI, PM2.5, relative comparison, Pakistan-local update time, and CAMS/Open-Meteo model disclaimer.
- Browser console errors: zero.
- Model: `gemini-2.5-flash`.

Five consecutive post-fix reliability probes also returned HTTP 200, with durations from approximately 0.74 to 2.17 seconds.

### Intermittent provider handling

Production logs identified one Google 503. Code commit `b0e238d` added up to three attempts for transient Gemini 5xx/network failures. Invalid key, unavailable model, quota, timeout, and safety errors remain explicit rather than hidden.

`GET /api/assistant/health` confirms configuration/model name; it is not itself a generation test. The POST/browser evidence above is the functional proof.

## 6. Important API responses

| Request | Expected | Observed |
|---|---:|---:|
| `GET /api/health` | Ready | 200 |
| `GET /api/assistant/health` | Configured/model | 200 |
| Valid `POST /api/assistant/chat` | Live answer | 200 |
| Unauthenticated `GET /api/alerts/admin/stats` | Reject | 401 |
| Unauthenticated `POST /api/alerts/cron/daily` | Reject | 401 |
| Unauthenticated `POST /api/alerts/webhook/brevo` | Reject | 401 |

## 7. Historical real-email evidence

The user chose **No new email** during demo-package preparation. No subscription was reactivated and no fresh test message was sent.

Turso notification rows and authenticated Brevo webhook updates for the previously approved controlled mailbox show:

| Notification type | Final status |
|---|---|
| Verification | Delivered |
| Verified welcome | Delivered |
| Daily digest | Delivered |
| Division threshold alert | Delivered |
| Unsubscribe confirmation | Delivered |

Additional evidence:

- Daily digest fingerprint: `daily:2026-11-17`, status `sent`.
- Pending/sending/retry queue count: 0.
- Controlled subscriber: verified but inactive after intentional unsubscribe.
- Verified active subscriber count: 0.
- Two older records remain unverified and require fresh verification.
- Unsubscribe succeeded once, marked the token used, deactivated the subscriber, delivered confirmation, and rejected replay with 403.

No mailbox address, provider message ID, capability token, or private subscriber record is included in this package.

## 8. Alert/suppression evidence

- A real controlled division alert was submitted through Brevo and recorded delivered by webhook.
- An authenticated controlled hard-bounce webhook test against that real message produced `suppressed: 1` and deactivated the subscriber while preserving prior delivery evidence.
- This was a controlled signed webhook simulation, not an actual Gmail hard bounce; the distinction is retained in project reporting.

## 9. Scheduler evidence and limitation

Vercel lists one registered job:

```text
/api/alerts/cron/daily    0 1 * * *
```

- Nominal time: 01:00 UTC / 06:00 PKT.
- Turso has successful `daily` cron runs, including one enqueued report followed by an idempotent duplicate run.
- Turso has successful manual/authenticated `tick` runs.
- User selected Vercel-only operation.
- Vercel Hobby can have schedule jitter.
- No frequent production cron continuously invokes `/api/alerts/cron`; therefore guaranteed real-time threshold monitoring is not claimed.

## 10. Responsive verification

### Mobile: 390×844

Routes checked: Overview, Cities, Division Detail, Forecast, Alerts, Methodology.

For every route:

- `innerWidth = clientWidth = scrollWidth = 390`.
- No page-level horizontal overflow.
- Mobile menu button visible.
- Desktop sidebar hidden.
- Main content width 390.

### Desktop: 1440×900

- No page-level horizontal overflow.
- Desktop sidebar visible.
- Mobile menu hidden.
- Main content rendered at approximately 1162 px beside the sidebar.

Screenshots are in `assets/` and were visually inspected.

## 11. Privacy review of deliverables

- No `.env` file committed.
- No API key, admin token, cron secret, Turso token, Brevo secret, Gmail token, raw verification/manage/unsubscribe token, or tokenized URL appears in the Markdown package.
- Included screenshots show public CAMS values and an AI response only.
- No personal email address or subscriber name appears in screenshots.
- Protected admin interior was not captured because the production secret was not exposed.
- Recordings were not generated; therefore no unreviewed private video was committed.

## 12. Recording status

Direct video/audio capture was unavailable: the browser harness supports screenshots but not recording, and FFmpeg/OBS were not installed. No fake MP4 was created. Complete full/short narration and operator scripts are provided instead.
