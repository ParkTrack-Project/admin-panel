# ParkTrack Admin

[Русский](README.md) | [English](README.en.md)

ParkTrack frontend for parking system administration, analytics, and parking zone labeling on camera snapshots and maps.

The application works with the `api-server` backend, uses role-based access control, and brings users, partners, cameras, zones, data sources, analytics, and parking geometry together in one interface.

## Features

### Authentication and profile

- registration and login through the ParkTrack API;
- session persistence and validation after a page refresh;
- automatic logout when the backend session becomes invalid;
- dedicated email password recovery flow;
- profile data viewing and editing;
- password changes;
- partner roles and permissions displayed without internal technical details.

### Overview

- summary metrics for cameras, zones, available parking spaces, and model confidence;
- attention-required zones visible on the first screen;
- quick navigation to cameras, zones, users, and profile;
- recently updated cameras;
- cameras without coordinates and zones with incomplete geometry;
- responsive cards without internal API, database, or permission metrics.

### Analytics

- summary analytics for accessible parking zones and cameras;
- time range and granularity selection;
- forecast snapshot selection through `forecast_created_at`;
- manual refresh and configurable automatic refresh;
- sticky control panel while scrolling;
- mutually exclusive zone or camera selection for an unambiguous analytics scope;
- actual and forecast occupancy charts;
- observation count and model confidence charts;
- clickable data points with detailed tooltips;
- relative data freshness timestamps;
- forecast quality metrics;
- scrollable status table for all zones with camera names and color-coded statuses;
- zone and camera map;
- camera search beside the map by name and ID, synchronized map/list selection, and direct links to camera analytics;
- preserved map zoom and center during metric refreshes; selecting another camera focuses its location;
- dedicated analytics pages for zones, cameras, and detection runs;
- cursor-paginated review of all available camera detections, with configurable time ranges;
- comparison of 2–4 selected runs with synchronized zoom and pan;
- personal feedback, quality registries, saved detection lists and background ZIP exports;
- bounded snapshot caching within the current session and organization;
- snapshot switching and refresh controls in fullscreen view.

### Users

- user list, search, and filtering;
- user creation;
- profile, global role, and activity status viewing and editing;
- adding a found user to a partner;
- partner membership and permission viewing;
- horizontal scrolling for wide tables;
- bulk activation, deactivation, and deletion of selected users.

### Partners

- partner listing, creation, editing, and deletion;
- optional `contact_email` and `contact_phone`;
- partner employee management;
- partner role and `read / write / delete` scope configuration;
- bulk activation, deactivation, and deletion of selected partners.

### Cameras

- camera list, search, and filtering;
- creation, editing, and deletion;
- automatic image dimension detection;
- vertically scrollable camera list;
- Yandex Map for camera selection and positioning;
- caching of the latest snapshot, last detection snapshot, and annotated snapshot;
- switching between the latest snapshot, last detection, and recognition visualization;
- fullscreen snapshot viewing;
- navigation to the settings and labeling workspace of a specific camera;
- bulk activation, deactivation, and deletion of selected cameras.

### Parking zones

- zone list and advanced filtering;
- zone type, capacity, price, location, and flag editing;
- supported locations: `street`, `yard`, `open_lot`, `underground`, `multilevel`;
- active, private parking, and accessible parking flags;
- zone creation through camera snapshot labeling;
- geometry editing on camera images and Yandex Maps;
- polygon vertex and edge movement;
- display of other camera zones while labeling;
- bulk activation, deactivation, and deletion of selected zones.

### Data sources

- data source registry;
- filters and horizontal table scrolling;
- source detail view;
- navigation to the related entity.

### Labeling workspace

- opened from a specific camera or zone;
- polygon creation and editing over a snapshot;
- point editing over overlapping zones;
- image panning with the middle or right mouse button;
- two-finger panning on touch devices;
- mouse-wheel zoom;
- snapshot caching until the user leaves the camera;
- fullscreen workspace;
- automatic image fitting and centering when entering fullscreen;
- dedicated image recentering control;
- navigation to camera and zone geometry on Yandex Maps;
- camera settings and zone property saving;
- consistent feedback after actions.

Labeling workspace shortcuts (while focus is on the frame; use Tab or the dedicated focus-frame button):

