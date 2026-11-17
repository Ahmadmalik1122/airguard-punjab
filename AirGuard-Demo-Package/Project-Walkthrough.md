# Complete Project Walkthrough

**Production URL:** <https://airguard-punjab.vercel.app>  
**Audience:** client, university teacher, viva panel, and project team  
**Data language:** say “CAMS model estimate via Open-Meteo,” never “sensor reading.”

## Before the walkthrough

1. Use a clean browser window at 1440×900 or 1920×1080 and 100% zoom.
2. Close developer tools, password managers, personal tabs, and notification popups.
3. Confirm the URL is exactly `https://airguard-punjab.vercel.app`.
4. Keep the authorized mailbox and admin dashboard closed until their protected segments.
5. Do not submit a subscription during the demonstration unless fresh mailbox consent has been given. For this package, the owner selected **no new email**.
6. Explain that live values will differ from screenshots because Open-Meteo updates hourly.

---

## 1. Homepage and main dashboard

**Route:** `/`

### What this page does

The Overview page gives one decision-oriented summary for the selected Punjab division while retaining an all-Punjab comparison below it.

### Why it is included

Most users need a quick answer—“How bad is the air now, what is driving it, and is it likely to worsen?”—before they need detailed charts.

### How users interact

- Choose a division from the header selector.
- Click the refresh icon to invalidate the current browser snapshot and fetch again.
- Toggle light/dark theme.
- Open the selected division name for full detail.
- Use `24h`, `7d`, `14d`, and `30d` controls on the AQI trend.
- Open Forecast, Cities, Alerts, Methodology, or AirGuard AI.

### Data displayed

- Selected division, current US AQI category, rank among ten divisions.
- European AQI where supplied.
- Dominant pollutant and sub-index.
- PM2.5, model hour, current category guidance, and next-24-hour forecast peak.
- Six pollutant tiles, all-ten ranking, trend chart, forecast preview, and recent locally derived alerts.

### What powers it

React calls `getDashboard()` in `src/services/airQualityService.ts`. That service uses the keyless Open-Meteo Air Quality API client in `src/services/openMeteo.ts`, which requests CAMS fields for all ten coordinates. Recharts renders charts.

### What clicks do

- **Refresh:** increments a cycle key and forces a fresh Open-Meteo request.
- **Division selector:** changes the selected division; on a detail route it also changes the URL.
- **Theme:** changes the UI theme and stores the preference locally.
- **Open explorer / city cards:** navigate without a full-site workflow reset.

### Practical benefit

Residents, schools, health teams, and planners get an immediate, understandable condition summary and a path to deeper evidence.

---

## 2. AQI cards and air-quality indicators

### What this section does

The primary AQI card converts a raw index number into a category, colour, health meaning, pollutant context, and forecast peak. Pollutant cards add concentrations, provider sub-indexes, and 24-hour sparklines.

### Why it is included

AQI alone does not explain which pollutant dominates or how individual concentrations are behaving.

### How users interact

- Read the gauge and category badge.
- Compare pollutant cards.
- Hover chart points during a live demonstration.
- Change the selected division and watch all cards update together.

### Data displayed

- US AQI and category boundaries: Good, Moderate, Unhealthy for Sensitive Groups, Unhealthy, Very Unhealthy, Hazardous.
- PM2.5 and PM10 in µg/m³.
- NO₂, O₃, and SO₂ in ppb.
- CO in ppm.
- Provider per-pollutant US AQI sub-index where available.

### What powers it

Open-Meteo supplies headline and sub-index fields. The app prefers provider sub-indexes because they apply EPA averaging. `src/lib/aqi.ts` provides documented fallback breakpoint interpolation only when a field is absent.

### What clicks do

These cards are primarily explanatory; linked city names and adjacent explorer controls open deeper views rather than changing the scientific values.

### Practical benefit

Users can distinguish a particle-driven smog event from one dominated by a gas pollutant and see the correct unit next to each number.

---

## 3. All 10 Punjab divisions

**Routes:** `/` (summary cards) and `/cities` (full explorer)

### What this page does

It compares Lahore, Rawalpindi, Gujrat, Gujranwala, Faisalabad, Sargodha, Multan, Sahiwal, Dera Ghazi Khan, and Bahawalpur using the same data source and index standard.

### Why it is included

Smog is regional. A one-city dashboard cannot show where pollution is concentrated or how conditions vary across Punjab.

### How users interact

