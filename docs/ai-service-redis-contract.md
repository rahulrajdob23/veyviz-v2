# Analytics Redis Contract for AI Service

This document describes the current analytics Redis contract consumed by `services/analytics/src/services/analytics.service.ts`.

For the reusable external-team contract and generic integration safety rules, also use:

- [external-service-ingest-spec.md](./external-service-ingest-spec.md)

This contract is for:

- perimeter analytics
- footfall analytics

It does not cover occupancy or people-count writes to `img:stream`.
For that, use `docs/ai-service-occupancy-redis-contract.md`.

## 1. Redis Connection

Do not hardcode Redis credentials in the AI service.
Use the deployment-provided Redis URL.
Do not treat the example values in this document as fixed production constants.

Example shape:

`REDIS_URL=rediss://<redis_username>:<redis_password>@<redis_tls_host>:<redis_tls_port>/0`

Notes:

- analytics streams are read from `REDIS_URL`
- the separate AI camera registry uses `AI_REDIS_URL`
- production-style deployments in this repo use `rediss://`, not `redis://`

## 2. Stream Keys

Current defaults:

```text
PERIMETER_STREAM_KEY=analytics:perimeter
FOOTFALL_STREAM_KEY=analytics:footfall
```

Optional:

```text
ANALYTICS_STREAM_KEY=<single combined stream>
```

If you use a combined stream, the `kind` field inside the payload must still identify the record type.

Advanced AI rule measurements may be published on dedicated analytics streams or on the combined stream:

```text
QUEUE_STREAM_KEY=analytics:queue
DWELL_STREAM_KEY=analytics:dwell
RESTRICTED_STREAM_KEY=analytics:restricted
```

When advanced measurements are enabled, Hub validates each event against the active calibration and active criteria revision before it creates Operations Ledger observations, alerts, reports, or downstream status.

## 3. Redis Field Name

Preferred Redis write pattern:

```text
XADD <stream> MAXLEN ~ 20000 * meta '<json>'
```

The current consumer also accepts JSON under these field names:

- `meta`
- `payload`
- `data`
- `json`

Use `meta` for new producers.

Redis is the live handoff buffer for analytics events. The Hub persists accepted
events into MongoDB for report/history reads, so producers should keep Redis
streams bounded with approximate `MAXLEN` instead of relying on Redis as
long-term history.

## 4. Envelope Shape

Required top-level JSON fields:

```json
{
  "kind": "perimeter_data",
  "tenant_id": "demo",
  "camera_id": "cam-01",
  "agent_id": "veyviz_mall_floor1",
  "zone_id": "veyviz_mall_floor1-entrance",
  "zone_name": "Entrance",
  "ts": 1770000000000,
  "data": []
}
```

Rules:

- `kind` must be `perimeter_data` or `footfall_data`
- `camera_id` is the canonical camera field and must match a known camera id
- legacy `cam_id` and `cam_index` are still accepted during migration
- `agent_id` should match a known agent id
- `tenant_id` is strongly recommended and becomes effectively mandatory when the same external camera key could exist in multiple tenants
- `zone_id` and `zone_name` are optional but strongly recommended
- `ts` should be epoch milliseconds
- `data` must be an array, not an object

## 5. Perimeter Payload

Perimeter data carries occupancy-style values for one or more named regions.

Supported item fields:

- `perimeter_id`
- `name`
- `occupancy` or `value`
- `is_mall_entry`
- `is_floor_entry`
- `is_stall`
- `is_passage`
- Optional calibration correlation fields:
  - `registryId`
  - `calibrationVersion`
  - `topologyCursor`
  - `polygonId`
  - `polygonCalibrationId`
  - `matchedPolygonCalibrationIds`
  - `primaryPolygonCalibrationId`
  - `ignoreRegionIds`
  - `sourceEventId`
  - `eventId`

The calibration fields are optional during the rollout for basic analytics history.
Existing producers may continue sending the older perimeter fields without any
calibration IDs. Do not send partial calibration correlation. If a producer sends
`polygonId`, it must also send `registryId`, `calibrationVersion`, and
`topologyCursor` from the published Hub camera calibration object in topology
sync. Operations Ledger rejects incomplete, stale, or unmatched correlated
events into the dead-letter collection instead of evaluating them as healthy
rule events.
Dead-letter storage redacts sensitive URL, token, credential, secret, password,
API-key, cookie, signed-reference, and frame-byte fields; vendors should still
avoid sending those fields in analytics payloads.
Use camelCase for new calibration fields in documentation and vendor examples.
The current parser accepts snake_case aliases for most correlation IDs during
rollout, but `calibrationVersion` should remain camelCase.

