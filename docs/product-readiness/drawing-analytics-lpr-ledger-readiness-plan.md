# Drawing, Analytics, LPR, Ledger Product Readiness Plan

Date: 2026-07-02
Branch: `codex/product-readiness-orchestrator`

## Goal

Make the product examples real in the UI and test suite without route breaks,
service extraction, production config mutation, live data mutation, or
unapproved DB migrations.

Product truth:

- AI sends facts. Hub decides business meaning.
- Alert taxonomy is not provenance.
- Taxonomy defines type, category, severity, tags, and routing.
- Provenance defines camera, rule, geometry, calibration, criteria, measurement,
  and evidence lineage.
- One-time LPR visit approval must not silently change global plate policy.
- Forensics is a job submission and results viewer for an external AI processor;
  Hub must not pretend processor work happened when the processor is disabled.

## Non-Negotiable Guardrails

- Keep existing public routes:
  - `/analytics`
  - `/alerts`
  - `/lnpr`
  - `/operations-ledger`
  - `/forensics`
  - `/api/lpr/*`
  - `/api/operations-ledger/*`
  - `/api/forensics/*`
  - `/api/alerts/*`
  - `/api/analytics/*`
- Do not switch API Gateway traffic.
- Do not extract services in this phase.
- Do not mutate production config or live data.
- Do not add DB migrations unless the coordinator approves an ADR first.
- Prefer additive optional fields over breaking schema changes.
- Preserve existing `analytics.*`, `operations.ledger.*`, and `/api/lpr`
  compatibility.
- Keep new behavior tenant-scoped, permission-gated, and test-covered.
- Stop and write an ADR before any required service boundary, route rename, or
  durable schema/index change.

## Current Read-Only Findings

### Queue, AI Rules, Alerts, Analytics

Exists today:

- Queue measurement ingest supports `queue_data` with `intent: queue_zone`,
  `queueDepth`, `occupancy`, and `subjectCount`.
- Provenance fields exist in AI-rule ingest or criteria contracts:
  `ruleId`, `geometryId`, `calibrationVersion`, `criteriaHash`,
  `criteriaRevisionId`, `topologyCursor`, and `eventId`.
- Analytics creates AI-rule alert types including
  `ai_rule_queue_threshold`, `ai_rule_dwell_threshold`, and
  `ai_rule_restricted_presence`.
- Alerts store `payload.aiRule`, and web summary helpers already format queue
  depth, thresholds, and criteria hash.

Missing or partial:

- Product language asks for `ruleIntent`; current payloads use `intent`.
- Alerts detail lacks a structured provenance block.
- Alerts CSV/export omits AI-rule provenance fields.
- Analytics lacks a first-class `Queue breaches today` card and
  rule/geometry/intent filters.
- Reports aggregate alert types but do not yet provide per-alert provenance
  sections.

Primary files:

- `libs/shared/src/domain/ai-rule-measurements.ts`
- `libs/shared/src/domain/ai-rule-criteria.ts`
- `services/topology/src/services/ai-rule-criteria.service.ts`
- `services/api-gateway/src/api/topology/ai-rule-measurements.service.ts`
- `services/analytics/src/services/analytics.service.ts`
- `services/alerts/src/app.service.ts`
- `apps/web/app/[locale]/alerts/page.tsx`
- `apps/web/lib/ai-rule-alert-summary.ts`
- `apps/web/lib/alerts-export.ts`
- `apps/web/app/[locale]/analytics/page.tsx`
- `services/reports/src/services/reports.service.ts`

### LPR Visits, Policy, Settings

Exists today:

- Vehicle policy modes exist:
  `unconfigured`, `log_only`, `monitor`, `restrict`, `auto_allow`.
- API supports `GET`, `POST`, `PUT`, and `DELETE`
  `/api/lpr/vehicle-policies`.
- Visit sessions support `visitorLog` through
  `POST /api/lpr/visit-sessions/:id/visitor-log`.
- Authority flagging exists through
  `POST /api/lpr/visit-sessions/:id/authority-flag`.
- Settings supports LPR purpose catalog and alert taxonomy mapping.

Missing or partial:

- No first-class one-time visit decision API for `denied_entry`,
  `authorized_once`, `authorized_by_manager`, `false_read`, `escalated`,
  or `resolved`.
