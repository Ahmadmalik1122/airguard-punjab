# Scene-by-Scene Demonstration Guide

## Recording operator checklist

- [ ] Production URL is visible once, then address bar is hidden/cropped if tokens could appear.
- [ ] Browser zoom is readable.
- [ ] No `.env`, terminal secret, Vercel environment value, Brevo key, or Turso token is visible.
- [ ] Authorized mailbox address and avatar are hidden.
- [ ] Admin token entry is off camera.
- [ ] Recipient reveal stays off.
- [ ] No fresh email is sent without consent.
- [ ] Narration says model estimate, not sensor reading.
- [ ] Scheduler limitation is stated.
- [ ] Final export is watched from beginning to end before sharing.

## Full-demo shot list

| # | Route / asset | Operator action | Expected live result | Privacy / accuracy check |
|---:|---|---|---|---|
| 1 | `/` | Hold on header and intro strip | LIVE title, selected division, source badge | URL is production HTTPS |
| 2 | `/` | Change division | AQI summary and cards update | Read current value from screen |
| 3 | `/` | Toggle theme | Light/dark theme changes | Restore preferred theme afterward |
| 4 | `/` | Scroll pollutant cards | Six pollutants with units/sub-indexes | Say CAMS model hour |
| 5 | `/` | Click `24h`, then `PM2.5` ranking | Selected segmented controls update | No claim of station data |
| 6 | `/cities` | Search `Multan` | One card and one map point remain | Clear search afterward |
| 7 | `/cities` | Select PM2.5, sort | Ranking changes presentation | Values remain provider data |
| 8 | `/cities` | Pan/zoom/click map point | Division detail opens | Point = HQ grid anchor |
| 9 | `/cities/:id` | Hover history and forecast | Tooltips show hourly values/times | Dashed = forecast |
| 10 | `/forecast` | Select PM2.5 + Past 24h | Main chart and controls update | Band is indicative, not confidence |
| 11 | `/alerts` | Cycle Active/History/Settings | Correct tab content appears | “Simulated” toggles are local only |
| 12 | `/alerts` Email alerts | Toggle division/all coverage | Summary preview changes | Do not submit a real address |
| 13 | Authorized mailbox | Show cropped historical messages | Verification/report/alert/unsubscribe bodies | Hide address, avatar, token URLs |
| 14 | Verification report fallback | Show delivery evidence table | Delivered lifecycle without PII | State no fresh email was sent |
| 15 | `/` AI widget | Ask current/comparison question | Real 200 response with source/timestamp | No unrelated/private prompt |
| 16 | `/methodology` | Scroll key sections | Pipeline, AQI, pollutants, limitations | Pause long enough to read |
| 17 | `/admin/alerts` | Show access gate | No private stats before login | Stop recording before token entry |
| 18 | Protected admin (optional) | Resume after login | Health, masked stats, queue, events | Never reveal recipients |
| 19 | Responsive mode 390×844 | Open Overview/menu/Cities/Alerts | Mobile drawer and stacked cards | No page-level horizontal scroll |
| 20 | `/methodology` limitations | Deliver conclusion | Honest scope/future work | Mention Vercel-only scheduler limit |

## Live email segment choices

### Recommended for this package: existing authorized evidence

1. Open the existing controlled mailbox before recording.
2. Search `AirGuard Punjab`.
3. Crop to the message body.
4. Show subjects/body for verification, daily digest, alert, and unsubscribe confirmation.
5. Do not hover/copy verification or unsubscribe links.
6. Do not display full headers because tracking links and message identifiers are unnecessary.
7. Cross-reference `Verification-Report.md` for Turso/webhook status.

### If mailbox display is not approved

Show `Verification-Report.md` only. State that production delivery was verified historically and that no new message was sent for the recording. Do not substitute a mocked email.

## Admin segment safe procedure

1. Record the public access gate.
2. Stop recording.
3. Enter the current production admin token.
4. Confirm the dashboard loads and recipient masking is enabled.
5. Close password manager popups.
6. Resume recording.
7. Do not click Reveal recipients.
8. Do not run a delivery test unless the exact configured recipient has separately approved it.
9. Sign out before the recording ends.

## Retake conditions

Retake the affected scene if any of these occur:

- API key/token/password/email address appears.
- The AI displays a provider error instead of a real answer.
- Open-Meteo returns an error and the page has no live data.
- A personal browser notification appears.
- Narration calls CAMS values observations, sensors, or stations.
- Narration calls the forecast an AirGuard ML model.
- An admin recipient is revealed.
- The presenter implies Vercel Hobby provides guaranteed exact 06:00 or continuous 15-minute monitoring.

## Export review

- Watch the final MP4 at normal speed with headphones.
- Pause at every admin/email scene and inspect every pixel for private data.
- Confirm voice is synchronized and all text is readable.
- Record duration and file hash in the handover notes.
- Keep the private full recording outside Git unless the team explicitly approves its contents and repository storage.
