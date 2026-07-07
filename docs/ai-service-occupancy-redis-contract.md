# Occupancy Redis Contract for AI Service

This document describes the current occupancy and people-count Redis contract consumed by `services/topology/src/services/occupancy.service.ts`.

For the reusable external-team contract and generic integration safety rules, also use:

- [external-service-ingest-spec.md](./external-service-ingest-spec.md)

Use this contract for:

- camera-level people counts
- occupancy snapshots
- mall or zone occupancy rollups derived from per-camera counts

Do not use this contract for:

- perimeter analytics
- footfall analytics
- queue-zone, dwell-zone, or restricted-zone AI rule measurements

Those belong in `docs/ai-service-redis-contract.md`.

## 1. Redis Connection

Use the deployment-provided Redis URL and stream key.
Do not hardcode credentials in the AI service.
Do not treat the example values in this document as fixed production constants.

Example shape:

```text
REDIS_URL=rediss://<redis_username>:<redis_password>@<redis_tls_host>:<redis_tls_port>/0
REDIS_STREAM_KEY=img:stream
```

Notes:

- the occupancy consumer reads from `REDIS_URL`
- the default stream key is `img:stream`
- production-style deployments in this repo use `rediss://`
- some Veyviz deployments bind Redis to loopback and expose it to approved AI writers over a private tailnet port
- prefer the dedicated Redis ACL user `REDIS_OCCUPANCY_WRITER_USERNAME` for occupancy publishing instead of the shared default credential

## 2. Redis Field Name

The occupancy consumer requires a Redis stream entry with a `meta` field containing JSON.

Preferred write pattern:

```text
XADD img:stream MAXLEN ~ 20000 * meta '<json>'
```

The current occupancy consumer only depends on `meta`.
If you attach image bytes or other fields, they are ignored by this consumer.
Redis is the live handoff buffer for occupancy samples. The Hub persists
accepted samples and rollups to MongoDB for report/history reads, so producers
should keep Redis streams bounded with approximate `MAXLEN`.

## 3. Envelope Shape

Recommended payload:

```json
{
  "kind": "occupancy",
  "tenant_id": "demo",
  "agent_id": "veyviz_mall_floor1",
  "camera_id": "cam-01",
  "people_count": 4,
  "video_ts_ms": 1770000000000,
  "zone_id": "veyviz_mall_floor1-entrance",
  "zones_now": "Entrance",
  "overcrowd": false
}
```

Current field behavior:

- `kind`
  - recommended value: `occupancy`
  - if present and not equal to `occupancy`, the event is ignored
- `tenant_id` or `tenantId`
  - optional when the camera identity resolves unambiguously to one tenant
  - strongly recommended when the same external camera identity could exist in multiple tenants
- `agent_id`
  - primary connector or floor identity
- `cam_source`
  - accepted as a fallback alias for `agent_id`
- `camera_id`
  - canonical camera alias used by the occupancy consumer to resolve the registered camera
- `cam_index`
  - legacy occupancy alias accepted for backward compatibility
- `cam_id`
  - legacy analytics alias also accepted for cross-stream compatibility
- `people_count`
  - numeric occupancy value
- `video_ts_ms` or `ts`
  - preferred event timestamp
- `wall_ts`
  - accepted as a fallback timestamp
- `zone_id`
  - optional zone identifier
- `zones_now`
  - optional zone display name
- `overcrowd`
  - optional boolean flag

## 4. Current Consumer Rules

The occupancy consumer:

- parses `meta` JSON
- ignores events where `kind` is present but not `occupancy`
- resolves the camera using `agent_id` plus `camera_id`
- skips unregistered cameras
- skips ambiguous multi-tenant camera identities when no tenant id is supplied
- records `people_count` as the current sample for the resolved tenant and camera

Current zone behavior:

- `zoneId` is taken from `zone_id`, or falls back to `zones_now`
- `zoneName` is taken from `zones_now`

## 5. Example Write

```bash
redis-cli -u "$REDIS_URL" XADD img:stream MAXLEN '~' 20000 '*' \
  meta '{"kind":"occupancy","tenant_id":"demo","agent_id":"veyviz_mall_floor1","camera_id":"cam-01","people_count":4,"video_ts_ms":1770000000000,"zone_id":"veyviz_mall_floor1-entrance","zones_now":"Entrance","overcrowd":false}'
```

## 6. Minimum Useful Fields

If you want the smallest useful payload, include at least:

- `kind`
- `tenant_id` or `tenantId`
- `agent_id`
- `camera_id`
- `people_count`
- `video_ts_ms` or `ts`

Add these when available:

- `zone_id`
- `zones_now`
- `overcrowd`

## 7. What This Drives In Hub

This stream feeds the occupancy consumer and the dashboard occupancy snapshot flow.

In plain terms:

- `img:stream` answers “how many people are currently seen for this camera?”
- it is not the perimeter or footfall analytics event bus
- it is not the advanced AI rule measurement bus

Queue, dwell, and restricted-zone rules may contribute to dashboard occupancy, analytics, alerts, and reports after Hub correlates an advanced measurement with an active calibration and criteria revision. The AI service should still publish those measurements to the analytics rule streams described in `docs/ai-service-redis-contract.md`, not directly to `img:stream`.

## 8. Producer Cadence

Recommended occupancy publish behavior:

- publish immediately when the camera count changes
- otherwise publish a 1-second heartbeat per camera
- do not publish every video frame forever unless you intentionally need frame-level debug data
- keep one Redis TLS connection open and reuse it for the stream
- if you need sustained higher-frequency publishing from one producer, pipeline multiple `XADD` commands on that same connection instead of waiting for every acknowledgement before sending the next event

Backward-compatible aliases remain accepted during migration:

- `cam_index`
- `cam_id`

## 9. Do Not Use The Analytics Shape Here

Do not publish perimeter or footfall array payloads to `img:stream`.

Those belong in:

- `analytics:perimeter`
- `analytics:footfall`

See `docs/ai-service-redis-contract.md` for that contract.
