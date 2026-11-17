# Screen Recording Script

This is the fallback deliverable for `AirGuard-Demo.mp4` and `AirGuard-Short-Demo.mp4`. It is written for a presenter-controlled recording computer because the automation environment has no video/audio capture.

## Recording setup

- Resolution: 1920×1080 preferred; 1440×900 minimum.
- Browser: current Chrome or Edge.
- Zoom: 100%; increase to 110% only if text is unreadable in the final export.
- Cursor: visible, normal size, no click effects that obscure text.
- Audio: quiet room, external microphone if possible, moderate pace.
- Browser: hide bookmarks bar, downloads, extensions, personal profile avatar, and unrelated tabs.
- Recorder: OBS Studio, Xbox Game Bar, or equivalent; MP4/H.264, 30 fps, 8–12 Mbps.
- Open only: production site, authorized mailbox (cropped), and protected admin page when required.
- Never display raw tokenized URLs, `.env`, Vercel settings, Brevo key, Turso token, or unmasked recipient data.

## Full demonstration — target 22–28 minutes

### Scene 1 — Opening and project objective (0:00–1:00)

**Screen:** Production homepage, top of Overview.

**Narration:**

> Welcome to AirGuard Punjab, a production-deployed air-quality intelligence and smog-forecasting application for the ten administrative divisions of Punjab, Pakistan. The project turns live CAMS atmospheric-model output from Open-Meteo into understandable AQI categories, pollutant comparisons, history, provider forecasts, health guidance, secure email automation, and a Gemini-powered assistant. Throughout this demonstration, every air-quality value should be understood as a gridded model estimate—not a physical ground-station measurement.

**Action:** Point to the HTTPS production URL, page title, LIVE badge, division selector, refresh, and theme buttons. Do not read a fixed AQI number from this script; read the current value on screen.

### Scene 2 — Dashboard and AQI summary (1:00–3:00)

**Narration:**

> The Overview page answers the main user questions: what is the current condition, which pollutant is driving it, what does the category mean, and is the provider forecast expected to worsen? The gauge shows the selected division's current US AQI and category. Beside it we show the dominant pollutant, PM2.5, European AQI where available, the exact model hour, and the next-24-hour forecast peak.

> The header division selector changes the scope of every city-specific component. The refresh button invalidates the browser snapshot and requests current Open-Meteo data again. The theme button switches between light and dark modes without changing the data.

**Action:** Change Lahore to Multan or another division; wait for the page to update. Toggle the theme once. Point to the source badge.

### Scene 3 — Pollutants and AQI interpretation (3:00–4:15)

**Narration:**

> AirGuard tracks six pollutants: PM2.5, PM10, nitrogen dioxide, ground-level ozone, sulfur dioxide, and carbon monoxide. Particles are displayed in micrograms per cubic metre, gases in parts per billion or parts per million. The card sub-index is supplied by Open-Meteo when available because the provider applies EPA averaging periods. The app contains documented US EPA breakpoint logic only as a fallback.

**Action:** Move across the six cards and their sparklines. Point out units and category labels.

### Scene 4 — All ten divisions and comparisons (4:15–6:15)

**Screen:** Scroll to all-ten cards, then open `/cities`.

**Narration:**

> The application covers exactly ten divisions. The cards rank them using the same source and US AQI standard. The Division Explorer adds search, metric selection, sorting, an interactive map, a seven-day category distribution, and a current comparison table.

> Search and sorting happen locally against the already validated dataset. They do not change or fabricate any reading.

**Action:** Search `Multan`; show that cards and map reduce to one. Clear search. Select PM2.5 as the ranking metric. Restore US AQI.

### Scene 5 — Map and geographical interaction (6:15–7:15)

**Narration:**

> Each point represents a division headquarters coordinate. It is an anchor for the nearest CAMS grid cell, not a monitoring station and not the whole geographic boundary of the division. Leaflet renders the interaction and OpenStreetMap supplies the attributed basemap.

**Action:** Pan slightly, zoom once, select one visible point, and let it open the division page.

### Scene 6 — Division details, history, and health guidance (7:15–9:00)

**Narration:**

> The Division Details page shows the current summary, change from 24 hours earlier, all six pollutants, a 30-day CAMS model history, the next 48 hours of provider forecast, pollutant AQI shares, and general category-based health actions. The health text is educational and is not a diagnosis or an official emergency order.

**Action:** Hover the 30-day history and 48-hour forecast. Point to the solid/dashed distinction and source attribution.

### Scene 7 — Forecast Explorer (9:00–11:00)

