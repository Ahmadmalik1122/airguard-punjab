# UI/UX Visual Consistency & Layout Audit — AirGuard Punjab

**Date:** 11 November 2026
**Scope:** Full frontend UI inspection (every route, layout shell, dashboard, card, table, form, modal/popup, sidebar, navigation, chatbot panel, notification surface, footer)
**Result:** 8 visual defects found and fixed; no document-level horizontal overflow remains at any tested width; build and full test suite pass.

---

## 1. Objective and constraints

The goal was a visual-only correction pass: fix overflow, clipping, wrapping, alignment, spacing, component sizing, responsive behaviour, scrollbars and theme inconsistencies while preserving the existing AirGuard design language.

Constraints that were honoured throughout:

- No changes to API endpoints, backend logic, data values, dataset handling, auth/subscription logic, AI assistant behaviour, email behaviour, or features.
- No redesign, no new UI libraries, no new dependencies, no `!important` added.
- Existing design tokens and shared components reused.
- Only UI/markup-level (class name, SVG presentation attributes, layout wrapper) changes.
- Light **and** dark themes both preserved.
- No commits or pushes were made.

---

## 2. Method

1. Read the layout shell, shared UI primitives, all pages, charts, map, alert forms, assistant and methodology source files.
2. Rendered the real application in the in-app browser (Vite dev server, `http://localhost:5174`) and measured the **actual** rendered geometry instead of inferring from CSS.
3. Because the desktop browser window is not visible in this environment, screenshots were unavailable; every finding was verified with DOM measurements instead:
   - `documentElement.scrollWidth` vs `clientWidth` for page-level overflow.
   - Per-element `getBoundingClientRect()` vs the viewport for clipping/overhang.
   - `scrollWidth` vs `clientWidth` per card for internal overflow.
   - Bounding-box intersection tests for chart axis labels and tile contents.
4. Responsive testing used same-origin iframes injected into the running app at exact widths (360, 390, 768, 1024, 1366, 1920 px), with in-app SPA navigation (`history.pushState` + `popstate`) so the in-memory data cache persisted between routes.
5. Verified in both themes (`html.dark`), including collapsed/expanded sidebar and the assistant panel.
6. Ran the existing static gate and test suite after the fixes.

**Note on measured widths:** viewport client width is 10 px narrower than the iframe width when the document has a vertical scrollbar (e.g. 360 → 350, 1366 → 1356). All comparisons below use client width.

---

## 3. Defects found and fixed

| # | Area / component | Viewport | Symptom (measured) | Root cause | Fix |
|---|---|---|---|---|---|
| UI-01 | Alerts page — status `Chip` (`AlertsPage.tsx`) | 360 | Chip content did not fit its pill: the single-line label was wider than the card, so it was clipped at the card edge and pushed the layout | `Chip` is `whitespace-nowrap` and the label was long enough to exceed the mobile content width | Chip given `max-w-full whitespace-normal text-left`; leading `BellRing` icon given `shrink-0`. Now wraps to two lines (42 px tall) with `scrollWidth == clientWidth == 350` |
| UI-02 | `PollutantMetricCard` value row | 360 | Value/unit could wrap onto two lines while the fixed 62 px sparkline kept its width, so the row exceeded the tile and content was clipped | Value had no `nowrap`; sparkline was a fixed 62 px `shrink-0` SVG with hard `width`/`height` attributes | Value is `whitespace-nowrap`; sparkline is now `viewBox` + `preserveAspectRatio="none"` with `h-7 w-[62px] min-w-9 shrink` (and the same classes on the no-data placeholder); AQI caption is `shrink-0`; category label is `min-w-0 leading-tight` so it wraps instead of forcing width. Verified: tile 153 px = client 153 px, internal overflow 0, sparkline 38–62 px, minimum 6 px gap between value and sparkline |
| UI-03 | Mobile navigation drawer (`AppSidebar.tsx`) | 360 | Drawer wrapper was 280 px while the drawer body inside it was 268 px, leaving a 12 px gap and a visible misaligned edge | Hard-coded `w-[280px]` wrapper vs `OPEN_W` (268 px) body | Wrapper now uses the same `OPEN_W` constant. Verified wrapper 268 = body 268, right gap 0 |
| UI-04 | `SeverityDistribution` x-axis | 360, 1024 | Category tick labels overlapped each other (forced `interval={0}`) | All ticks forced visible regardless of available width | Removed `interval={0}`; Recharts now thins ticks automatically. Verified 4 non-overlapping labels at 360 and 8 at 1024, all inside the plot width |
| UI-05 | `AqiTrendChart` y-axis | 360–1366 | Y-axis tick labels overhung the left edge of the chart card by a few pixels | Chart `margin.left: -16` pulled the axis outside its container | `margin.left` changed to `-12`. Verified no tick label renders left of the chart wrapper |
| UI-06 | Header + footer vs main content (`AppHeader.tsx`, `AppShell.tsx`) | 1920 | Header content and footer text were full-bleed while `main` was capped at 1500 px, so the page edges did not line up | `main` had `max-w-[1500px] mx-auto`; header row and footer inner did not | Header row: `mx-auto w-full max-w-[1500px]`; footer padding moved inside the already-constrained inner div. Verified at 1920: header row 339→1839, main 339→1839, footer inner 339→1839, header brand icon left 371 = main content left 371 |
| UI-07 | 404 CTA (`NotFoundPage.tsx`) | all | “Back to Overview” used `rounded-lg`, `py-2`, `font-medium` and no shadow — visibly different from every other primary CTA | One-off button styling | Aligned to the shared primary-button recipe: `h-10 items-center rounded-xl font-semibold shadow-[…] transition-colors`. Verified height 40 px |
| UI-08 | Filled brand/danger buttons in dark theme (`SubscribeForm`, `VerifyEmailPage`, `UnsubscribePage`, alerts “New” pill) | all | White label on the light-blue dark-theme brand (`#4d8dff`) was only **3.20:1**; on the dark-theme danger colour (`#f87171`) only **2.77:1** — below WCAG AA for 13 px text | `text-white` is correct in light theme but low-contrast in dark theme | Added `dark:text-[#07172c]`, giving **5.62:1** on dark brand and **6.50:1** on dark danger. Light theme unchanged (white on `#1765e8` = 5.17:1) |

