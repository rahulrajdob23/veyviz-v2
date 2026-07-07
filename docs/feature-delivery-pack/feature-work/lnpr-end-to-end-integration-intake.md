# LNPR End-to-End Integration Feature Intake

## 1. Change Summary

- Add LNPR telemetry ingest on a dedicated Redis stream keyed by `LNPR_STREAM_KEY` and defaulting to `analytics:lnpr`.
- Persist each valid LNPR detection as a tenant-scoped record in a new MongoDB collection named `lnpr_events`.
- Expose LNPR read APIs for paginated event history and aggregate stats, with camera and time-range filtering and camera-scoped IAM enforcement.
- Broadcast live LNPR detections to browsers over websocket as `kind: lnpr_update` so the browser can render overlays and current detection details.
- Add a top-level `/lnpr` monitor page with live video, bbox overlays, a current-reading strip, and a right-side event log.
- Reuse the existing alert and recording ingest paths for LNPR alerts and clips, but use the supported external `ingest-api` mTLS contract rather than treating `/api/media/*` as the primary producer path.
- Add `analytics.lnpr.read`, LNPR menu gating, websocket ticket scope handling, and locale strings for the currently configured locales.
- Reconcile existing LNPR docs and shared types with current runtime truth instead of assuming the existing docs prove the feature already exists.

## 2. Why This Exists

- Operators need a single place to monitor vehicle plate detections, watchlist hits, and recent LNPR activity without leaving the Hub product.
- The business need is to support gate-entry and vehicle-monitoring workflows inside the same tenant-scoped, audited platform used for the rest of Veyviz operations.
- The security need is to keep LNPR data tenant-isolated, camera-scoped, and permission-gated while preserving the existing alert notification pipeline.
- The technical need is to add LNPR in a way that matches current Hub runtime patterns for analytics ingest, realtime fanout, menu gating, and external machine trust boundaries.

## 3. Primary Audience

- browser users
- admins
- external machines
- internal operators

## 4. Product Surfaces Affected

Check all that apply:

- web UI
- public API
- internal API
- external machine ingest
- websocket/realtime
- MediaMTX/RTSP/WebRTC
- Redis streams/pubsub
- MongoDB
- object storage
- IAM/permissions

## 5. Exact Runtime Impact

List:

- services affected
- `services/analytics`
- `services/api-gateway`
- `services/topology`
- `services/alerts`
- `apps/web`
- `libs/shared`
- docs affected
- `docs/ai-service-lnpr-redis-contract.md` already exists and must be updated rather than created
- `docs/ai-service-hub-integration-manual.md`
- `docs/external-service-ingest-guide.md`
- env vars/secrets affected
- new env var: `LNPR_STREAM_KEY`
- existing Redis writer credentials must be authorized to publish to the LNPR stream
- existing service-client mTLS cert flow remains the write-side auth model for alert and recording ingest
- routes/channels/topics affected
- `GET /api/analytics/lnpr-events`
- `GET /api/analytics/lnpr-stats`
- websocket message kind `lnpr_update`
- websocket ticket scope `lnpr`
- existing alert realtime channel `alerts:realtime` continues to carry `lnpr_detection` alerts
- existing ingest routes `POST /ingest-api/api/media/alerts` and `POST /ingest-api/api/media/recordings`
- stores/collections/streams affected
- Redis stream `analytics:lnpr`
- MongoDB collection `lnpr_events`
- existing alerts and recordings collections for point-in-time LNPR alerts and optional clips

## 6. New or Changed Contracts

List any:

- Redis stream contract for `analytics:lnpr` using a `meta` JSON envelope with `cam_id`, `agent_id`, `zone_id`, `ts`, and `data[]`
- websocket message contract `kind: lnpr_update` for browser-side live overlay updates
- HTTP route `GET /api/analytics/lnpr-events` with page, limit, cameraId, from, and to filters
- HTTP route `GET /api/analytics/lnpr-stats` with cameraId, from, and to filters
- shared read DTO updates so LNPR event responses and websocket payloads expose camelCase fields while the Redis producer contract remains snake_case
- topology camera contract update to add explicit LNPR capability flags needed by the page selector and placeholder gate-control button

## 7. Auth and Permission Model

