# LNPR Telemetry, Alerts, and Monitor Page

## Title

LNPR telemetry, alerts, and monitor page integration

## Summary

- Current behavior: the repo already contains LNPR shared types, a default `lnpr_detection` alert type, and a draft LNPR Redis contract doc, but no runtime LNPR consumer, no LNPR read APIs, no LNPR websocket scope/fanout, no LNPR permission, and no `/lnpr` page exist.
- Desired behavior: external LNPR AI publishers can send continuous telemetry over Redis and point-in-time alerts over the existing media-ingest path, while Hub persists detections, exposes scoped read APIs, and shows operators a live LNPR monitor experience.
- User/system outcome: tenants get a single LNPR workflow inside Hub, with realtime detections, history, alerts, notification reuse, and camera-scoped access control that matches the rest of the product.

## Product Truth Inputs

List the source docs, code areas, and tests used as grounding.

- `docs/feature-delivery-pack/new-feature-workflow.md`
- `docs/feature-delivery-pack/feature-intake-spec-agent-kt.md`
- `docs/feature-delivery-pack/spec-kit/feature-intake-and-spec-agent-prompt.md`
- `docs/feature-delivery-pack/grounding/01-product-system-map.md`
- `docs/feature-delivery-pack/grounding/02-service-ownership-matrix.md`
- `docs/feature-delivery-pack/grounding/03-data-auth-runtime-checklist.md`
- `docs/ai-service-lnpr-redis-contract.md`
- `docs/external-service-ingest-guide.md`
- `docs/ai-service-hub-integration-manual.md`
- `libs/shared/src/domain/alert-type.ts`
- `libs/shared/src/domain/permission-catalog.ts`
- `libs/shared/src/types.ts`
- `services/analytics/src/services/analytics.service.ts`
- `services/api-gateway/src/api/analytics/analytics.controller.ts`
- `services/api-gateway/src/api/analytics/analytics.service.ts`
- `services/api-gateway/src/ws/realtime-ws.service.ts`
- `services/api-gateway/src/ws/ws-ticket-store.ts`
- `services/api-gateway/src/api/media/media.controller.ts`
- `services/api-gateway/src/auth/internal-or-service-client-media-ingest.guard.ts`
- `services/alerts/src/dto/media.dto.ts`
- `services/alerts/src/services/alert-types.service.ts`
- `services/topology/src/models/camera.model.ts`
- `services/topology/src/services/iam.service.ts`
- `apps/web/lib/menu-config.ts`
- `apps/web/lib/access-control.ts`
- `apps/web/components/layout/sidebar.tsx`
- `apps/web/components/webrtc/WebRTCPlayer.tsx`
- `apps/web/components/SDPreviewCanvas.tsx`
- `apps/web/app/[locale]/analytics/page.tsx`
- `apps/web/i18n/messages/en.json`
- `apps/web/i18n/messages/ar.json`

## Product Reality Conflicts

- `lnpr_detection` is already present in `libs/shared/src/domain/alert-type.ts`; do not add a second default alert-type entry.
- `docs/ai-service-lnpr-redis-contract.md` already exists; update it as the single source of truth instead of creating a new file.
- The current analytics runtime consumes perimeter and footfall streams with `XREAD`, not `XREADGROUP`; the junior requirement misstates existing product behavior.
- The validated external producer contract uses `POST /ingest-api/api/media/alerts` and `POST /ingest-api/api/media/recordings` over mTLS; `/api/media/*` with `x-internal-token` is an internal compatibility path, not the preferred external interface.
- The current camera model does not expose any LNPR-enabled flag or gate-control capability flag, so those flags must be introduced before the `/lnpr` page can filter cameras or conditionally show the placeholder gate button.
- The current built-in role seeding is not a literal generic `admin` plus `viewer` catalog; implementation must update the actual IAM bootstrap surfaces used by this repo rather than assume missing seeds exist.

## Scope

### In scope

