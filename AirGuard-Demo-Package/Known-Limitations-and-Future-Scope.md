# Known Limitations and Future Scope

## Current limitations

### 1. CAMS model estimates, not station observations

Open-Meteo serves CAMS gridded atmospheric-composition output. A grid cell may cover tens of kilometres, so AirGuard cannot represent street-level differences or claim that a physical monitor measured a displayed value.

### 2. Headquarters coordinates represent divisions

Each of the ten administrative divisions is anchored to its headquarters city coordinate. The result describes the provider grid cell near that point, not every district, town, or rural area in the division.

### 3. No custom trained forecasting model

The 48-hour forecast is CAMS provider output. The shaded chart band is an indicative visual spread generated for presentation and is **not** a calibrated confidence interval. There are no AirGuard RMSE, MAE, or holdout metrics because an in-house model has not been trained or evaluated.

### 4. Historical data is provider history

The public 30-day chart is recent hourly CAMS model history requested from Open-Meteo. AirGuard does not yet maintain a long-term air-quality warehouse for multi-year analytics.

### 5. Weather is currently email context

Temperature, humidity, wind speed, and precipitation are fetched from the Open-Meteo weather forecast service for the daily email. There is no standalone public weather page in the current UI.

### 6. Free-provider dependencies

Open-Meteo, Gemini, Brevo, Vercel, and Turso free tiers have quotas or operational limits. The UI shows honest retry/error states rather than substituting mock readings. Gemini 5xx/network failures are retried up to three attempts, but persistent provider failures or quota exhaustion can still be visible.

### 7. Vercel-only scheduler choice

The deployed Vercel Cron job invokes `/api/alerts/cron/daily` at `01:00 UTC`, nominally `06:00 PKT`. On Vercel Hobby, execution can have timing jitter. The user chose not to configure an external scheduler, so the 5–15 minute threshold-monitoring endpoint is implemented and tested but **not continuously triggered in production**. Emergency alerts therefore cannot honestly be described as guaranteed real-time in the present deployment.

### 8. No currently active verified subscriber

The authorized production test subscriber was deliberately unsubscribed during end-to-end testing. Two older records remain unverified. This protects consent but means scheduled reports currently have no verified active recipient.

### 9. Admin sessions are instance-local

The long-lived admin token is exchanged for an HttpOnly cookie and in-memory session. A serverless cold start or instance change can invalidate that session and require the operator to log in again.

### 10. Public in-page preferences are device-local

Alert acknowledgement, dismissals, public threshold settings, and toggles labelled “Simulated” are stored in browser localStorage. Real email coverage and severities are stored server-side through the verified subscription flow.

### 11. All-Punjab coverage is one fixed group

A subscriber may choose one division or all ten divisions. Arbitrary subsets such as “Lahore + Multan only” are not represented by the current schema or form.

### 12. General guidance only

Health text is category-based education, not a diagnosis, official emergency order, or replacement for medical advice and government notices.

## Future scope

1. Integrate validated government or calibrated ground-station feeds and show model-versus-station comparisons.
2. Add district-level coverage only where source quality and coordinate semantics can be justified.
3. Build a durable historical warehouse for seasonal and multi-year analysis.
4. Train and evaluate an AirGuard forecasting model using time-based train/validation/test splits, then publish RMSE, MAE, calibration, and baseline comparisons.
5. Add a public weather panel using the already integrated Open-Meteo weather client.
6. Move frequent monitoring to a reliable worker, Vercel Pro cron, or authenticated external scheduler.
7. Add arbitrary multi-division subscription groups with a normalized join table.
8. Add multilingual Urdu and Punjabi explanations with accessibility review.
9. Add push notifications only after browser permission, preference, quiet-hours, and consent design is completed.
10. Persist admin sessions in a secure shared session store if multi-instance operations require it.
11. Add automated synthetic monitoring for the assistant, Open-Meteo, Brevo webhook, daily cron, and public pages.
12. Add exportable, privacy-safe research datasets and charts with source timestamps and provenance.
