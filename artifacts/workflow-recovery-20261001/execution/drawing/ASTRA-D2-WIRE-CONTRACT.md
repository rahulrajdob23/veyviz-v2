# D2 wire boundary — Astra medium, 2026-10-02

Source judgment only; no implementation or test waiver. Complements ASTRA-D2-CONSUMER-RULING.md.

Keep legacy AiRuleMeasurementEvent HTTP schema and `{data:{accepted,event,criteria}}` unchanged. Existing V2 frame/result and named submit commands are reusable, but no V2 HTTP handler was found in the bounded source trace.

Add explicit `POST /api/topology/measurement-frames/v2`, single CanonicalCameraMeasurementFrameV2Schema, routed to `analytics.measurement-frame.submit`, returning `{data: MeasurementIngestOutcome}`. No silent arrays/batch support. Accepted means durably recorded; same event/payload duplicate, changed same identity conflict; rejection stable reason; timeout cannot fabricate acceptance.

Add optional backward-compatible fields, required for canonical activated execution: frame `projectionSeq`; observations `measurementBindingId`, `bindingRevisionId`, `bindingHash`; frame `ruleTargets: [{ruleId,ruleRevisionId,ruleHash}]` separate from optional ruleEvidence. Empty targets allows measurement-only acquisition. No new observation ID; use existing event/source identity plus normalized payload hash.

Analytics verifies authenticated tenant/camera, camera projection and calibration, enabled compatible binding revision/hash, canonical geometry relationship resolved from projection maps, target revision/hash/enabled/review status and necessary observations. Only explicit targets evaluate; shared geometry cannot supply missing observations or targets. Projection sequence is independent from legacy topology cursor. Legacy canonical derivatives still need legacy criteria/hash/cursor checks plus explicit owner-only canonical correlation; ordinary legacy behavior stays unchanged.

Line counters require real timestamped history, epoch/reset and complete-window evidence for rolling incidents. Individual dwell stays unavailable until qualifying counts are threshold-bound or per-subject evidence is reviewed/tested. Aggregate max dwell + subjects does not prove individual dwell. General confidence/LPR actions require actual appropriate evidence.

Add stable rejection reasons for unavailable/stale configuration, revision/hash mismatch, unknown/disabled targets and unsupported evidence/capability. Missing execution correlation cannot become accepted legacy-compatible execution.

Exact extra wire ownership: Gateway existing measurement controller/service/spec, machine-ingest guard/spec and permission mapping/service-client-only/camera scope, oidc.guard.ts route exemption, shared V2/schema tests plus contracts/catalog regeneration. Reuse `topology.ai_rule_measurements.ingest`; no human-session or internal-token fallback. Existing Topology/Analytics leases remain.

Required checks: unchanged legacy envelope; explicit siblings; stale/mismatched revision/hash/calibration/sequence; unauthorized tenant/camera; missing binding identity; empty-target measure-only; duplicate/conflict; persisted acknowledgment replay; epoch change; insufficient dwell rejection with no incident.