- Add LNPR analytics ingest on a dedicated Redis stream configured by `LNPR_STREAM_KEY`.
- Persist valid LNPR detections into a new tenant-scoped `lnpr_events` MongoDB collection.
- Add LNPR history and stats read APIs in the API gateway and analytics service.
- Add realtime LNPR websocket fanout and websocket ticket scope handling.
- Add the top-level `/lnpr` page, menu item, access matcher, and locale strings.
- Add camera model flags needed for LNPR camera filtering and gate-button visibility.
- Reuse existing alert and recording ingest plus alert notification behavior for `lnpr_detection`.
- Update canonical LNPR integration docs and env examples so runtime and docs match.

### Out of scope

- Implementing the LNPR AI model, OCR pipeline, or tracker itself.
- Implementing actual gate relay control or any physical device command beyond a UI toast placeholder.
- Refactoring all analytics streams to consumer groups as a platform-wide change.
- Backfilling historical LNPR data.
- Creating new public ingest routes outside the existing `ingest-api` or compatibility media routes.
- Changing migration-pack or migration-doc artifacts.

## Implementation Changes

### Behavior

- Add a dedicated LNPR stream configuration entry to analytics runtime using `LNPR_STREAM_KEY`, defaulting to `analytics:lnpr`.
- Consume LNPR stream entries with the existing analytics-service Redis loop style based on `XREAD`, not `XREADGROUP`. This is an intentional alignment choice with current runtime truth. If the platform later decides all analytics streams must move to consumer groups, that is a separate architecture change.
- Parse the LNPR producer envelope from Redis field `meta` JSON and accept the existing snake_case contract documented in `docs/ai-service-lnpr-redis-contract.md`.
- Validate `cam_id` and `agent_id` against the topology camera and agent registry before persisting anything. If the camera is not registered for the tenant or the agent is unknown, skip the event and log a warning.
- Persist one `lnpr_events` document per valid detection object in `data[]`. If an envelope contains multiple detections, persist multiple documents and emit one websocket update containing all valid detections.
- Skip malformed detection objects individually. If an envelope has zero valid detection objects after validation, drop the envelope.
- Treat LNPR watchlist status values as `whitelisted`, `blacklisted`, or `unknown`. Do not invent a fourth storage enum. In the browser, render `blacklisted` as the operator-facing label `Watchlist`.
- Preserve the existing shared default alert-type entry `lnpr_detection`. Do not add a duplicate seed; only keep runtime behavior, tests, and docs aligned with the already-seeded type.
- Keep `lnpr_detection` alerts in the existing unified Alerts page and notification pipeline. High and critical severity LNPR alerts continue to flow through the existing `alerts:realtime` path.
- Add a top-level `/lnpr` page. The page auto-selects the first camera where `lnprEnabled === true` and the user has scoped access. If none exist, render an empty authorized state instead of a broken player.
- Use `WebRTCPlayer` as the primary live-view component for `/lnpr`. Do not introduce a second live-transport decision tree in this feature. `SDPreviewCanvas` remains an existing fallback component in the codebase but is not the primary integration target for LNPR v1.
- Show the placeholder `Open Gate Command` button only when the selected camera has `gateControlEnabled === true`. Clicking the button shows a toast only and does not call a backend route in this feature.

### Interfaces and Contracts

- Redis producer contract remains snake_case and uses the existing LNPR contract file as the canonical producer document.

```json
{
  "kind": "lnpr_data",
  "cam_id": "cam-01",
  "agent_id": "veyviz_gate_01",
  "zone_id": "site-gate-a",
  "ts": 1770000000000,
  "data": [
    {
      "plate_text": "DL10CV8821",
      "confidence": 0.984,
      "direction": "inbound",
      "bbox": [0.35, 0.4, 0.15, 0.12],
      "watchlist_status": "blacklisted",
      "watchlist_label": "Denied vehicle",
      "vehicle_class": "sedan"
    }
  ]
}
```

- Internal persistence and public read DTOs use camelCase.

