# AirGuard Punjab — Project Presentation

Use this Markdown as slide content and speaker notes. Recommended presentation time: 10–12 minutes plus demonstration and questions.

---

## Slide 1 — Title

### AirGuard Punjab

**Air Quality Intelligence & Smog Forecasting for Punjab's Ten Divisions**

- Production web application
- Live CAMS/Open-Meteo integration
- Secure email automation
- Data-grounded Gemini assistant

**Live:** <https://airguard-punjab.vercel.app>

**Speaker note:** Introduce team members and roles. State immediately that displayed air values are model estimates, not ground-station measurements.

---

## Slide 2 — Problem statement

- Punjab faces recurring severe smog and particulate exposure.
- Raw atmospheric datasets are difficult for non-technical users.
- Current values alone do not support planning.
- Users need comparison, forecast context, guidance, and opt-in notifications.
- Trust requires transparent source and limitation labels.

**Speaker note:** The problem is not only access to numbers; it is interpretation and timely delivery.

---

## Slide 3 — Project objectives

1. Present current air quality for ten Punjab divisions.
2. Compare divisions on one consistent US AQI scale.
3. Explain pollutant concentrations and health categories.
4. Show recent model history and a 48-hour provider forecast.
5. Deliver secure verified daily reports and threshold alerts.
6. Provide a conversational assistant grounded in the same live dataset.
7. Be honest about model, geographic, operational, and medical limitations.

---

## Slide 4 — Scope

### Included

- Ten division headquarters.
- US AQI, EU AQI, PM2.5, PM10, NO₂, O₃, SO₂, CO.
- 30-day provider history, 48-hour CAMS forecast.
- Interactive map and responsive UI.
- Subscription, verification, manage, unsubscribe.
- Daily AQI/weather email and alert email engine.
- Gemini AI assistant.
- Protected admin operations.

### Not included

- Physical sensor integration.
- District/street-level claims.
- Custom trained ML forecast.
- Medical diagnosis.

---

## Slide 5 — Architecture

```mermaid
flowchart LR
  Browser[React SPA] --> OM[Open-Meteo / CAMS]
  Browser --> API[Express API on Vercel]
  API --> OM
  API --> Gemini[Gemini 2.5 Flash]
  API <--> Turso[(Turso)]
  API --> Brevo[Brevo]
  Brevo --> Webhook[Authenticated webhook] --> API
  Cron[Vercel Daily Cron] --> API
```

**Speaker note:** The keyless dashboard path is browser-to-Open-Meteo. Secrets and durable state stay behind Express.

---

## Slide 6 — Frontend

- React 19 + TypeScript 5.9.
- Vite 7 and route-level lazy loading.
- Tailwind CSS 4 responsive design.
- Recharts for AQI/pollutant/history/forecast charts.
- Leaflet + OpenStreetMap for geographic exploration.
- Shared typed services and reusable UI components.
- Error, empty, loading, and retry states; no mock fallback.

**Speaker note:** Show the 1440×900 and 390×844 images.

---

## Slide 7 — Data source and AQI

- Open-Meteo Air Quality API.
- CAMS global atmospheric-composition model.
- One multi-coordinate request for ten headquarters.
- Headline/provider AQI preferred.
- Per-pollutant provider sub-index preferred.
- Documented EPA breakpoint fallback if missing.
- US and European AQI kept separate.
- Every surface identifies model provenance.

**Speaker note:** CAMS output is spatially gridded; it does not prove what happened on a specific street.

---

## Slide 8 — Forecast and history

- Up to 31 past days requested for public charts.
- 48 future hours displayed from CAMS forecast.
- Solid = recent model history.
- Dashed = provider forecast.
- Shaded = indicative visual spread only.
- No in-house ML and no claimed RMSE/MAE.

**Speaker note:** This honesty is a project strength, not a missing label to hide.

---

## Slide 9 — AirGuard AI

- Browser calls only `/api/assistant/chat`.
- Backend builds structured live context for all ten divisions.
- Gemini model: `gemini-2.5-flash`.
- Strict prompt prohibits invented readings and station claims.
- Page context improves relevance.
- Conversation bounds and IP rate limit.
- Transient 5xx/network retry, explicit quota/configuration errors.
- API key never reaches the browser.

**Demo question:** “Compare Lahore and Multan using current AQI and PM2.5. Mention the source.”

---

## Slide 10 — Email automation

### Lifecycle

```text
Consent → verification email → explicit activation → reports/alerts
→ manage preferences or unsubscribe → confirmation
```

