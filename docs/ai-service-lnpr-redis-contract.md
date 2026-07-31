# LNPR Redis Contract for AI Service

Compatibility status on April 15, 2026:

- this Redis contract is still relevant for backward compatibility during live rollout
- it is not the new canonical external write path for LPR recognitions
- the canonical target path is `POST https://hubingest.veyviz.com/ingest-api/api/lpr/recognitions`
- if an external service is already publishing this Redis contract for a live tenant, do not remove it until Veyviz explicitly approves the cutover
- during the current rollout window, an existing live integration may need to dual-write:
  - mTLS recognition POST to `/ingest-api/api/lpr/recognitions`
  - legacy Redis telemetry to `analytics:lnpr`

This document describes the Redis stream contract for License Number Plate Recognition (LNPR) telemetry consumed by the analytics service.

Use this contract for:

- real-time plate detection telemetry (continuous stream of all plates seen)
- plate watchlist status updates
- vehicle direction tracking

Do not use this contract for:

- point-in-time LNPR alerts (use `POST /ingest-api/api/media/alerts` with `type: "lnpr_detection"` instead)
- occupancy or footfall data

Those belong in their respective contracts. See `docs/ai-service-redis-contract.md` and `docs/ai-service-occupancy-redis-contract.md`.

If the integration is brand-new and is not replacing an already-live Redis LNPR producer, prefer the mTLS LPR recognition handoff instead:

- [docs/external-service-lpr-handoff.md](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/docs/external-service-lpr-handoff.md)

## 1. Redis Connection

Use the deployment-provided Redis URL.
Do not hardcode credentials in the AI service.

Current repo examples:

- local example:

```text
REDIS_URL=rediss://redis:6379/0
LNPR_STREAM_KEY=analytics:lnpr
```

- VM example:

```text
REDIS_URL=rediss://:change-me@redis:6379/0
LNPR_STREAM_KEY=analytics:lnpr
```

## 2. Redis Field Name

The LNPR consumer requires a Redis stream entry with a `meta` field containing JSON.

Preferred write pattern:

```text
XADD analytics:lnpr MAXLEN ~ 20000 * meta '<json>'
```

The consumer only depends on `meta`.
If you attach image bytes or other fields, they are ignored by this consumer.
The Hub analytics runtime currently consumes this stream with the same `XREAD` loop style used by the existing perimeter and footfall streams.
Redis is the live handoff buffer. Valid LNPR detections are persisted to
MongoDB, and report/history reads should come from MongoDB rather than old
Redis stream entries.

## 3. Envelope Shape

Payload structure:

```json
{
  "kind": "lnpr_data",
  "cam_id": "cam-01",
  "agent_id": "veyviz_mall_floor1",
  "zone_id": "veyviz_mall_floor1-gate",
  "zone_name": "Main Gate",
  "ts": 1770000000000,
  "data": [
    {
      "plate_text": "DL10CV8821",
      "confidence": 0.984,
      "direction": "inbound",
      "bbox": [0.35, 0.4, 0.15, 0.12],
      "watchlist_status": "whitelisted",
      "watchlist_label": "Employee",
      "vehicle_class": "sedan"
    }
  ]
}
```

Advanced LPR Gate correlation uses a canonical `lpr_gate_data` event after the AI service has consumed a published Drawing calibration and active criteria revision:

```json
{
  "kind": "lpr_gate_data",
  "tenantId": "tenant-1",
  "siteId": "site-1",
  "cameraId": "cam-1",
  "registryId": "cam-reg-1",
  "calibrationVersion": 12,
  "topologyCursor": "topo-abc",
  "ruleId": "rule_lpr_gate_1",
  "geometryId": "cal_line_lpr_gate_1",
  "intent": "lpr_gate",
  "criteriaHash": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "eventId": "evt-lpr-1",
  "occurredAt": "2026-05-26T10:00:00.000Z",
  "sourceStreamName": "analytics:lnpr",
  "sourceMessageId": "1-0",
  "plateText": "DL10CV8821",
  "confidence": 0.96,
  "direction": "inbound",
  "objectClass": "vehicle"
}
```

