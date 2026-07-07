# Unattended Baggage Redis Contract for AI Service

This document describes the Redis stream contract for Unattended Baggage detection telemetry consumed by the analytics service.

Use this contract for:

- real-time unattended item detection telemetry
- abandonment duration tracking
- owner separation context

Do not use this contract for:

- point-in-time baggage alerts (use `POST /api/media/alerts` with `type: "unattended_baggage"` instead)
- occupancy, footfall, perimeter, or LNPR data

Those belong in their respective contracts.

## 1. Redis Connection

Use the deployment-provided Redis URL.
Do not hardcode credentials in the AI service.

Current repo examples:

- local example:

```text
REDIS_URL=rediss://redis:6379/0
BAGGAGE_STREAM_KEY=analytics:unattended_baggage
```

- VM example:

```text
REDIS_URL=rediss://:change-me@redis:6379/0
BAGGAGE_STREAM_KEY=analytics:unattended_baggage
```

## 2. Redis Field Name

The baggage consumer requires a Redis stream entry with a `meta` field containing JSON.

Preferred write pattern:

```text
XADD analytics:unattended_baggage * meta '<json>'
```

The consumer only depends on `meta`.

## 3. Envelope Shape

Payload structure:

```json
{
  "kind": "unattended_baggage_data",
  "cam_id": "cam-42",
  "agent_id": "veyviz_mall_floor2",
  "zone_id": "veyviz_mall_floor2-concourse",
  "zone_name": "Concourse B",
  "ts": 1770000000000,
  "data": [
    {
      "item_class": "backpack",
      "confidence": 0.962,
      "bbox": [0.55, 0.60, 0.12, 0.18],
      "abandonment_start_ms": 1769999080000,
      "duration_sec": 920,
      "owner_track_id": 4921,
      "owner_crop_url": "https://storage.example.com/tenant/baggage/owner-crop-4921.jpg",
      "item_crop_url": "https://storage.example.com/tenant/baggage/item-crop-evt-001.jpg",
      "owner_last_seen_camera_id": "cam-12",
      "separation_replay_url": "https://storage.example.com/tenant/baggage/replay-evt-001.mp4"
    }
  ]
}
```

Field reference:

- `kind`
  - required value: `unattended_baggage_data`
  - if present and not equal to `unattended_baggage_data`, the event is ignored
- `cam_id`
  - camera identifier used to resolve the registered camera
- `agent_id`
  - primary connector or floor identity
- `zone_id`
  - optional zone identifier
- `zone_name`
  - optional zone display name
- `ts`
  - event timestamp in epoch milliseconds
- `data`
  - JSON array of detected unattended items (one per tracked item in the frame)

Detection object fields:

- `item_class`
  - detected object class: `backpack`, `suitcase`, `bag`, `parcel`, `box`, `unknown`
- `confidence`
  - detection confidence score, 0.0 to 1.0
- `bbox`
  - normalized bounding box `[x, y, width, height]` where values are 0.0–1.0 relative to frame dimensions
- `abandonment_start_ms`
  - epoch milliseconds when the item was first detected as stationary without an owner
- `duration_sec`
  - seconds the item has been unattended (computed by AI service)
- `owner_track_id`
  - optional integer track ID of the person who left the item (from YOLO tracker)
- `owner_crop_url`
  - optional URL to a cropped image of the owner (uploaded to GCS by the AI service)
- `item_crop_url`
  - optional URL to a cropped image of the unattended item
- `owner_last_seen_camera_id`
  - optional camera ID where the owner was last tracked (requires cross-camera ReID)
  - null if cross-camera tracking is not available
- `separation_replay_url`
  - optional URL to a short video clip (T-5s to T+5s around the moment the owner left the item)
  - null if clip generation is not enabled in the AI pipeline

## 4. Consumer Rules

The baggage consumer:

- parses `meta` JSON
- ignores events where `kind` is present but not `unattended_baggage_data`
- resolves the camera using `cam_id` (and optionally `agent_id`)
- skips unregistered cameras
- persists or updates tracked items in the `baggage_events` MongoDB collection
- manages event lifecycle: `active` → `cleared` (item removed) / `false_alarm` (operator action) / `escalated` (operator action)
- broadcasts `kind: baggage_update` via WebSocket for real-time UI updates

## 5. Event Lifecycle

```
active       → cleared       (AI reports item no longer present)
active       → false_alarm   (operator marks via UI)
active       → escalated     (operator clicks "Dispatch Security" in UI)
```

When the AI service stops sending updates for a tracked item (no `data` entry with matching bbox/track for 60+ seconds), the consumer may auto-transition the event to `cleared`.

## 6. Example Write

```bash
redis-cli -u "$REDIS_URL" XADD analytics:unattended_baggage '*' \
  meta '{"kind":"unattended_baggage_data","cam_id":"cam-42","agent_id":"veyviz_mall_floor2","zone_id":"veyviz_mall_floor2-concourse","zone_name":"Concourse B","ts":1770000000000,"data":[{"item_class":"backpack","confidence":0.962,"bbox":[0.55,0.60,0.12,0.18],"abandonment_start_ms":1769999080000,"duration_sec":920,"owner_track_id":4921}]}'
```

## 7. Minimum Useful Fields

If you want the smallest useful payload, include at least:

- `kind`
- `cam_id`
- `ts`
- `data` array with at least one object containing:
  - `item_class`
  - `confidence`
  - `bbox`
  - `abandonment_start_ms`
  - `duration_sec`

Add these when available:

- `agent_id`
- `zone_id`
- `owner_track_id`
- `owner_crop_url`
- `item_crop_url`
- `owner_last_seen_camera_id`
- `separation_replay_url`

## 8. What This Drives In Hub

This stream feeds the baggage analytics consumer and the Baggage Intelligence page (`/baggage`).

In plain terms:

- `analytics:unattended_baggage` answers "which items are currently unattended, for how long, and what forensic context is available?"
- it is NOT the alert path — for alerts, use `POST /api/media/alerts` with `type: "unattended_baggage"`

## 9. Relationship to Alerts

The AI service should produce BOTH:

1. **Continuous telemetry** to `analytics:unattended_baggage` — every tracked unattended item, updated each detection cycle
2. **Point-in-time alerts** via `POST /api/media/alerts` — only when `duration_sec` exceeds the configured alert threshold

The Baggage Intelligence page shows the telemetry stream with real-time duration tracking.
The Alerts page shows the threshold-triggered alerts.
