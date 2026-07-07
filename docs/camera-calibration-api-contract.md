# Camera Calibration API Contract

This document summarizes the Hub-side camera calibration contract for operators, Hub services, and external AI services.

## Operator And Web Routes

Web BFF routes use normal logged-in request auth and forward bearer credentials to the core API:

- `GET /web-api/topology/cameras/:registryId/calibration`
- `PUT /web-api/topology/cameras/:registryId/calibration`
- `POST /web-api/topology/cameras/:registryId/calibration/publish`
- `DELETE /web-api/topology/cameras/:registryId/calibration`
- `GET /web-api/topology/cameras/:registryId/calibration-frame`
- `POST /web-api/topology/cameras/:registryId/calibration-frame`
- `GET /web-api/topology/cameras/:registryId/calibration-frame/image`
- `GET /web-api/topology/cameras/:registryId/calibration-readiness`
- `GET /web-api/topology/cameras/:registryId/ai-rule-criteria`
- `POST /web-api/topology/cameras/:registryId/ai-rule-criteria`

Core API routes:

- `GET /api/topology/cameras/:registryId/calibration`
- `PUT /api/topology/cameras/:registryId/calibration`
- `POST /api/topology/cameras/:registryId/calibration/publish`
- `DELETE /api/topology/cameras/:registryId/calibration`
- `GET /api/topology/cameras/:registryId/calibration-frame`
- `POST /api/topology/cameras/:registryId/calibration-frame`
- `GET /api/topology/cameras/:registryId/calibration-frame/image`
- `GET /api/topology/cameras/:registryId/calibration-readiness`
- `GET /api/topology/cameras/:registryId/ai-rule-criteria`
- `POST /api/topology/cameras/:registryId/ai-rule-criteria`

Read routes use `topology.polygons.read`.
Draft, frame create, and publish routes use `topology.polygons.write`.
Delete uses `topology.polygons.delete`.

## Draft And Publish

Draft body shape is `CameraCalibrationDraftInput`.
The canary draft example is in:

- `docs/examples/camera-calibration/gate-cam-02-calibration.json`

Publishing creates the next positive `calibrationVersion`.
Only published calibrations appear in topology sync.

If the draft references `frame.sourceFrameId`, Hub verifies that the frame belongs to the camera.
If `frame.frameHash` is present, Hub also verifies that the hash matches the stored immutable frame.
Publish reloads the persisted draft, reruns strict schema validation, rejects blocking validation errors, and rejects geometry that does not carry V1 AI rule metadata. Frontend validation is advisory only; the server is authoritative.

## AI Rule Geometry Metadata

The Drawing workspace is now treated as **AI Rules & Scene Calibration**.
Calibration uses existing geometry arrays and adds minimal `rule` metadata to each supported geometry:

- `entranceLines[].rule` for Entry Line, Exit Line, Passage Line, and LPR Gate
- `perimeterPolygons[].rule` for Count Zone, Queue Zone, Dwell Zone, and Restricted Zone
- `ignoreRegions[].rule` for Ignore Region

Rule metadata is intentionally small and strict:

```json
{
  "ruleId": "rule_main_entry",
  "intent": "entry_line",
  "objectClass": "person",
  "countBehavior": "count_in"
}
```

Queue Zone example:

```json
{
  "id": "cal_poly_queue_1",
  "areaType": "queue",
  "points": [{ "x": 0.1, "y": 0.1 }],
  "rule": {
    "ruleId": "rule_queue_1",
    "intent": "queue_zone",
    "objectClass": "person",
    "countBehavior": "count_latest"
  }
}
```

LPR Gate example:

```json
{
  "id": "cal_line_lpr_gate_1",
  "lineType": "lpr_gate",
  "points": [
    { "x": 0.2, "y": 0.8 },
    { "x": 0.8, "y": 0.8 }
  ],
  "rule": {
    "ruleId": "rule_lpr_gate_1",
    "intent": "lpr_gate",
    "objectClass": "vehicle",
    "gateDirection": "entry"
  }
}
```

Ignore Region metadata is intentionally smaller because it does not count or target an object class:

```json
{
  "ruleId": "rule_reflection_mask",
  "intent": "ignore_region"
}
```