- `operatorActions` are not exposed as a clear decision history contract.
- Authority flagging is not enough to represent all visit decisions.
- UI adjacency between policy and visit actions can lead users to change global
  plate policy for one-time outcomes.
- Shared `LprVehiclePolicy` omits some persisted/UI fields such as
  `alertOnDetection`, `automateGateAccess`, and `restrictEntry`.

Primary files:

- `apps/web/app/[locale]/lnpr/page.tsx`
- `apps/web/hooks/use-lnpr.ts`
- `apps/web/lib/lnpr.ts`
- `services/api-gateway/src/api/lpr/lpr.controller.ts`
- `services/api-gateway/src/dto/lpr.dto.ts`
- `services/analytics/src/domains/lpr/lpr.controller.ts`
- `services/analytics/src/domains/lpr/lpr.commands.ts`
- `services/analytics/src/models/lpr-visit-session.model.ts`
- `services/analytics/src/models/lpr-vehicle-policy.model.ts`
- `services/analytics/src/models/lpr-purpose.model.ts`
- `libs/shared/src/types.ts`
- `libs/shared/src/domain/alert-type.ts`

### Operations Ledger And Governance

Exists today:

- Ledger decisions exist through `reviewEvent` and `decideException`.
- Ledger event idempotency uses `tenantId + idempotencyKey`.
- Ingestion checkpoints use `sourceStreamName/sourceMessageId`.
- Analytics-ledger derivation has dead-letter handling for malformed or stale
  calibration-correlated events.
- Operation contexts support `maintenance_override`, `room_booking`,
  `active_shoot`, and `shift`.

Missing or partial:

- Versioned event names are not first-class schemas yet:
  `analytics.queue_threshold_breached.v1`,
  `analytics.restricted_zone_presence.v1`,
  `lpr.plate_recognized.v1`,
  `lpr.policy_matched.v1`,
  `operations.ledger.decision_recorded.v1`,
  `drawing.calibration_published.v1`, and
  `drawing.calibration_readiness_changed.v1`.
- Owner service still delegates much behavior to analytics.
- Decision recording is audit-backed but not emitted as
  `operations.ledger.decision_recorded.v1`.
- Context recurrence and precedence exist in schema but are not deeply enforced.
- Queue/restricted events become alerts and analytics records, but the
  replay-safe ledger boundary is implicit.

Primary files:

- `libs/shared/src/domain/operations-ledger.ts`
- `libs/shared/src/domain/camera-calibration.ts`
- `services/analytics/src/services/operations-ledger.service.ts`
- `services/analytics/src/services/operations-ledger-rule-engine.ts`
- `services/operations-ledger/src/contracts/operations-ledger-command-contracts.ts`
- `services/operations-ledger/src/outbox/operations-ledger-outbox.store.ts`
- `services/api-gateway/src/api/operations-ledger/operations-ledger.controller.ts`
- `apps/web/components/operations-ledger/operations-ledger-workspace.tsx`

### Forensics UI And AI Processor Contract

Exists today:

- `POST /api/forensics/searches` starts forensics jobs.
- `GET /api/forensics/searches/:id` reads status/results.
- Callback routes update tasks, results, errors, and evidence.
- Processor adapter refuses redirects, enforces allowlists, uses tenant headers,
  supports bearer token file sources, and writes callback URLs.
- Backend returns `503` when `FORENSICS_PROCESSOR_ENABLED` is false.

Missing or partial:

- Forensics UI appears to show processor-disabled startup as a generic error,
  not as a first-class disabled processor state.
- No list/history route was found for searches.
- Live processor activation and callback canary evidence remain external
  blockers; do not claim live AI is production-active without that evidence.

Primary files:

- `services/api-gateway/src/api/forensics/forensics.controller.ts`
- `services/api-gateway/src/api/forensics/forensics.service.ts`
- `services/api-gateway/src/api/forensics/client-principal.guard.ts`
- `services/forensics/src/domains/forensics/forensics.controller.ts`
- `services/forensics/src/domains/forensics/forensics.service.ts`
- `services/forensics/src/services/processor-adapter.service.ts`
- `services/forensics/src/workers/forensics-dispatch.worker.ts`
- `services/forensics/src/callbacks/forensics-callback-event.ts`
- `apps/web/app/[locale]/forensics/page.tsx`
- `apps/web/components/forensics/forensics-workspace.tsx`

