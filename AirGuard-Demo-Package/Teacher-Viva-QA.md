# Teacher Viva Questions and Accurate Answers

These answers describe the implemented production code. They intentionally do not claim physical sensors, a custom machine-learning forecast, exact Hobby-cron timing, or continuously scheduled real-time alerts.

## A. Basic project questions

### 1. What is AirGuard Punjab?

AirGuard Punjab is a responsive web application that explains and compares air quality across ten administrative divisions of Punjab, Pakistan. It combines CAMS model data from Open-Meteo, charts, a map, health-category guidance, verified email automation, and a Gemini assistant grounded in the same live dataset.

### 2. What problem does the project solve?

Raw atmospheric data is difficult for ordinary users to interpret and current values alone do not support planning. AirGuard turns model output into categories, pollutant explanations, comparisons, history, forecast context, and opt-in notifications.

### 3. Who are the target users?

Residents, families, schools, outdoor workers, public-awareness teams, researchers doing basic comparison, and operators managing the notification service.

### 4. What is the primary objective?

To make Punjab air-quality information understandable and actionable while remaining honest about source, scale, uncertainty, and current operational limits.

### 5. What is the geographic scope?

Exactly ten Punjab divisions: Lahore, Rawalpindi, Gujrat, Gujranwala, Faisalabad, Sargodha, Multan, Sahiwal, Dera Ghazi Khan, and Bahawalpur. Each is represented by its headquarters coordinate.

### 6. Why divisions rather than every district?

The project needed a consistent, manageable scope and one coordinate per administrative unit. Extending to districts without carefully justified coordinates and source quality would create false precision.

### 7. What are the major features?

Current AQI/pollutants, all-division ranking, 30-day provider history, 48-hour CAMS forecast, interactive map, local alert centre, verified email reports/alerts, secure unsubscribe/manage flows, data-grounded AI, methodology page, and protected operations dashboard.

### 8. What is the project's main practical benefit?

It reduces the effort required to answer “How bad is the air, what is causing it, where is it worse, and what should I plan for?” while supporting proactive email delivery.

### 9. Is this an official government monitoring system?

No. It is an independent educational/decision-support application using provider model data. It does not replace official advisories or medical guidance.

### 10. Does AirGuard use real live data?

It uses live API responses from Open-Meteo's CAMS atmospheric-model product. “Live” means a currently fetched model analysis/forecast, not a physical sensor reading.

### 11. Why is the model/station distinction important?

A CAMS grid cell represents a broad area and can miss street-level conditions. Calling it a station observation would overstate spatial precision and scientific evidence.

### 12. What makes this different from a simple AQI website?

It integrates ten-division comparison, transparent methodology, source-aware AI, consent-based server email automation, delivery webhooks, suppression, idempotency, admin diagnostics, and explicit accepted-versus-delivered evidence.

### 13. What is not implemented?

Physical station integration, district/street coverage, an AirGuard-trained forecast model, validated uncertainty intervals, multi-year data warehousing, arbitrary multi-division subsets, and continuously scheduled frequent threshold monitoring in the current Vercel-only deployment.

### 14. What is the production URL?

`https://airguard-punjab.vercel.app`.

### 15. How do you define project success?

Public pages load real provider data, values are labelled correctly, AI responds from the live snapshot, subscriptions require verification, delivered status comes from authenticated evidence, unsubscribe stops mail, tests/build pass, and limitations remain visible.

## B. Architecture, frontend, and backend

### 16. What architectural style is used?

A React single-page application plus an Express serverless backend. Public visualization fetches the keyless Open-Meteo API directly; secrets, Gemini calls, Turso state, Brevo operations, webhooks, and cron jobs stay on the server.

### 17. Why React?

The UI has reusable cards, charts, selectors, tabs, async states, and route-level pages that benefit from component composition and predictable state updates.

### 18. Why TypeScript?

It shares domain shapes for readings, pollutants, subscribers, events, queue rows, and API responses across browser and server. This catches unit/field/status mistakes during build rather than after deployment.

### 19. Why Vite?

Vite provides fast development, modern ES module bundling, React integration, lazy route chunks, and a straightforward Vercel static output.

### 20. Why Express?

Express provides explicit middleware, validated JSON routes, server-only environment access, reusable error mapping, and a familiar API layer that can run locally or as one Vercel function.

### 21. Which React version and routing library are used?

React 19 and React Router 7.

### 22. How is the frontend organized?

Pages compose reusable UI, chart, map, alert, assistant, and layout components. Data acquisition/transformations live in service modules rather than page JSX.

### 23. How does routing work on Vercel?