| Key | Action |
| --- | --- |
| `N` | start creating a zone |
| `E` | edit the selected polygon |
| `PgUp / PgDn`, `Home / End` | choose the previous/next or first/last zone or vertex |
| Arrow keys | pan in selection mode; move the cursor or vertex by 1 px when drawing/editing |
| `Shift` + arrows | move the cursor or vertex by 10 px |
| `Enter` | place a new vertex; select/edit a zone in selection mode |
| `+ / −` | zoom the image |
| `S` | save the selected zone |
| `M` | open zone geometry on the map |
| `Esc` | cancel drawing or return to selection |

The geometry workspace also supports `Ctrl/Cmd+Z` (undo) and
`Ctrl/Cmd+Shift+Z` (redo). The vertex coordinates disclosure lets users select
and edit both existing and new corners, enter exact coordinates, and submit
with Enter. On the vertex movement control, arrows adjust the selected
coordinates (0.00001° on the map, 0.0001° with Shift). Coordinate entry works
even when map tiles are unavailable, including in the standalone zone creation
form. Single-character shortcuts are scoped to the focused frame; form
fields retain native text-editing keys.

### Feedback and error handling

- unified success, warning, info, and error notifications;
- confirmation of destructive actions;
- understandable messages for API `4xx` errors;
- dedicated loading, empty, and partially unavailable states;
- Error Boundary protection against blank screens.

## Navigation and permissions

The application uses hash routing:

| Route | Purpose |
| --- | --- |
| `#/` | overview |
| `#/login` | login |
| `#/register` | registration |
| `#/password-reset` | password recovery |
| `#/profile` | profile |
| `#/analytics` | analytics |
| `#/users` | users |
| `#/partners` | partners |
| `#/cameras` | cameras |
| `#/zones` | zones |
| `#/sources` | data sources |
| `#/labeler` | selected camera labeling workspace |

Sidebar sections and direct routes verify the current session permissions. For example:

- cameras: `cameras.view`;
- zones: `zones.view`;
- data sources: `sources.view`;
- users: `admin.users.view` or `partner_members.view`;
- partners: `admin.partners.view`;
- analytics: admin, `admin.analytics.view`, `analytics.view`, or an active partner membership.

`#/labeler` is not a standalone primary section. If no camera is selected, the application redirects the user to the camera list.

Administrators can view data for all partners. Users with a membership work within the context of an accessible partner.

## Technology stack

- React 18;
- TypeScript;
- Vite;
- Zustand;
- Konva and React Konva;
- Yandex Maps JS API 2.1;
- nginx for the production container.

## Project structure

```text
src/
  api/          API clients and contracts
  auth/         backend session state
  components/   cameras, labeler, maps, and UI components
  feedback/     notifications and confirmations
  geometry/     polygon transformations and operations
  layout/       admin panel shell
  maps/         Yandex Maps loader and helpers
  pages/        administration section pages
  router/       hash routing
  store/        camera, zone, and labeling state
```

## Requirements

- Node.js 22.12+ (24 recommended);
- npm;
- a running `api-server` backend;
- PostgreSQL accessible to the backend;
- a Yandex Maps API key for full map functionality.

The local backend is usually available at:

```text
http://127.0.0.1:8000/api/v1
```

## Environment variables

Create `.env` based on `.env.example`:

```env
VITE_API_BASE_URL=http://127.0.0.1:8000/api/v1
VITE_YANDEX_MAPS_API_KEY=your-yandex-maps-api-key
VITE_ANALYTICS_STALE_MINUTES=10
```

| Variable | Purpose |
| --- | --- |
| `VITE_API_BASE_URL` | ParkTrack API base URL |
| `VITE_YANDEX_MAPS_API_KEY` | Yandex Maps JS API 2.1 key |
| `VITE_ANALYTICS_STALE_MINUTES` | threshold after which analytics data is considered stale |

The legacy `VITE_YMAPS_API_KEY` name is also supported for map compatibility, but `VITE_YANDEX_MAPS_API_KEY` should be used.

If `VITE_API_BASE_URL` is not set:

- `http://127.0.0.1:8000/api/v1` is used on `localhost`;
- the relative `/api/v1` path is used on other domains.

The API URL is configured at build time and cannot be edited by end users through the interface.

## Local development

Install dependencies:

```bash
npm install
```

Start the development server:

```bash
npm run dev
```

The application will be available at:

```text
http://localhost:5173
```

## Production build

Run TypeScript checks and build with Vite:

```bash
npm run build
```

