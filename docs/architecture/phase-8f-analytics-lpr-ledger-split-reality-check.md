# Phase 8F - Analytics, LPR, And Operations Ledger Split Reality Check

## Objective

Phase 8F maps current analytics-core, LPR/LNPR, and operations-ledger coupling before any source extraction. It records routes, internal commands, models, Redis streams, gateway paths, dashboard usage, ownership violations, target split, split risks, and remediation order.

Phase 8F is read-only for source and live systems. No DB mutation, Redis mutation, deploy, production change, package change, gateway source change, or analytics source change occurred.

## Evidence Scope

- `services/api-gateway/src`
- `services/analytics/src`
- `apps/web`

The required probes were run against those paths:

- `rg -n "analytics|lnpr|lpr|ledger|operations" services/api-gateway/src services/analytics/src apps/web`
- `rg -n "@MessagePattern|client\\.send|XADD|Redis|redis|analytics:|lnpr|lpr|ledger" services/analytics/src services/api-gateway/src`
- `rg -n "Lpr|LNPR|OperationsLedger|Perimeter|Footfall|Vehicle|Purpose|Policy" services/analytics/src services/api-gateway/src`

## Current Analytics Core Surface

Gateway routes:

- `GET /api/analytics/perimeters`
- `GET /api/analytics/history`
- `GET /api/analytics/kpis`
- `GET /api/analytics/global-kpis`
- `GET /api/analytics/tree-grid`
- `GET /api/analytics/units/:id/history`
- `GET /api/analytics/trends`
- `GET /api/analytics/floor-traffic`
- `GET /api/analytics/infrastructure`
- `GET /api/analytics/leaderboards`
- `GET /api/analytics/hot-cold-zones`
- `GET /api/analytics/conversion`
- `GET /api/analytics/directory`
- `DELETE /api/analytics/perimeters/:id`
- `POST /api/analytics/reset/:cameraId`

Internal commands:

- `analytics.perimeters`
- `analytics.history`
- `analytics.kpis`
- `analytics.global_kpis`
- `analytics.tree_grid`
- `analytics.unit_history`
- `analytics.trends`
- `analytics.floor_traffic`
- `analytics.infrastructure`
- `analytics.leaderboards`
- `analytics.hot_cold_zones`
- `analytics.conversion`
- `analytics.directory`
- `analytics.delete_perimeter`
- `analytics.reset_camera`
- `analytics.ai_rule_measurements.ingest`

Models and collections:

- `PerimeterEntity -> perimeters`
- `PerimeterEventEntity -> perimeter_events`
- `CameraEntity -> cameras`
- `AgentEntity -> agents`
- `ZoneEntity -> zones`
- `AlertEntity -> alerts`

Redis streams:

- `analytics:perimeter` through `PERIMETER_STREAM_KEY`
- `analytics:footfall` through `FOOTFALL_STREAM_KEY`
- Optional unified stream through `ANALYTICS_STREAM_KEY`

Dashboard usage:

- The analytics page reads KPI, infrastructure, trend, leaderboards, hot/cold, conversion, directory, and unit-history endpoints.
- The analytics page consumes websocket envelopes with `kind: "analytics_update"`.
- Inventory reads and deletes perimeters through `/web-api/analytics/perimeters`.
- `apps/web/components/analytics/camera-analytics-panel.tsx` references `/api/analytics/camera-analytics/:id`, but that route was not found in the API gateway analytics controller evidence. Treat this as an API inventory gap before extraction.

## Current LPR And LNPR Surface

Gateway routes:

- `GET /api/analytics/lnpr-events`
- `GET /api/analytics/lnpr-stats`
- `GET /api/analytics/lpr-visit-sessions`
- `GET /api/analytics/lpr-visit-sessions/:id`
- `GET /api/analytics/lpr-visit-summary`
- `POST /api/lpr/recognitions`
- `GET /api/lpr/vehicle-policies`
- `POST /api/lpr/vehicle-policies`
- `PUT /api/lpr/vehicle-policies/:id`
- `DELETE /api/lpr/vehicle-policies/:id`
- `GET /api/lpr/purposes`
- `PUT /api/lpr/purposes`
- `POST /api/lpr/visit-sessions/rebuild`
- `POST /api/lpr/visit-sessions/:id/visitor-log`
- `POST /api/lpr/visit-sessions/:id/authority-flag`

Internal commands:

- `analytics.lnpr_events`
- `analytics.lnpr_stats`
- `analytics.lpr_visit_sessions`
- `analytics.lpr_visit_session`
- `analytics.lpr_visit_summary`
- `analytics.lpr_vehicle_policies.list`
- `analytics.lpr_vehicle_policies.upsert`
- `analytics.lpr_vehicle_policies.delete`
- `analytics.lpr_purposes.list`
- `analytics.lpr_purposes.replace`
- `analytics.lpr_visit_sessions.visitor_log`
- `analytics.lpr_visit_sessions.authority_flag`
- `analytics.lpr_recognitions.ingest`
- `analytics.lpr_visit_sessions.rebuild`