For V1 AI Rules & Scene Calibration, Count Zone rules are published in
`cameraCalibrations[].perimeterPolygons[]` with a strict `rule` object:

- `ruleId`
- `intent: "count_zone"`
- `objectClass`
- `countBehavior: "count_latest"`

Perimeter producers should use the published polygon `id` as `polygonId` and
should not invent rule or polygon identifiers.

Correlated canary example:

- `docs/examples/camera-calibration/perimeter-with-calibration-correlation.json`

Example:

```json
{
  "kind": "perimeter_data",
  "tenant_id": "demo",
  "camera_id": "cam-01",
  "agent_id": "veyviz_mall_floor1",
  "zone_id": "veyviz_mall_floor1-entrance",
  "zone_name": "Entrance",
  "ts": 1770000000000,
  "data": [
    {
      "perimeter_id": 1,
      "name": "stall_1",
      "occupancy": 5,
      "is_stall": true
    },
    {
      "perimeter_id": 2,
      "name": "stall_2",
      "occupancy": 3,
      "is_stall": true
    }
  ]
}
```

Equivalent Redis example:

```bash
redis-cli -u "$REDIS_URL" XADD analytics:perimeter '*' \
  meta '{"kind":"perimeter_data","tenant_id":"demo","camera_id":"cam-01","agent_id":"veyviz_mall_floor1","zone_id":"veyviz_mall_floor1-entrance","zone_name":"Entrance","ts":1770000000000,"data":[{"perimeter_id":1,"name":"stall_1","occupancy":5,"is_stall":true},{"perimeter_id":2,"name":"stall_2","occupancy":3,"is_stall":true}]}'
```

## 6. Footfall Payload

Footfall data carries in/out deltas for one or more named lines or checkpoints.

Supported item fields:

- `line_entrance_id`
- `name`
- `in`
- `out`
- `is_mall_entry`
- `is_floor_entry`
- `is_stall_entry`
- `is_passage`
- Optional calibration correlation fields:
  - `registryId`
  - `calibrationVersion`
  - `topologyCursor`
  - `lineId`
  - `lineCalibrationId`
  - `ignoreRegionIds`
  - `sourceEventId`
  - `eventId`

The calibration fields are optional during the rollout for basic analytics history.
Existing producers may continue sending the older footfall fields without any
calibration IDs. Do not send partial calibration correlation. If a producer sends
`lineId`, it must also send `registryId`, `calibrationVersion`, and
`topologyCursor` from the published Hub camera calibration object in topology
sync. Operations Ledger rejects incomplete, stale, or unmatched correlated
events into the dead-letter collection instead of evaluating them as healthy
rule events.
Dead-letter storage redacts sensitive URL, token, credential, secret, password,
API-key, cookie, signed-reference, and frame-byte fields; vendors should still
avoid sending those fields in analytics payloads.
Use camelCase for new calibration fields in documentation and vendor examples.
The current parser accepts snake_case aliases for most correlation IDs during
rollout, but `calibrationVersion` should remain camelCase.

For V1 AI Rules & Scene Calibration, line rules are published in
`cameraCalibrations[].entranceLines[]` with a strict `rule` object:

- `ruleId`
- `intent: "entry_line" | "exit_line" | "passage_line"`
- `objectClass`
- `countBehavior: "count_in" | "count_out" | "count_net"`

Footfall producers should use the published line `id` as `lineId` and should
include `registryId`, `calibrationVersion`, and `topologyCursor` whenever the
AI service has consumed topology sync for that camera. Events for old
calibration versions should be treated as stale.

Correlated canary example:

- `docs/examples/camera-calibration/footfall-with-calibration-correlation.json`

Example:

```json
{
  "kind": "footfall_data",
  "tenant_id": "demo",
  "camera_id": "cam-02",
  "agent_id": "veyviz_mall_floor1",
  "zone_id": "veyviz_mall_floor1-exit",
  "zone_name": "Exit",
  "ts": 1770000000000,
  "data": [
    {
      "line_entrance_id": 10,
      "name": "main_entrance",
      "in": 150,
      "out": 120,
      "is_mall_entry": true
    }
  ]
}
```

Equivalent Redis example:

```bash
redis-cli -u "$REDIS_URL" XADD analytics:footfall '*' \
  meta '{"kind":"footfall_data","tenant_id":"demo","camera_id":"cam-02","agent_id":"veyviz_mall_floor1","zone_id":"veyviz_mall_floor1-exit","zone_name":"Exit","ts":1770000000000,"data":[{"line_entrance_id":10,"name":"main_entrance","in":150,"out":120,"is_mall_entry":true}]}'
```

