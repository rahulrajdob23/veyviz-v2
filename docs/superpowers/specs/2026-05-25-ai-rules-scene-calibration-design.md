# AI Rules And Scene Calibration Design

## Goal

Turn the existing Admin > Tools > Drawing workspace into an operator-facing AI Rules and Scene Calibration workspace. Operators should be able to draw a line or polygon, declare what primitive it gives to the AI service, publish a versioned calibration, and see whether the AI service has acknowledged that version.

## Current Product Shape

The repo already has most of the lifecycle backbone:

- `apps/web/app/[locale]/admin/tools/drawing/page.tsx` renders the current drawing page.
- `apps/web/components/drawing/VideoCanvasOverlay.tsx` supports camera selection, line and polygon drawing, frame capture, draft save, publish, and readiness display.
- `apps/web/lib/calibration/camera-calibration-mapper.ts` maps UI ROIs into `CameraCalibrationDraftInput`.
- `libs/shared/src/domain/camera-calibration.ts` defines strict camera calibration schemas with `entranceLines`, `perimeterPolygons`, `ignoreRegions`, `detectionGate`, `validationErrors`, publish status, `calibrationVersion`, and readiness schemas.
- Topology sync already publishes camera calibrations.
- AI readiness ingest already validates `registryId`, `calibrationVersion`, `topologyCursor`, and tenant scope.
- Analytics, Operations Ledger, and Redis contracts already carry optional correlation fields such as `lineId`, `polygonId`, `calibrationVersion`, and `topologyCursor`.

## ChatGPT Agent Agreement

The ChatGPT agent agreed the feature should not become a second disconnected drawing tool. The better product frame is:

- Reuse the existing drawing workspace.
- Present it as AI Rules and Scene Calibration.
- Convert generic shapes into typed rules that the AI service can ingest without guessing intent.
- Publish calibration as a versioned topology entity.
- Let the AI service acknowledge readiness asynchronously.
- Require downstream events to include calibration correlation IDs so Dashboard, Analytics, Alerts, LNPR, Reports, Camera Registry, Audit, and Operations Ledger can explain where a metric or alert came from.

## V1 Rule Intents

V1 supports only the core intents that map cleanly to existing calibration and analytics contracts. Queue, dwell, restricted, LPR, and baggage-watch rules remain designed but deferred until their AI models, alert semantics, thresholds, and downstream surfaces are ready.

| Intent        | Geometry | Existing schema home                                | Required criteria                                               |
| ------------- | -------- | --------------------------------------------------- | --------------------------------------------------------------- |
| Entry Line    | Line     | `entranceLines` with `lineType: "entrance"`         | Direction, object class, count behavior, occupancy contribution |
| Exit Line     | Line     | `entranceLines` with `lineType: "exit"`             | Direction, object class, count behavior, occupancy contribution |
| Passage Line  | Line     | `entranceLines` with `lineType: "passage"`          | Direction, object class, count behavior                         |
| Count Zone    | Polygon  | `perimeterPolygons` with `areaType: "generic_zone"` | Object class, occupancy contribution                            |
| Ignore Region | Polygon  | `ignoreRegions`                                     | No alert, count, or object trigger criteria                     |

Deferred intents:

- Queue Zone
- Dwell Zone
- Restricted Zone
- LPR Gate
- Baggage Watch Zone

## Criteria Model

Existing schema fields should be reused where they already have product meaning:

- `lineType` for entry, exit, passage, generic counter, and custom line behavior.
- `enterFrom` for direction.
- `areaType` for generic count zones.
- `ignoreRegions` for masks, not as a polygon flag.

V1 adds only a small `rule` metadata object on line, polygon, and ignore-region calibration entries. It does not add thresholds, schedules, severity, or advanced alert criteria to the core calibration schema. Those belong in a later `ai_rule_config` style sidecar keyed by the published geometry ID and calibration version.

The line/count-zone metadata objects are:

```ts
{
  ruleId: string;
  intent:
    | 'entry_line'
    | 'exit_line'
    | 'passage_line'
    | 'count_zone';
  objectClass: 'person' | 'vehicle' | 'bag' | 'any';
  countBehavior: 'count_in' | 'count_out' | 'count_net' | 'count_latest';
}
```

