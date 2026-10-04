# Bounded D2/D3 contract decision packet

2026-10-02. Source-only trace; no installed evaluator/worker proof, no deployment. Current canonical draft authoring is additive; publication rejects complete V2 envelopes. Legacy evaluation stays available.

## Actual established path

1. The machine identity door is `services/api-gateway/src/api/topology/topology-sync.controller.ts:18`: service-client guard plus `topology.sync.read`, separate from the human Drawing session. Snapshot owner `services/topology/src/services/topology-sync.service.ts:79` reads published calibrations and active criteria in a Mongo snapshot session. It returns latest calibration per camera and all active criteria for that calibration version at lines 117–129. Outbox upserts/deletes are returned by the existing changes API. This is an external worker pull contract; this repo has not established the installed worker applying all sibling rules.
2. Actual strict observation flow: gateway `ai-rule-measurements.service.ts:48` calls `ai-rule-measurements.validate`, then sends validated event and exact criteria to `analytics.ai_rule_measurements.ingest` at line 62. The Analytics controller handles that command at `analytics-core.controller.ts:87`. Topology criteria identity currently requires the calibration geometry's primary `rule.ruleId` to equal incoming ruleId (`ai-rule-criteria.service.ts:496–525`); simply adding sibling criteria for one geometry cannot work through this guard.
3. Actual evaluator `analytics.service.ts:1842–1874` supports queue >= depth, crowd >= occupancy, dwell >= event.dwellSeconds, and restricted presence with optional dwell. `createAiRuleThresholdAlert` line 1677 creates **each** matched threshold's outcome, not one combined outcome. Alert identity line 1704 includes incoming ruleId **and** thresholdType. A queue rule with both limits is therefore two independent outcomes even when their Alert Type mapping is the same.
4. `services/topology/scripts/export-processor-camera-manifest.mjs:40` reads only camera identities/stream policy, not Drawing calibration/rules. Runtime config controller's topology snapshots likewise are camera/device stream-policy authority. Cloud processor Python searches for rule identity/hash/cursor fields returned no match; that is a bounded source finding, not proof that an external worker implementation is absent.

## V2 producer and unestablished consumer

`drawing-revisions.service.ts:955–1010` creates a complete durable measurement configuration projection/outbox. Public read route is `drawing-revisions.controller.ts:204`; topology internal read handler is `topology.controller.ts:288`. `libs/contracts/src/measurement-v2-commands.ts:23` names `analytics.measurement-config.project`.

Exact search in `services`, `libs/contracts`, and `tools` for `measurement-config.project|MEASUREMENT_CONFIG_PROJECT|MeasurementConfigProjection` found the producer, models and read API, but no drain/Analytics handler. Search of non-test Analytics sources for `DrawingRulePredicate|condition.predicates|evidenceLossGraceSeconds|minimumSubjects` returned no match. Do not turn this into a global absence claim: installed external consumers remain unverified.

## Exact representability constraints

- Legacy queue-only/crowd-only simple `gte` condition is numerically representable, but episode behavior still needs evidence. V2 clear duration, cooldown and evidence loss grace do not have established equivalents in this evaluator.
- Dual-threshold queue conversion to one V2 `any` rule would collapse two thresholdType outcomes. Two V2 rules on the same geometry may preserve independent conditions, but would change legacy stable rule IDs/ingress correlation unless an explicit identity bridge is specified. No automatic split performed. Jev named evaluator judged exact one-rule conversion false at 0.08 probability; that judgment does not replace tests.
- Individual dwell requires qualifying subject count and optional track confidence. Legacy evaluator reads event.dwellSeconds; this does not establish per-subject quantification. Never approximate individual dwell with aggregate occupancy or maximum dwell.
- Arbitrary comparison operators, condition groups, line rolling-window alerting, confidence predicates, LPR outcomes and episode policy have no established exact legacy evaluator representation. Explicit activation refusal is currently correct.
- Legacy analytics has one `contributesToAnalytics` flag rather than independently established current/history flags. Shared geometry must not infer a sibling rule from one observed event. Worker must explicitly return exact per-rule revision/hash/cursor correlation.

## Requested bounded Astra-medium decision

1. Confirm additive full draft save/readback + explicit activation refusal remains the safe current boundary for unsupported semantics, with legacy evaluations preserved.
2. Specify whether to implement a **transactional publication writer with validation/refusal** for full V2 sets before consumer activation. Proposed one-session extraction of existing DrawingRevisions internals: geometry immutable revisions; binding/rule supersession and withdrawal; complete projection/outbox; compatible topology events; reviewed token consumption and immutable receipt. No browser sequence of independent activate operations. Existing schema fields and session-aware helpers only.
3. If an exact restricted legacy activation subset is allowed, specify episode-policy/analytics restrictions and stable identity mapping, including dual thresholds. Permit only a fully representable complete camera set, with deterministic criteria derivatives and competing legacy writer conflict. Sibling guard must validate canonical binding/rule revisions and explicit incoming rule identity, not geometry-only inference. No new mandatory observation identifier.
4. Identify the concrete external worker evidence needed to activate: complete snapshot/rule list application, per-rule immutable identity/hashes, shared-geometry sibling handling, withdrawal, rejected/stale ack behavior. Human sessions cannot substitute for machine certificate authorization.

## Exact additional lease proposal, only after decision

`services/topology/src/services/drawing-revisions.service.ts` + spec; `services/topology/src/models/drawing-revisions.model.ts` if existing fields lack publication correlation; existing `camera-calibrations.service.ts` + real Mongo spec; `services/topology/src/services/ai-rule-criteria.service.ts` + spec only for derivative write fence and exact validation; actual module injection file after tracing constructor wiring. No Analytics protocol/evaluator edit until reviewed subset or full consumer design is established.

Publication/CAS is already proved separately in an isolated real Mongo replica set. Draft owner roundtrip for two bindings/rules on one geometry is proved through a second connection. Browser routed tests will prove authoring serialization only; they cannot prove durable V2 revisions, external worker application or incidents.