`/api/*` rewrites to `api/index.js`; all other paths rewrite to `index.html`, allowing React Router to handle deep links such as `/cities/lahore`.

### 24. How is state managed without Redux?

A small React UI context holds selected division, theme, and refresh cycle. Service caches hold datasets; localStorage holds public preferences; sessionStorage holds assistant conversation. The state size does not justify Redux.

### 25. How does the refresh button work?

It increments a cycle counter. The service cache includes that cycle in freshness checks, so the next request fetches a new Open-Meteo snapshot rather than reusing the old one.

### 26. How is duplicate fetching reduced?

The browser stores one in-memory dataset for 20 minutes and shares a single in-flight Promise among concurrent components. Server loaders also cache/reuse in-flight snapshots per process.

### 27. Why does the browser call Open-Meteo directly?

The API is keyless and safe to expose, and direct access avoids unnecessary serverless bandwidth/latency. The CSP explicitly permits only the Open-Meteo air-quality origin plus same-origin APIs.

### 28. Is direct browser fetching a security risk?

No secret is sent. Risk is controlled through a restrictive CSP and strict validation. Provider availability/rate limits remain an operational dependency and are shown honestly.

### 29. How are charts implemented?

Recharts renders trend, forecast, pollutant, ranking, and category-distribution charts. Labels and ARIA descriptions are supplied for accessibility.

### 30. How is the map implemented?

Leaflet displays circle points and tooltips over OpenStreetMap tiles. Selecting a point synchronizes the chosen division and navigates to its detail page.

### 31. Does the map use device geolocation?

No. It uses fixed headquarters coordinates and does not request browser location permission.

### 32. How is responsive design implemented?

Tailwind breakpoints convert the desktop sidebar into a modal drawer, stack cards, resize selectors, and contain wide tables. Production checks at 390×844 and 1440×900 found no page-level horizontal overflow.

### 33. How are loading and errors handled?

Pages render skeletons while loading, specific error messages with retry controls on failure, and empty states when valid data is absent. There is no mock fallback.

### 34. Why avoid mock fallback in production?

Substituting synthetic pollution values after a provider failure could drive unsafe decisions and undermine trust. A visible error is more honest.

### 35. What security headers are used?

CSP, HSTS, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `X-Content-Type-Options`, restrictive Permissions Policy, same-origin opener/resource policies, DNS-prefetch restriction, and strict-origin referrer policy.

## C. Data source, AQI, pollutants, history, and forecast

### 36. What is CAMS?

The Copernicus Atmosphere Monitoring Service produces gridded atmospheric-composition analysis and forecast fields. AirGuard consumes these through Open-Meteo.

### 37. What does Open-Meteo provide?

Hourly PM2.5, PM10, nitrogen dioxide, ozone, sulfur dioxide, carbon monoxide, US AQI, European AQI, optional per-pollutant US sub-indexes, past model hours, and future model hours.

### 38. How many API requests load all divisions?

The client builds one multi-coordinate request containing all ten latitudes and longitudes. Open-Meteo returns results in request order.

### 39. How are timestamps handled?

Requests use Unix time and `Asia/Karachi`. The code converts milliseconds and explicitly formats Pakistan-local timestamps for UI, email, and AI context.

### 40. What is AQI?

AQI is an index that converts pollutant exposure levels into a common health-category scale. AirGuard's primary headline is US AQI.

### 41. How is overall AQI selected?

The provider headline `us_aqi` is preferred. If unavailable, local fallback computes per-pollutant sub-indexes and takes the maximum, which represents the dominant pollutant.

### 42. Which PM2.5 breakpoints are used locally?

The documented fallback uses US EPA 2024 PM2.5 bands starting at 0–9.0, 9.1–35.4, 35.5–55.4, 55.5–125.4, 125.5–225.4, and 225.5–325.4 µg/m³ mapped to AQI categories.

### 43. Why prefer provider sub-indexes?

Open-Meteo's sub-indexes apply relevant EPA averaging windows, such as 24 hours for particles and eight hours for some gases. An instantaneous local calculation is only a fallback.

### 44. What is PM2.5?

Fine particles with aerodynamic diameter below 2.5 micrometres. They penetrate deeply into the respiratory system and often dominate Punjab winter smog.

### 45. What is PM10?

Coarser inhalable particles below 10 micrometres, often associated with road dust, construction, soil, and combustion.

### 46. Which gases are shown and in what units?

NO₂, O₃, and SO₂ are converted to ppb; CO to ppm. The provider returns gases in µg/m³, and code applies documented 25 °C molar conversion constants.

### 47. Can US AQI and European AQI be compared directly?