## Workstreams

### 1. Product Readiness Orchestrator

Branch: `codex/product-readiness-orchestrator`

Responsibilities:

- Maintain this readiness plan.
- Maintain the product truth table.
- Maintain the no-architecture-drift checklist.
- Freeze file ownership before implementation branches start.
- Review PRs for no route breaks, no service extraction, and no production
  mutation.

Deliverables:

- `docs/product-readiness/drawing-analytics-lpr-ledger-readiness-plan.md`
- `docs/product-readiness/product-truth-table.md`
- `docs/product-readiness/no-architecture-drift-checklist.md`

Acceptance:

- Every claim is labeled `Exists today`, `Partly exists`, `Missing`,
  `Deferred`, or `Out of scope`.
- Every workstream has file ownership, test targets, and stop conditions.

### 2. Queue / AI-Rule Analytics And Alerts

Branch: `codex/ai-rule-queue-alerts-analytics`

Build:

- `Queue breaches today` card in Analytics.
- Queue/rule filters by site, floor, zone, camera, rule intent, rule ID,
  geometry ID, calibration version, and date range where available.
- Structured alert detail provenance panel for `payload.aiRule`.
- Alerts export columns for rule intent, rule ID, geometry ID, calibration
  version, criteria hash, threshold, and measured value.

Implementation notes:

- Keep existing payload `intent` as source truth.
- Display/export as `ruleIntent` when product language needs that label.
- Avoid new indexes unless backend nested-provenance search becomes a required
  acceptance gate.

Tests:

- Add export tests for provenance columns.
- Add UI test for alert detail provenance panel.
- Add Analytics page test for queue-breach card/filter.
- Run focused tests:
  - `pnpm --filter @veyviz/web test -- ai-rule-alert-summary`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/alerts-tags.spec.ts --project=chromium`
  - `pnpm --filter @veyviz/analytics test -- analytics.service.spec.ts`

### 3. LPR Visit Decision Workflow

Branch: `codex/lpr-visit-decisions-policy-workflow`

Build:

- Add first-class visit decisions:
  `denied_entry`, `authorized_once`, `authorized_by_manager`, `false_read`,
  `escalated`, and `resolved`.
- Add optional approval fields:
  `approvedByName`, `approvedByRole`, `approvalNote`, and
  `approvalExpiresAt`.
- Keep one-time decisions separate from global vehicle policy.
- Add an explicit `Also update plate policy` action only for users with
  `lpr.policies.write`.
- Connect decision outcomes to Operations Ledger audit/decision records.

Implementation notes:

- Prefer appending decision history to existing visit session shape if it can
  stay additive.
- Stop for ADR if durable schema/index migration is required.

Tests:

- DTO validation for visit decision enum/body.
- Analytics test proving decision append does not mutate
  `lpr_vehicle_policies`.
- Web E2E proving `authorized once` does not fire vehicle-policy API requests.
- Run focused tests:
  - `pnpm --filter @veyviz/web test -- lnpr`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/lnpr.spec.ts --project=chromium`
  - `pnpm --filter @veyviz/api-gateway test -- lpr.controller`
  - `pnpm --filter @veyviz/analytics test -- analytics-queries`

### 4. LPR Settings And Policy Registry

Branch: `codex/lpr-settings-policy-registry`

Build:

- Keep Product Settings focused on purpose catalog, alert taxonomy, and default
  policy behavior.
- Evaluate an admin-only Vehicle Policy Registry table in Settings.
- Do not move day-to-day operator visits out of `/lnpr`.

Acceptance:

- Settings configures defaults and taxonomy.
- LPR page handles day-to-day visits and visit decisions.
- Global vehicle policy remains explicit admin action.

Tests:

- Settings unit/E2E coverage that purpose catalog and taxonomy remain separate
  from visit decisions.
- Permission tests for admin-only registry action if added.
- `node --test tools/quality/settings-ux-contract.test.mjs`

### 5. Operations Ledger Event Contract

Branch: `codex/operations-ledger-event-contract`

Build:

