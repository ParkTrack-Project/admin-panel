# UI quality tests

The suite provides a reproducible starting point for accessibility, responsive layout and performance improvements. It does not assume that currently recorded behavior is correct or certify WCAG compliance.

## Run locally

Use Node.js 22.12 or newer (24 recommended; required by the locked axe-core Playwright integration), install the locked npm dependencies and the Playwright Chromium revision:

```sh
npm ci
npx playwright install chromium
npm run typecheck:ui              # type-check the browser tests
npm run test:e2e                  # user workflows only
npm run test:a11y                 # focused keyboard, contrast and ARIA regressions
npm run quality:baseline:check    # compare measurements with the committed baseline
npm run test:quality              # all suites
```

Playwright starts `tests/release-smoke.mjs --preview` on `127.0.0.1:5193` and builds into `node_modules/.cache/labeler-smoke/dist/`, leaving the regular production `dist/` untouched. Set `LABELER_UI_TEST_PORT` if the port is occupied; an existing server is never reused. The older manual `npm run smoke` still runs independently on port 5192.

The fixture uses synthetic users, cameras, polygons, detection artifacts and feedback, with a fixed clock. State is reset for every test; tests run in one worker because the fixture is stateful. The browser blocks external HTTP(S) requests and fails on unexpected external calls, unhandled page errors, or unimplemented fixture endpoints. The expected unavailable Yandex map is intentionally isolated. No credentials or data from Dev or production are required.

## What's measured

- `workflows.spec.ts`: sign-in, keyboard profile edit, theme and sign-out; camera detail, pagination and Calib edits; zone edits, image resizing and file selection; feedback filtering and bulk actions; review and exact artifact bytes; comparison and saved lists; parking-only navigation; mobile menu focus and registry widths.
- `accessibility.spec.ts`: keyboard skip/navigation, expanded/collapsed sidebar names, mobile focus containment and nested confirmation, native and fallback fullscreen dialogs, validation focus/description, list picker and disclosure Escape, semantic table navigation/scrolling, chart/overlay contrast, sticky header focus, and live announcements. Extra axe checks exercise interactive states outside the original baseline matrix.
- `baseline.spec.ts`: anonymous routes, authenticated navigation sections, analytics tabs, representative editing/review states and permission restrictions. Each screen is measured in light and dark mode. Layouts are checked at 320×844, 390×844, 820×900, 844×390 (landscape), 1440×900 and 1920×1080; mobile states are also opened at the mobile width rather than merely resizing a desktop page.
- `baseline-policy.spec.ts`: regression tests of the comparison itself (new/worsened axe findings, budget thresholds, and missing matrix entries).
- Axe checks the WCAG 2.0, 2.1 and 2.2 A/AA tags supported by the installed axe-core at 1440×900 and 390×844. The baseline contains the rule, severity and exact affected selectors. Incomplete checks require manual review.
- The Vite production manifest provides initial static-graph and total JS/CSS sizes. Cold screen measurements count local JS/CSS resources (including lazy chunks) and all attempted fixture API requests, broken down by method and path. Gzip sizes are computed per asset; timing samples are informational rather than CI gates.

## Comparison and recording

[`baseline.json`](baseline.json) is the machine-readable reference; [`baseline.md`](baseline.md) is its generated summary. Normal runs never modify either file. Following the accessibility remediation, every baseline scan and targeted accessibility scan requires zero confirmed axe A/AA violations and zero `aria-prohibited-attr` incomplete findings. This gate also applies while recording a new baseline. The remaining comparison checks reject missing measurements, increased outer horizontal overflow (more than 1 px), or material increases in JS/CSS gzip size and API requests. The budgets allow small variations: 5% or 2 KiB (whichever is larger) per JS/CSS measurement, and 10% or one request (rounded up) per cold screen. Inner table scrolling is intentional and excluded from the outer overflow check. Manual-review items remain visible in the output; no axe rules or UI elements are excluded.

Intentional improvements or changes to the measurement matrix can be recorded with:

```sh
npm run quality:baseline:record
```

The recorder runs the entire measurement suite, refuses partial/failing results and then writes both baseline files. Review the diff before committing it, especially any new manual-review items, overflow or size/request increases. Do not re-record simply to bypass a regression.

## Reports and limits

Open `output/playwright/report/index.html` to view the HTML report, representative screenshots, exact measurements, detailed axe findings (including incomplete nodes for manual review), and failure traces. The JSON reporter writes `output/playwright/results.json`. These generated files are ignored by Git. The `UI quality` CI workflow uses Windows Chromium to match the initial recording environment and retains these reports as artifacts.

This is a Chromium viewport baseline, not device or cross-browser certification. Real map behavior, real touch devices and on-screen keyboards, browser zoom, assistive-technology behavior, keyboard-only geometry editing and Lighthouse/React Profiler measurements remain separate follow-up checks. Zero automated findings do not certify WCAG 2.2 AA conformance. See the [accessibility remediation review](accessibility-review.md) for the grouped manual review and limitations.

## Initial remediation targets and status

The first recording identified these areas. The accessibility PR fixes the first three; the narrower forecast layout belongs to the subsequent responsive-layout PR:

| Finding | Source | Follow-up |
| --- | --- | --- |
| Visible label does not match accessible name (`label-content-name-mismatch`) | [AdminShell profile link](../../src/layout/AdminShell.tsx), [analytics camera list actions](../../src/pages/AnalyticsPage.tsx) | Fixed: native content-based profile name and matching camera action names. |
| Unfocusable horizontal scroll region (`scrollable-region-focusable`) | [Profile memberships](../../src/pages/ProfilePage.tsx) | Fixed: named, focusable region with a semantic table; related analytical/admin tables use the same semantics. |
| Dark-theme contrast (`color-contrast`) | [Map status overlay](../../src/styles.css) | Fixed: opaque theme-sensitive colors, including the unavailable-map state. |
| 29 px outer overflow at 320×844 in forecast analytics | [Compact analytics detail grid](../../src/styles.css) | Pending responsive-layout step. |

Repeated occurrences of the same component across themes, viewports and pages are not separate root causes. The improved reference must still pass all workflow and size/request checks.