- Search by division or headquarters name.
- Switch the ranking metric between AQI, PM2.5, PM10, NO₂, and O₃.
- Sort most polluted, cleanest, or alphabetically.
- Select a division card, table row, ranking row, or map point.

### Data displayed

- Most polluted and cleanest quick statistics.
- Ten current division cards.
- Weekly hours in each AQI category.
- Current comparison table containing US AQI, EU AQI, six pollutants, and status.

### What powers it

`getCitiesExplorer()` maps the shared CAMS dataset into current values and a trailing seven-day category distribution. Search and sorting happen in React without changing the source data.

### What clicks do

- Searching filters both cards and map points.
- Metric selection changes ranking order and labels.
- Selecting a division navigates to `/cities/:cityId` and synchronizes the header selector.

### Practical benefit

Decision-makers can prioritize the most affected division and users can compare their area with the rest of Punjab.

---

## 4. Individual division detail pages

**Example:** `/cities/lahore`

### What this page does

It turns one division into a detailed evidence view: current summary, pollutant breakdown, change versus 24 hours ago, 30-day history, 48-hour outlook, pollutant AQI share, health actions, and division-specific alerts.

### Why it is included

The overview is intentionally concise; a detailed page is required for users who want context before making a decision or citing a trend.

### How users interact

- Use the header selector to move directly between divisions.
- Use “All divisions” or breadcrumbs to return to the explorer.
- Hover history/forecast charts and inspect pollutant cards.
- Follow the Alerts Center link when division alerts are present.

### Data displayed

- Current model hour and source freshness.
- 24-hour AQI change.
- Headquarters population context.
- Six pollutant values and sub-indexes.
- Full provider history returned for the 30-day window.
- First 48 forecast hours.
- Category-based health actions.

### What powers it

`getCityDetail()` uses the same browser dataset. `AqiSummaryCard`, `PollutantMetricCard`, `AqiTrendChart`, and `PollutantBars` render the result.

### What clicks do

Changing division updates both URL and page state. The Alerts Center link preserves a clear route from evidence to notification configuration.

### Practical benefit

Users can understand whether conditions are improving or worsening and plan outdoor activities around the provider forecast.

---

## 5. AQI forecast

**Route:** `/forecast`

### What this page does

The Forecast Explorer combines recent CAMS model history and the next 48 hours of CAMS forecast output.

### Why it is included

Current AQI describes now; planning requires an outlook and a clear separation between past model values and future predictions.

### How users interact

- Select AQI or a pollutant.
- Select 24 hours, 72 hours, or seven days of recent history.
- Change the division in the header.
- Hover the solid history and dashed forecast series.

### Data displayed

- Current AQI, next-24-hour peak, 48-hour peak, and 24-hour change.
- Local-day minimum, average, maximum, and category.
- Solid history, dashed forecast, now marker, and indicative spread.
- PM2.5 and PM10 trend cards.
- US EPA category reference.

### What powers it

`getForecastBundle()` returns selected history and CAMS forecast values. The dashboard does not train or run a separate AirGuard forecasting model.

### What clicks do

Changing pollutant/history triggers a typed recomputation from the cached live dataset. The Division Details link opens the full city page.

### Practical benefit

Users can identify likely peak hours and reduce exposure before conditions worsen.

### Required accuracy statement

Say: “The dashed line is the CAMS provider forecast. The shaded area is an indicative visual spread, not a validated confidence interval.”

---

## 6. Weather information

### What this feature does

Weather context appears in the **daily email report**, not on a standalone public weather page.

### Why it is included

Temperature, humidity, wind, and precipitation help recipients interpret the day's conditions alongside air quality.

### How users interact

Verified subscribers receive weather automatically in the daily report for their selected coverage. There is no public weather button in this build.

### Data displayed

- Temperature in °C.
- Relative humidity in percent.
- Wind speed in km/h.
- Precipitation in mm.
- The model hour represented.

### What powers it

`server/alerts/weather.ts` makes one multi-coordinate Open-Meteo Forecast API call for all ten divisions, caches it for 30 minutes, and returns a weather snapshot per division.

### What happens on failure

Weather failure does not cancel the air-quality report. The email states that weather is unavailable while keeping the verified AQI content.

### Practical benefit

Recipients receive one morning planning message instead of checking separate air-quality and weather services.

---

## 7. Historical data and comparisons

### What this feature does

AirGuard presents model history at several levels: dashboard range controls, 30-day division history, trailing-week category distribution, and current all-division comparison.

### Why it is included

A single hour can be misleading. History shows duration, direction, and repeated exposure patterns.

### How users interact

