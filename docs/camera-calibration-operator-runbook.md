# Camera Calibration Operator Runbook

This runbook covers the Hub-side camera calibration flow for operators and AI vendors.
It does not require the AI worker to be implemented inside Hub.

## Canary Identity

Use these ids for the canary examples:

- tenantId: `demo`
- siteId: `full_screen_cinemas`
- agentId: `full_screen_cinemas_ground`
- cameraId: `Gate-cam-02`
- registryId: `full_screen_cinemas_ground-Gate-cam-02`
- zoneId: `full_screen_cinemas_ground-lobby`

## Why Calibration Exists

Zone bounds and floor layout describe where a camera belongs in the building.
They do not describe the camera image plane.
AI needs image-space geometry to know which line counts as an entrance, which polygon represents a lobby or queue, and which regions should be ignored.

Calibration records that image-space geometry as normalized coordinates from `0` to `1`.
This makes the geometry portable across stream resolutions as long as the frame transform metadata still matches.

## Operator Flow

1. Open the camera in Hub and capture a calibration frame.
2. Hub stores immutable frame metadata and keeps image bytes behind the frame image endpoint.
3. Choose an AI intent before drawing: Entry Line, Exit Line, Passage Line, Count Zone, Queue Zone, Dwell Zone, Restricted Zone, LPR Gate, or Ignore Region.
4. Draw the matching line or polygon on the calibration frame.
5. Set the rule name, object class, and line direction or LPR gate direction when applicable.
6. Set criteria for advanced rules in the criteria panel: thresholds, schedules, severity, contribution flags, and LPR automation policy.
7. Save draft.
8. Review the draft on the selected camera.
9. Publish only after the geometry matches the visible camera frame and every advanced rule has valid active criteria.

Draft save validates the frame reference when `sourceFrameId` and `frameHash` are present.
A mismatched hash is rejected so geometry is not silently attached to a different frame.

The UI blocks publish when a shape is unnamed, has no supported intent, has incomplete geometry, or has invalid advanced criteria. Save draft can still preserve incomplete work, and validation errors are stored in the draft for operator review. The server repeats publish validation from the persisted draft and rejects blocking validation errors, legacy geometry without AI rule metadata, advanced geometry without active criteria, and criteria that do not match the published camera capabilities.

## AI Rule Intents

Calibration metadata is deliberately small:

- Entry Line: `entranceLines[]`, `lineType: entrance`, `rule.intent: entry_line`, `countBehavior: count_in`
- Exit Line: `entranceLines[]`, `lineType: exit`, `rule.intent: exit_line`, `countBehavior: count_out`
- Passage Line: `entranceLines[]`, `lineType: passage`, `rule.intent: passage_line`, `countBehavior: count_net`
- Count Zone: `perimeterPolygons[]`, `areaType: generic_zone`, `rule.intent: count_zone`, `countBehavior: count_latest`
- Queue Zone: `perimeterPolygons[]`, `areaType: queue`, `rule.intent: queue_zone`, `countBehavior: count_latest`
- Dwell Zone: `perimeterPolygons[]`, `areaType: dwell`, `rule.intent: dwell_zone`
- Restricted Zone: `perimeterPolygons[]`, `areaType: restricted`, `rule.intent: restricted_zone`
- LPR Gate: `entranceLines[]`, `lineType: lpr_gate`, `rule.intent: lpr_gate`, `objectClass: vehicle`, `gateDirection: entry | exit | bidirectional`
- Ignore Region: `ignoreRegions[]`, `rule.intent: ignore_region` only; ignore regions do not carry object-class or count criteria.

Thresholds, schedules, alert severity, contribution flags, notification policy, LPR automation policy, callback configuration, signed URLs, raw media URLs, and credentials do not belong in calibration geometry. They belong in immutable Hub-side AI rule criteria revisions keyed by `registryId`, `cameraId`, `calibrationVersion`, `geometryId`, `ruleId`, `criteriaRevisionId`, and `criteriaHash`.

Baggage-watch zones remain unavailable and non-publishable in this contract.

## Criteria Revision Flow

