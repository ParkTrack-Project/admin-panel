# UI quality tests

The suite provides a reproducible starting point for accessibility, responsive layout and performance improvements. It does not assume that currently recorded behavior is correct or certify WCAG compliance.

## Run locally

Use Node.js 22.12 or newer (24 recommended; required by the locked axe-core Playwright integration), install the locked npm dependencies and the Playwright browser revisions:

```sh
npm ci
npx playwright install chromium firefox webkit
npm run typecheck:ui              # type-check the browser tests
npm run test:e2e                  # user workflows only
npm run test:a11y                 # focused keyboard, contrast and ARIA regressions
npm run test:geometry             # keyboard-only geometry creation/editing and permissions
npm run test:responsive           # Chromium layout, mobile and touch workflows
npm run test:responsive:cross-browser # Firefox/WebKit layout and geometry; WebKit mobile taps
npm run quality:baseline:check    # compare measurements with the committed baseline
npm run test:quality              # all Chromium suites
```

Playwright starts `tests/release-smoke.mjs --preview` on `127.0.0.1:5193` and builds into `node_modules/.cache/labeler-smoke/dist/`, leaving the regular production `dist/` untouched. Set `LABELER_UI_TEST_PORT` if the port is occupied; an existing server is never reused. Run the Chromium and cross-browser commands sequentially because they share the fixture build directory. Chromium alone suffices for the baseline and `test:quality`; CI also runs the cross-browser command. The older manual `npm run smoke` still runs independently on port 5192.

The fixture uses synthetic users, cameras, polygons, detection artifacts and feedback, with a fixed clock. State is reset for every test; tests run in one worker because the fixture is stateful. The browser blocks external HTTP(S) requests and fails on unexpected external calls, unhandled page errors, or unimplemented fixture endpoints. The expected unavailable Yandex map is intentionally isolated. No credentials or data from Dev or production are required.

## What's measured

- `workflows.spec.ts`: sign-in, keyboard profile edit, theme and sign-out; camera detail, pagination and Calib edits; zone edits, image resizing and file selection; feedback filtering and bulk actions; review and exact artifact bytes; comparison and saved lists; parking-only navigation; mobile menu focus and registry widths.
- `accessibility.spec.ts`: keyboard skip/navigation, expanded/collapsed sidebar names, mobile focus containment and nested confirmation, native and fallback fullscreen dialogs, validation focus/description, list picker and disclosure Escape, semantic table navigation/scrolling, chart/overlay contrast, sticky header focus, and live announcements. Extra axe checks exercise interactive states outside the original baseline matrix.
- `baseline.spec.ts`: anonymous routes, authenticated navigation sections, analytics tabs, representative editing/review states and permission restrictions. Each screen is measured in light and dark mode. Layouts are checked at 320×844, 390×844, 820×900, 844×390 (landscape), 1440×900 and 1920×1080; mobile states are also opened at the mobile width rather than merely resizing a desktop page.
- `responsive.spec.ts`: the same 28 screen/state openers in three engines, eight compact/portrait/landscape/tablet/desktop viewports per screen, dark-theme breakpoint transitions, actual camera/review container widths, short-height dialogs, filter disclosures, populated forecasts, chart label readability, long content, loading/error/empty states, unavailable map and fullscreen previews. The suite checks page overflow, nested panel overflow and reachability rather than treating screenshots alone as evidence.
- `responsive-mobile.spec.ts`: emulated mobile contexts in Chromium and WebKit; viewport zoom is not disabled, short-height sign-in works, draft points can be placed with touch before and after rotation.
- `responsive-touch.spec.ts`: Chromium multi-touch input via browser CDP, single-finger vertex editing, anchored pinch/pan, gesture cancellation, no accidental geometry edits, coarse-pointer controls, horizontal table swipes and synchronized zoomed comparison panes.
- `keyboard-geometry.spec.ts`: keyboard-only frame drawing and selection, precise coordinate validation/correction (including partial and degenerate polygons), spatial nudges and history across frame/map, synthetic POST/PUT payloads, standalone zone creation, read-only permissions, shortcut scope, pending-change confirmation, and expanded narrow-viewport controls. Chromium additionally scans the expanded keyboard editors with axe; the same interaction scenarios run in Firefox and WebKit.
- `baseline-policy.spec.ts`: regression tests of the comparison itself (new/worsened axe findings, budget thresholds, and missing matrix entries).
- Axe checks the WCAG 2.0, 2.1 and 2.2 A/AA tags supported by the installed axe-core at 1440×900 and 390×844. The baseline contains the rule, severity and exact affected selectors. Incomplete checks require manual review.
- The Vite production manifest provides initial static-graph and total JS/CSS sizes. Cold screen measurements count local JS/CSS resources (including lazy chunks) and all attempted fixture API requests, broken down by method and path. Gzip sizes are computed per asset; timing samples are informational rather than CI gates.