Allowed `intent` values:

- `entry_line`
- `exit_line`
- `passage_line`
- `count_zone`
- `queue_zone`
- `dwell_zone`
- `restricted_zone`
- `lpr_gate`
- `ignore_region`

Allowed `objectClass` values for Entry Line, Exit Line, Passage Line, Count Zone, Queue Zone, Dwell Zone, and Restricted Zone are `person`, `vehicle`, `bag`, and `any`.
LPR Gate always uses `vehicle`.
Allowed line `countBehavior` values are `count_in`, `count_out`, and `count_net`.
Count Zone always uses `count_latest`.
Queue Zone always uses `count_latest`.
Dwell Zone and Restricted Zone do not carry thresholds in calibration.
LPR Gate carries only `gateDirection: entry | exit | bidirectional`.
Ignore Region has no `objectClass` or `countBehavior` fields.

Calibration does not include business policy. Thresholds, schedules, alert severity, contribution flags, notification policy, callback configuration, signed URLs, raw media URLs, and credentials are forbidden in calibration geometry.

## AI Rule Criteria Sidecar

Advanced business criteria are stored as immutable Hub-side criteria revisions keyed by:

- `tenantId`
- `siteId`
- `registryId`
- `cameraId`
- `calibrationVersion`
- `geometryId`
- `ruleId`
- `criteriaRevisionId`
- `criteriaHash`

Criteria write route:

```text
POST /api/topology/cameras/:registryId/ai-rule-criteria
```

Criteria read route:

```text
GET /api/topology/cameras/:registryId/ai-rule-criteria
```

The tenant is taken from the authenticated principal, not trusted from the body.
Criteria schemas are strict and reject unknown fields, URL-like fields, credential-like fields, and callback/webhook configuration.
Editing a threshold, schedule, severity, contribution flag, or LPR gate policy creates a new `criteriaRevisionId` and `criteriaHash`.
Only one active criteria revision may exist for a rule in a camera calibration version.

Queue criteria example:

```json
{
  "tenantId": "tenant-1",
  "siteId": "site-1",
  "registryId": "cam-reg-1",
  "cameraId": "cam-1",
  "calibrationVersion": 12,
  "geometryId": "cal_poly_queue_1",
  "ruleId": "rule_queue_1",
  "criteriaRevisionId": "crit-queue-1",
  "criteriaHash": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "active": true,
  "enabled": true,
  "intent": "queue_zone",
  "severity": "medium",
  "queueDepthThreshold": 10,
  "countBehavior": "count_latest",
  "schedule": { "mode": "always_active", "timezone": "Asia/Kolkata" }
}
```

Restricted Zone criteria must declare either `alwaysActive: true` or a `windows` schedule. There is no implicit always-active restricted rule.
LPR Gate criteria may set `automationAllowed: true`, but Hub validates LNPR and gate-control capability from the camera registry instead of accepting capability state from the client criteria payload.
Baggage Watch remains unavailable and non-publishable in this contract.

## Frame Metadata And Image Bytes

`GET /api/topology/cameras/:registryId/calibration-frame` returns metadata only.
It does not include `imageBase64`.

`GET /api/topology/cameras/:registryId/calibration-frame/image` is the only calibration frame route that returns image bytes.
It responds as image content with `content-type`, `content-length`, and `x-calibration-frame-id`.

## Topology Sync

External service-client route:

```text
GET /ingest-api/api/topology/snapshot
GET /ingest-api/api/topology/changes?after=<cursor>&limit=100&entityTypes=site,zone,camera,cameraCalibration
```

Required permission:

- `topology.sync.read`

Snapshot data includes:

- `sites`
- `zones`
- `cameras`
- `cameraCalibrations`
- `nextCursor`

Calibration changes use:

- `type: topology.cameraCalibration.upsert`
- `type: topology.cameraCalibration.delete`
- `entityType: cameraCalibration`

Topology sync omits RTSP URLs, raw stream URLs, signed URLs, frame image bytes, and internal Mongo-only fields.

Published calibration rule metadata is safe for topology sync because it contains only stable IDs, bounded enum values, and normalized geometry already present in calibration.

## Readiness Ingest

External service-client route:

```text
POST /ingest-api/api/topology/calibration-readiness
```

