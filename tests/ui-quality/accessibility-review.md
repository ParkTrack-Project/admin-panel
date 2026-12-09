# Accessibility remediation — stage 1

Reference: the initial UI-quality measurement in `36fe31d`, compared with the same 28 screen states in both themes and the same six viewports. The browser, fixture clock and axe rule tags are unchanged. No Dev API, live camera or database was used.

## Results

| Baseline measure (112 axe scans) | Before | After |
| --- | ---: | ---: |
| Confirmed axe A/AA violation instances | 274 | 0 |
| Distinct violated rules | 3 | 0 |
| Incomplete unsupported-ARIA checks | 40 | 0 |
| Incomplete visible-label checks | 104 | 0 |
| Incomplete color-contrast checks | 818 | 788 |
| Initial JS, gzip KiB | 107.0 | 108.3 |
| Total JS, gzip KiB | 269.2 | 271.1 |
| Outer-overflow measurements | 2 | 2 |

Repeated findings on different pages, themes and viewports are not unique defects. The two remaining overflow measurements are the already-recorded forecast grid at 320×844 (29 px), reserved for the responsive-layout step. The new asset sizes remain within the original budgets.

## Remediation

- **Names and semantics:** the profile's visible name and role remain accessible even with the desktop sidebar collapsed. Camera analytics action names contain their visible label. Decorative pagination, zoom, close and sort marks use the existing icon vocabulary. Record counts and image/review regions expose valid names/roles and the labeling viewport describes its existing keyboard shortcuts.
- **Contrast:** map unavailable/error overlays use the theme's opaque status surfaces; chart tooltip foreground and focus stroke, hidden-series legend controls, and fullscreen mode buttons have readable contrast. The two fullscreen image stages contain the complete frame rather than cropping a portrait image.
- **Tables:** account and administrator memberships, analytical health, recognitions, and feedback history have native column/row headers and named keyboard-scrollable regions. Row actions remain accessible buttons; pointer row selection is preserved. Sticky registry headers have scroll padding for keyboard focus.
- **Focus:** the mobile drawer confines Tab/Shift+Tab to its controls and closes on Escape; background header/content are inert while it is open. Confirmation, calibration, list picker, and fullscreen previews use modal dialog focus management. Native and rejected-fullscreen paths are tested. Disclosure menus close on Escape and return focus to their summary. Keyboard sidebar navigation and the skip link focus main content without corrupting hash routes.
- **Feedback:** profile/password and calibration validation focus the invalid control and associate its error description. Dynamic registry and map errors and loading states are announced. Success/status and urgent errors use separate persistent live regions; a toast will not disappear while keyboard focus is inside it.

`npm run test:a11y` exercises the additional interaction states and real computed contrast, including the mobile drawer and nested confirmation in both themes, profile/admin tables, chart tooltips, validated inputs and fullscreen dialogs. `npm run test:quality` additionally runs all existing user workflows and the entire baseline. Both baseline comparison and baseline recording now refuse any confirmed axe findings or unsupported-ARIA incomplete checks.

Final local verification: **87/87 UI-suite tests** (including 18 targeted accessibility tests), **52/52 Node regression tests**, ESLint, UI type checking and the production build passed. The final report contains 112 baseline plus 16 focused axe scans, all with zero confirmed violations. Chromium granted the native fullscreen request; the separate simulated rejection test exercised the fallback.

## Review of remaining incomplete results

The 788 remaining nodes are **all** from `color-contrast`. No rule was disabled and none of these nodes were removed from the scans. The grouped review used the detailed axe reason, the source styles, computed-color assertions and representative rendered states. Clipped or overlapping individual occurrences remain recorded instead of being relabeled as automated passes.

| axe reason | Instances | Review and evidence |
| --- | ---: | --- |
| `elmPartiallyObscured` | 472 | Mainly mobile horizontal/vertical registry scrolling (recognition history, feedback, camera, zone, organization and user cells); cells and action labels resolve to the theme foreground/link tokens on panel, soft-panel or active-row backgrounds. Keyboard scrolling, native headers, focused-row visibility and both-theme membership tables are exercised. |
| `shortTextContent` | 200 | Numeric values, short counts/time labels, dashes and SVG ticks. Shared text/muted colors were checked on the actual surface tokens; chart foreground/background colors are also checked in the browser. |
| `imgNode` | 108 | SVG chart labels/ticks. Browser assertions compare computed `fill` with the chart's background in both themes; the focused marker and tooltip are separately checked. |
| `bgOverlap` | 8 | Four confirmation-dialog elements over the mobile drawer/backdrop in each theme. Browser assertions compare the actual opaque dialog background with heading, body/cancel text and the primary action colors in both themes. |

Representative contrast ratios from the locked design tokens (normal text target ≥ 4.5:1; focus marker target ≥ 3:1):

| Pair | Light | Dark |
| --- | ---: | ---: |
| Error text / error surface | 6.63:1 | 7.64:1 |
| Muted text / soft panel | 5.69:1 | 7.49:1 |
| Muted text / selected row | 5.32:1 | 6.09:1 |
| Inverse chart tooltip text / tooltip surface | 15.53:1 | 14.58:1 |
| Focus marker / chart surface | 4.69:1 | 7.51:1 |
| Sidebar secondary text / sidebar | 8.60:1 | 9.92:1 |

The regression test in `tests/release-regressions.test.cjs` checks all primary/muted/link pairs across the relevant panel/active/background tokens, status colors, inline validation, sidebar colors, the inverse tooltip and control/focus contrast. The browser report retains the original detailed axe findings and screenshots (`output/playwright/`).

## Still outside this stage

Zero confirmed automated findings is a regression gate, not full WCAG certification. Actual NVDA/VoiceOver speech and voice-control behavior, the complete alternative for graphical data with assistive technology, live map interactions, keyboard-only creation/editing of polygon vertices, real touch and screen-keyboard behavior, other browser engines, and browser zoom still need their separate checks. Geometry editing and the narrow forecast layout are intentionally deferred to the next planned PRs.

The subsequent [responsive-layout review](responsive-review.md) records the fixed narrow forecast layout and the added cross-engine, emulated mobile and touch checks. Physical-device and assistive-technology testing remain separate.

The [keyboard geometry review](keyboard-geometry-review.md) covers the follow-up keyboard-only frame/map creation and editing workflows.