## Comparison and recording

[`baseline.json`](baseline.json) is the machine-readable reference; [`baseline.md`](baseline.md) is its generated summary. Normal runs never modify either file. Every baseline scan and targeted accessibility scan requires zero confirmed axe A/AA violations and zero `aria-prohibited-attr` incomplete findings. Every recorded viewport must also have zero horizontal overflow in the document, main content and visible labeling grid. These gates apply while recording a new baseline. The remaining comparison checks reject missing measurements or material increases in JS/CSS gzip size and API requests. The budgets allow small variations: 5% or 2 KiB (whichever is larger) per JS/CSS measurement, and 10% or one request (rounded up) per cold screen. Inner table scrolling and explicitly zoomed image panning are intentional and excluded from the outer overflow check. Manual-review items remain visible in the output; no axe rules or UI elements are excluded.

Intentional improvements or changes to the measurement matrix can be recorded with:

```sh
npm run quality:baseline:record
```

The recorder runs the entire measurement suite, refuses partial/failing results and then writes both baseline files. Review the diff before committing it, especially any new manual-review items, overflow or size/request increases. Do not re-record simply to bypass a regression.

## Reports and limits

Open `output/playwright/report/index.html` to view the Chromium HTML report, representative screenshots, exact measurements, detailed axe findings (including incomplete nodes for manual review), and failure traces. The JSON reporter writes `output/playwright/results.json`. Firefox and WebKit reports are separate under `output/playwright/cross-browser/`; the recorded baseline remains Chromium-specific. Generated reports are ignored by Git. The `UI quality` CI workflow uses Windows Chromium, Firefox and WebKit and retains their reports as artifacts.

These are automated viewport and emulated input checks, not physical-device certification. The reduced CSS viewport checks approximate reflow with a soft keyboard or browser zoom; they do not operate actual OS keyboards or browser zoom controls. Real map behavior, device-specific Safari/Android behavior, assistive-technology behavior and Lighthouse/React Profiler measurements remain follow-up checks. Keyboard geometry operates independently of live map tiles; real SDK integration and screen-reader announcements still require manual verification. Zero automated findings do not certify WCAG 2.2 AA conformance. See the [accessibility remediation review](accessibility-review.md), [responsive-layout review](responsive-review.md) and [keyboard geometry review](keyboard-geometry-review.md).

## Initial remediation targets and status

The first recording identified these areas. The accessibility PR fixes the first three; the responsive-layout PR fixes the compact forecast grid:

| Finding | Source | Follow-up |
| --- | --- | --- |
| Visible label does not match accessible name (`label-content-name-mismatch`) | [AdminShell profile link](../../src/layout/AdminShell.tsx), [analytics camera list actions](../../src/pages/AnalyticsPage.tsx) | Fixed: native content-based profile name and matching camera action names. |
| Unfocusable horizontal scroll region (`scrollable-region-focusable`) | [Profile memberships](../../src/pages/ProfilePage.tsx) | Fixed: named, focusable region with a semantic table; related analytical/admin tables use the same semantics. |
| Dark-theme contrast (`color-contrast`) | [Map status overlay](../../src/styles.css) | Fixed: opaque theme-sensitive colors, including the unavailable-map state. |
| 29 px outer overflow at 320×844 in forecast analytics | [Compact analytics detail grid](../../src/styles.css) | Fixed: shrinkable columns, one column at narrow widths, and container-aware filter menus. |

Repeated occurrences of the same component across themes, viewports and pages are not separate root causes. The improved reference must still pass all workflow and size/request checks.
