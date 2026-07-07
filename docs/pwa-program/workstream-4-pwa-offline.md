# Workstream 4: PWA And Offline Platform

## 1. Current App Baseline

This document is scoped to the current `apps/web` application as it exists on March 9, 2026.

Coordinator note for the current implementation pass:

- The production PWA baseline is now implemented in `apps/web`.
- Approved queued offline writes currently cover report-recipient updates in Settings and polygon ROI bulk replace in the drawing workflow.

Observed platform facts:

- The web app is Next.js 14 App Router with `next-auth` + Keycloak, route protection in `apps/web/middleware.ts`, and authenticated proxy routes under `apps/web/app/web-api`.
- The repo now has a production PWA baseline:
  - manifest exported from `apps/web/app/manifest.ts`
  - layout metadata advertising install assets from `apps/web/app/layout.tsx`
  - production service worker in `apps/web/public/sw.js`
  - offline fallback document in `apps/web/public/offline.html`
  - install, connectivity, update, and queue state in `apps/web/components/providers/pwa-provider.tsx`
- `apps/web/components/providers/app-providers.tsx` still keeps MSW dev mocking behind `NEXT_PUBLIC_MSW=on`, but that is now separate from the production PWA service worker flow.
- Almost all API reads and writes still use `cache: 'no-store'`, which is correct for auth safety and keeps offline behavior explicit instead of accidental.
- Live operations depend on websocket tickets and WHEP/MediaMTX token exchange:
  - `/web-api/ws-ticket`
  - `/web-api/live/stream-token`
  - `/web-api/live/whep/...`
  - `/api/live/credentials`
- Existing browser persistence is limited and important for migration:
  - `veyviz-analytics-persistence` in Zustand sessionStorage
  - `veyviz-notification-recipients` normalized into sessionStorage with legacy localStorage cleanup
  - `vv_tenant` cookie
  - `vv_force_login` cleanup in logout
- Current mutation-heavy surfaces are:
  - Inventory admin CRUD for sites, agents, cameras, zones
  - Polygon/ROI editing via `/web-api/polygons`
  - Feature taxonomy CRUD via `/web-api/features`
  - PTZ via `/web-api/bridge/ptz`
  - Settings writes for report recipients and alert types
  - IAM writes for roles, permissions, bindings, revocations
  - Recording deletion and report execution

Conclusion: this app is now an installable, read-optimized PWA baseline with selective offline authoring, but not full offline parity.

## 2. Manifest And Install Strategy

### 2.1 Manifest shape

The current implementation exports a real web manifest with these values:

- `name`: `Veyviz Hub`
- `short_name`: `Veyviz`
- `description`: `Enterprise monitoring and control workspace for Veyviz Hub.`
- `start_url`: `/`
- `scope`: `/`
- `display`: `standalone`
- `orientation`: `any`
- `background_color`: `#f6f8fb`
- `theme_color`: `#0f62fe`

Current generated icon set under `apps/web/public`:

- `pwa-192x192.png`
- `pwa-512x512.png`
- `pwa-maskable-512x512.png`
- Apple touch icon wired through layout metadata to `pwa-192x192.png`

### 2.2 Install entry points

Install CTA is surfaced through the shared `TopBar` and current provider state.

Implemented behavior:

- the browser-driven prompt appears only when the platform emits `beforeinstallprompt`
- install state is suppressed once the app is already installed
- install, offline, queue, sync, and update state share the same header surface via `PwaStatus`
- route-specific suppression is still a follow-up if product wants stricter CTA placement rules

Recommended UI placement:

- The install affordance lives in the shared `TopBar` next to theme/profile controls.
- Dismissal cooldown is not yet implemented; visibility is currently driven by the browser install event alone.

### 2.3 Launch behavior

Installed-app launch rules:

- If the session cookie is valid, the app opens into the normal shell.
- If the session is invalid or expired, middleware redirects to `/login`.
- If the device is offline on cold launch, the service worker serves `offline.html` instead of cached authenticated HTML.

Reason: caching authenticated HTML would risk leaking tenant/user-specific content on shared or kiosk devices.

## 3. Service Worker Caching Policy Map

The service worker should use cache version names derived from Next build ID plus app schema version, for example:

- `vv-static-<buildId>`
- `vv-runtime-<buildId>`
- `vv-media-meta-<buildId>`
- `vv-offline-shell-<buildId>`

### 3.1 Request policy map