- Add versioned event envelope types:
  - `analytics.queue_threshold_breached.v1`
  - `analytics.restricted_zone_presence.v1`
  - `lpr.plate_recognized.v1`
  - `lpr.policy_matched.v1`
  - `operations.ledger.decision_recorded.v1`
  - `drawing.calibration_published.v1`
  - `drawing.calibration_readiness_changed.v1`
- Envelope fields:
  `eventId`, `eventType`, `tenantId`, `sourceService`, `occurredAt`,
  `receivedAt`, `schemaVersion`, `dedupeKey`, `sourceEventId`,
  `payloadHash`, `correlation`, `measurement`, and `evidence`.
- Add idempotency tests so repeated source events create one ledger exception.
- Add dead-letter tests for missing tenant, camera, rule, and calibration
  fields.

Implementation notes:

- Do not introduce JetStream, CQRS, or service extraction in this phase.
- Keep contracts additive and compatible with current analytics-ledger
  derivation.

Tests:

- Contract tests for event names and schema.
- Replay/idempotency tests for duplicate `sourceStreamName/sourceMessageId`.
- Dead-letter tests for malformed queue/restricted/LPR/calibration events.
- Run:
  - `pnpm --filter @veyviz/analytics test`
  - `pnpm --filter @veyviz/operations-ledger test`

### 6. After-Hours Governance And Reduced False Escalation

Branch: `codex/after-hours-governance-contexts`

Build:

- Rule-engine fixtures:
  - restricted zone active after 8 PM;
  - detection at 11:30 PM without override creates exception;
  - detection at 11:30 PM with maintenance override is authorized, suppressed,
    or lowered per policy;
  - weak evidence marks `evidence needs review`.
- Expand rule-engine tests for recurrence and precedence if existing schema is
  already sufficient.

Tests:

- `operations-ledger-rule-engine` tests for schedules, maintenance override,
  shift/booking/active-shoot context, evidence health, and human decision trail.
- Web E2E for operations ledger context visibility.

### 7. Forensics UI-To-AI Contract

Branch: `codex/forensics-ai-contract-readiness`

Build:

- Show first-class UI states:
  `queued`, `running`, `done`, `error`, and `processor disabled`.
- Keep job submission source fields explicit:
  source type, camera, recording, time range, tenant/site/camera scope, and
  search parameters.
- Display callback result evidence and error details without claiming live AI
  when the processor is disabled.

Tests:

- Backend tests for disabled processor `503`, queued dispatch, callback
  transitions, and partial success.
- UI tests for processor-disabled banner/error copy and task state rendering.
- Existing:
  - `pnpm --filter @veyviz/forensics test`
  - `pnpm --filter @veyviz/api-gateway test -- forensics`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/forensics.spec.ts --project=chromium`

### 8. End-To-End Product UAT

Branch: `codex/product-readiness-e2e-uat`

Build UAT chains:

1. Draw queue zone -> AI-rule alert -> Analytics queue count -> Ledger
   exception -> Resolve.
2. LPR plate detected -> policy restrict -> LPR alert -> Guard denied entry ->
   Ledger decision.
3. LPR restricted plate -> manager authorized once -> policy unchanged ->
   Ledger proof.
4. Restricted zone after hours -> no override -> exception.
5. Restricted zone after hours -> maintenance override -> reduced escalation.
6. Alert detail shows taxonomy plus provenance.
7. Report/export includes decisions and provenance.

Tests:

- Add specs under `apps/web/tests/e2e/product-readiness`.
- Reuse existing golden seed/runbook when possible.
- Prove no cross-tenant leakage and no permission bypass.

## Merge Order

1. Product readiness orchestrator docs/checklists.
2. Operations Ledger event contract types/tests.
3. LPR visit decisions.
4. LPR Settings and optional policy registry.
5. Queue/AI-rule alerts and analytics.
6. After-hours governance contexts.
7. Forensics UI contract.
8. E2E/UAT matrix updates.
9. Final no-architecture-drift check.
10. Final product readiness summary.

## Stop Conditions

Stop and write an ADR/proposal before coding if a workstream requires:

- public route rename;
- API Gateway traffic switch;
- new service extraction;
- DB migration or new unique/index strategy;
- production config mutation;
- live data mutation;
- Secret Manager, DNS, Helm production values, or Terraform change;
- permission model rewrite instead of additive permission checks.
