# AirGuard Punjab Demo Package

Prepared for the client, university teacher, project team, and viva panel.

**Live application:** <https://airguard-punjab.vercel.app>  
**Verified production code commit:** `b0e238d`  
**Verification date:** 17 November 2026 (Pakistan Standard Time)

## Deliverables

| Deliverable | Location | Status |
|---|---|---|
| Complete project walkthrough | [`Project-Walkthrough.md`](Project-Walkthrough.md) | Complete |
| Teacher viva questions and answers | [`Teacher-Viva-QA.md`](Teacher-Viva-QA.md) | Complete |
| System architecture explanation | [`Architecture-Explanation.md`](Architecture-Explanation.md) | Complete |
| Database explanation | [`Database-Explanation.md`](Database-Explanation.md) | Complete |
| API and technology stack | [`API-Technology-Stack.md`](API-Technology-Stack.md) | Complete |
| Known limitations and future scope | [`Known-Limitations-and-Future-Scope.md`](Known-Limitations-and-Future-Scope.md) | Complete |
| Short project introduction | [`Project-Introduction.md`](Project-Introduction.md) | Complete |
| Presentation deck and speaker notes | [`Project-Presentation.md`](Project-Presentation.md) | Complete |
| Full recording narration | [`Recording-Script.md`](Recording-Script.md) | Complete fallback |
| Scene-by-scene operator guide | [`Scene-by-Scene-Demo-Guide.md`](Scene-by-Scene-Demo-Guide.md) | Complete fallback |
| Final production verification | [`Verification-Report.md`](Verification-Report.md) | Complete |
| Recording limitation statement | [`Recording-Limitation.md`](Recording-Limitation.md) | Complete |

## Video status

`AirGuard-Demo.mp4` and `AirGuard-Short-Demo.mp4` were **not generated**. The available automation environment can control a browser and capture still images, but it has no trustworthy video/audio recording facility; FFmpeg and OBS are not installed. Creating an artificial slideshow and naming it a screen recording would be misleading.

Use these two files to make the recordings on a presenter-controlled computer:

1. [`Recording-Script.md`](Recording-Script.md) — exact narration for the full and short versions.
2. [`Scene-by-Scene-Demo-Guide.md`](Scene-by-Scene-Demo-Guide.md) — click sequence, expected results, privacy checks, and retake notes.

## Verified visual references

All included images were inspected before being added. They contain public model data only—no API keys, tokens, email addresses, passwords, or private subscriber details.

- [`assets/Desktop-Overview.png`](assets/Desktop-Overview.png) — production site at 1440×900.
- [`assets/Mobile-Overview.png`](assets/Mobile-Overview.png) — production site at 390×844.
- [`assets/AI-Assistant-Live-Response.png`](assets/AI-Assistant-Live-Response.png) — real production Gemini response with CAMS attribution.

## Presenter safety rules

- Never display `.env`, Vercel environment variables, Turso credentials, Brevo keys, raw subscriber rows, or tokenized links.
- Keep recipient addresses masked. If the authorized mailbox is shown, crop the frame to the email body and hide the address bar and account avatar.
- Pause the recording before entering `ADMIN_TOKEN`; resume only after the protected dashboard has loaded.
- Do not submit the public subscription form during a rehearsal unless the mailbox owner has given fresh consent.
- Describe CAMS values as **gridded model estimates**, not sensor or ground-station readings.
- Describe the current forecast as the **provider CAMS forecast**. AirGuard does not claim a trained in-house ML forecasting model.
