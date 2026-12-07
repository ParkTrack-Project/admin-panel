# Keyboard geometry review (stage 2)

## Interaction model

The frame has a named focusable keyboard workspace, separate from the image
source chooser. Only the focused frame handles single-character shortcuts.
In selection mode, Page Up/Down and Home/End select zones, while arrows pan
and +/− zoom. N starts a draft, E (or Enter on a selected editable zone)
switches to vertex editing. In drawing mode a high-contrast cursor moves in
image space; Enter commits a point. In drawing and editing modes the selection
keys choose a corner (or the next new point), arrows nudge by 1 image pixel,
Shift+arrows by 10. Keyboard movement pans only as much as necessary to reveal
the selected point without changing manual zoom.

The coordinate editor is shared by the frame sidebar, geographic editor and
standalone creation wizard. It allows choosing and correcting existing corners
even before the polygon is complete, entering exact values, and using a
separately focusable movement control. Map arrow movement adjusts longitude
and latitude by 0.00001° (0.0001° with Shift; north is positive latitude).
It is independent of the Yandex SDK and keeps the original four corresponding
vertex indexes even if legacy geographic coordinates have missing slots.
Selected vertices have a visible marker, numbered selection and coordinate
status. Map changes and typed coordinates update the same model as pointer
editing.

## State, permissions and focus

- Keyboard and numeric geometry history records actual edits, not no-op or out-of-bounds steps.
  Undo/redo restores geometry, active zone, vertex selection, draft and the
  appropriate frame/map surface. The standalone wizard has independent
  undo/redo histories for each contour. Saving clears the saved geometry history.
- New drafts cannot accidentally save the previously selected zone or switch
  surfaces before the contour is complete. Invalid/degenerate or out-of-frame
  coordinates cannot be persisted; existing partial contours can be corrected
  without deleting unrelated corners.
- The keyboard commands check the same create/update permissions and busy
  state as pointer controls. A read-only user can select and inspect zones
  but cannot create, edit or save via shortcuts.
- Undo/redo is scoped to geometry workspaces; ordinary text-field undo,
  composing input, navigation and modal dialogs are not intercepted. Tab is
  never captured by the geometry editor. The map heading and frame regain
  focus when changing surfaces, and the focused vertex control scrolls into
  view with clearance for its focus indicator. Unavailable history and busy
  save actions retain their focusable, disabled semantics.
- The existing pending-changes prompt protects keyboard navigation away from
  an unsaved contour.
- Live coordinate text has reserved space and the canvas fits within its
  measured container. The touch regression test checks that the frame bounds
  stay fixed during a fractional-coordinate drag and the saved positions
  still match the image-space gesture.

## Automated coverage

The local fixture implements zone creation and update and has a read-only
geometry-viewer role. Eight browser scenarios exercise:

1. Tab/keyboard navigation from the camera registry, drawing with the keyboard
   cursor, undo/redo, editing, filling the map without tiles, and saving the
   exact image polygon and closed geographic ring.
2. Zone/vertex selection, nudge step accuracy, history, saving only the
   intended frame fields, and Tab exit.
3. Exact input validation, correcting earlier incomplete/degenerate corners,
   and native numeric input undo.
4. History across the frame/map surfaces, focus restoration, scoped hotkeys
   and safe cancellation of unsaved navigation.
5. Degenerate map rejection and exact map-only update payload.
6. Keyboard creation from the standalone zone registry form with separate
   contour histories.
7. Read-only permissions and zero attempted mutations.
8. Expanded vertex controls at 320×568 in dark mode, actual focused-element
   visibility, zero outer overflow, and Chromium axe scans of frame/map.

The same scenarios run in Chromium, Firefox and WebKit. Tests navigate
controls via Tab/Shift+Tab; in the Windows WebKit host, whose Tab preference
excludes native links, the registry/navigation links are explicitly focused
and activated with Enter. The entire frame/map workflow uses keyboard input
in all three engines. Node regressions verify coordinate bounds, north/south
direction, precision, selection wrap, reveal/pan math, invalid drafts,
history restoration and geographic slot identities.

## Verified results (December 2026)

The final production build, lint and browser-test type checking passed. The
complete regression suites passed against the stage 3 baseline **before**
recording the updated measurements. No browser scenario failed, was skipped
or required a retry.

| Check | Result |
| --- | ---: |
| Node regression tests | 56/56 |
| Chromium (`test:quality`) | 146/146 |
| Firefox (`test:responsive:cross-browser`) | 52/52 |
| WebKit (`test:responsive:cross-browser`) | 54/54 |
| Keyboard geometry scenarios (included above) | 8/8 per engine |
| Strict baseline recording | 57/57 |
| Confirmed axe A/AA violations (130 Chromium scans) | 0 |
| Baseline viewport checks with outer overflow | 0/336 |
| Baseline incomplete checks requiring manual review | 782 |

All existing bundle and request-count budgets passed. The updated [baseline](baseline.md)
retains the measurements below (gzip KiB, rounded):

| Asset graph | Stage 3 | Stage 2 |
| --- | ---: | ---: |
| Initial JS | 108.3 | 111.1 |
| Total JS | 271.7 | 276.7 |
| Initial CSS | 13.1 | 13.3 |
| Total CSS | 14.0 | 14.2 |

The local full Chromium report is preserved under `output/playwright/stage2-quality/`;
the full Firefox/WebKit report is under `output/playwright/cross-browser/`.
The latest `output/playwright/report/` contains the strict recording run.

## Limits

Tests run on the production bundle and local synthetic API with map network
requests intentionally unavailable. They verify keyboard geometry and saved
payloads independently of the map, not real map rendering, marker interaction
or geolocation. Real-device Safari/Android, operating-system keyboard
preferences, screen readers (NVDA/VoiceOver) and real maps remain manual
checks. Axe results are regression evidence, not WCAG certification.