No. They use different scales and rules. AirGuard labels European AQI separately and does not compare it to US category breakpoints.

### 48. How is the dominant pollutant chosen?

The pollutant with the largest provider or fallback US AQI sub-index is selected.

### 49. Where does the 30-day history come from?

It is recent hourly CAMS model history requested from Open-Meteo. It is not collected by AirGuard sensors and is not a multi-year Turso warehouse.

### 50. Where does the 48-hour forecast come from?

It is future hourly CAMS output delivered by Open-Meteo. AirGuard takes up to the first 48 future points.

### 51. What does the shaded forecast band mean?

It is an indicative spread generated for visualization and widened with forecast horizon. It is not a provider uncertainty product or a statistically validated confidence interval.

### 52. Is there a trained machine-learning forecast in AirGuard?

No. The methodology page explicitly leaves RMSE, MAE, and coverage empty. Claiming a custom model would be inaccurate.

### 53. How is stale data handled?

The alert monitor rejects readings older than the configured stale limit, default three hours, or timestamps in the future. It skips rather than invents.

### 54. How is weather integrated?

The daily email server fetches temperature, relative humidity, 10-metre wind speed, and precipitation from Open-Meteo weather for all ten coordinates. Weather failure is graceful and does not cancel the AQI report.

### 55. Why is there no weather dashboard?

The implemented requirement prioritized weather as context in the daily email. A public weather panel is future scope; the demo must not invent one.

## D. Gemini AI integration

### 56. Which model is used?

Production uses `gemini-2.5-flash`. A newer configured model was available but had unacceptable 34–54 second latency; 2.5 Flash answered equivalent probes in roughly one second.

### 57. How does AirGuard AI get actual data?

Before generation, Express loads a short Open-Meteo/CAMS dataset, builds structured context for every division, and inserts it into the system instruction. The user does not supply the factual snapshot.

### 58. Does Gemini call Open-Meteo itself?

No. AirGuard fetches and validates the data first, then gives Gemini a compact authoritative JSON context.

### 59. How do you reduce hallucinations?

The system instruction limits factual air-quality values to the injected context, forbids invented readings/stations/locations, lists exactly ten supported divisions, requires source/timestamp labels, and tells the model how to respond when data is missing.

### 60. Can prompt injection completely be eliminated?

No LLM control is absolute. The design reduces risk by treating user text only as conversation, generating the context server-side, enforcing route scope/limits, never exposing secrets, and limiting the assistant to explanatory output rather than privileged actions.

### 61. What happens if Open-Meteo fails during chat?

The server can reuse a recent cache up to the stale limit. Otherwise it injects an explicit unavailable context so the model must state that live data cannot be loaded.

### 62. What happens if Gemini fails?

Errors are classified as invalid key, model unavailable, quota, timeout, safety block, network, or upstream. Transient network/5xx failures retry up to three attempts; deterministic errors are reported honestly.

### 63. How is the Gemini key protected?

It exists only in the server environment and is sent in the `x-goog-api-key` header to Google. It is not in browser JavaScript, URL, response, or logs.

### 64. How much conversation is accepted?

The API accepts at most 20 bounded messages and forwards only the most recent 12. User, assistant, and total character limits constrain cost and abuse.

### 65. How is AI rate-limited?

The Express app applies a per-IP sliding-window limiter, default 15 requests per minute per process. Provider quotas remain an additional limit.

### 66. Does AI give medical advice?

It gives only general category-based precautions from supplied guidance. The prompt prohibits medical diagnosis.

### 67. What if a user asks about Karachi?

The assistant should state that AirGuard currently covers only the ten listed Punjab divisions and not invent Karachi data.

### 68. What if a user asks an unrelated question?

The prompt directs the assistant to explain its air-quality scope and redirect to a relevant question.

## E. Database and email automation

### 69. Why Turso instead of a local SQLite file in production?

Vercel instances are ephemeral and distributed. Turso provides durable shared libSQL storage while preserving SQLite-compatible queries.

### 70. What does the database store?

Subscriber/consent state, events, email queue, digests, token hashes, monitor/cron runs, provider events, delivery tests, optional encrypted Gmail credentials, audit records, locks, and hashed rate-limit buckets.

### 71. Does Turso store the 30-day dashboard history?

No. That history comes from Open-Meteo. Turso stores notification operations and evidence.

### 72. Explain the subscription flow.

The user submits validated details and consent; the server creates/updates a pending row, issues a verification token, sends via Brevo, validates the link on GET, and activates only after explicit POST.

### 73. Why does verification GET not activate?

Mail scanners and clients may prefetch links. Consuming on GET could activate without human intent or burn the token before the user arrives.