| Request class                    | Examples in this app                                                                                                | Strategy                                                             | Persist?                  | Notes                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------- | --------------------------------------------------------------------------- |
| Static hashed assets             | `/_next/static/*`                                                                                                   | Cache first                                                          | Yes                       | Safe because content is build-versioned                                     |
| Local fonts and fixed images     | local Geist fonts, logos, `floorplans/default.svg`                                                                  | Stale while revalidate                                               | Yes                       | Needed for branded installed-shell rendering                                |
| Navigation requests              | `/`, `/alerts`, `/analytics`, `/recordings`, `/inventory`, `/settings`, `/iam`                                      | Network first with offline fallback document                         | Limited                   | Do not persist user HTML long-term; fallback page reads IndexedDB snapshots |
| Public auth routes               | `/login`, `/register`, `/api/tenant`, `/api/auth/*`                                                                 | Network only                                                         | No                        | Never cache sign-in or auth callback flows                                  |
| Generic authenticated data reads | `/web-api/*` GET through BFF                                                                                        | Network first, then IndexedDB-backed app cache                       | No HTTP cache; Yes in IDB | SW should not trust browser HTTP cache for authenticated JSON               |
| Dashboard data                   | `/web-api/dashboard/snapshot`, `/web-api/dashboard/history`, `/api/alerts/stats`                                    | Network first                                                        | Yes in IDB                | Primary offline summary experience                                          |
| Alerts history                   | `/web-api/alerts?...`                                                                                               | Network first                                                        | Yes in IDB                | Cache recent pages and active filter slices only                            |
| Analytics reads                  | `/web-api/analytics/*`, camera analytics panel reads                                                                | Network first                                                        | Yes in IDB                | Keep most recent site/floor/camera slices                                   |
| Topology reads                   | `/web-api/sites`, `/web-api/agents`, `/web-api/cameras`, `/web-api/zones`, `/web-api/polygons`, `/web-api/features` | Network first                                                        | Yes in IDB                | Needed for inventory read-only mode and polygon offline authoring           |
| Recording index reads            | `/web-api/recordings?...`                                                                                           | Network first                                                        | Yes in IDB                | Cache metadata only, never clip URLs                                        |
| Signed URL and expiring secrets  | `/web-api/recordings/:id/signed-url`, `/web-api/live/stream-token`, `/web-api/ws-ticket`, `/api/live/credentials`   | Network only                                                         | No                        | Never cache tickets, TURN creds, signed URLs, or stream tokens              |
| Media transport                  | `/web-api/live/whep/...`, websocket traffic, SD preview sockets                                                     | Network only                                                         | No                        | Live transport must fail fast offline                                       |
| All mutations                    | POST/PUT/PATCH/DELETE to `/web-api/*`                                                                               | Network only, with explicit queue bypass for approved offline writes | No                        | Queue only the approved report-recipient and polygon-replace flows in Section 6 |

### 3.2 Data TTL guidance

Use app-level freshness windows rather than HTTP cache reuse:

- Dashboard snapshot: 60 seconds fresh, 15 minutes usable offline
- Alerts history: 5 minutes fresh, 24 hours usable offline
- Analytics summaries/perimeters/history slices: 5 minutes fresh, 24 hours usable offline
- Topology master data: 10 minutes fresh, 7 days usable offline
- Polygon/feature definitions: 10 minutes fresh, 7 days usable offline
- Recording metadata: 10 minutes fresh, 72 hours usable offline
- Reports template data: 30 minutes fresh, 24 hours usable offline, but render as cached read-only

### 3.3 Explicit never-cache list

Never store in Cache Storage or IndexedDB:

- NextAuth responses and auth callback pages
- Access tokens, refresh tokens, ID tokens
- `vv_tenant` cookie values copied into app storage
- WHEP stream tokens
- websocket tickets
- TURN credentials
- signed recording URLs
- any response containing `Authorization` echo data or bearer-like query params

## 4. Offline Support Matrix By Journey

### 4.1 Journey support table