- Brevo transactional delivery.
- Turso durable encrypted queue.
- Verification scanner-safe GET + explicit POST.
- Division or all-Punjab coverage.
- Warning/critical/recovery preferences.
- Daily report includes AQI, PM2.5, yesterday, forecast, weather, guidance.
- Provider webhook confirms delivery/bounce/rejection.

---

## Slide 11 — Alert correctness

- Warning default: US AQI ≥151.
- Critical default: US AQI ≥201.
- Two consecutive readings required.
- Recovery requires confirmed value below 141.
- Six-hour cooldown without escalation.
- Stale values are skipped.
- Unique event/digest fingerprints prevent duplicate sends.
- Verified active subscribers only.
- Hard bounce/spam/provider unsubscribe suppresses future mail.

**Current deployment caveat:** the frequent tick is implemented but not continuously scheduled under the chosen Vercel-only Hobby setup.

---

## Slide 12 — Database

- Turso/libSQL for serverless persistence.
- Subscriber consent and status.
- Alert events and monitor runs.
- Encrypted durable email queue.
- Digest idempotency.
- HMAC token hashes.
- Provider webhooks and delivery tests.
- Cron runs, locks, audit records, hashed rate-limit buckets.

**Speaker note:** The database stores notification state, not the public 30-day CAMS time series.

---

## Slide 13 — Security and privacy

- Server-only secrets and production startup validation.
- HMAC-SHA-256 capability-token hashes.
- AES-256-GCM queued payload encryption.
- Expiring/single-use links where appropriate.
- HttpOnly SameSite admin session + CSRF.
- Constant-time secret checks.
- Authenticated cron and webhook routes.
- CSP, HSTS, frame denial, MIME protection, Permissions Policy.
- Shared Turso rate limits and anti-enumeration responses.
- Recipient masking in admin.

---

## Slide 14 — Testing and production evidence

- 31 Vitest files, 231 passing tests at deployed code commit.
- TypeScript check and Vite/serverless build passed.
- Public pages verified against production.
- 10 map points and OSM tiles verified.
- Gemini comparison response: production HTTP 200, about 2.25 seconds.
- Verification, welcome, daily report, division alert, and unsubscribe confirmation recorded delivered.
- Unsubscribe token succeeds once and replay returns 403.
- Pending email queue: zero after controlled test.
- Unauthorized admin, cron, and webhook requests: 401.

---

## Slide 15 — Responsive design

### Verified viewports

- 1440×900: desktop sidebar visible, mobile menu hidden.
- 390×844: mobile menu visible, desktop sidebar hidden.
- Overview, Cities, Details, Forecast, Alerts, and Methodology had no page-level horizontal overflow at 390 px.

![Desktop production overview](assets/Desktop-Overview.png)

![Mobile production overview](assets/Mobile-Overview.png)

---

## Slide 16 — Limitations

- Model grid, not stations.
- Headquarters anchors, not entire division coverage.
- No custom ML model or validated uncertainty interval.
- 31-day provider history, not multi-year warehouse.
- Weather currently appears in email, not public tab.
- Free-provider quotas and outages.
- Vercel Hobby cron jitter.
- Frequent threshold tick not continuously scheduled in current deployment.
- No active verified production subscriber after controlled unsubscribe.

---

## Slide 17 — Future work

- Add validated station feeds and model-versus-observation evaluation.
- Add durable seasonal/multi-year warehouse.
- Train and independently evaluate an AirGuard forecasting model.
- Add public weather panel.
- Move frequent monitoring to reliable worker/paid scheduler.
- Add arbitrary multi-division groups.
- Add Urdu/Punjabi support and accessibility testing.
- Add synthetic monitoring and incident alerts.

---

## Slide 18 — Why this project is different

- One source-aware experience across dashboard, map, forecast, AI, and email.
- Strong separation between public local preferences and real server automation.
- Delivery evidence distinguishes accepted from delivered.
- Consent, verification, suppression, unsubscribe, and re-verification are enforced.
- AI is grounded in structured live context instead of receiving only a user's question.
- Methodology openly states missing capabilities and uncertainty limits.

---

## Slide 19 — Conclusion

> AirGuard Punjab demonstrates how a modern full-stack system can turn complex atmospheric-model output into transparent, actionable information while protecting consent, secrets, and scientific accuracy.

**Live application:** <https://airguard-punjab.vercel.app>

**Final transition:** “I will now demonstrate the live production system.”
