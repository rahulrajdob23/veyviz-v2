# Veyviz Hub Dashboard – Live Data Integration

## Context

The hub dashboard still relies on mock data. We are now wiring it to live telemetry published to Redis stream `img:stream` (DB 0). Each stream entry contains image bytes plus a `meta` JSON payload with `people_count`, `cam_index`, `agent_id`, `zones_now`, `cam_source`, `kind: "occupancy"`, timestamps (`video_ts_ms`, `wall_ts`), `overcrowd`, etc. Only events from registered cameras (Mongo `cameras` collection) should impact the dashboard, and mall/floor thresholds come from configuration.

## Objectives

- Centralize mall/floor config (capacity, thresholds, TTLs, stream names) with env overrides for both API and web app.
- Treat `agent_id` (floor) + `cam_index` as the authoritative identifiers for stream validation.
- Extend the existing registry so each camera exposes metadata (`permitted`, labels, zone link) required for crowd counting.
- Serve a `/api/cameras/registry` response tailored for the dashboard and swap hooks to that endpoint.
- Deliver a real-time mall/floor/zone occupancy snapshot derived from Redis plus heartbeat health data.
- Ensure filters, floor plans, and zones render only registered entities, with CTAs to register missing sites/zones.
- Enable zone layout editing from Inventory (x/y/width/height percentages, no overlaps).

## Requirements

1. **Config module**
   - Shared schema for mall/floor capacities, thresholds, TTL, Redis connection/stream name.
   - Defaults in source; overrides via env (`DASHBOARD_*` or `NEXT_PUBLIC_*`).
2. **Shared types**
   - Camera types expose `permitted`, optional labels.
   - New dashboard domain schemas (`MallOccupancySnapshot`, `ZoneBounds`, etc.).
3. **Registry persistence**
   - `CameraEntity` + DTOs include `permitted`, `floorLabel`, `zoneLabel`.
   - Add `zones` collection (id, floorId, name, bounds) with validation against overlaps.
4. **API surface**
   - `/api/cameras/registry` returns normalized registry entries.
   - `/api/dashboard/snapshot` returns aggregated mall/floor snapshot.
   - Provide zone CRUD endpoints for inventory editors.
5. **Realtime occupancy pipeline**
   - Create a service (initially inside API Gateway) that consumes `img:stream`, validates each `kind: "occupancy"` event (matching `agent_id` + `cam_index` to registry), and caches latest `people_count` + short history per camera and zone.
   - Aggregate mall totals, floor totals, zone totals. People count remains zero until real events arrive.
   - Persist the latest snapshot in Redis JSON for fast reads; expose WS/SSE later.
   - Hydrate the one-hour rolling history (mall/floor/zone/camera) from Mongo on boot so charts are populated immediately after a restart.
   - Push each rebuilt snapshot over both SSE (`/api/dashboard/events`) and the shared websocket channel so the UI never requires a manual reload.
6. **Camera health**
   - Health status derived only from agent heartbeats/live-state (`AGENT_ONLINE_THRESHOLD_MS`); Redis data never flips health.
   - Dashboard KPIs and per-floor `camerasLivePct` use this heartbeat map.
7. **Sites & filters**
   - “All sites” dropdown lists only registered site IDs/names pulled from Mongo.
   - Selecting a site filters dashboard data (agents, cameras, zones).
   - If an event references an unknown site/zone, show a non-blocking CTA linking to Inventory to register it.
8. **Zones & floor plan**
   - Floor overview shows only registered zones (from the `zones` collection). When no zone exists, show a “Register zone” action.
   - Interactive map uses stored bounds; enforce non-overlapping rectangles and clamp to [0,1].
   - Provide editing UI in Inventory with numeric inputs for bounds (x, y, width, height) plus validation feedback.
9. **Optional stream fields**
   - Event payloads will now include `agent_id` and `kind`. No schema version bumps or deltas are planned; if future producers send delta counts, add a `delta_count` field then.

## Work Items

1. Dashboard config module + env plumbing. (done)
2. Shared camera/dashboard schemas. (done)
3. Camera registry persistence & DTOs. (done)
4. /api/cameras/registry. (done)
5. Web hooks consume registry + config. (done)
6. Shared occupancy/zones schemas. (done)
7. Occupancy service (Redis consumer, cache, SSE/WS, Mongo history preload). (in progress)
8. Wire heartbeat health + snapshot hook for live totals. (done)
9. Zones collection + CRUD + overlap validation. (done)
10. Inventory UI for zone editing + bounds entry. (done)
11. Top-bar filters/site-aware dashboards with "register site/zone" CTAs. (done)

## Testing

- Config parser unit tests.
- Registry serialization tests (permitted flag, labels).
- Occupancy aggregation tests (camera sums, stale eviction) once consumer is live.
- Snapshot REST/WS integration tests.
- Zone validation tests (overlaps, bounds).
- Lint/tests for web app.

## Risks & Mitigations

- **Contract drift**: share schemas via `@veyviz/shared`.
- **Redis consumer downtime**: store last snapshot in Redis JSON, mark stale in API responses.
- **Unregistered sites/zones**: log, expose CTAs, and provide quick registration UI.
- **Zone overlap UX**: enforce bounds server-side and preview shapes in UI.

## Notes

- “Optional deltas” simply refers to an extra field (e.g., `delta_count: +3`) a producer could emit to describe change since the previous event. We are _not_ implementing this now.
- Zones are deterministic; there is no `zone_confidence` field.
- Camera health already comes from MQTT → API Gateway heartbeats; the Redis pipeline will not attempt to infer health.