State exactly:

- browser users may access `/lnpr`, the LNPR read APIs, and LNPR websocket updates only when they hold `analytics.lnpr.read`
- API gateway read routes must resolve `allowedCameraIds` through `sendScoped()` using `analytics.lnpr.read`
- if a user requests a camera outside their allowed scope, history returns an empty page and stats return zeroed aggregates
- websocket ticket issuance for LNPR requires `ws.tickets.execute` plus a positive `analytics.lnpr.read` permission check
- external AI producers publish LNPR telemetry to Redis using the existing private-network Redis writer trust model
- external AI producers send LNPR alerts and optional clips through the supported `ingest-api` mTLS service-client flow, not through shared internal tokens
- trusted internal callers may still use `/api/media/alerts` and `/api/media/recordings` with `x-internal-token`, but those routes remain compatibility-only and are not the primary external contract
- unregistered cameras or agents must be skipped by the analytics consumer and must not produce persisted LNPR events or browser fanout

## 8. Data and Retention

State:

- source of truth
- raw LNPR detection history lives in `lnpr_events`
- point-in-time LNPR alerts live in the existing alerts collection
- optional alert clips live in the existing recordings collection
- new collections or streams
- new MongoDB collection: `lnpr_events`
- new Redis stream: `LNPR_STREAM_KEY` / `analytics:lnpr`
- new indexes
- `{ tenantId: 1, cameraId: 1, ts: -1 }`
- `{ tenantId: 1, ts: -1 }`
- TTL or trimming
- no MongoDB TTL is introduced in this feature
- Redis trimming remains an operator or producer concern and should use stream maxlen where needed
- rollup or raw event behavior
- persist one document per valid detection object, not one document per incoming frame envelope
- do not attempt v1 backfill or alert-to-event snapshot joining

## 9. Runtime and Rollout Impact

State:

- new env vars
- `LNPR_STREAM_KEY`
- new secrets
- none beyond existing Redis writer credentials and service-client cert material
- resource impact
- new write load to MongoDB from one record per valid LNPR detection
- new websocket fanout load for live monitor sessions
- deployment impact
- analytics service, API gateway, topology role seeding, and web UI must deploy together for a complete user-visible rollout
- external AI onboarding docs and Redis ACLs must be updated before production producer cutover
- rollback concerns
- rolling back code does not delete `lnpr_events`; stale data remains but is harmless if the page and endpoints are removed again

## 10. Validation Evidence Needed

List the minimum test evidence required:

- unit
- Redis envelope validation, watchlist-status normalization, and camera-scope filtering behavior
- integration
- analytics service consumes LNPR stream entries, skips unregistered cameras, stores valid detections, and returns paginated data
- API gateway enforces `analytics.lnpr.read` and passes `allowedCameraIds` correctly
- websocket LNPR scope and fanout behavior
- e2e
- `/lnpr` page loads, switches cameras, renders live overlay state, paginates history, and hides unauthorized or unsupported controls
- external black-box
- publish a sample LNPR stream entry from an external producer path and ingest an `lnpr_detection` alert over mTLS
- load or soak
- burst test on LNPR stream publish plus browser fanout to confirm the page remains responsive under realistic camera event rates

## 11. Known Risks or Open Questions

- The requirement says LNPR should use a consumer-group pattern "same as perimeter and footfall", but current runtime truth is that perimeter and footfall use `XREAD`, not `XREADGROUP`.
- `lnpr_detection` is already present in `libs/shared/src/domain/alert-type.ts`; the implementation should preserve it rather than add a duplicate.
- `docs/ai-service-lnpr-redis-contract.md` already exists and currently describes behavior that runtime code has not implemented yet; the doc must be reconciled with the finished runtime.
- The current product has no LNPR camera flag and no gate-control capability flag in shared or topology camera models; this feature needs those flags to make the `/lnpr` page behavior deterministic.
- The current built-in IAM role seeding is forensics-focused rather than a literal generic `admin` and `viewer` seed pair; the implementation must update the actual role/bootstrap surfaces used by this product, not assume a missing seed mechanism.
- The junior requirement says external alert ingest should use `x-internal-token`, but the validated external producer contract in current product docs prefers `ingest-api` over mTLS.