```ts
type LnprDetectionDto = {
  plateText: string;
  confidence: number;
  direction: 'inbound' | 'outbound' | 'unknown';
  bbox: [number, number, number, number];
  watchlistStatus: 'whitelisted' | 'blacklisted' | 'unknown';
  watchlistLabel?: string;
  vehicleClass?: string;
};

type LnprEventRecord = LnprDetectionDto & {
  id: string;
  cameraId: string;
  cameraName?: string;
  agentId: string;
  zoneId?: string;
  zoneName?: string;
  ts: string;
};

type LnprRealtimeUpdate = {
  kind: 'lnpr_update';
  cameraId: string;
  cameraName?: string;
  agentId: string;
  zoneId?: string;
  zoneName?: string;
  ts: string;
  detections: LnprDetectionDto[];
};
```

- Extend shared LNPR read types in `libs/shared/src/types.ts` so the browser-visible LNPR event/read model includes `agentId` and `bbox`. Keep the existing `LnprWatchlistStatus` enum values.
- Add `GET /api/analytics/lnpr-events` with query shape `page`, `limit`, optional `cameraId`, optional `from`, and optional `to`.
- `GET /api/analytics/lnpr-events` returns:

```json
{
  "data": [
    {
      "id": "lnpr_01",
      "cameraId": "gate-cam-01",
      "cameraName": "Gate Cam 01",
      "agentId": "gate-floor-agent",
      "zoneId": "gate-zone",
      "zoneName": "Gate",
      "ts": "2026-04-13T10:30:00.000Z",
      "plateText": "DL10CV8821",
      "confidence": 0.984,
      "direction": "inbound",
      "bbox": [0.35, 0.4, 0.15, 0.12],
      "watchlistStatus": "blacklisted",
      "watchlistLabel": "Denied vehicle",
      "vehicleClass": "sedan"
    }
  ],
  "meta": {
    "page": 1,
    "limit": 50,
    "total": 1
  }
}
```

- Add `GET /api/analytics/lnpr-stats` with query shape optional `cameraId`, optional `from`, and optional `to`.
- `GET /api/analytics/lnpr-stats` returns:

```json
{
  "totalDetections": 128,
  "uniquePlates": 73,
  "watchlistHits": 4,
  "whitelisted": 41,
  "unknown": 83,
  "inbound": 66,
  "outbound": 57,
  "unknownDirection": 5,
  "cameraCount": 3
}
```

- `watchlistHits` is the count of records where `watchlistStatus === 'blacklisted'`.
- Do not add a new public alert-ingest route. External write-side integrations use the existing mTLS routes:
- `POST /ingest-api/api/media/alerts`
- `POST /ingest-api/api/media/recordings`
- Internal compatibility routes stay unchanged:
- `POST /api/media/alerts`
- `POST /api/media/recordings`
- LNPR alert metadata must be nested under `metadata.lnpr` so alert detail consumers can read a stable structure.

```json
{
  "type": "lnpr_detection",
  "severity": "high",
  "snapshot": {
    "bucket": "tenant-alerts",
    "objectKey": "alerts/lnpr/alert-01.jpg",
    "publicUrl": "https://storage.example.com/alerts/lnpr/alert-01.jpg"
  },
  "metadata": {
    "lnpr": {
      "plateText": "DL10CV8821",
      "confidence": 0.984,
      "direction": "inbound",
      "watchlistStatus": "blacklisted",
      "watchlistLabel": "Denied vehicle",
      "vehicleClass": "sedan"
    }
  }
}
```

- Add two flat camera flags to the shared and topology camera models:
- `lnprEnabled?: boolean`
- `gateControlEnabled?: boolean`
- `/lnpr` camera selector must show only cameras where `lnprEnabled === true`.
- Page badge rendering rules:
- `blacklisted` -> red or rose badge with text `Watchlist`
- `whitelisted` -> blue badge with text `Whitelisted`
- `unknown` -> gray badge with text `Unknown`

### Auth and Permissions