- Change dashboard range: 24h, 7d, 14d, 30d.
- Review a division's 30-day chart.
- Compare weekly category hours on `/cities`.
- Switch ranking metrics and sort order.

### Data displayed

Hourly provider model values, 24-hour delta, category boundaries, weekly category-hour totals, and current pollutant table.

### What powers it

Open-Meteo returns past model hours. The browser requests up to 31 past days and computes view-specific slices. This is provider history, not AirGuard's own long-term database.

### What clicks do

Range controls change the slice rendered by Recharts; sorting/searching changes presentation, not data integrity.

### Practical benefit

Users can distinguish a short spike from a sustained smog episode and compare divisions consistently.

---

## 8. Alerts and notification system

**Route:** `/alerts`

### What this page does

It combines four areas: Active, History, Settings, and Email alerts.

### Why it is included

Users need both immediate on-screen awareness and an opt-in server-side notification channel.

### How users interact

- **Active:** acknowledge, dismiss, mark all read, open affected division.
- **History:** review recent derived daily peaks and restore dismissed items.
- **Settings:** set local AQI/PM thresholds, scope, and preview toggles.
- **Email alerts:** create a real verified server subscription.

### Data displayed

Alert origin, severity, pollutant, age, division, current threshold matches, local unread state, and subscription controls.

### What powers it

- Public active/history items are derived in the browser from the CAMS dataset.
- Acknowledgement/dismissal/settings are localStorage state.
- Real email subscriptions call the Express alert API and persist in Turso.

### What clicks do

- Acknowledge/dismiss affects only this browser's local view.
- Settings marked “Simulated” preview device behavior only.
- Email form actions create real backend state only after validated consent.

### Practical benefit

The page clearly separates lightweight personal UI preferences from durable automated email delivery.

---

## 9. Email subscription and verification

### What this feature does

The form collects full name, email, one division or all Punjab, warning/critical severities, recovery preference, and explicit consent.

### Why it is included

Automated email must be opt-in, scoped, verifiable, and easy to stop.

### How users interact

1. Complete the form and consent checkbox.
2. Receive a real Brevo verification email.
3. Open the verification page.
4. Explicitly click **Activate alerts**.
5. Use secure links in emails to manage or unsubscribe.

### Data displayed

The form shows a live subscription summary before submission. The verification result shows selected coverage without exposing server secrets.

### What powers it

Express validates fields, applies in-memory and Turso-shared rate limits, stores a pending subscriber, creates a 32-byte token, persists only its HMAC hash, encrypts the rendered queue payload, and sends through Brevo.

### What clicks do

- Submit with invalid fields: local validation, no send.
- Valid submit: generic 202 response to prevent email enumeration.
- Verification GET: validates only.
- Activate button: POST consumes token exactly once and enables fan-out.
- Resend: rate-limited and anti-enumeration.

### Practical benefit

Only a mailbox owner can activate delivery; duplicate verified-active submissions do not generate duplicate rows or mail.

### Demo status

No fresh email was sent while preparing this package, per the owner's choice. Historical production evidence confirms delivered verification and verified welcome messages.

---

## 10. Daily AQI and weather email reports

### What this feature does

One email per verified active subscriber per Pakistan day, scoped to one selected division or all ten divisions in one combined report.

### Why it is included

Users get a morning planning summary without opening the website.

### Data displayed

- Current US AQI and category.
- PM2.5.
- Previous-day same-hour comparison.
- Today's forecast peak and time.
- Temperature, humidity, wind, precipitation.
- Dominant pollutant, observation timestamp, source, health guidance.
- Explicit CAMS/model and weather-model disclaimers.

### What powers it

The authenticated daily cron invokes `createDailyDigest()`. CAMS and weather load in parallel. A Turso unique fingerprint `daily:YYYY-MM-DD` prevents duplicate reports. Brevo delivers the encrypted-queue output.

### What clicks do

Dashboard and unsubscribe links are real. The visible fallback URL remains copyable even if Brevo rewrites the clickable anchor for tracking.

### Practical benefit

One concise report combines air quality, change, forecast, weather, health guidance, and source provenance.

### Production evidence

The authorized controlled test received a production daily report that Turso and an authenticated Brevo webhook both recorded as delivered. The subscriber is now inactive after the unsubscribe test, so future scheduled runs correctly send nothing to that address.

---

## 11. Emergency AQI alerts

### What this feature does

The backend monitor can detect warning, critical escalation, and recovery events across all ten divisions.

### Why it is included