Run `npm run lint` and `npm test` to check regressions. For a local synthetic API fixture, run `npm run smoke`, then open `http://127.0.0.1:5192/__smoke` (or add `?page=quality` / `?page=lists`). It never calls the Dev API.

### Automated UI quality checks

Use Node.js 22.12+ and Playwright's local Chromium browser:

```bash
npm ci
npx playwright install chromium firefox webkit
npm run test:e2e
npm run test:a11y
npm run test:geometry
npm run test:responsive
npm run test:responsive:cross-browser
npm run quality:baseline:check
```

`npm run test:quality` runs all Chromium suites, and `npm run test:responsive:cross-browser` runs responsive and keyboard geometry checks in Firefox and WebKit. CI runs both commands. The tests exercise a production build with an isolated synthetic API, without contacting Dev, real cameras or databases. HTML reports and screenshots are written to `output/playwright/` and `output/playwright/cross-browser/`.

Accessibility, layout overflow, JS/CSS size and API request counts are compared with the [recorded baseline](tests/ui-quality/baseline.md). Browser checks also require zero confirmed axe A/AA violations and no outer horizontal overflow, including when recording a new baseline. `npm run quality:baseline:record` updates it only after a successful complete measurement run; review the resulting baseline diff. See the [test documentation](tests/ui-quality/README.md), [responsive review](tests/ui-quality/responsive-review.md) and [keyboard geometry review](tests/ui-quality/keyboard-geometry-review.md) for details and limitations.

Preview the production build locally:

```bash
npm run preview
```

The Docker build accepts the API URL as a build argument:

```bash
docker build \
  --build-arg VITE_API_BASE_URL=https://api.example.com/api/v1 \
  -t parktrack-admin .
```

The production image builds the application with Node.js and serves the contents of `dist` through nginx.

## Backend contracts

The frontend uses the following primary ParkTrack API groups:

- `/auth`;
- `/users`;
- `/partners`;
- `/cameras`;
- `/zones`;
- `/sources`;
- `/occupancy`;
- `/forecasts`;
- `/admin/analytics`;
- `/health`;
- `/version`.

The interface supports three camera snapshot modes:

- `Annotated`: the latest detection's `annotated_snapshot_url`;
- `Last detection`: the latest detection's `raw_snapshot_url`;
- `Latest snapshot`: a fresh frame from the video stream.

The list `/admin/analytics/cameras/{camera_id}/detections?limit=1` supplies the latest detection ID; artifact availability comes from `/admin/analytics/detections/{id}`. Current API clients load images with authorization via `/admin/analytics/detections/{id}/snapshot?variant=raw|annotated` and labels via `/admin/analytics/detections/{id}/labels`. Missing variants are not substituted. Live frames use `/admin/cameras/{camera_id}/snapshot` and require `admin.monitoring.view`. The bounded cache is cleared when the session or organization changes; refresh invalidates the active variant.

Current API downloads preserve the original bytes and use protected endpoints. Published detector URLs remain a display fallback on HTTP 404, not on access denial. Compatibility with older APIs without canonical IDs uses published links without forwarding API credentials to storage.

On the camera analytics page, start reviewing detections in order. Arrow keys navigate, and 1/2/3 select a rating. Marks can be used for comparisons and saved lists. Quick ZIP downloads of marked images/labels are limited to 64 MiB; saved list exports run in the API worker and create `images/`, `labels/` and `manifest.json` according to the selected options, even after the page is closed.

Primary analytics endpoints:

- `/admin/analytics/summary`;
- `/admin/analytics/update-frequency`;
- `/admin/analytics/confidence`;
- `/admin/analytics/occupancy-history`;
- `/admin/analytics/occupancy-forecast`;
- `/admin/analytics/occupancy-heatmap`;
- `/admin/analytics/observations-rate`;
- `/admin/analytics/detector-health`;
- `/admin/analytics/forecast-quality`;
- `/admin/analytics/cameras/{camera_id}/detections`;
- `/admin/analytics/detections/{detection_run_id}`;
- `/admin/analytics/detections/{detection_run_id}/feedback`.

Protected requests include the bearer token of the current session. The session is stored in `localStorage`, survives page refreshes, and is validated through `/auth/me`.

## Development guidelines

- preserve existing API contracts and permission checks;
- do not add manual API URL configuration to the user interface;
- split large changes into small semantic commits;
- verify desktop and mobile layouts after interface changes;
- always run `npm run build` before pushing.
