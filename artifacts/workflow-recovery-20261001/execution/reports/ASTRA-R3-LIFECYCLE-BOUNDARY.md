# R3 lifecycle boundary — Astra medium

2026-10-02. Bounded read-only source review. No implementation changes, tests, deployment or sends. Tests remain required; execution intentionally not attempted during host memory pressure.

## Decision

An incident lifecycle closure feed is NOT necessary for the approved detection/incident count projection or R4 daily detection-count forecast. Keep closeRuleEpisode as a lifecycle update with its durable receipt; do not fabricate a detection row or widen the detection schema to make closure advance its revision.

## Exact accepted metric scope

- detectionTotal: actual owner detection identities within the requested detection-event-time interval and saved scope.
- total: distinct incidentId membership among those detections. This is not incidents opened in the period and not incidents currently active.
- Hourly/daily detectionCount and distinct incidentCount using detection occurredAt and explicit report timezone. A spanning incident can belong to multiple buckets; bucket incident counts cannot be summed into whole-window unique incidents.
- Existing floor/zone/category/type breakdowns derived from the scoped owner detection facts and their incident identities, under each declared aggregation definition.
- R4 forecasts daily detectionCount only, with the previously approved complete-history/methodology gates. Closing an episode does not add a detection or remove its historical detections.
- legacy/shadow/owner selection changes only which explicitly named source supplies comparable metrics for NEW runs; frozen old runs remain unchanged. Missing semantic identity/watermark evidence is not_comparable, not equality inferred from matching totals.

## Source basis

- artifacts/workflow-recovery-20261001/IMPLEMENTATION-AND-RECOVERY-PLAN.md:125–126: R3 summary/source migration by metric semantics; R4 deterministic complete-history forecast.
- execution/reports/ASTRA-R3-R4-METHODOLOGY-RULING.md: incident-only tranche; forecast metric explicitly daily detection count, not substituted daily unique incidents.
- services/reports/src/services/report-incident-facts.ts: ReportIncidentFactsSchema and ReportIncidentSnapshotSchema declare metric grouped_incidents and timeBasis detection_event_time. detectionFacts contains sourceEventId, incidentId, occurredAt, scope/taxonomy facts, but no status, closedAt or lifecycle reason. deriveReportIncidentBuckets counts detection rows and incident-ID sets.
- services/reports/src/services/reports.service.ts:347: readIncidentFacts uses Reports projection with alerts.incidents.changes.page.v2 and snapshot.v2; fallback reads the detection journal. Neither source requests lifecycle closure facts.
- services/alerts/src/models/alerts-incident-change.model.ts: AlertIncidentDetectionFacts and create/correct/reassign/delete operations describe detection facts, not incident lifecycle transitions.
- services/alerts/src/services/alerts-incident-changes.service.ts:87: appendInSession allocates a revision in the source transaction; readPage pins a watermark and detects gaps. readSnapshot (from line 225) snapshots actual linked Alert rows and computes baselineComplete; its selected fields contain no incident closure state.
- services/alerts/src/app.service.ts:595–629: canonical open/observe route actual detection creation through create. The journal/change append path is around lines 1796–1847. closeRuleEpisode at line 631 instead transactionally updates the incident status, closedAt, closeReason and close receipt/hash; it adds no detection. That distinction matches the approved Reports schema.

Line references describe the reviewed checkout and may move as parallel implementation continues.

## Remaining completeness and mutation obligations

Every actual detection open/observe must be journaled exactly once with its incident identity and corresponding detection change in the owner transaction. Duplicate canonical receipts must not create a new count. Reports must pin one owner watermark, apply a contiguous change sequence, and advance its projection/buckets/cursor atomically. Missing tails, resetRequired, overflow, incomplete baselines or unlinked owner alerts cannot become complete zero history.

Corrections to counted detection time, dimensions, taxonomy or incident membership still require the existing correct/reassign before/after feed. Deleting a counted detection requires delete evidence and removal from affected counts/buckets. A lifecycle-only close changes none of those facts and therefore requires none of those detection mutations. If a future close operation additionally corrects counted facts, only that real fact mutation must enter the existing feed.

Retention authority remains distinct from linked-row completeness: a baselineComplete retained snapshot does not by itself establish that an arbitrary historical 84-day window has no deleted/expired observations. Forecast admission must retain its explicit complete local-day/coverage proof and frozen revision requirements.

## Future lifecycle metrics need their own authority

Open/closed/as-of incident counts, opened/closed-in-period counts, time-to-clear, episode duration, closure reasons, resolution rate, and lifecycle history are outside the approved detection projection. Before adding them, supply an authoritative lifecycle snapshot/change contract with stable incident identity, effective times, revision/completeness and correction/deletion semantics. Do not label the present grouped_incidents count as any of those metrics. No lifecycle schema or feed is requested merely to complete the present count tranche.

## Required test gates (not executed in this review)

1. Real owner open + observe + close: two actual detections, one unique incident; close and duplicate close leave all detection totals/buckets and forecast inputs unchanged.
2. Same incident observed on two local-calendar days: one whole-window incident, one incident in each relevant day, correct distinct detection totals. Closing on a third day creates no third-day detection.
3. Detection correction across day/site boundaries, incident reassignment and deletion update old/new membership and buckets exactly once; replay is inert.
4. Failure after owner detection write but before journal/change/cursor commit rolls back together; Reports projection/bucket/cursor abort and restart recover without gaps or double counts.
5. Incomplete/overflow/reset/missing-tail/retention-unknown input cannot pass completeness or forecast history gates; explicit empty complete window is distinguishable.
6. New-run source-mode reversal works; semantic divergence remains named/not_comparable where appropriate; old frozen reports and forecast inputs remain unchanged after closure or later source correction.

This decision closes only the question of whether a lifecycle feed is a prerequisite for the approved count metrics. It does not claim all-family R3 completion or waive source-mode, correction, persistence, rendering or browser verification.