| Journey                          | Current route/files                                   | Offline support target                    | Notes                                                                                    |
| -------------------------------- | ----------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------- |
| Login                            | `/login`, `/api/tenant`, `next-auth`                  | Not supported                             | Show offline message only; no cached login HTML beyond static assets                     |
| Dashboard                        | `/`, `hub-dashboard.tsx`, dashboard hooks             | Supported, read-only                      | Load last synced snapshot/history/alerts counts from IDB                                 |
| Alerts investigation             | `/alerts`, alerts hook + websocket store              | Supported, partial                        | Search/filter cached alert history; live feed badge shows disconnected                   |
| Analytics                        | `/analytics`, camera analytics panel, analytics store | Supported, read-only                      | Show cached KPIs/trends/perimeters; no websocket updates                                 |
| Live operations                  | `/live`, `WebRTCPlayer`, `PTZPad`, `SDPreviewCanvas`  | Not supported                             | Show camera inventory and last-known status only; no media/PTZ                           |
| Recordings browse                | `/recordings`                                         | Supported, metadata only                  | Show cached segment list and metadata; clip playback unavailable offline                 |
| Inventory topology browse        | `/inventory`                                          | Supported, partial                        | Show cached sites/floors/zones/cameras/features/polygons                                 |
| Inventory ROI authoring          | `VideoCanvasOverlay`                                  | Supported with queue                      | Queue only full-camera polygon set writes                                                |
| Inventory admin CRUD             | sites/agents/cameras/zones register/delete            | Not supported                             | Too destructive and conflict-prone for v1                                                |
| Settings notification recipients | sessionStorage + `/web-api/reports/recipients`        | Supported with queue                      | Delivery-recipient updates queue offline and replay after reconnect |
| Alert type management            | `/web-api/alert-types`                                | Not supported                             | Security/admin workflow, online only                                                     |
| IAM                              | `/iam`, `/web-api/iam/*`                              | Not supported                             | Online only due privilege and audit requirements                                         |
| Reports execute                  | `/reports`, `/web-api/reports/run`                    | Not supported                             | Server-side side effects and optional email send                                         |
| Report template view             | `/reports/template`, `/web-api/reports/template-data` | Supported, read-only if previously loaded | Use cached last payload only, clearly marked stale                                       |

### 4.2 User-facing offline behavior

When offline:

- Keep the `AppShell`, sidebar, top bar, theme, and route chrome available
- Show a persistent offline ribbon with last sync timestamp
- Replace live badges with `Offline snapshot`
- Disable buttons for unsupported mutations instead of letting them fail repeatedly
- Route-specific banners:
  - `/live`: `Connection required for media streams and PTZ`
  - `/recordings`: `Clip metadata available; playback requires network`
  - `/settings` and `/iam`: `Administrative changes require network`
  - `/inventory`: `Topology is cached; polygon saves will queue`

## 5. IndexedDB Schema Proposal

Use a single database: `veyviz-pwa`, versioned independently from the service worker.

All records must be scoped by principal to prevent tenant/user bleed:

- `principalKey = <tenant>|<sub>`
- `routeScope = <siteId>|<floorId>|<zoneId>|<cameraId>` as needed

### 5.1 Stores

#### `meta`

Purpose:

- active schema version
- active build ID
- current principal key
- last successful sync timestamps per domain

Key/value:

- key: string
- value: `{ value: unknown, updatedAt: number }`

#### `route_snapshots`

Purpose:

- last renderable route payload for installed offline entry

Key:

- `<principalKey>|<route>`

Value:

- `route`
- `payload`
- `capturedAt`
- `sourceRequests`
- `expiresAt`

#### `dashboard_snapshot`

Key:

- `<principalKey>|dashboard`

Value:

- normalized snapshot returned by `/api/dashboard/snapshot`
- `capturedAt`
- `expiresAt`

#### `dashboard_history`

Key:

- `<principalKey>|dashboard-history`

Value:

- normalized history returned by `/api/dashboard/history`
- `capturedAt`
- `expiresAt`

#### `alerts_feed`

Key:

- alert ID

Indexes:

- `principalKey`
- `cameraId`
- `floorId`
- `zoneId`
- `severity`
- `ts`

Value:

- normalized alert row used by `/alerts`
- `source`: `history`
- `capturedAt`

Retention:

- keep latest 5,000 per principal or 24 hours, whichever is smaller

#### `analytics_views`

Key:

- `<principalKey>|<viewType>|<scopeKey>`

Examples:

- `tenantA|analytics-summary|all`
- `tenantA|camera-analytics|camera-12`
- `tenantA|perimeters|site-1`

Value:

- payload
- `capturedAt`
- `expiresAt`

#### `topology_sites`

Key:

- `<principalKey>|<siteId>`

Value:

- normalized site node
- `capturedAt`

#### `topology_agents`

Key:

- `<principalKey>|<agentId>`

Value:

- normalized agent/floor model
- `capturedAt`

#### `topology_cameras`

Key:

- `<principalKey>|<cameraId>`

Value:

- normalized inventory/live camera model
- `capturedAt`

#### `topology_zones`

Key:

- `<principalKey>|<zoneId>`

Value:

- normalized zone model
- `capturedAt`

#### `feature_catalog`

Key:

- `<principalKey>|<featureId>`

Value:

- feature row from `/web-api/features`
- `capturedAt`

#### `polygon_sets`

Key:

- `<principalKey>|<cameraId>`

Value:

- `cameraId`
- `rois`
- `serverHash`
- `capturedAt`
- `featureVersionHash`

This is the canonical offline authoring store.

#### `recordings_index`

Key:

- recording segment ID

Indexes:

- `principalKey`
- `cameraId`
- `siteId`
- `floorId`
- `zoneId`
- `start`

Value:

- recording metadata only
- no signed URL
- `capturedAt`

#### `report_template_cache`

Key:

- `<principalKey>|template|<windowKey>|<siteKey>`

Value:

- last template payload
- `capturedAt`
- `expiresAt`

#### `outbox`

Purpose:

- queued approved writes

Key:

- client operation ID (UUID)

Indexes:

- `principalKey`
- `entityType`
- `entityKey`
- `status`
- `createdAt`

Value:

- `opId`
- `principalKey`
- `entityType`
- `entityKey`
- `operationType`
- `baseServerHash`
- `payload`
- `createdAt`
- `lastTriedAt`
- `retryCount`
- `status`
- `error`

#### `conflicts`

Purpose:

- blocked replays requiring user action

Key:

- conflict ID

Value:

- `principalKey`
- `entityType`
- `entityKey`
- `baseServerHash`
- `latestServerHash`
- `queuedPayload`
- `serverPayload`
- `detectedAt`
- `resolutionState`

### 5.2 Migration note

Migrate existing `veyviz-analytics-persistence` content into `analytics_views` on first PWA-enabled launch, then keep Zustand persistence as a fast UI cache only.

## 6. Approved Write Queue And Replay Model

### 6.1 Approved offline write set for v1

The current approved offline write set in this repo is intentionally narrow:

- `PUT /web-api/polygons` from `VideoCanvasOverlay`
- report-recipient updates from Settings through `/web-api/reports/recipients`

Rationale:

- Polygon updates are already edited as a whole camera ROI set in memory and save as one bounded request.
- Report-recipient updates are low-frequency configuration writes with explicit replay audit markers and tenant scoping.
- Both flows are operationally useful offline without expanding into privilege-bearing admin surfaces.

Everything else stays online-only:

- PTZ
- feature taxonomy CRUD
- sites/agents/cameras/zones CRUD
- report execution
- alert type writes
- IAM writes
- recording deletion

### 6.2 Queue normalization

Do not queue low-level `POST`/`DELETE` polygon actions. Normalize offline edits into canonical commands:

- Polygon ROI replace
  - `entityType`: `polygonSet`
  - `entityKey`: `<cameraId>`
  - `operationType`: `replace`
  - `payload`: full ordered ROI array for that camera
- Report-recipient replace
  - `entityType`: `reportRecipients`
  - `entityKey`: `<tenant>`
  - `operationType`: `replace`
  - `payload`: normalized recipient list for the tenant-scoped settings flow

Supersedence rule:

- If the user edits the same polygon camera or report-recipient list repeatedly while offline, keep only the newest queued record for that entity key.

This keeps the outbox small and avoids replaying stale intermediate geometry edits.

### 6.3 Replay trigger

Replay should run when all are true:

- browser regains connectivity
- session is authenticated
- app is visible or a background sync fires
- feature catalog for the principal is present

Replay order:

1. Refresh `/web-api/features` if stale
2. Refresh the current server record for the queued entity:
   - `/web-api/polygons?cameraId=...` for ROI replay
   - `/web-api/reports/recipients` for report-recipient replay
3. Compare the server state to the queued `baseServerHash` where available
4. If no conflict, send the canonical write request
5. On success, replace local cache state and clear the outbox item

### 6.4 Retry rules

- network failure: exponential backoff starting at 30 seconds, cap at 15 minutes
- `401`: stop replay, force logout flow
- `403`: mark failed, do not retry automatically
- `409` or hash mismatch: move to `conflicts`
- `5xx`: retry with backoff up to 10 attempts