- Add `analytics.lnpr.read` to `libs/shared/src/domain/permission-catalog.ts`.
- Add `analytics.lnpr.read` to the UI-scoped permission list used for access summaries so the browser can correctly gate nav and page access.
- Grant `analytics.lnpr.read` anywhere this product currently seeds or maps default analytics-view access for tenant administrator and viewer personas. Do not invent a second seed path if the repo already has a different bootstrap mechanism.
- API gateway LNPR routes must use `@RequirePermission('analytics.lnpr.read')`.
- API gateway LNPR service methods must use the same `sendScoped()` camera-filtering pattern already used by analytics read-side methods.
- If a request includes `cameraId` outside the user's allowed camera set, the route must not leak existence. History returns an empty page and stats return zero counts.
- Browser navigation must use a dedicated LNPR access matcher keyed to `analytics.lnpr.read`. Do not rely only on the generic analytics prefix matcher for the new top-level page.
- Add websocket ticket scope `lnpr`. Ticket issuance for this scope must require both `ws.tickets.execute` and a positive `analytics.lnpr.read` permission check in at least one scope.
- Realtime fanout for LNPR must target websocket clients authenticated for the `lnpr` scope only. Do not piggyback LNPR telemetry onto the dashboard scope.
- External machine auth remains split:
- Redis telemetry publish uses the private-network Redis ACL writer model.
- Alert and recording ingest use service-client mTLS permissions `alerts.ingest.write` and `recordings.ingest.write`.
- `/api/media/*` with `x-internal-token` remains available only for trusted internal callers.

### Data and Persistence

- Create MongoDB collection `lnpr_events`.
- Store one document per valid detection with fields:
- `tenantId`
- `cameraId`
- `cameraName`
- `agentId`
- `zoneId`
- `zoneName`
- `ts` as the canonical event timestamp
- `plateText`
- `confidence`
- `direction`
- `bbox`
- `watchlistStatus`
- `watchlistLabel`
- `vehicleClass`
- Add indexes:
- `{ tenantId: 1, cameraId: 1, ts: -1 }`
- `{ tenantId: 1, ts: -1 }`
- Do not add TTL or background deletion in this feature. Match current raw-event retention posture unless product explicitly chooses a retention policy later.
- Do not backfill old LNPR detections.
- Do not attempt to join `lnpr_events` rows to alerts or recordings in v1. Snapshot URLs are guaranteed on alerts, not on every LNPR event row.

### Runtime, Config, and Secrets

- Add `LNPR_STREAM_KEY` to `.env.vm`, `.env.vm.example`, `.env.example`, and `.env.local.vm` with default `analytics:lnpr`.
- Update external integration docs and onboarding runbooks so the dedicated Redis ACL writer is authorized for `analytics:lnpr` in addition to the existing analytics streams.
- No new public secret type is introduced. The feature reuses:
- existing Redis writer credentials for stream publishing
- existing service-client certificates for `ingest-api`
- existing alert snapshot and clip object storage handling
- Add `lnpr` to the top-level menu configuration list so it can be controlled through `VV_TENANT_MENU_CONFIG_JSON`.
- Add locale strings for the currently configured locales only: `en` and `ar`.
- The web app should fetch LNPR history and stats directly from `/api/analytics/*`, matching the current analytics page pattern. No new `/web-api/analytics` proxy route is required for this feature.

## Acceptance Criteria

- A valid LNPR Redis entry on `LNPR_STREAM_KEY` produces one stored `lnpr_events` document per valid detection object.
- An LNPR Redis entry with an unknown camera or unknown agent is skipped and does not create stored rows or browser fanout.
- `GET /api/analytics/lnpr-events` returns paginated, time-filtered LNPR history sorted newest first.
- `GET /api/analytics/lnpr-stats` returns scoped aggregate counts for the requested camera set and time range.
- Both LNPR read routes enforce `analytics.lnpr.read` and camera-scoped access through `sendScoped()`.
- The product's existing admin and viewer bootstrap path grants `analytics.lnpr.read` wherever other default analytics read permissions are granted.
- The `/lnpr` page is visible only when the menu config allows `lnpr` and the user has `analytics.lnpr.read`.
- The `/lnpr` page shows live video, renders LNPR bbox overlays from websocket updates, updates the current-reading strip in realtime, and paginates the right-side event log from the history API.
- Watchlist status badges render as `Watchlist`, `Whitelisted`, or `Unknown` with distinct colors matching the requirement.
- The placeholder `Open Gate Command` button appears only when the selected camera has `gateControlEnabled === true` and only triggers a toast.
- `lnpr_detection` alerts continue to appear in the unified Alerts page and use the existing notification pipeline and realtime alert channel.
- External AI producers can publish LNPR telemetry on Redis and send LNPR alerts through `ingest-api` mTLS without any new public route.
- The canonical LNPR contract docs and env examples match the implemented runtime after delivery.