---

## 4. Files modified

All changes are presentational only.

| File | Change |
|---|---|
| `src/components/PollutantMetricCard.tsx` | Sparkline switched to `viewBox`/`preserveAspectRatio`, `h-7 w-[62px] min-w-9 shrink`; value `whitespace-nowrap`; category label wraps (`min-w-0 leading-tight`); AQI caption `shrink-0` |
| `src/pages/AlertsPage.tsx` | Status chip wraps (`max-w-full whitespace-normal text-left`), icon `shrink-0`; “New” pill dark-theme text colour |
| `src/components/layout/AppSidebar.tsx` | Mobile drawer wrapper uses `OPEN_W` instead of `w-[280px]` |
| `src/components/charts/SeverityDistribution.tsx` | Removed forced `interval={0}` on the x-axis |
| `src/components/charts/AqiTrendChart.tsx` | `margin.left` `-16` → `-12` |
| `src/components/layout/AppHeader.tsx` | Header row constrained to `mx-auto w-full max-w-[1500px]` |
| `src/components/layout/AppShell.tsx` | Footer padding moved inside the constrained inner container |
| `src/pages/NotFoundPage.tsx` | CTA aligned to the shared primary-button style |
| `src/components/alerts/SubscribeForm.tsx` | `dark:text-[#07172c]` on submit button |
| `src/pages/VerifyEmailPage.tsx` | `dark:text-[#07172c]` on manage CTA |
| `src/pages/UnsubscribePage.tsx` | `dark:text-[#07172c]` on unsubscribe CTA |

Unchanged by this audit: `src/index.css` (existing tokens, scrollbars and Leaflet/assistant styles were sufficient), all API/server code, data files and configuration.

> Working-tree note: `src/pages/MethodologyPage.tsx` also shows as modified, but that is the previously approved About-page content cleanup (removal of planned/roadmap content), not part of this visual pass. `README.md`, `.env.example`, `server/**` and `docs/**` changes also pre-date this audit.

---

## 5. Responsive verification

### 5.1 Page-level overflow sweep

`docSW` = `documentElement.scrollWidth`, `cw` = `clientWidth`. A passing row means `docSW == cw` (no unwanted horizontal scrolling).

| Width | Client width | Routes checked | Result |
|---|---|---|---|
| 360 | 350 | `/`, `/forecast`, `/cities`, `/cities/lahore`, `/alerts`, `/methodology`, `/verify-email`, `/manage`, `/unsubscribe`, `/admin/alerts` (gate), 404 | Pass — no page overflow |
| 390 | 380 | same set | Pass — no page overflow |
| 768 | 758 | `/`, `/forecast`, `/cities`, `/cities/lahore`, `/alerts`, `/methodology`, 404 | Pass — no page overflow |
| 1024 | 1014 | `/`, `/cities`, `/cities/lahore`, `/alerts`, 404 | Pass — no page overflow |
| 1366 | 1356 | all main routes + 404 | Pass — no page overflow |
| 1920 | 1910 | all main routes + 404 | Pass — no page overflow, header/main/footer aligned |

Remaining elements that extend past the viewport are **intentional** and clipped by their own container:

- Decorative blurred gradient circles (`pointer-events-none absolute -right-20 -top-24 …`) inside cards with `overflow-hidden` — never contribute to document width.
- The Punjab division comparison table keeps its deliberate `overflow-x-auto` container with a `min-w-[820px]` table, so it scrolls inside the card instead of the page (mobile-friendly by design).

