# Responsive-layout review (stage 3)

This review covers the production bundle against the local synthetic API. The
original baseline (28 UI states in both themes) is retained, and a separate
responsive matrix opens exactly the same states in each of Chromium, Firefox
and WebKit.

## Reproduced defects and fixes

| Defect | Change |
| --- | --- |
| Forecast quality cards made the main content 29 px wider than its scrollport at 320×844, in both themes. | The compact grid uses shrinkable tracks and one column on narrow screens. Cards can wrap their text rather than imposing a minimum width. |
| With forecast parameters open at 721×568, the main region overflowed by 16 px and the filter panel by 33 px. | Disclosures reflow in the actual filter container (including the space consumed by a desktop sidebar); on narrow/short workspaces the filter panel is not sticky. |
| A fixed 720-unit chart viewBox shrank mobile axis labels to a fraction of their intended font size even without horizontal overflow. | Line and bar charts scale their coordinate system and tick density to the actual card width; tooltip placement is constrained by the SVG bounds. Tests measure rendered label sizes and time-label overlap. |
| The unavailable-map alert intercepted clicks on the camera-map fullscreen button at 320 px. | The map toolbar has its own layout row instead of overlapping the map surface. The alert and controls remain independently visible. Camera metadata also changes column count according to available card width. |
| In Firefox and WebKit, the camera analytics snapshot grid took its intrinsic tab-label width, exceeding the available content by about 280 px at 320 px. Firefox also exposed a short-desktop sidebar that could extend below the viewport and a small overflow in native date inputs. | Snapshot grids and tabs can shrink; custom-range fields have explicit responsive widths and compact filter padding. Short desktop sidebars scroll vertically and collapsed navigation retains native tooltips. |
| Long unbroken user-created descriptions and API errors could push text outside their cards. | Prose, notices and toast messages wrap long tokens without hiding or truncating them. |
| The absolutely positioned labeler toolbar could obscure part of a fitted image on compact screens. The two-touch handler panned but did not zoom, and a vertex's own touch handler could prevent a second finger from reaching it. | The toolbar is outside the drawing surface. ResizeObserver measures the actual canvas host; fit and manual-zoom retention use that size. Capture-phase touch handling gives multi-touch gestures ownership before Konva's drag handlers. Pinch zoom keeps the image point beneath the moving gesture center; releasing one finger or cancelling does not create or drag geometry. Single-touch editing and mouse/keyboard viewport controls remain available. |
| Width-only mobile sizing missed coarse pointers in landscape/tablet layouts. | Coarse-pointer controls and editing targets are enlarged independently of viewport width; numeric/text inputs retain mobile-friendly sizing. Canvas vertex hit areas are enlarged without increasing the visible marker. |

## Coverage

- **28 screen/state openers** in each of three engines, at **8 viewport sizes**:
  320×568, 430×932, 667×375, 844×390, 768×1024, 1024×768, 1366×650 and
  1920×1080. Mobile is opened fresh before resize/rotation, and desktop is
  opened fresh again. This is 672 screen/viewport/engine measurements.
- **153 dark-theme breakpoint measurements**: one pixel below, at and one
  pixel above each relevant viewport threshold (720, 760, 900, 1100, 1180 and
  1280 px across the affected screens). The camera and review layouts are
  additionally checked on either side of their actual container widths
  (560 and 820 px).
- Targeted workflows cover the drawer across its breakpoint, short desktop
  and landscape scrolling, calibration and list-picker dialogs at a 320px
  viewport height, review submission, forecast charts with data and open
  filters/custom dates, long lists, loading/error/empty/recovery, map fallback
  and both fullscreen preview orientations.
- Chromium's emulated touchscreen sends single- and multi-point browser
  input (CDP), not mouse events relabeled as touch. Tests verify saved vertex
  coordinates, pinch zoom on a draggable vertex, cancellation and recovery,
  drawing without accidental points, swipe scrolling of wide tables, and
  synchronized image-comparison panning. Mobile contexts in Chromium and
  WebKit also exercise touch taps and draft points before/after rotation.
  Partial release/cancellation of one finger is additionally exercised with
  explicit DOM TouchEvents because the Chromium CDP touch-end command releases
  all active points at once.
- The original 336 baseline layout measurements (light and dark themes) and
  all baseline/targeted axe scans still run on Chromium. Outer horizontal
  overflow must now be **0 px**, including during baseline recording; table
  scrollports and deliberate zoomed image panning remain valid.

## Verification and artifacts

Final local runs (2026-12-07):

| Check | Result |
| --- | ---: |
| Chromium UI quality (including 51 responsive/mobile/touch tests) | 138/138 |
| Firefox responsive | 44/44 |
| WebKit responsive and mobile taps | 46/46 |
| Node regression tests | 53/53 |
| Baseline recording | 57/57 |
| ESLint, UI type checking, TypeScript/production build | Passed |

The final browser reports have no skipped, unexpected or flaky test results.
The complete baseline comparison also passed before recording the improved
reference, including its bundle-size and cold API-request budgets.

| Recorded reference | Stage 1 | Stage 3 |
| --- | ---: | ---: |
| Outer-overflow measurements (out of 336) | 2 | 0 |
| Confirmed axe A/AA violations (112 baseline scans) | 0 | 0 |
| Incomplete contrast checks requiring manual review | 788 | 782 |
| Initial JS, gzip KiB | 108.3 | 108.3 |
| Total JS, gzip KiB | 271.1 | 271.7 |
| Initial CSS, gzip KiB | 12.9 | 13.1 |
| Total CSS, gzip KiB | 13.7 | 14.0 |

All 16 additional accessibility scans also pass with no confirmed violations.
The remaining 782 incomplete baseline findings are manual color-contrast
checks, not confirmed accessibility failures.

Run `npm run test:quality` and `npm run test:responsive:cross-browser`
sequentially. CI installs all three pinned Playwright browsers and runs both
commands. Chromium's bundle/request/axe baseline remains separate from the
cross-engine tests; recording cannot silently accept layout overflow.

Representative successful screenshots, exact failure measurements, traces
and reports are kept in the ignored `output/playwright/` directory. The
cross-engine report is under `output/playwright/cross-browser/report/`.

## Remaining manual checks

This is not physical-device or WCAG certification. Windows WebKit is not the
same environment as Safari on an iPhone or iPad; Chromium emulation does not
exercise Android OS gestures, browser chrome, a notch or a real soft keyboard.
Short/narrow CSS viewports check reflow equivalent to reduced available space,
not actual browser zoom settings or the OS keyboard. Test those on real devices,
including the live map when an authorized test map key/environment is available.
The existing fallback for legacy fullscreen media is covered; labeling
fullscreen availability still depends on the browser/OS and reports failure
when the native request is denied. Screen-reader behavior remains a separate
manual task.

Keyboard-only polygon creation/editing is covered by the subsequent
[keyboard geometry review](keyboard-geometry-review.md). The physical-device,
live-map and screen-reader checks remain separate.