Models and collections:

- `LnprEventEntity -> lnpr_events`
- `LprVisitSessionEntity -> lpr_visit_sessions`
- `LprVehiclePolicyEntity -> lpr_vehicle_policies`
- `LprPurposeEntity -> lpr_purpose_catalog`
- `CameraEntity -> cameras`
- `AgentEntity -> agents`
- `ZoneEntity -> zones`

Redis streams:

- `analytics:lnpr` through `LNPR_STREAM_KEY`

Dashboard usage:

- The LNPR page manages policies, visitor logs, and authority flags through `/api/lpr`.
- `apps/web/hooks/use-lnpr.ts` reads LPR visit sessions, stats, summary, policies, and purposes.
- The LNPR hook requests websocket tickets with scope `lnpr` and consumes `lnpr_update` envelopes.
- The analytics page displays LPR summary cards by reading LNPR stats and visit summary.

## Current Operations Ledger Surface

Gateway routes:

- `GET /api/operations-ledger/events`
- `GET /api/operations-ledger/exceptions`
- `GET /api/operations-ledger/exceptions/:id`
- `POST /api/operations-ledger/events/:id/review`
- `POST /api/operations-ledger/exceptions/:id/decision`
- `GET /api/operations-ledger/areas`
- `GET /api/operations-ledger/rules`
- `GET /api/operations-ledger/rule-templates`
- `GET /api/operations-ledger/rule-instances`
- `POST /api/operations-ledger/rule-instances`
- `PUT /api/operations-ledger/rule-instances/:id`
- `GET /api/operations-ledger/contexts`
- `POST /api/operations-ledger/contexts`
- `PUT /api/operations-ledger/contexts/:id`
- `GET /api/operations-ledger/camera-capabilities`
- `GET /api/operations-ledger/evidence-health`
- `PUT /api/operations-ledger/camera-capabilities/:cameraId`
- `GET /api/operations-ledger/area-camera-mappings`
- `GET /api/operations-ledger/report-data`
- `POST /api/operations-ledger/reports`
- `GET /api/operations-ledger/reports/:id`

Internal commands:

- `operations.ledger.events`
- `operations.ledger.events.review`
- `operations.ledger.exceptions.get`
- `operations.ledger.exceptions.decision`
- `operations.ledger.areas`
- `operations.ledger.rules`
- `operations.ledger.rule_templates`
- `operations.ledger.rule_instances.create`
- `operations.ledger.rule_instances.update`
- `operations.ledger.contexts`
- `operations.ledger.contexts.create`
- `operations.ledger.contexts.update`
- `operations.ledger.camera_capabilities`
- `operations.ledger.evidence_health`
- `operations.ledger.camera_capabilities.update`
- `operations.ledger.area_camera_mappings`
- `operations.ledger.report_data`
- `operations.ledger.reports.create`
- `operations.ledger.reports.get`

Models and collections:

- `OperationsLedgerSettingsEntity -> operations_ledger_settings`
- `OperationsIngestionCheckpointEntity -> operations_ingestion_checkpoints`
- `OperationsDeadLetterEntity -> operations_dead_letters`
- `OperationsCalibrationSyncEntity -> operations_calibration_sync`
- `OperationsObservationEntity -> operations_observations`
- `OperationsAreaEntity -> operations_areas`
- `OperationsAreaCameraMappingEntity -> operations_area_camera_mappings`
- `OperationsRuleEntity -> operations_rules`
- `OperationsFinancialBasisEntity -> operations_financial_basis`
- `OperationsContextEntity -> operations_contexts`
- `OperationsCameraCapabilityEntity -> operations_camera_capabilities`
- `OperationsEvidenceHealthSnapshotEntity -> operations_evidence_health_snapshots`
- `OperationsLedgerEventEntity -> operations_ledger_events`
- `OperationsEscalationEntity -> operations_escalations`
- `OperationsNotificationAttemptEntity -> operations_notification_attempts`
- `OperationsRetentionPolicyEntity -> operations_retention_policies`
- `OperationsIdentityEnableRequestEntity -> operations_identity_enable_requests`
- `OperationsReportEntity -> operations_reports`
- `OperationsAuditLogEntity -> operations_audit_logs`

Redis streams:

- No dedicated operations-ledger Redis stream was found.
- Current derivation happens inside analytics runtime from perimeter, footfall, and AI-rule measurement events, with operations idempotency stored in operations checkpoint collections.

Dashboard usage:

- The operations-ledger page gates and renders the operations-ledger workspace.
- `apps/web/lib/operations-ledger.ts` wraps `/web-api/operations-ledger` event, exception, rule, context, capability, evidence-health, mapping, report-data, and report endpoints.
- The workspace loads ledger data and performs review, decision, setup, capability, and report actions.