Core route after edge prefix stripping:

```text
POST /api/topology/calibration-readiness
```

Required permission:

- `topology.calibration_readiness.write`

Ready example:

- `docs/examples/camera-calibration/readiness-ready.json`

Blocked example:

- `docs/examples/camera-calibration/readiness-blocked.json`

Validation rules:

- tenant is taken from the service-client principal, not trusted from the body
- `registryId` must resolve to a known camera in that tenant
- `status: ready` requires a non-null `calibrationVersion`
- ready `calibrationVersion` must equal the latest published calibration version
- `status: blocked` with `calibrationVersion: null` requires `topologyCursor` and non-empty `errors`
- `checkedAt` must be an ISO timestamp
- `receivedAt` is set by Hub
- per-rule advanced readiness is reported in `ruleReadiness[]` and includes `ruleId`, `geometryId`, `intent`, `status`, `criteriaRevisionId`, `criteriaHash`, optional `aiGeometryHash`, and `supportedMetricKinds`
- unknown fields, URL fields, and credential fields are rejected by strict schema validation

ASVS L2-relevant controls:

- operator routes use logged-in BFF auth and existing topology permissions
- service-client readiness ingest uses the authenticated principal tenant and permission `topology.calibration_readiness.write`
- schemas are strict and reject unknown URL, credential, or stream fields
- topology sync never exposes frame bytes, raw RTSP URLs, signed URLs, or secrets
- AI events must include `registryId`, `calibrationVersion`, `topologyCursor`, and the relevant geometry ID when correlated; incomplete or stale Operations Ledger inputs are dead-lettered with the rejected payload and reason
- advanced AI events must include the matching `ruleId`, `intent`, and `criteriaHash`
- draft, publish, readiness, and invalidation transitions must remain audit-visible

Readiness read route:

```text
GET /api/topology/cameras/:registryId/calibration-readiness
```

Response shape:

```json
{
  "data": {
    "latest": {
      "status": "ready",
      "calibrationVersion": 1,
      "ruleReadiness": []
    },
    "latestForPublished": {
      "status": "ready",
      "calibrationVersion": 1,
      "ruleReadiness": [
        {
          "ruleId": "rule_queue_main",
          "geometryId": "cal_poly_queue_main",
          "intent": "queue_zone",
          "status": "ready",
          "criteriaRevisionId": "criteria_queue_main_v1",
          "criteriaHash": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "supportedMetricKinds": ["queue_depth"]
        }
      ]
    },
    "publishedCalibrationVersion": 1,
    "items": []
  }
}
```

## Analytics Correlation

Redis analytics events may include calibration correlation fields.
These fields are optional for backward compatibility.

Footfall example:

- `docs/examples/camera-calibration/footfall-with-calibration-correlation.json`

Perimeter example:

- `docs/examples/camera-calibration/perimeter-with-calibration-correlation.json`

Canonical documentation uses camelCase for calibration correlation:

- `registryId`
- `calibrationVersion`
- `topologyCursor`
- `lineId`
- `lineCalibrationId`
- `polygonId`
- `polygonCalibrationId`
- `matchedPolygonCalibrationIds`
- `primaryPolygonCalibrationId`
- `ignoreRegionIds`

Legacy producers that send no correlation fields can continue feeding basic analytics history during rollout.
Correlated V1 AI-rule events are stricter: if an event includes `lineId` or `polygonId`, Operations Ledger requires the full `registryId`, `calibrationVersion`, `topologyCursor`, and geometry-id tuple to match an enabled area drawing reference before creating observations or ledger events.
Rejected correlated events are written to the Operations Ledger dead-letter collection for support investigation.
The dead-letter collection is not exposed through a V1 browser/API viewer.
Production access is restricted to support/database operators, sensitive payload keys are redacted before storage, and records expire through a 90-day TTL index.

## Temporary Limitations

- Hub does not implement the AI worker verifier.
- Readiness is not required before publish.
- Baggage Watch is unavailable and non-publishable in this contract.
- Legacy `/api/polygons` remains supported.
- Existing analytics producers are not required to send calibration IDs during rollout.
- The temporary UI frame fallback remains until the operator capture path is fully exercised in production.