## Test Plan

- unit
- stream envelope parsing and per-detection validation
- camera and agent registry validation
- watchlist-status mapping and badge-label mapping
- stats aggregation logic
- websocket scope filtering and ticket validation
- integration
- analytics service consumes LNPR stream entries and persists `lnpr_events`
- API gateway LNPR routes enforce permission and camera scoping
- realtime LNPR pubsub reaches only `lnpr` websocket clients
- alert ingest with `type: lnpr_detection` preserves `metadata.lnpr` and snapshot data
- e2e
- authorized user opens `/lnpr`, sees only LNPR-enabled cameras, receives live overlay updates, and loads paginated history
- unauthorized user cannot access `/lnpr` or LNPR APIs
- gate button appears only for `gateControlEnabled` cameras and shows a toast
- external black-box
- publish sample `analytics:lnpr` traffic over the supported Redis private path
- ingest a sample `lnpr_detection` alert and optional recording clip over `ingest-api` mTLS
- regression coverage
- alerts page still renders non-LNPR alert types
- generic analytics pages remain unaffected
- websocket alert and forensics scopes continue to behave unchanged

## Rollout and Rollback

- rollout order
- add shared types, permission catalog, camera flags, env examples, and docs first
- deploy analytics service and API gateway read-side plus websocket support next
- deploy web UI and menu/i18n changes after the backend contracts are live
- enable external producer publishing to `analytics:lnpr` and mTLS LNPR alert ingest only after backend and UI rollout are complete
- operational validation
- publish known-good LNPR telemetry and confirm `lnpr_events`, LNPR APIs, `/lnpr`, and unified Alerts all reflect it
- verify high and critical LNPR alerts appear through the existing alert realtime path
- verify scoped users only see their allowed cameras
- rollback assumptions
- if rollout fails, stop external LNPR producer publishing first, then roll back UI and backend code
- rollback does not require deleting `lnpr_events`; the collection can remain unused until redeploy

## Assumptions

- Current configured locales are `en` and `ar`; this feature only needs translations for those locales.
- `blacklisted` is the stored LNPR watchlist status for a watchlist hit, and the UI label shown to operators is `Watchlist`.
- `lnprEnabled` and `gateControlEnabled` default to `false` for existing cameras until a topology/admin flow sets them.
- `WebRTCPlayer` is the primary live-view component for `/lnpr`.
- No MongoDB TTL is introduced for `lnpr_events` in v1.
- The implementation updates the existing `docs/ai-service-lnpr-redis-contract.md` instead of creating a duplicate contract file.

## Recommended Execution Mode

Parallel mode.

- Backend, frontend, media/realtime, security, and QA work can proceed in parallel with limited file overlap once the shared contract decisions in this spec are accepted.
- The highest coupling points are now decided here: ingest path, permission key, websocket scope, camera flags, DTO shape, and no-consumer-group decision.
- A single-stream implementation would work, but it would leave too much idle time while one engineer moves sequentially across five product surfaces.

## Recommended Role Files

- `docs/feature-delivery-pack/spec-kit/developers/backend.md`
- `docs/feature-delivery-pack/spec-kit/developers/frontend.md`
- `docs/feature-delivery-pack/spec-kit/developers/media-realtime.md`
- `docs/feature-delivery-pack/spec-kit/developers/security.md`
- `docs/feature-delivery-pack/spec-kit/developers/qa.md`