## 7. Conflict Handling Rules

Conflict scope is camera-level for ROI authoring.

### 7.1 Conflict detection

Each cached polygon set should include a deterministic `serverHash` computed from:

- ROI IDs
- type
- feature ID
- normalized points rounded to a fixed precision
- name

When an offline edit begins, store that hash as `baseServerHash`.

On replay:

- If current server hash equals `baseServerHash`, auto-apply
- If server hash differs only by point precision normalization or ROI ordering, auto-merge and apply
- Otherwise create a conflict record

### 7.2 Resolution policy

Default conflict policy is fail-safe, not last-write-wins.

Rules:

- Do not silently overwrite server polygons for a camera that changed elsewhere
- Surface conflict on `/inventory` when that camera is opened
- Present three operator actions:
  - `Review server version`
  - `Review my queued version`
  - `Overwrite with my version`

Auto-merge is allowed only when:

- the server and queued versions differ only in non-semantic formatting, or
- the queued version adds ROIs whose IDs do not collide and no server ROI was edited or removed

Feature reference rules:

- If a queued ROI references a feature ID that no longer exists on replay, mark conflict
- Do not remap feature IDs automatically

## 8. Update Lifecycle

### 8.1 Versioning

Use the Next build ID as the primary SW asset version boundary.

On each deployment:

- precache new static assets
- keep the new worker in `waiting`
- notify the app that an update is available

### 8.2 Activation policy

Do not force-reload immediately if the operator is in an active operational flow.

Defer activation when the current route is:

- `/live`
- `/recordings` with an open clip drawer
- `/inventory` with unsaved local ROI edits

Safe activation points:

- route change
- app backgrounded
- explicit `Refresh now`
- all tabs closed except one idle tab

### 8.3 User experience

Show an update banner:

- `New version ready`
- `Refresh now`
- `Later`

If the user chooses `Later`, keep replay/outbox state intact.

### 8.4 Cache cleanup on activate

On worker activation:

- delete old `vv-static-*` and `vv-runtime-*` caches not matching current build
- keep IndexedDB data if schema is compatible
- run targeted store migrations if schema changed
- never keep old signed URL, token, or credential records because those should never be stored at all

## 9. Logout And Cache Invalidation Rules

Logout and session-expiry handling must be aggressive because this app is tenant-aware and security-sensitive.

### 9.1 Trigger sources already in the codebase

Current logout paths already exist in:

- explicit sign-out from sidebar/top bar
- idle logout
- `401` handling in fetch helpers
- middleware redirect on expired token

The PWA layer must hook into the same flow.

### 9.2 On logout

When `performLogout()` runs, the app should also:

1. Broadcast `vv-auth-logout` to all tabs and the service worker
2. Close live sockets and WHEP sessions
3. Clear Cache Storage namespaces for the current principal
4. Delete all IndexedDB stores scoped to the current `principalKey`
5. Remove local keys:
   - `veyviz-analytics-persistence`
   - `veyviz-notification-recipients`
   - `vv_force_login`
6. Leave only device-level preferences if desired:
   - theme choice
   - dismissed install prompt timestamp

### 9.3 Tenant and user isolation

Because `vv_tenant` and NextAuth cookies can change across logins:

- cache keys must include both tenant and subject
- on principal change, purge any records for the prior principal before hydrating the new one
- never reuse cached route snapshots from one principal for another

### 9.4 Session expiry offline

If the app goes offline and the session later expires:

- allow cached read-only data to remain visible only until the next active auth check fails
- then lock the app into a signed-out offline shell
- do not allow queued mutation replay until a fresh session is established

## 10. Delivery Recommendation

### Phase 1

- manifest
- install prompt
- offline fallback shell
- service worker for static assets
- IndexedDB read caches for dashboard, alerts, analytics, topology, recordings metadata

### Phase 2

- inventory polygon offline queue
- settings report-recipient offline queue
- conflict UI for polygon replay
- update banner and deferred activation

### Phase 3

- report template cached rendering
- smarter background sync and stale-data telemetry

## 11. Non-Goals For This Workstream

These should not be promised as offline-capable in v1:

- Keycloak login
- live HD/SD playback
- PTZ control
- signed clip playback
- IAM administration
- topology destructive changes
- report execution or email sending
- alert type administration

This keeps the PWA useful for field resilience without weakening the app's existing auth, tenant isolation, or operational safety model.