Threshold crossing is more actionable than a generic daily report.

### How users interact

Verified subscribers select warning/critical severities and optional recovery notes. Division subscribers receive only their division; all-Punjab subscribers receive one combined email per batch.

### Data displayed

Division, severity, US AQI, dominant pollutant, pollutant snapshot, observed/detected times, CAMS source, health advice, dashboard link, unsubscribe link.

### What powers it

The monitor checks fresh CAMS readings, requires consecutive confirmation, uses warning 151 / critical 201 / 10-point recovery hysteresis by default, persists unique event fingerprints, applies cooldown, and fans out only to verified active subscribers.

### What happens on provider events

Hard bounce, spam complaint, provider unsubscribe, blocked, or invalid-address events deactivate the subscriber and cancel pending mail.

### Practical benefit

The architecture avoids repeated notifications for an unchanged event and can notify separately when conditions recover.

### Current deployment limitation

The engine and real production alert delivery are verified, but with the selected Vercel-only Hobby setup the frequent tick endpoint is not continuously scheduled. Do not describe the present deployment as guaranteed real-time. A reliable frequent scheduler is required for that claim.

---

## 12. Unsubscribe functionality

### What this feature does

A secure email link immediately deactivates the subscriber, cancels queued/retry/sending notifications, consumes the link, and creates a final confirmation message.

### Why it is included

Consent must be reversible immediately and reliably.

### How users interact

Click the email footer's Unsubscribe link. The page performs the server request automatically and displays success or a safe invalid/expired message.

### What powers it

`POST /api/alerts/unsubscribe` looks up the purpose-bound HMAC hash, enforces expiry and active state, marks the token used, deactivates the subscriber, cancels pending mail, and drains the confirmation before the serverless response ends.

### What clicks do

The first valid use succeeds. A replay returns 403. Re-subscribing later requires fresh verification and revokes old capability links.

### Practical benefit

No further automated alerts are sent after unsubscribe, including messages that were already waiting in the queue.

### Production evidence

The controlled token succeeded once, failed on replay, and produced a Brevo-webhook-confirmed delivered unsubscribe confirmation. Queue pending count was zero.

---

## 13. AI Assistant and its capabilities

### What this feature does

AirGuard AI answers current, comparison, forecast, pollutant, source, and general category-guidance questions using a server-generated live snapshot.

### Why it is included

Users can ask natural-language questions instead of interpreting every chart.

### How users interact

- Open the robot launcher.
- Choose a quick question or type a message.
- Use Enter to send and Shift+Enter for a new line.
- Clear the conversation or close the panel.

### Data displayed

The answer may include current AQI, category, PM2.5/PM10, dominant pollutant, ranking, 24-hour trend, forecast peak, source, and Pakistan-local timestamps.

### What powers it

The browser calls only `/api/assistant/chat`. Express loads a short live CAMS snapshot, builds structured context for all ten divisions, injects strict rules, and calls `gemini-2.5-flash`. The API key stays server-side.

### What clicks do

Send starts a bounded request. The widget shows “Checking live CAMS data…” and renders safe formatted text. Transient Gemini 5xx/network failures retry up to three attempts; clear removes sessionStorage conversation.

### Practical benefit

Complex data becomes accessible to non-technical users while remaining grounded in the displayed dataset.

### Recommended real questions

1. “What is the current air quality in Multan? Mention the data source.”
2. “Compare Lahore and Multan using current AQI and PM2.5.”
3. “Which division has the worst current AQI?”
4. “What is the next-24-hour forecast peak for Lahore?”

### Verified behavior

A production comparison request returned HTTP 200 in about 2.25 seconds and included both divisions, AQI, PM2.5, timestamp, and the CAMS/Open-Meteo disclaimer.

---

## 14. Methodology and data sources

**Route:** `/methodology`

### What this page does

It explains objectives, ten-division coverage, provider pipeline, source attribution, AQI categories, pollutant meaning, forecast methodology, and limitations.

### Why it is included

Environmental data can be misrepresented. A methodology page makes provenance and limitations auditable.

### How users interact

- Read the CAMS → Open-Meteo → AirGuard pipeline.
- Open any of the ten division detail links.
- Review AQI category table and pollutant descriptions.
- Review model-readiness cards and limitations.

### Data displayed

Coverage counts, pollutants, forecast/history windows, source roles, US EPA ranges, health meanings, and honest empty ML evaluation metrics.

### What powers it

Static explanatory components share the same `CITIES`, `POLLUTANTS`, and `AQI_CATEGORIES` definitions used by the application logic.