### 74. How are duplicate subscribers prevented?

Email is unique in Turso. An already verified active address receives the same generic response but no row mutation and no new onboarding email.

### 75. Why are subscription responses generic?

To prevent attackers from using the endpoint to enumerate who is subscribed.

### 76. What coverage choices exist?

One specific division or all ten divisions. All-Punjab alert events are combined into one email per batch.

### 77. How does the daily report avoid duplicate sends?

Each subscriber/day uses `daily:YYYY-MM-DD` based on PKT. A unique `(subscriber_id, digest_fingerprint)` constraint ensures a second cron call is a duplicate rather than another email.

### 78. What is in the daily report?

Current AQI/category, PM2.5, same-hour previous-day comparison, today's forecast peak/time, dominant pollutant, weather, health guidance, source, observation time, and disclaimers.

### 79. How does threshold detection work?

Default warning is 151 and critical 201 US AQI. Two consecutive hourly readings confirm a crossing; escalation and recovery are separate events; stale data is ignored.

### 80. Why hysteresis?

Without hysteresis, values near the threshold could rapidly open and close events. Recovery requires readings below warning minus 10 AQI by default.

### 81. What is cooldown?

After a non-recovery event, the same division normally cannot create another non-escalation event for six hours. Critical escalation may still bypass the unchanged-severity case.

### 82. How are alert duplicates prevented?

Unique event fingerprints, per-subscriber notification checks, previously included event IDs, unique digest fingerprints, an atomic queue claim, and a cross-instance cron lock.

### 83. How does the email queue work?

Rendered payloads are encrypted and stored as queued rows. A worker atomically claims a bounded batch, calls Brevo, records accepted state, and schedules retryable failures with exponential backoff.

### 84. What is the retry policy?

Email retries start at two minutes, double, and cap at one hour, up to a configurable default of five attempts. Authentication/configuration failures stop the batch.

### 85. How is the Brevo 300/day free-tier cap respected?

The service counts accepted/provider-sent rows since UTC day start and leaves extra jobs queued when the configured daily cap, default 300, is reached.

### 86. Is HTTP 201 from Brevo proof of delivery?

No. It means provider acceptance only. Authenticated webhook evidence changes the row to delivered, bounced, or rejected.

### 87. What happens on a hard bounce or spam complaint?

The provider event is stored, the subscriber is deactivated, and pending automated mail is canceled. Re-subscription later requires fresh verification.

### 88. How does unsubscribe work?

The server validates the purpose-bound token, marks it used, deactivates the subscriber, cancels pending rows, sends a confirmation within the same serverless request, and rejects replay.

### 89. Why drain unsubscribe confirmation in the request?

Vercel can freeze a function after the response. Fire-and-forget queue processing could leave the message queued until another invocation.

### 90. How are email links protected?

Tokens contain 32 random bytes. Only purpose-separated HMAC-SHA-256 hashes are stored, links expire, and old links are revoked during a fresh subscription lifecycle.

### 91. How are queued tokenized emails protected at rest?

The entire rendered payload is encrypted with AES-256-GCM using dedicated production key material.

### 92. Why are old links not deleted whenever a new email is generated?

Different serverless instances can issue links concurrently. Deleting earlier unused rows could invalidate an already delivered email. Live tokens coexist until used/expired/revoked, while in-memory cache entries are checked against the database before reuse.

## F. Admin, authentication, and security

### 93. How is admin authentication implemented?

The operator submits `ADMIN_TOKEN` over HTTPS. The server compares it safely and creates a short-lived in-memory session with an HttpOnly SameSite cookie; the browser stores no long-lived token.

### 94. How is CSRF addressed?

The login response provides a random CSRF token held in page memory. Mutating session-authenticated requests require it in a custom header.

### 95. Why can an admin session disappear unexpectedly on Vercel?

Sessions are in instance memory. A cold start or another instance does not share them, so the operator may need to log in again. This is safer than persisting the long-lived admin token but is a usability limitation.

### 96. What does the admin dashboard show?

Scheduler/provider/AI/Gmail health, thresholds, queue states, masked subscriber aggregates, events, delivery diagnostics, webhook readiness, digests, and recent emails.

### 97. Why mask email addresses?

Operations usually need status and aggregates, not full identity. The UI reveals addresses only after authenticated explicit action and only for the session.

### 98. Can anyone forge a Brevo delivery webhook?

The route requires a strong shared secret in an approved header or bearer token. Query-string secrets are rejected. Event keys are deduplicated.

### 99. How are scheduler endpoints protected?

They require `CRON_SECRET` through `Authorization: Bearer` or an approved secret header. The secret is never accepted in the URL.