## Ownership Violations

- Operations ledger service is registered inside `services/analytics/src/modules/analytics.module.ts`; target owner is `operations-ledger-service`.
- Operations-ledger RPC commands are handled by `services/analytics/src/domains/analytics/analytics.controller.ts`; target owner is `operations-ledger-service`.
- LPR RPC workflows use the `analytics.*` command namespace; target owner is `lpr-service`.
- LPR runtime shares `services/analytics/src/services/analytics.service.ts`; target owner is `lpr-service`.
- Operations ledger consumes analytics batches in-process through an optional analytics runtime injection; target contract should be explicit analytics-core and LPR events consumed by `operations-ledger-service`.
- `services/analytics/src/modules/shared-domain-imports.ts` registers analytics, LPR, operations, topology registry, and alert models together; target owner is per-service model registration.

## Target Split

Target services:

- `analytics-core-service`
- `lpr-service`
- `operations-ledger-service`

`analytics-core-service` owns occupancy and footfall Redis consumers, perimeters, perimeter events, analytics read APIs, `analytics_update` websocket envelopes, and non-LPR AI-rule measurement ingestion until a versioned measurement contract exists.

`lpr-service` owns LNPR Redis consumption, service-client `/api/lpr/recognitions` ingest, LNPR events, visit sessions, vehicle policies, purposes, `lnpr_update` websocket envelopes, and LPR policy/session commands.

`operations-ledger-service` owns operations-ledger routes, command namespace, model collections, rule evaluation, checkpoints, evidence health, reports, reviews, decisions, and event derivation from explicit analytics-core and LPR domain events.

## Split Priority

1. `lpr-service`: LPR already has distinct routes, permissions, Redis stream, websocket scope, collections, and external service-client ingest.
2. `operations-ledger-service`: operations ledger has a large dedicated data model and API surface, but depends on analytics batch derivation and calibration correlation.
3. `analytics-core-service`: once LPR and ledger boundaries are explicit, analytics core can keep occupancy/footfall and shared analytics reads without carrying mixed concerns.

## One-Day Possible Fixes

- Create service-boundary documentation and command ownership tables without changing source.
- Add contract tests that assert LPR and operations-ledger command names remain stable during extraction planning.
- Inventory web references that still use `/api/analytics` for LPR data and decide whether future LPR reads should move to `/api/lpr`.
- Record the `/api/analytics/camera-analytics/:id` frontend reference as an API inventory gap to resolve before split execution.
- Define versioned analytics-core to operations-ledger event envelopes for perimeter, footfall, and AI-rule measurement derivation.

## Post-One-Day Extraction Phases

1. 8F.1 LPR command namespace and read/write facade.
2. 8F.2 LPR runtime extraction.
3. 8F.3 Operations ledger event contract.
4. 8F.4 Operations ledger service extraction.

## Risks

- High: LPR split can break service-client mTLS ingest at `/api/lpr/recognitions` if guard purpose mapping or bootstrap endpoints drift.
- High: operations ledger extraction can duplicate or drop ledger events without a replay-safe event contract and checkpoint migration.
- Medium: web still reads LPR visit data through `/api/analytics` routes, so route moves require compatibility shims.
- Medium: shared camera, agent, zone, and site metadata are read by all three domains and need a stable topology contract.
- Medium: websocket scopes `analytics` and `lnpr` are already distinct, but publisher ownership and ticket routing must be preserved.
- Low: operations-ledger tenant menu gating and permission aliases are well separated but must remain aligned with extracted service permissions.

## Blockers

- No source extraction is approved in Phase 8F.
- No live Redis, DB, deployment, package, gateway, or production mutation is approved in Phase 8F.
- Operations-ledger event contract and replay/idempotency proof are missing.
- LPR compatibility plan for `analytics.*` command names and `/api/analytics` LPR reads is missing.

## What Was Not Changed

No live mutation occurred. No source mutation occurred outside the owned Phase 8F docs, artifact, checker, and checker test. No analytics source, API gateway source, DB data, Redis data, deployment manifest, production configuration, package file, Secret Manager value, IAM binding, Docker image, Kubernetes resource, or runtime service was changed.

## Rollback Note

Rollback is git revert of this Phase 8F commit if the artifact, report, checker, or test is incorrect.

## Audit Criteria

Approve Phase 8F when the JSON artifact, Markdown report, checker, and checker test exist; `liveMutationPerformed=false`; source mutation is limited to owned docs/artifacts/checkers; the three target services are listed; analytics-core, LPR, and operations-ledger routes, commands, models, Redis streams, gateway paths, dashboard usage, ownership violations, target split, split priority, risks, blockers, one-day fixes, and post-one-day extraction phases are documented; `productionReady=false`; secret-looking fragments are absent; architecture/contracts/security validation commands pass or any blocker is reported; and the commit is pushed.