**Screen:** `/forecast`.

**Narration:**

> The Forecast Explorer separates recent model history from future CAMS forecast output. Solid lines are historical model hours; dashed lines are forecast hours. Users can choose AQI or one pollutant and a 24-hour, 72-hour, or seven-day history window.

> The shaded band is an indicative visual spread that widens with lead time. It is not a provider-published or statistically validated confidence interval. AirGuard has not trained an in-house forecasting model, so we do not claim RMSE, MAE, or model skill.

**Action:** Change the pollutant to PM2.5 and observed window to Past 24h. Point to current, 24-hour peak, 48-hour peak, daily outlook, PM trends, and the methodology note.

### Scene 8 — Weather context (11:00–11:45)

**Narration:**

> Weather is currently included in the daily email rather than exposed as a separate dashboard tab. The server requests temperature, humidity, wind speed, and precipitation for all ten coordinates from the Open-Meteo weather forecast API. If weather is unavailable, the verified air-quality report still sends and clearly marks weather as unavailable.

**Action:** Do not invent or open a weather page. Transition to the alert/email section.

### Scene 9 — Alerts Center (11:45–13:45)

**Screen:** `/alerts`.

**Narration:**

> The Alerts Center has Active, History, Settings, and Email alerts. Active and History are computed from the live browser dataset. Acknowledge, dismiss, restore, and local thresholds are saved on this device.

> The settings toggles labelled simulated are in-page previews. They are deliberately separated from the real email system. Real coverage and severity preferences are stored on the server through the Email alerts tab.

**Action:** Open Active, History, and Settings. Do not change an important saved setting unless you plan to restore it. Show the labels explaining localStorage and simulated behavior.

### Scene 10 — Subscription and verification (13:45–15:15)

**Screen:** Email alerts tab.

**Narration:**

> The real form requires a name, email, one division or all ten divisions, severity preferences, recovery preference, and explicit consent. The preview card lets the user confirm scope before submission. The backend validates everything again, rate-limits both IP and address, stores only a hash of the verification token, encrypts the queued email, and uses a generic response to prevent subscriber enumeration.

> Loading a verification link performs validation only because email scanners may prefetch links. The user must click Activate alerts, which sends a POST and consumes the token once.

**Action:** Toggle between Specific division and All Punjab to demonstrate the preview. Leave fields empty and do not submit a valid address. If demonstrating historical mailbox evidence, transition to the authorized cropped mailbox recording described below.

### Scene 11 — Real email evidence: verification, daily report, alert, unsubscribe (15:15–17:30)

**Important:** The owner selected **no new email** for preparation. Use only existing authorized messages. Hide the mailbox address, account avatar, contact list, and token URLs. Crop to subject/body.

**Narration:**

> This authorized test lifecycle was executed against production, not dry-run. Turso and authenticated Brevo webhooks record the verification message, verified welcome, daily digest, division alert, and unsubscribe confirmation as delivered.

> The daily report contains current AQI and PM2.5, a previous-day comparison, today's provider forecast peak, temperature, humidity, wind, precipitation, health guidance, source, and timestamps. It clearly says CAMS model estimate.

> Emergency alert emails include division, AQI, severity, dominant pollutant, observation time, advice, and a secure unsubscribe link. All-Punjab subscribers receive one combined message per batch rather than one email per division.

**Action:** Show sanitized existing messages only if the mailbox owner is present. Do not click a tokenized link during recording. If mailbox display is not possible, show `Verification-Report.md` and explain the delivery evidence rather than staging a fake send.

### Scene 12 — Unsubscribe behavior (17:30–18:15)

**Narration:**

> Unsubscribe takes effect immediately on the server. It marks the link used, sets the subscriber inactive, cancels queued or retrying messages, and sends one final confirmation. The same token returns 403 on replay. Re-subscribing later requires fresh verification and revokes old management links.

**Action:** Do not expose or replay a token. Show the sanitized unsubscribe-confirmation email or verification report. Mention that the controlled subscriber remains inactive by design.

### Scene 13 — AirGuard AI (18:15–20:00)

**Screen:** Return to Overview and open the robot widget.

**Narration:**

> AirGuard AI is not a generic chatbot with an API key in the browser. The Express backend loads a short live CAMS snapshot, builds structured context for all ten divisions, adds strict source and safety rules, and calls Gemini 2.5 Flash server-side. The assistant cannot legitimately claim a sensor or invent an unsupported location.

**Action and questions:**

1. Ask: `What is the current air quality in Multan? Mention the data source.`
2. Ask: `Compare Lahore and Multan using current AQI and PM2.5.`