1. Select an advanced geometry rule.
2. Edit its criteria in the Hub criteria panel.
3. Hub validates the criteria schema, schedule windows, thresholds, severity, contribution flags, and capability dependencies.
4. Hub writes a new immutable criteria revision and deactivates the previous active revision for the same published camera calibration rule.
5. The Drawing tool shows the active criteria hash and readiness state for the selected rule.

Schedule notes:

- `always_active` schedules are allowed for queue, dwell, and LPR criteria.
- Restricted Zone criteria must use either `alwaysActive: true` or an explicit windows schedule.
- Window schedules use local weekly windows with an IANA timezone.
- Overlapping windows are rejected.

LPR Gate notes:

- LPR Gate criteria can request `automationAllowed: true`, but Hub only accepts it when the camera capability model has `gateControlEnabled: true`.
- Hub checks LPR camera capability from the camera registry. Operators do not type capability state into criteria.
- Legacy LNPR history remains visible, but gate eligibility is only shown for validated `lpr_gate_data` events.

## Publish And Topology Sync

Publishing creates the next `calibrationVersion` for the camera, validates advanced criteria, and emits a topology change:

- `topology.cameraCalibration.upsert`
- `entityType: cameraCalibration`
- `entityVersion: <calibrationVersion>`

External AI services should read:

- `GET /ingest-api/api/topology/snapshot`
- `GET /ingest-api/api/topology/changes?after=<cursor>&limit=100&entityTypes=cameraCalibration`

The snapshot includes latest published camera calibrations in `data.cameraCalibrations`.
Topology sync does not expose RTSP URLs, signed URLs, image bytes, or internal runtime credentials.

The published `rule` metadata contains only stable IDs and bounded enum values. AI services must use the published `lineId` or `polygonId` from topology sync instead of inventing identifiers.
Advanced criteria are returned through Hub criteria/readiness routes and correlated back to the AI service by `criteriaRevisionId` and `criteriaHash`. Topology sync does not expose webhook URLs, credentials, signed URLs, raw frame bytes, or operator-only policy internals.

## AI Readiness Proof

After the AI service consumes the published calibration, it should report readiness:

```text
POST /ingest-api/api/topology/calibration-readiness
```

Use the service-client certificate for mTLS.
The service client needs `topology.calibration_readiness.write`.

Ready reports must match the currently published `calibrationVersion`.
Advanced per-rule readiness also reports `ruleId`, `geometryId`, `intent`, `criteriaRevisionId`, and `criteriaHash`.
Blocked reports can use `calibrationVersion: null` only when they include `topologyCursor` and at least one error.

For ASVS L2 alignment, the readiness route must remain service-client authenticated, tenant-scoped by the principal, idempotent for repeated reports, and strict about unknown fields. Do not include URLs, credentials, raw frames, or signed stream references in readiness payloads.

Examples:

- `docs/examples/camera-calibration/readiness-ready.json`
- `docs/examples/camera-calibration/readiness-blocked.json`

## Analytics Correlation

When AI publishes perimeter or footfall Redis events, it should include calibration correlation fields from the published calibration:

- `registryId`
- `calibrationVersion`
- `topologyCursor`
- `lineId` and `lineCalibrationId` for footfall lines
- `polygonId`, `polygonCalibrationId`, `matchedPolygonCalibrationIds`, and `primaryPolygonCalibrationId` for perimeter polygons
- `ignoreRegionIds` when an ignore region affected the decision

Examples:

- `docs/examples/camera-calibration/footfall-with-calibration-correlation.json`
- `docs/examples/camera-calibration/perimeter-with-calibration-correlation.json`

Hub analytics keeps these fields in the read model so the UI can show that an event came from saved geometry.
Legacy producers that send no calibration correlation can continue feeding basic analytics history during rollout, but those events are not eligible for Operations Ledger rule evaluation.
Once a producer sends a `lineId` or `polygonId`, it must also send `registryId`, `calibrationVersion`, and `topologyCursor`.
Operations Ledger dead-letters correlated events that are incomplete, stale, or do not match an enabled area drawing reference, so support can query the rejected payload and reason instead of seeing silent zeroes or false health.
Dead letters are not exposed through a browser route in V1; access stays limited to production support/database operators.
Stored payloads redact URL, token, credential, secret, password, API-key, cookie, signed-reference, and frame-byte fields, and the collection has a 90-day TTL index.