Ignore Region metadata is smaller because it must not encode meaningless count criteria:

```ts
{
  ruleId: string;
  intent: 'ignore_region';
}
```

## Validation

Publish remains allowed before AI readiness, but the UI should clearly show that the published version is not AI-ready until a readiness callback arrives.

Draft validation runs before save and publish:

- Every shape requires a stable ID, intent, name, and normalized geometry.
- Lines require exactly two usable points.
- Polygons and ignore regions require at least three usable points.
- Entry and exit lines require a known flow direction.
- Ignore regions must not carry object-class or count criteria.
- IDs used in topology sync must stay stable across round-trips so AI events can refer to them later.

Validation failures should be written into `validationErrors` and displayed in the Drawing workspace. Blocking errors should disable Publish. Warnings can allow Save Draft. The backend must also reload the persisted draft at publish time, rerun strict validation, and reject blocking errors or untyped legacy geometry.

## UI Design

The first viewport remains a work tool, not a landing page. The page title changes to AI Rules and Scene Calibration, and the first tab becomes Scene Rules.

The Drawing view gains:

- A camera and calibration status strip showing draft/published state, version, frame, AI readiness, and last update.
- An intent toolbox with V1 line and zone intents grouped by geometry.
- A compact inspector for the selected or next shape.
- Validation messages near Publish.
- Existing frame capture, save draft, publish, and legacy save controls stay available.

The Features tab remains for now, but its role is secondary. Existing feature color/name metadata can prefill display labels, but the AI rule intent is the authority for AI behavior.

## Backend And Integration Design

V1 should not add per-rule webhooks. Published calibration already flows through topology sync, and readiness already flows through the calibration-readiness callback. The AI service should ingest the published calibration snapshot or change stream, validate it, and post one readiness record per camera calibration version.

Downstream event handling remains backward-compatible:

- Legacy events without calibration IDs continue during rollout.
- New AI events should include `registryId`, `calibrationVersion`, `topologyCursor`, and `lineId` or `polygonId`.
- Hub should prefer correlated events when available and should never require the AI to infer the meaning of an unnamed shape.

## Reflections Outside Drawing

Immediate V1 reflection:

- Topology sync includes typed rule metadata inside camera calibration objects.
- Readiness display in Drawing shows whether the latest published version is ready, stale, blocked, or missing.
- The dashboard or camera-facing surfaces can show published calibration and readiness state from the existing readiness APIs.
- Documentation explains the rule metadata and event correlation requirements.

Deferred product reflections:

- Dashboard shows counts only from the latest ready calibration when correlated events are available.
- Analytics exposes rule-level filtering and attribution.
- Alerts include camera, rule intent, calibration version, and triggering geometry ID.
- LNPR links LPR Gate geometry to visits.
- Reports print calibration version and rule IDs beside metrics.
- Camera Registry shows last published version, readiness, topology cursor, and last event.
- Audit Log records draft, validation, publish, readiness, and rollback transitions.
- Operations Ledger maps rule health and observations to configured drawing refs.
- Vendor settings expose AI endpoint, webhook secret, retry policy, and object-class mapping.

## Bad Paths To Avoid

- Generic unnamed shapes that force the AI worker to guess semantics.
- A separate rule store that can drift from published calibration geometry.
- Per-rule webhook subscriptions that create sprawl and make rollback hard.
- Publishing without stable IDs and version correlation.
- Treating readiness as publish success.
- Hiding validation failures until after publish.
- Mixing ignore-region masks with alert/count behavior.
- Expanding every downstream product surface before the core contract and UI can be tested.

## Implementation Scope

The first implementation slice is intentionally narrow:

1. Extend the shared calibration schema with rule metadata.
2. Extend the ROI mapper to round-trip intents and criteria through existing calibration structures.
3. Add test-first coverage for entry/exit/passage line, count-zone polygon, and ignore-region mappings.
4. Update the Drawing UI title, tab copy, intent controls, inspector controls, and validation display.
5. Update docs for the AI service contract and operator runbook.
6. Verify with focused unit tests and browser UI checks.
7. Send the result back to ChatGPT agent for challenge before deployment.

Deployment happens only after the feature is implemented, locally tested, challenged by Codex and ChatGPT, and UI-verified.