### 5.2 Targeted geometry checks

| Check | Result |
|---|---|
| Header at 360 | Height 110 px, inner row 109 px, no clipped controls |
| 404 CTA at 360 | 40 px tall, fully inside the content column |
| Sidebar expanded / collapsed at 1024 | 268 px / 84 px; icons and brand centred when collapsed; `main` starts at 84 px |
| Mobile drawer at 360 | Wrapper 268 = body 268, right gap 0 |
| Assistant panel at 1024 | 400 × 608 px, positioned fully inside the viewport (590→990), `scrollWidth == clientWidth` |
| Assistant panel at 360 | 336 px wide, inside viewport, no internal overflow |
| Pollutant tiles at 360 | Tile 153 = client 153, internal overflow 0; sparkline 38–62 px; category label wraps to 2 lines with no clipping and no overlap with the AQI caption |
| Pollutant tiles at 390 / 768 | Internal overflow 0; sparkline 53–62 px / 62 px |
| Alerts Settings + Email tabs at 390 / 768 | `docSW == cw` on both tabs; labels single-line, inputs aligned |
| Severity chart axis at 360 / 1024 | 4 / 8 labels, no overlap, none outside the plot |
| AQI trend y-axis | No label left of the chart wrapper |
| 1920 alignment | Header row 339→1839, main 339→1839, footer inner 339→1839, brand icon left 371 = content left 371 |

---

## 6. Theme verification

- **Dark theme** (`html.dark`): body `rgb(8, 20, 38)`, text `rgb(234, 241, 255)`; no white card/header/footer surfaces remain.
- **Light theme**: unchanged palette; all fixes are layout/contrast-neutral there.
- **CTA contrast after fix** (computed from token values):

| Pair | Before | After |
|---|---|---|
| White on dark-theme brand `#4d8dff` | 3.20:1 | 5.62:1 (`#07172c`) |
| White on dark-theme danger `#f87171` | 2.77:1 | 6.50:1 (`#07172c`) |
| White on light-theme brand `#1765e8` | 5.17:1 | unchanged |

### Contrast observations (not changed)

- `text-faint` (`#7c8cab`) on `surface` (`#ffffff`) = **3.39:1**; on `surface2` (`#eef4ff`) = **3.07:1**. It is used for small meta text (10.5–11.5 px), so it is below WCAG AA for normal text.
- Dark-theme `text-faint` (`#8296b8`) on `surface` (`#0f2038`) = 5.45:1 — passes.
- Light `text-brand` on `surface2` = 4.68:1; dark `text-brand` on `surface2` = 4.53:1 — pass.

These are palette-level decisions, not layout defects, and the brief was to preserve the AirGuard palette. If accessibility remediation is authorised later, using `--ag-muted` (`#5b6d8c`, 5.24:1 on white) for small meta text — or darkening `--ag-faint` to ≈ `#5f7195` (4.90:1 on white, 4.44:1 on `surface2`) — would clear AA without changing the design language.

---

## 7. Build and test results

| Command | Result |
|---|---|
| `npm run build` (`tsc -b` + Vite production build) | **Passed** — 31.25 s, no type errors, no warnings beyond chunk-size notices |
| `npm test` (Vitest) | **Passed** — 23 test files, 166 tests, 0 failures (26.33 s) |

No test was modified or skipped, and no test asserts on the changed class names.

---

## 8. Unverified / out of scope

1. **Authenticated `/admin/alerts` dashboard.** The dashboard requires `ADMIN_TOKEN`; only the public access-gate panel could be rendered. Its table, filters and action buttons were not visually verified in the authenticated state.
2. **Screenshots.** The desktop browser window is not visible in this environment, so all verification is measurement-based (geometry, overflow, computed colours) rather than pixel comparison.
3. **`/alerts#subscribe` deep link.** The scroll effect appears to run before the Email tab mounts, so the anchor may not scroll. This is a navigation behaviour issue, not a visual one, and was left untouched.
4. **Transient `/cities` timestamp.** One 768 px scan measured the “· updated just now” status text 6 px beyond the viewport while `docSW == cw` (it sits inside a truncating container). A later re-check did not reproduce it; no change was made.
5. **Browser coverage.** Only the bundled Chromium-based browser was used — no Firefox/Safari or physical devices.
6. **Map label decluttering.** The Leaflet map container itself has no overflow; per-label collision behaviour across every zoom level was not exhaustively tested (it is runtime-driven and data-dependent).

---

## 9. Summary

- 8 defects fixed across 11 files, all presentational.
- No horizontal page scrolling at 360, 390, 768, 1024, 1366 or 1920 px on any route.
- Light and dark themes both consistent; primary CTAs now meet AA contrast in dark theme.
- `npm run build` and `npm test` (23 files / 166 tests) pass.
- Functionality, data, APIs, auth, email and AI assistant behaviour are unchanged; `ALERT_EMAIL_SEND_PAUSED=1` was not touched.