`lpr_gate_data` is the gate-proof measurement contract. Hub still derives visits, gate eligibility, automation decisions, alerts, reports, and audit state only after validating the event against the current tenant, camera, calibration version, topology cursor, rule, geometry, active criteria hash, IAM scope, and camera capabilities. The AI service must not send `gateDecision`, `policyStatus`, `entryAt`, `exitAt`, signed URLs, raw frames, credentials, or authority notification decisions.

Field reference:

- `kind`
  - required value: `lnpr_data`
  - for legacy telemetry, required value is `lnpr_data`
  - for advanced Drawing/LPR Gate correlation, use `lpr_gate_data`
  - if present and not equal to a supported LNPR kind, the event is ignored
- `cam_id`
  - camera identifier used to resolve the registered camera in topology
- `agent_id`
  - primary connector or floor identity
- `zone_id`
  - optional zone identifier
- `zone_name`
  - optional zone display name
- `ts`
  - event timestamp in epoch milliseconds
- `data`
  - JSON array of detection objects (one per plate detected in the frame)

Detection object fields:

- `plate_text`
  - the recognized license plate string (OCR output)
- `confidence`
  - OCR confidence score, 0.0 to 1.0
- `direction`
  - vehicle travel direction: `inbound`, `outbound`, or `unknown`
- `bbox`
  - normalized bounding box `[x, y, width, height]` where values are 0.0-1.0 relative to frame dimensions
- `watchlist_status`
  - one of: `whitelisted`, `blacklisted`, `unknown`
  - `whitelisted` = plate is on an approved list (employee, VIP, etc.)
  - `blacklisted` = plate is flagged for alert or deny
  - `unknown` = plate not found in any watchlist
- `watchlist_label`
  - optional human-readable label when plate is on a watchlist (for example, `Employee`, `VIP`, or `Stolen Vehicle`)
- `vehicle_class`
  - optional vehicle type classification: `sedan`, `suv`, `truck`, `motorcycle`, `bus`, `van`, `unknown`

## 4. Consumer Rules

The LNPR consumer:

- parses `meta` JSON
- ignores events where `kind` is present but not `lnpr_data`
- resolves the camera using `cam_id` and validates `agent_id` against the registered topology camera
- skips unregistered cameras or unknown agents
- persists each valid detection to the `lnpr_events` MongoDB collection
- broadcasts `kind: lnpr_update` via WebSocket for real-time UI updates

## 5. Example Write

```bash
redis-cli -u "$REDIS_URL" XADD analytics:lnpr MAXLEN '~' 20000 '*' \
  meta '{"kind":"lnpr_data","cam_id":"cam-01","agent_id":"veyviz_mall_floor1","zone_id":"veyviz_mall_floor1-gate","zone_name":"Main Gate","ts":1770000000000,"data":[{"plate_text":"DL10CV8821","confidence":0.984,"direction":"inbound","bbox":[0.35,0.4,0.15,0.12],"watchlist_status":"whitelisted","watchlist_label":"Employee","vehicle_class":"sedan"}]}'
```

## 6. Minimum Useful Fields

If you want the smallest useful payload, include at least:

- `kind`
- `cam_id`
- `agent_id`
- `ts`
- `data` array with at least one object containing:
  - `plate_text`
  - `confidence`

Add these when available:

- `zone_id`
- `zone_name`
- `direction`
- `bbox`
- `watchlist_status`
- `watchlist_label`
- `vehicle_class`

## 7. What This Drives In Hub

This stream feeds the LNPR analytics consumer and the LNPR monitor page (`/lnpr`).

In plain terms:

- `analytics:lnpr` answers "which plates were seen, when, where, and are they on a watchlist?"
- it is not the alert path; for alerts (watchlist hits or policy triggers), use `POST /ingest-api/api/media/alerts` with `type: "lnpr_detection"`
- `lpr_gate_data` additionally marks an LNPR event as calibrated gate proof for downstream visit, report, alert, and audit logic

## 8. Relationship to Alerts

The AI service should produce both:

1. Continuous telemetry to `analytics:lnpr` for every plate detected, regardless of watchlist status.
2. Point-in-time alerts via `POST /ingest-api/api/media/alerts` only for watchlist hits or policy violations.

The LNPR monitor page shows the telemetry stream.
The Alerts page shows the point-in-time alerts.
Both share the same underlying detection data but serve different operator workflows.

Internal compatibility note:

- trusted internal callers may still use `POST /api/media/alerts`
- external AI publishers should use the mTLS `ingest-api` route