**Narration after answer:**

> Notice that the response includes live numbers, the division names, a Pakistan-local timestamp, and the CAMS/Open-Meteo model disclaimer. Transient Gemini network or 5xx failures are retried up to three attempts, while quota and configuration errors are reported honestly.

### Scene 14 — Methodology (20:00–21:30)

**Screen:** `/methodology`.

**Narration:**

> This page makes the project auditable. It lists objectives, all ten divisions, the CAMS-to-Open-Meteo-to-AirGuard pipeline, data attribution, US AQI categories, pollutant explanations, forecast methodology, and limitations. It explicitly states that no ground station and no in-house ML model are present.

**Action:** Scroll slowly through source table, AQI table, pollutants, model-readiness section, and limitations.

### Scene 15 — Admin dashboard (21:30–23:00)

**Safety procedure:** Show the access gate. Stop or cover the recording. Enter `ADMIN_TOKEN`. Resume only after login. Never reveal recipients.

**Narration before login:**

> The admin route is protected. The long-lived token is exchanged for a short-lived HttpOnly, SameSite session and a CSRF token kept in page memory. Without authentication, stats endpoints return 401 and no subscriber data is rendered.

**Narration after login, if the presenter has access:**

> The dashboard distinguishes queue states, provider acceptance, authenticated delivery webhooks, bounced/rejected messages, subscriber aggregates, alert events, daily digests, and scheduler runs. Recipient addresses are masked by default. A controlled delivery test requires an exact pre-approved mailbox and explicit confirmation.

**Action:** Keep “Reveal recipients” off. Show health, rules, aggregates, events, diagnostics, webhooks, digests, recent emails. Sign out.

### Scene 16 — Responsive mobile view (23:00–24:15)

**Action:** Open browser responsive mode at 390×844 and reload Overview, then briefly open Cities and Alerts.

**Narration:**

> The mobile build uses the same production data and components. The desktop sidebar becomes an accessible drawer, the division selector becomes full-width, cards stack, wide tables scroll inside their containers, and the AI launcher remains reachable. No separate mobile API or duplicated dataset exists.

### Scene 17 — Limitations and conclusion (24:15–25:30)

**Narration:**

> The project is complete as a deployed application, but its limits matter. It uses CAMS grid cells at division headquarters, not physical sensors. The forecast is from CAMS, not an AirGuard-trained model. Weather is presently email context. Free services impose quotas. Vercel Hobby schedules the daily job with possible timing jitter, and the frequent threshold-monitoring endpoint is not continuously scheduled in the selected Vercel-only configuration, so guaranteed real-time alerting requires a reliable frequent scheduler.

> AirGuard Punjab's main contribution is an honest, integrated decision-support system: live comparative visualization, transparent methodology, data-grounded AI, secure consent and unsubscribe flows, durable email automation, and delivery evidence. Thank you.

---

## Short demonstration — target 5–7 minutes

### 0:00–0:30 — Introduction

> AirGuard Punjab is a production-deployed air-quality platform for ten Punjab divisions. It converts CAMS model data via Open-Meteo into AQI guidance, comparisons, forecasts, alerts, daily email reports, and a live-data-grounded Gemini assistant.

### 0:30–1:30 — Overview

- Show current AQI gauge, source label, six pollutant cards, all-ten ranking.
- Change division once.

> Every value is labelled as a model estimate, not a station reading.

### 1:30–2:20 — Cities and map

- Open Cities.
- Search one division, switch PM2.5 metric, click map point.

> One multi-coordinate request supplies consistent data for all ten headquarters.

### 2:20–3:15 — Forecast and history

- Show 30-day division history.
- Open Forecast, change to PM2.5/Past 24h.

> The dashed series is the CAMS provider forecast. AirGuard does not claim a custom ML model or a calibrated confidence interval.

### 3:15–4:20 — Alerts and email

- Show alert tabs and subscription form.
- Show sanitized delivery evidence, not a new send.

> Verification, daily reports, emergency alerts, and unsubscribe were delivered in the authorized production test. Only verified active subscribers receive automated mail.

### 4:20–5:25 — AI

- Ask one comparison question.

> The backend grounds Gemini in the same live ten-division snapshot and keeps the API key off the browser.

### 5:25–6:15 — Methodology, security, conclusion

- Show Methodology source/limitations.
- Briefly show protected admin gate.
- Show mobile screenshot or responsive mode.

> The project combines transparent environmental data, responsive visualization, secure email operations, and grounded AI, while clearly documenting the present scheduler, coverage, and model limitations.