### What clicks do

Division links open live details; Open-Meteo attribution links open the provider site.

### Practical benefit

Teachers, researchers, and users can challenge the claims and see exactly what the project does and does not provide.

---

## 15. Admin dashboard and alert management

**Route:** `/admin/alerts`

### What this page does

After authentication it presents scheduler, Brevo, Gemini, Gmail, queue, subscriber aggregates, event rules, recent events, delivery diagnostics, webhook readiness, digests, and recent email state.

### Why it is included

Production email automation needs operational evidence, not just public UI claims.

### How users interact

1. Open the protected route.
2. Pause recording.
3. Enter `ADMIN_TOKEN` privately.
4. Resume after login; keep recipient reveal off.
5. Use Refresh/auto-refresh, inspect health, queue, events, and masked recipients.
6. Sign out at the end.

### Data displayed

Aggregates and masked operational rows from Turso, plus cached live probes for Brevo/Gemini/Gmail. Delivery-test controls require an exact pre-approved recipient and explicit confirmation.

### What powers it

The token is exchanged for an in-memory session with an HttpOnly SameSite cookie and page-memory CSRF token. Protected API routes return stats and provider health.

### What clicks do

- **Refresh:** fetches protected stats and health.
- **Auto-refresh:** controls 30-second browser refresh.
- **Reveal recipients:** affects only the current authenticated session; do not use in the recording.
- **Send & Verify:** can send only to the configured approved mailbox and should not be used casually.
- **Sign out:** destroys the session and local admin state.

### Practical benefit

Operators can tell whether a message is queued, accepted, delivered, bounced, or failed, and can distinguish a working feature from a superficial HTTP response.

### Package verification scope

The access gate and unauthorized 401 behavior were verified. The interior was documented from code/tests because the production admin secret was not exposed to the automation environment.

---

## 16. Map and geographical features

**Route:** `/cities`

### What this feature does

Leaflet displays each division headquarters with a colour/size-coded current US AQI point and tooltip over OpenStreetMap tiles.

### Why it is included

Geographic context makes regional patterns easier to understand than a table alone.

### How users interact

- Pan and zoom.
- Read always-visible division labels.
- Click a point to open its division detail page.
- Search/filter and watch points filter with cards.

### Data displayed

Ten headquarters coordinates from `src/data/cities.ts`, current US AQI from the shared dataset, and standard OSM attribution.

### What powers it

Leaflet and OpenStreetMap tiles; CAMS values determine point styling. No browser geolocation is requested.

### What clicks do

Selecting a map point updates the selected division and navigates to the detail route.

### Practical benefit

Users understand relative location and can move from regional overview to a specific evidence page in one click.

### Verified behavior

Production loaded 12 visible OSM tiles and 10 Leaflet interactive points; clicking a point opened a real division page with no console error.

---

## 17. Mobile responsiveness

### What this feature does

The same application adapts from desktop sidebar layouts to mobile header, selector, stacked cards, scrollable tables/charts, and a drawer menu.

### Why it is included

Air-quality checks are likely to happen on phones during travel, school, or work decisions.

### How users interact

- Tap the menu icon to open the full navigation drawer.
- Use the full-width division selector.
- Scroll stacked cards and sections.
- Use the floating AI launcher.
- Scroll wide comparison tables inside their own containers rather than the whole page.

### Data displayed

The same live values as desktop; responsive design changes layout, not scientific content.

### What powers it

Tailwind responsive breakpoints and reusable responsive components. No separate mobile application or duplicate data path exists.

### What clicks do

Opening/closing the drawer changes an accessible modal overlay. Selecting navigation closes it and changes route. Header controls remain available.

### Practical benefit

Users can reach key AQI and health information without horizontal page scrolling.

### Verified behavior

Production was evaluated at 390×844 across Overview, Cities, Division Detail, Forecast, Alerts, and Methodology. Each route had `scrollWidth = clientWidth = 390`, displayed the mobile menu, hid the desktop sidebar, and produced no page-level horizontal overflow. At 1440×900, the desktop sidebar was visible and the mobile menu hidden.

---

## Closing statement for the walkthrough

AirGuard Punjab combines a transparent CAMS/Open-Meteo data pipeline, responsive visualization, data-grounded Gemini assistance, secure consent-based email automation, and durable delivery evidence. Its strongest design choice is not a visual effect—it is its refusal to mislabel model output, fabricate unavailable data, call provider acceptance delivery, or claim an ML model and real-time scheduler that are not present.