### 100. How are signup endpoints protected from abuse?

They use validation, per-IP and per-address in-memory limits, Turso-shared hashed counters, anti-enumeration responses, and bounded immediate sends.

## G. Testing, deployment, difficult and critical questions

### 101. How was the project tested?

Vitest covers services, AQI parsing, Gemini requests/errors/retries, validation, security headers, subscriptions, token lifecycle, monitoring, digests, queue recovery, rate limiting, admin sessions, webhooks, privacy, cron locking, weather, and UI text formatting. At deployed code commit `b0e238d`, 31 test files and 231 tests passed.

### 102. What does the build verify?

`npm run build` runs TypeScript with no emit, builds the Vite SPA, and bundles the Express Vercel function.

### 103. How is the project deployed?

Vercel hosts static assets and one Express serverless function; Turso is external persistence. The private GitHub repository stores code/docs without secrets.

### 104. How was production verified?

All public routes, Open-Meteo requests, map tiles/points, controls, mobile/desktop layouts, assistant, protected gates, API status codes, historical Brevo webhook delivery rows, cron records, and queue state were checked.

### 105. Is the daily email guaranteed at exactly 06:00 PKT?

The nominal Vercel schedule is 01:00 UTC = 06:00 PKT. Vercel Hobby may apply execution jitter, so “exactly” cannot be guaranteed under the selected deployment plan.

### 106. Are emergency alerts currently real-time in production?

The engine and endpoint are implemented/tested, and a real controlled alert was delivered. However, the user selected Vercel-only Hobby operation and only the daily cron is registered; the frequent tick is not continuously invoked. Therefore guaranteed real-time monitoring is not an honest current claim.

### 107. Why call the system complete if frequent alert scheduling is limited?

The software feature is implemented and verified, but deployment capability depends on scheduling infrastructure. The limitation is explicitly documented so stakeholders can decide whether to add a worker, external scheduler, or paid plan.

### 108. How do you know the AI answer was not fake?

The browser network showed a real POST to the production assistant endpoint returning HTTP 200, model `gemini-2.5-flash`, current source metadata, and a response matching the live page values. No mock generation path exists.

### 109. Could CAMS be wrong?

Yes. Every atmospheric model has bias and limited resolution. AirGuard's responsibility is correct labeling, timestamps, source attribution, no false station claim, and future comparison with validated observations.

### 110. Why show health guidance if the data may be uncertain?

The guidance is general and category-based, clearly not medical advice. It helps interpret the provider category but should be combined with official/local guidance.

### 111. What happens if Open-Meteo returns partial data?

The parser never treats all-missing pollutants as zero, checks location count and usable history, and displays an error/skip when data is insufficient. The alert monitor skips invalid/stale divisions.

### 112. What happens if two cron jobs run together?

A Turso lock causes one to skip when the existing lock is fresh. Even without the lock, event/digest unique constraints and atomic queue claims reduce duplicate effects.

### 113. Can email delivery be exactly once?

No external email API can guarantee exactly once across a process crash after provider acceptance but before local persistence. AirGuard provides at-least-once recovery, correlation IDs, a `duplicate_risk` flag, and queue/event idempotency where possible.

### 114. Why does the daily cap use UTC day start instead of PKT?

The code currently counts provider-sent messages from UTC midnight, while digest identity uses PKT day. This is conservative for the provider cap but is a design detail that could be aligned to Brevo's documented reset timezone in future.

### 115. Does browser localStorage create privacy risk?

It stores only UI preferences and local alert state, not API keys or raw capability tokens. Assistant conversation uses sessionStorage, which clears with the browser session.

### 116. What is the biggest scientific limitation?

Spatial resolution: one CAMS grid cell near a division headquarters cannot represent street-level or whole-division variation.

### 117. What is the biggest operational limitation?

The lack of a continuously scheduled frequent monitor in the selected Vercel-only Hobby deployment, plus dependency on free-provider quotas.

### 118. What is the biggest security strength?

Layered capability protection: server-only secrets, hashed expiring tokens, encrypted queued payloads, verified consent gates, authenticated webhooks/cron, strict admin session controls, and no unverified fan-out.

### 119. What would you improve first?

Add a reliable frequent worker/scheduler, then integrate validated station data and build a durable evaluation dataset before attempting a custom forecast model.

### 120. Why should this project receive academic credit beyond UI design?

It implements shared typed data parsing, AQI/unit logic, server-side AI grounding, persistent queue/retry semantics, token security, webhook reconciliation, idempotent event/digest processing, suppression and consent lifecycle, responsive visualization, automated tests, and documented scientific limitations.