Advanced AI rule measurements use these canonical kinds:

- `queue_data`
- `dwell_data`
- `restricted_presence_data`
- `lpr_gate_data`

Each advanced event must include `tenantId`, `siteId`, `cameraId`, `registryId`, `calibrationVersion`, `topologyCursor`, `ruleId`, `geometryId`, `intent`, `criteriaHash`, `eventId`, `occurredAt`, `sourceStreamName`, and `sourceMessageId`.
Hub applies thresholds, schedules, severity, downstream contribution flags, and gate eligibility after correlation. The AI service sends measurements only.

## UI Verification

In `VideoCanvasOverlay`, the calibration status area shows:

- whether a calibration is published
- whether AI readiness is ready, blocked, stale, error, or not reported yet
- calibration version, stream variant, checked time, source system, and first error when blocked

Analytics views display calibration correlation fields when present.
Old analytics producers can keep sending events without calibration IDs during the rollout.
The Drawing workspace also shows criteria revision state, per-rule readiness, last topology cursor, last criteria hash acknowledgement, and downstream impact for Dashboard Occupancy, Analytics, LNPR Visits, Alerts, Reports, and Audit Log.

## Acceptance Harness

The local acceptance harness is:

```text
pnpm --filter @veyviz/topology exec jest camera-calibration-acceptance.service.spec.ts --runInBand
```

It runs without Docker and proves the canary flow through frame metadata, draft save, publish, criteria validation, topology snapshot and changes, readiness ingest/readback, and correlated analytics example payloads.
Live release verification must also prove Queue, Dwell, Restricted, and LPR Gate rules through the browser and downstream surfaces.

## Legacy Polygon Path

`/api/polygons` and `/web-api/polygons` remain legacy ROI compatibility paths.
They are not removed by this calibration flow and should continue to work for old polygon consumers.
The older local verification notes for polygon editing remain in `docs/local-end-to-end-product-test-runbook.md`.

## Blocked Readiness Handling

When readiness is blocked:

1. Read the first error message in the UI.
2. Check whether the published calibration contains the referenced line, polygon, or ignore region.
3. Check whether the active criteria revision exists and whether its `criteriaHash` matches the AI service acknowledgement.
4. Fix the draft geometry, metadata, criteria, camera capability state, or AI topology-sync cursor as needed.
5. Publish a new version when geometry changed, or activate a new criteria revision when only policy changed.
6. Wait for the AI service to report readiness for the new version or criteria revision.

Do not require readiness before publish.
Readiness is a proof that the external AI service consumed the published contract.

## Rollback And Recovery

Published calibration versions are append-only during normal correction.
If a bad version is published:

1. Open the same camera in the Drawing workspace.
2. Confirm the visible published `calibrationVersion`, readiness state, and any blocked readiness error.
3. Save a corrected draft from the current frame or capture a fresh frame if the camera moved.
4. Publish the correction; Hub creates the next `calibrationVersion` and emits a new topology sync event.
5. Verify the AI service reports readiness for the new version and that new Redis events carry the new `calibrationVersion`, `topologyCursor`, `ruleId`, `geometryId`, and `criteriaHash`.
6. Check Operations Ledger dead letters for stale events from the old version while the AI worker catches up.
   Only authorized production support/database operators should inspect dead letters, and redacted payloads must not be copied into tickets with tenant-sensitive context unless needed for support.

If the latest calibration must be invalidated rather than corrected, use the backend delete route only through the authorized Hub route:

```text
DELETE /web-api/topology/cameras/:registryId/calibration
```

Deletion emits a topology calibration delete event.
The AI service must stop using the deleted version and report blocked readiness until a new version is published.

## Not Exposed

Calibration topology and readiness responses must not expose:

- RTSP URLs
- raw stream URLs
- signed URLs
- credentials
- frame image bytes outside the image endpoint
