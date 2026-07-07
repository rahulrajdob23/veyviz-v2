# Advanced AI Rule Intents Design

## Status

- Date: 2026-05-26
- Scope: Queue Zone, Dwell Zone, Restricted Zone, and LPR Gate for the Drawing / AI Rules tool.
- Review evidence: ChatGPT agent review completed in the Rahul project thread.
  - First review: `BLOCK`
  - Revised review: `REVISE`
  - Final review: `APPROVE_FOR_SPEC`
- Required final clarifications from ChatGPT are incorporated here:
  - Event field names are normalized across queue, dwell, restricted, and LPR gate events.
  - `evidenceRefs` is restricted to opaque Hub evidence identifiers. It must not carry signed URLs, raw media URLs, secrets, or raw object images.

## Problem

The current Drawing tool looks close to a full AI-rule editor, but the deployed feature is intentionally V1-limited. It supports only:

- `entry_line`
- `exit_line`
- `passage_line`
- `count_zone`
- `ignore_region`

The advanced toolbox items are visible but disabled:

- `queue_zone`
- `dwell_zone`
- `restricted_zone`
- `lpr_gate`
- `baggage_watch_zone`

The important product gap is not only UI enablement. The current shared schema rejects the advanced intents, the web mapper strips advanced metadata, topology publish does not validate advanced criteria, readiness is camera-version level instead of per-rule, analytics does not pass dwell or queue measurements through to Operations Ledger, restricted schedules are not wired, and LPR ingest has no calibration/gate correlation.

Enabling the buttons alone would be dangerous. It would create shapes that look authoritative but do not drive AI measurements, readiness, alerts, reports, audit, or LNPR behavior.

## Goals

1. Promote `queue_zone`, `dwell_zone`, `restricted_zone`, and `lpr_gate` into first-class AI measurement intents.
2. Keep calibration focused on geometry and minimal AI measurement semantics.
3. Store thresholds, schedules, severities, contribution flags, and LPR gate policy in a Hub-side `aiRuleCriteria` sidecar.
4. Extend AI readiness and event contracts so advanced measurements are correlated to a published calibration, rule, geometry, and criteria revision.
5. Apply advanced business rules in Hub, not inside the external AI service.
6. Reflect advanced rules in Drawing, Integration Flow, Downstream Impact, Dashboard, Analytics, Alerts, Reports, Audit Log, Operations Ledger, and LNPR visits.
7. Preserve ASVS L2 posture with strict schemas, tenant/camera authorization, audit, redaction, and no arbitrary callbacks or secret-bearing fields.

## Non-Goals

- Do not implement `baggage_watch_zone` in this feature. It remains disabled until abandoned-object semantics are separately designed.
- Do not add user-configurable per-rule webhook URLs.
- Do not let AI services emit business outcomes such as alert severity, policy status, gate decision, session ID, or authority action.
- Do not store thresholds, schedules, severities, notification policy, callback URLs, credentials, signed media URLs, or raw image data inside camera calibration.
- Do not make Redis polygon storage a durable source of rule configuration.

## Architecture

The system is split into four bounded responsibilities.

### 1. Camera Calibration

Calibration remains the versioned geometry authority. It contains only geometry and the minimal AI measurement semantics needed for the AI service to compute a measurement.

Common geometry rule fields:

- `geometryId`
- `ruleId`
- `intent`
- `enabled`
- `name`
- `objectClass`

Line intents:

- `entry_line`
- `exit_line`
- `passage_line`
- `lpr_gate`

Line-specific semantics:

- `countBehavior` for entry, exit, and passage lines
- `gateDirection` for LPR gates: `entry`, `exit`, or `bidirectional`

Polygon intents:

- `count_zone`
- `queue_zone`
- `dwell_zone`
- `restricted_zone`
- `ignore_region`

Calibration does not include business policy. It does not include thresholds, schedules, severities, contribution toggles, alert policy, notification policy, or callback configuration.

### 2. `aiRuleCriteria` Sidecar

`aiRuleCriteria` is the Hub-side policy and criteria authority. It is keyed to a specific calibration version and rule geometry, but it is independently revisionable.

Required key fields:

- `tenantId`
- `siteId`
- `registryId`
- `cameraId`
- `calibrationVersion`
- `geometryId`
- `ruleId`
- `criteriaRevisionId`

Unique active index:

- `tenantId + registryId + cameraId + calibrationVersion + ruleId + active=true`

Revision behavior:

- Criteria rows are immutable revisions.
- Editing threshold, schedule, severity, or contribution flags creates a new `criteriaRevisionId` and `criteriaHash`.
- A new criteria revision can be tied to the same `calibrationVersion`.
- Publishing a new `calibrationVersion` requires fresh active criteria for every advanced rule in that calibration version before advanced rules can become active.
- Historical observations, alerts, reports, and audit entries retain the `criteriaRevisionId` and `criteriaHash` that were active when the event was evaluated.

The `criteriaHash` is a stable canonical JSON hash over:

- `intent`
- `ruleId`
- `geometryId`
- thresholds
- schedule
- severity
- contribution flags
- criteria schema version
- `criteriaRevisionId`

### 3. AI Service

The AI service receives topology geometry and minimal measurement semantics. It emits measurements. It does not apply business policy.

The AI service must emit correlation on every advanced measurement event:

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

Missing, stale, or mismatched correlation causes Hub to dead-letter the event. Legacy uncorrelated occupancy or LNPR events may remain accepted as legacy measurements, but they cannot create advanced-rule alerts, reports, gate-eligible visits, or audit claims.

### 4. Hub Evaluation

Hub applies `aiRuleCriteria` to correlated measurements.

Hub owns:

- schedule and timezone evaluation
- threshold evaluation
- severity selection
- downstream contribution flags
- alert generation
- reports
- audit trail
- LNPR gate eligibility
- Operations Ledger observations and events
- dashboard and analytics aggregation

## Criteria Schemas

All criteria schemas are strict. Unknown keys are rejected. URL-like or credential-like fields are rejected even if unknown-key validation already rejects them. Criteria payloads must also have bounded size and bounded nesting depth.

### Common Criteria Fields

- `intent`
- `ruleId`
- `geometryId`
- `enabled`
- `criteriaRevisionId`
- `criteriaHash`
- `severity`: `low`, `medium`, `high`, or `critical`
- `schedule`
- `contributesToOccupancy`
- `contributesToAnalytics`
- `createdAt`
- `createdBy`
- `updatedAt`
- `updatedBy`

### Schedule

Schedules use a Hub-owned schedule object, not cron strings from the browser.

Fields:

- `mode`: `always_active` or `windows`
- `timezone`: valid IANA timezone
- `windows`: weekly local windows when `mode=windows`

Window fields:

- `daysOfWeek`: `mon` through `sun`
- `startLocal`: `HH:mm`
- `endLocal`: `HH:mm`

Schedule semantics:

- Start is inclusive.
- End is exclusive.
- Overnight windows are allowed when `endLocal` is earlier than `startLocal`.
- `00:00` to `00:00` is invalid for `windows`; use `always_active`.
- Overlapping windows for the same rule are rejected.
- Invalid timezones are rejected.
- DST skipped and repeated local times are evaluated by converting event UTC time to the schedule timezone and comparing local wall-clock fields.

### Queue Zone Criteria

- `intent`: `queue_zone`
- `queueDepthThreshold`: positive integer
- `crowdThreshold`: optional positive integer
- `countBehavior`: `count_latest`
- `schedule`
- `severity`

### Dwell Zone Criteria

- `intent`: `dwell_zone`
- `dwellThresholdSeconds`: positive integer
- `minTrackConfidence`: optional number from 0 to 1
- `schedule`
- `severity`

### Restricted Zone Criteria

- `intent`: `restricted_zone`
- `presenceThreshold`: positive integer, default `1`
- `dwellThresholdSeconds`: optional positive integer
- `schedule`
- `alwaysActive`: explicit boolean alternative to a schedule window
- `severity`

Restricted criteria must declare either `alwaysActive=true` or a `windows` schedule. There is no implicit always-active restricted rule.

### LPR Gate Criteria

- `intent`: `lpr_gate`
- `gateFlowRole`: `entry`, `exit`, or `bidirectional`
- `automationAllowed`: boolean
- `schedule`
- `severity`

Capability rules:

- `lpr_gate` requires `lnprEnabled=true`.
- `automationAllowed=true` requires `gateControlEnabled=true`.
- Gate automation is blocked unless the camera is LPR-enabled, gate-control-enabled, the `lpr_gate` rule is ready, the criteria is valid, and the event correlation matches the active calibration and criteria hash.

## AI Event Schemas

Events use camelCase in Hub contracts. If upstream streams currently emit snake_case, ingestion normalizes to these canonical names before validation and persistence.

All event schemas include the common correlation fields listed above.

`evidenceRefs` is optional and must contain only opaque Hub identifiers:

- `frameRefId`
- `clipRefId`
- `trackRefIds`
- `snapshotRefId`

`evidenceRefs` must not contain public URLs, signed URLs, credentials, raw frames, or raw object images.

### Queue Measurement

Kind: `queue_data`

Fields:

- `queueDepth`: non-negative integer
- `occupancy`: non-negative integer
- `subjectCount`: non-negative integer
- `objectClass`

### Dwell Measurement

Kind: `dwell_data`

Fields:

- `dwellSeconds`: non-negative number
- `subjectCount`: positive integer
- `objectClass`

`subjectCount` is the canonical count of currently observed subjects contributing to the dwell measurement. `trackCount` is not part of the canonical contract.

### Restricted Presence Measurement

Kind: `restricted_presence_data`

Fields:

- `occupancy`: non-negative integer
- `dwellSeconds`: optional non-negative number
- `subjectCount`: non-negative integer
- `objectClass`

### LPR Gate Measurement

Kind: `lpr_gate_data`

Fields:

- `plateText`
- `confidence`: number from 0 to 1
- `direction`: `inbound`, `outbound`, or `unknown`
- `bbox`: optional normalized bounding box
- `objectClass`: `vehicle`

Forbidden from AI event payloads:

- `policyStatus`
- `sessionId`
- `gateDecision`
- `entryAt`
- `exitAt`
- authority notification decisions

Hub derives those only after correlation and criteria validation.

## Readiness Callback

Readiness remains scoped to:

- `tenantId`
- `registryId`
- `calibrationVersion`
- `topologyCursor`

The readiness payload adds `ruleReadiness[]`.

Each rule readiness entry contains:

- `ruleId`
- `geometryId`
- `intent`
- `status`: `ready`, `blocked`, `stale`, or `error`
- `supportedMetrics`
- `aiGeometryHash`
- `criteriaHash`
- `errors`
- `warnings`
- `checkedAt`

AI readiness means measurement support only. It does not mean Hub criteria is valid, alert policy is active, or gate automation is allowed. Hub must validate active criteria before an advanced rule can become active.

## Publish And Activation Rules

Saving a draft may allow incomplete advanced criteria as draft-only state.

Publishing or activating advanced rules requires server-side validation:

- every geometry has a supported rule intent
- geometry type matches intent
- `ruleId` values are unique within the calibration
- advanced intents have active valid criteria for the target calibration version
- schedules are valid
- thresholds are positive and bounded
- severity is allowlisted
- no forbidden keys or URL/credential-like fields exist
- LPR capability checks pass
- topology sync omits all business criteria

If any advanced rule fails validation, the calibration can be saved as a draft but cannot publish as active advanced calibration.

## Downstream Product Changes

### Drawing

The toolbox enables:

- Queue Zone
- Dwell Zone
- Restricted Zone
- LPR Gate

Baggage Watch remains disabled and labeled as deferred.

The criteria panel becomes intent-specific. It shows threshold, schedule, severity, and readiness controls only when the selected intent supports them.

Integration Flow must describe the real flow:

1. Hub publishes calibration geometry.
2. Hub stores/activates `aiRuleCriteria`.
3. AI reads topology geometry.
4. AI reports per-rule measurement readiness.
5. AI emits correlated measurement events.
6. Hub validates correlation and applies criteria.
7. Downstream systems update.

### Downstream Impact

The impact panel must report per-surface state:

- Dashboard
- Analytics
- LNPR Visits
- Alerts
- Reports
- Audit Log
- Operations Ledger

Each surface should show whether it is updated, blocked, pending, or unaffected.

### Avoid Naive Setup

The anti-pattern panel should detect:

- untyped geometry
- missing criteria
- invalid criteria
- no published calibration
- no per-rule readiness
- stale topology cursor
- criteria hash mismatch
- missing callback acknowledgement
- no audit trail

### Analytics And Operations Ledger

Operations Ledger observations and events must include:

- `ruleId`
- `geometryId`
- `intent`
- `registryId`
- `calibrationVersion`
- `topologyCursor`
- `criteriaRevisionId`
- `criteriaHash`
- measurements
- source stream/message IDs

Analytics must support filtering and aggregation by rule intent, rule ID, calibration version, and criteria revision.

### Alerts

Alerts are created by Hub after criteria evaluation. AI measurement events alone do not create alert policy outcomes.

### Reports

Reports must summarize advanced rule activity with:

- rule intent
- rule name
- calibration version
- criteria revision
- last readiness status
- measurement counts
- alert counts
- dead-letter counts where relevant

### Audit Log

Audit records are required for:

- draft save
- publish
- criteria creation
- criteria revision activation
- criteria revision deactivation
- readiness ingest
- event dead-letter
- alert creation
- LPR gate action eligibility

### LNPR Visits

LNPR visits display gate proof only when the visit came from a validated `lpr_gate_data` event. Legacy LNPR remains visible as LNPR history but is not gate-eligible.

## Security And ASVS L2 Controls

Required controls:

- Tenant-scoped authentication and authorization on all new criteria and ingest routes.
- Camera-scoped authorization for calibration, criteria, readiness, and LPR gate operations.
- Strict Zod schemas for all shared contracts and gateway DTOs.
- Unknown keys rejected.
- Payload size and nesting depth limits.
- No user-configurable per-rule webhooks.
- No secrets, signed URLs, credentials, raw images, or raw frame bytes in criteria or events.
- Redacted dead letters with 90-day TTL.
- Idempotent event processing using source stream/message IDs and event IDs.
- Audit all state changes.
- Treat stale calibration, stale topology cursor, and criteria hash mismatch as non-authoritative.

## Test Matrix

### Shared Schemas

- Accept valid `queue_zone`, `dwell_zone`, `restricted_zone`, and `lpr_gate`.
- Reject geometry/intent mismatch.
- Reject missing `ruleId`.
- Reject invalid object class.
- Reject unknown fields.
- Reject bad threshold values.
- Reject invalid schedule windows.
- Reject URL-like and credential-like fields.

### Web Mapper And UI

- Round-trip queue, dwell, restricted, and LPR gate drawing state.
- Show criteria controls only for selected intent.
- Keep Baggage Watch disabled.
- Preserve advanced rule fields during draft save/load.
- Migrate stale V1/V2 cached ROI state safely.
- Avoid exposing callback URL controls.

### Topology

- Publish rejects missing criteria for advanced rules.
- Publish rejects duplicate rule IDs.
- Publish rejects bad LPR capability combinations.
- Topology sync includes geometry and minimal AI measurement semantics.
- Topology sync excludes business criteria.
- Readiness supports per-rule ready, blocked, stale, and error states.

### API Gateway

- Criteria CRUD enforces tenant and camera scope.
- Readiness ingest requires the service-client permission.
- Measurement ingest requires the relevant service-client permission.
- Strict DTOs reject malformed payloads.

### Analytics And Operations Ledger

- Valid queue events create queue observations and downstream events.
- Valid dwell events pass `dwellSeconds` through and create dwell observations/events.
- Valid restricted events honor schedules and create events only during active windows.
- Valid LPR gate events persist gate correlation and gate eligibility.
- Missing correlation dead-letters.
- Stale calibration dead-letters.
- Criteria hash mismatch dead-letters.
- Legacy uncorrelated LNPR remains non-gate.
- Idempotency prevents duplicate observations/events.
- Tenant-level failures do not endlessly repeat the same dead letters.

### Schedule Evaluation

- Start boundary is active.
- End boundary is inactive.
- Overnight windows work.
- Week boundary windows work.
- DST skipped and repeated local times are deterministic.
- Invalid timezone is rejected.
- Overlapping windows are rejected.
- `always_active` is explicit.

### Cross-Intent

- Queue plus dwell overlap does not confuse metrics.
- Restricted plus ignore region behaves predictably.
- LPR gate plus count zone remains separately correlated.
- Entry/exit lines near queue zones do not create ambiguous correlation.

### Downstream UI

- Dashboard shows advanced rule readiness and recent measurements.
- Analytics filters by intent and rule ID.
- Alerts show criteria revision and calibration version.
- Reports summarize advanced rule measurements.
- Audit Log records criteria and readiness changes.
- LNPR visits show gate proof only for validated LPR gate events.
- Drawing Downstream Impact shows updated, blocked, pending, or unaffected states correctly.

### Live Proof

- Signed-in live UI can draw, save, publish, report readiness, and show downstream impact for each supported advanced intent.
- Runtime smoke passes.
- `auth-entry.spec.ts` passes.
- `prod-matrix.spec.ts` passes for required tenants.
- Advanced drawing E2E matrix passes.
- No Kubernetes pods outside expected Running/Completed states.

## Rollout

1. Implement schema and docs first.
2. Add criteria sidecar and server validation.
3. Add event/readiness contracts.
4. Wire analytics and Operations Ledger.
5. Enable UI controls only after backend contracts and tests are in place.
6. Add downstream UI indicators.
7. Run local focused tests.
8. Run build and i18n checks.
9. Deploy with immutable image digests.
10. Run live UI and product matrix proof.

## Open Decisions Resolved

- `objectClass` stays in calibration because AI needs detector choice.
- `countBehavior` and `gateDirection` stay in calibration because AI needs measurement direction semantics.
- Thresholds, schedules, severities, callback policy, and automation policy stay out of calibration.
- `subjectCount` is the canonical dwell/zone subject count field. `trackCount` is not canonical.
- `evidenceRefs` is allowed only as opaque Hub references. No URLs or raw media.
- Baggage Watch is out of scope.