## 7. Current Consumer Behavior

The current analytics consumer:

- groups cards by `agent_id -> zone_name -> camera`
- validates camera, agent, and zone ids against topology registry
- skips unknown or ambiguous camera identities
- treats perimeter values as latest counts
- treats footfall values as deltas and accumulates totals over time
- auto-discovers updated zone labels from incoming stream data

Additional behavior:

- duplicate item names under the same camera are disambiguated with `#<id>`
- perimeter records write `latestCount`
- footfall records track `latestIn`, `latestOut`, `totalIn`, `totalOut`, and net tally

Identifier mapping summary:

- canonical field: `camera_id`
- accepted legacy aliases: `cam_id`, `cam_index`
- send `agent_id` together with the camera field

## 8. Advanced AI Rule Measurements

Advanced measurements are canonical camelCase Hub contracts. Producers may normalize from internal snake_case before writing to Redis, but the Hub-facing payload must use the fields below.

All advanced AI rule measurements must include:

- `tenantId`
- `siteId`
- `cameraId`
- `registryId`
- `calibrationVersion`
- `topologyCursor`
- `ruleId`
- `geometryId`
- `intent`
- `criteriaHash`
- `eventId`
- `occurredAt`
- `sourceStreamName`
- `sourceMessageId`

Optional `evidenceRefs` may contain only opaque Hub identifiers such as `frameRefId`, `clipRefId`, `trackRefIds`, and `snapshotRefId`.
Do not send signed URLs, raw media URLs, credentials, raw frames, cropped object images, policy decisions, notification decisions, or gate decisions in measurement events.

### Queue Zone

```json
{
  "kind": "queue_data",
  "tenantId": "tenant-1",
  "siteId": "site-1",
  "cameraId": "cam-1",
  "registryId": "cam-reg-1",
  "calibrationVersion": 12,
  "topologyCursor": "topo-abc",
  "ruleId": "rule_queue_1",
  "geometryId": "cal_poly_queue_1",
  "intent": "queue_zone",
  "criteriaHash": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "eventId": "evt-queue-1",
  "occurredAt": "2026-05-26T10:00:00.000Z",
  "sourceStreamName": "analytics:queue",
  "sourceMessageId": "1-0",
  "queueDepth": 11,
  "occupancy": 13,
  "subjectCount": 11,
  "objectClass": "person"
}
```

`subjectCount` is the canonical count of currently observed subjects. Do not send `trackCount` as the Hub contract field.

### Dwell Zone

```json
{
  "kind": "dwell_data",
  "tenantId": "tenant-1",
  "siteId": "site-1",
  "cameraId": "cam-1",
  "registryId": "cam-reg-1",
  "calibrationVersion": 12,
  "topologyCursor": "topo-abc",
  "ruleId": "rule_dwell_1",
  "geometryId": "cal_poly_dwell_1",
  "intent": "dwell_zone",
  "criteriaHash": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "eventId": "evt-dwell-1",
  "occurredAt": "2026-05-26T10:00:05.000Z",
  "sourceStreamName": "analytics:dwell",
  "sourceMessageId": "1-1",
  "dwellSeconds": 46.5,
  "subjectCount": 2,
  "objectClass": "person"
}
```

### Restricted Zone

```json
{
  "kind": "restricted_presence_data",
  "tenantId": "tenant-1",
  "siteId": "site-1",
  "cameraId": "cam-1",
  "registryId": "cam-reg-1",
  "calibrationVersion": 12,
  "topologyCursor": "topo-abc",
  "ruleId": "rule_restricted_1",
  "geometryId": "cal_poly_restricted_1",
  "intent": "restricted_zone",
  "criteriaHash": "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
  "eventId": "evt-restricted-1",
  "occurredAt": "2026-05-26T10:01:00.000Z",
  "sourceStreamName": "analytics:restricted",
  "sourceMessageId": "1-2",
  "occupancy": 1,
  "dwellSeconds": 3.2,
  "subjectCount": 1,
  "objectClass": "person"
}
```

Hub applies restricted-zone schedule and severity rules after correlation. The AI service reports presence measurements only; it does not decide alert policy or authority notification policy.

## 9. Do Not Use The Old Shape

The following old shape is no longer current and should not be produced:

```json
{
  "data": {
    "stall_1": 5,
    "stall_2": 3
  }
}
```

The current parser expects `data` to be an array of structured objects.
