# Current Boundary Inventory

This document records the Phase 0 architecture baseline. It is a review artifact, not a runtime change.

## Evidence Sources

- `artifacts/architecture/latest/architecture-inventory.json`
- `artifacts/architecture/latest/architecture-inventory.md`
- `services/api-gateway/src/api-domain.module.ts`
- `services/api-gateway/src/common/internal-tcp-client.ts`
- `services/analytics/src/domains/analytics/analytics.controller.ts`
- `services/analytics/src/modules/shared-domain-imports.ts`
- `services/topology/src/domains/topology/topology.controller.ts`
- `services/topology/src/domains/topology/redis-publisher-access.controller.ts`
- `services/topology/src/modules/topology.module.ts`
- `services/topology/src/modules/shared-domain-imports.ts`
- `deploy/k8s/base/platform-core/api-gateway-core/configmap.yaml`
- `deploy/k8s/base/platform-core/api-gateway-core/deployment.yaml`
- `docs/external-service-ingest-spec.md`
- `docs/ai-service-hub-integration-manual.md`
- `docs/external-service-ingest-guide.md`
- `docs/gke-ai-service-integration-bible.md`
- `docs/premium-shared-tenant-catalog.md`

## Service Packages

The generated inventory found 14 deployable service or app packages:

| Service                   | Path                                 | Package                             | Notes                                                                                                    |
| ------------------------- | ------------------------------------ | ----------------------------------- | -------------------------------------------------------------------------------------------------------- |
| alerts                    | `services/alerts`                    | `@veyviz/alerts`                    | Alerts and alert-type commands.                                                                          |
| analytics                 | `services/analytics`                 | `@veyviz/analytics`                 | Analytics, LPR/LNPR, AI-rule measurement ingest, and operations-ledger commands.                         |
| api-gateway               | `services/api-gateway`               | `@veyviz/api-gateway`               | Public API, auth, machine-ingress, WebSocket, and internal TCP client orchestration.                     |
| forensics                 | `services/forensics`                 | `@veyviz/forensics`                 | Forensics search and callback ingest commands.                                                           |
| integration-dispatcher    | `services/integration-dispatcher`    | `@veyviz/integration-dispatcher`    | Integration dispatch process with Mongo usage.                                                           |
| mqtt-bridge               | `services/mqtt-bridge`               | `@veyviz/mqtt-bridge`               | Bridge package with Dockerfile but no `src/main.ts`.                                                     |
| recordings                | `services/recordings`                | `@veyviz/recordings`                | Recording list, ingest, delete, and signed URL commands.                                                 |
| reports                   | `services/reports`                   | `@veyviz/reports`                   | Report generation, template, upload, and settings commands.                                              |
| runtime-config-controller | `services/runtime-config-controller` | `@veyviz/runtime-config-controller` | Runtime configuration control plane.                                                                     |
| runtime-config-refresher  | `services/runtime-config-refresher`  | `@veyviz/runtime-config-refresher`  | Runtime configuration refresh worker.                                                                    |
| signaling                 | `services/signaling`                 | `@veyviz/signaling`                 | Signaling package with Dockerfile but no `src/main.ts`.                                                  |
| topology                  | `services/topology`                  | `@veyviz/topology`                  | Inventory, live state, device identity, service-client identity, IAM, legal, sync, and publisher access. |
| watchlist                 | `services/watchlist`                 | `@veyviz/watchlist`                 | Watchlist CRUD, policy, sync config, snapshot, changes, and alert-match ingest.                          |
| web                       | `apps/web`                           | `@veyviz/web`                       | Frontend app.                                                                                            |

## API Gateway Boundary

`api-gateway` is already split into route groups through `API_GATEWAY_ROUTE_GROUPS`, but route groups are deployment scoping, not full service extraction.

| Route group  | Observed responsibility                                                                                                                                                                                                                             |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core`       | Health, dashboard, live state reads, users, legal, WebSocket, RTSP auth, internal admin, media proof, device/service-client machine-ingress helpers, and shared platform APIs.                                                                      |
| `alerts`     | Alerts, alert types, media ingest paths, and alert-related heartbeats.                                                                                                                                                                              |
| `recordings` | Recording public APIs and recording media ingest helpers.                                                                                                                                                                                           |
| `watchlist`  | Watchlist CRUD, policy, sync config, snapshot, and delta APIs.                                                                                                                                                                                      |
| `forensics`  | Forensics search APIs and callback ingest.                                                                                                                                                                                                          |
| `reports`    | Report generation, upload, settings, template, and summary APIs.                                                                                                                                                                                    |
| `topology`   | Agents, cameras, sites, zones, polygons, features, live, device registry, service-client registry, Redis publisher access, topology sync, IAM, calibration, readiness, AI rule criteria, AI rule measurement validation, and related topology APIs. |
| `analytics`  | Analytics, LPR/LNPR, operations-ledger, and related KPI/reporting APIs.                                                                                                                                                                             |
| `all`        | Convenience mode that enables all route groups.                                                                                                                                                                                                     |

Gateway internal communication still relies on Nest TCP clients and string command names. `services/api-gateway/src/common/internal-tcp-client.ts` contains host/port configuration and fallback behavior that should be hardened before gateway calls are considered strict production service contracts.

## Phase 4A-C Runtime Health Boundary Status

Phase 4A-C adds the first runtime use of the shared health contract for `reports` and `api-gateway` only. `reports` now exposes internal TCP health handlers for `health.live`, `health.ready`, and `health.deep`; `api-gateway` now exposes HTTP health endpoints for `/health/live`, `/health/ready`, and `/health/deep`.

The existing `/api/health` compatibility route remains owned by the existing API health controller and must continue returning HTTP 200. The only public auth allowlist additions in this phase are the exact health paths `/health/live`, `/health/ready`, and `/health/deep`; no other route, tenant, permission, role, or legal-acceptance behavior changes.

This phase does not change Kubernetes probes, deployment manifests, production config, public ingress, tenant semantics, external service-client contracts, Redis contracts, mTLS contracts, or live QA resources. The dedicated 4A-C source checker verifies the three constant-based reports TCP health handlers directly.

## Phase 4A-F Readiness Evidence Status

Phase 4A-F records read-only QA evidence after the approved probe rollouts. API Gateway health endpoints returned HTTP 200, reports TCP health returned pass/pass/pass, and topology, alerts, and recordings TCP health returned pass/pass/warn. Kubernetes probe evidence confirms API Gateway uses `/health/live` and `/health/ready`, while reports, topology, alerts, and recordings use `health.live` and `health.ready`.

Phase 4A-F changes no service source, deployment manifest, public exposure, production config, tenant semantics, external contract, NATS, service mesh, CQRS, database, IAM, or secret. Health evidence remains metadata-only and does not query or print tenant data.

## Phase 4A-Y Health Readiness Closure Status

Phase 4A-Y closes the Phase 4A health/readiness architecture track. The closure records that health/readiness foundation, shared health contracts, runtime health for reports/API Gateway/topology/alerts/recordings, QA image rollout evidence, QA probe evidence, and deep tenant-safe readiness evidence are complete.

The closure is evidence-only and performs no live mutation. All application services remain ClusterIP-only, public QA ingress and production promotion remain separate explicit approvals, and NATS, service mesh, CQRS, observability rollout, DB expansion, and QA cleanup are deferred.

## Phase 4B-A QA Handoff Decision Status

Phase 4B-A adds the QA architecture handoff and deferred-track decision pack. It records safe read-only inspection commands, confirms QA remains ClusterIP-only with no ingress, retains qa-reports-mongo/topology-health-redis/qa-smoke-jwks for the current internal QA runtime, and keeps public ingress, cleanup, production, DB expansion, NATS, service mesh, CQRS, and observability unapproved.

## Phase 5A Recordings DB Opt-In Boundary Status

Phase 5A adds source-only, opt-in database resolution for recordings and updates the DB opt-in expansion gate to allow exactly reports and recordings. Recordings default behavior remains the legacy shared Mongo path unless `RECORDINGS_DATABASE_CONFIG_OPT_IN` is truthy. This phase performs no live mutation, deploy change, production promotion, shared Mongo fallback removal, tenant semantic change, external contract change, DB migration, DB user creation, or secret mutation.

## Phase 5B QA Recordings DB Opt-In Validation Status

Phase 5B validates the recordings DB opt-in resolver in QA only by patching `recordings-service` with a digest-pinned image, service-specific `RECORDINGS_*` metadata, and QA temporary Mongo secret-volume mappings. The rollout succeeded, recordings health live/ready passed, deep warned, and no production config, repo deployment manifest, public exposure, tenant/auth, external contract, DB migration, DB user, Secret Manager, IAM, NATS, or service mesh change occurred.

## Phase 5G DB Opt-In Track Closure Status

Phase 5G closes the reports plus recordings DB opt-in track. The only approved runtime DB opt-in services are `reports` and `recordings`; all other service DB opt-in runtime expansion remains blocked until a separate approval. The expansion decision is `hold`, no next DB opt-in service is approved, shared Mongo fallback removal remains blocked, and production promotion remains blocked.

This closure is documentation, artifact, and checker only. It performs no live mutation, Kubernetes mutation, Docker build or push, DB mutation, secret mutation, production mutation, service source change, deployment manifest change, tenant semantic change, external contract change, public exposure, NATS, service mesh, CQRS, or observability implementation.

## Phase 8Z Product Architecture Final Status

Phase 8Z records the final no-go status after the approved Phase 8B through 8I recovery bundle. The product architecture rework is not fully complete, production readiness is false, and production promotion is not approved.

The Phase 8Z packet confirms that recordings QA readiness was restored in Phase 8C, while API Gateway remains a critical choke point and alerts, analytics/LPR/operations-ledger, topology/device/runtime/legal, UI/E2E, security/load/backup/DR, and external AI/service-client regression evidence still need execution. This phase is documentation, artifact, and checker only; it performs no live mutation, service source change, deployment manifest change, production config change, public ingress change, NATS expansion, JetStream approval, or CQRS/Saga/read-model implementation.

## Phase 6A Observability Foundation Status

Phase 6A creates the observability foundation and runtime evidence plan only. It defines tenant-safe trace, log, metric, redaction, and forbidden telemetry rules; inventories current QA observability evidence gaps; and records that NATS and CQRS/Saga decisions remain blocked until observability evidence exists.

The read-only QA inspection observed the internal `veyviz-qa` runtime as ready and ClusterIP-only, with no ingress. Log tails were inspected in memory only and raw logs were not committed. No OpenTelemetry SDK, collector, exporter, sidecar, agent, tracing code, logging code, runtime env patch, service source change, deployment manifest change, live mutation, production change, NATS, CQRS, saga, read model, observability implementation, or service mesh was added.

## Internal Message Pattern Inventory

The generated inventory found 200 literal `@MessagePattern({ cmd: '...' })` handlers before Phase 4A-C and still reports 200 after Phase 4A-C because the new reports health handlers use shared command constants. The dedicated Phase 4A-C checker covers those constant-based health handlers.

| Handler file                                                                  | Count | Command names                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------- | ----: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services/alerts/src/domains/alerts/alerts.controller.ts`                     |    11 | `alert-types.backfill`, `alert-types.create`, `alert-types.delete`, `alert-types.list`, `alert-types.load-defaults`, `alert-types.update`, `alerts.create`, `alerts.ingest`, `alerts.list`, `alerts.notify`, `alerts.stats`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `services/analytics/src/domains/analytics/analytics.controller.ts`            |    49 | `analytics.ai_rule_measurements.ingest`, `analytics.conversion`, `analytics.delete_perimeter`, `analytics.directory`, `analytics.floor_traffic`, `analytics.global_kpis`, `analytics.history`, `analytics.hot_cold_zones`, `analytics.infrastructure`, `analytics.kpis`, `analytics.leaderboards`, `analytics.lnpr_events`, `analytics.lnpr_stats`, `analytics.lpr_purposes.list`, `analytics.lpr_purposes.replace`, `analytics.lpr_recognitions.ingest`, `analytics.lpr_vehicle_policies.delete`, `analytics.lpr_vehicle_policies.list`, `analytics.lpr_vehicle_policies.upsert`, `analytics.lpr_visit_session`, `analytics.lpr_visit_sessions`, `analytics.lpr_visit_sessions.authority_flag`, `analytics.lpr_visit_sessions.rebuild`, `analytics.lpr_visit_sessions.visitor_log`, `analytics.lpr_visit_summary`, `analytics.perimeters`, `analytics.reset_camera`, `analytics.tree_grid`, `analytics.trends`, `analytics.unit_history`, `operations.ledger.area_camera_mappings`, `operations.ledger.areas`, `operations.ledger.camera_capabilities`, `operations.ledger.camera_capabilities.update`, `operations.ledger.contexts`, `operations.ledger.contexts.create`, `operations.ledger.contexts.update`, `operations.ledger.events`, `operations.ledger.events.review`, `operations.ledger.evidence_health`, `operations.ledger.exceptions.decision`, `operations.ledger.exceptions.get`, `operations.ledger.report_data`, `operations.ledger.reports.create`, `operations.ledger.reports.get`, `operations.ledger.rule_instances.create`, `operations.ledger.rule_instances.update`, `operations.ledger.rule_templates`, `operations.ledger.rules`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `services/forensics/src/domains/forensics/forensics.controller.ts`            |     3 | `forensics.callbacks.ingest`, `forensics.searches.get`, `forensics.searches.start`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `services/recordings/src/domains/recordings/recordings.controller.ts`         |     5 | `recordings.delete`, `recordings.get`, `recordings.ingest`, `recordings.list`, `recordings.signed_url`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `services/reports/src/domains/reports/reports.controller.ts`                  |     9 | `report-settings.getEmails`, `report-settings.setEmails`, `reports.run`, `reports.send_attachment`, `reports.store_pdf`, `reports.summary`, `reports.template_data`, `reports.template_html`, `reports.upload`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `services/topology/src/domains/topology/redis-publisher-access.controller.ts` |     9 | `redis-publisher-access.acl-fragment`, `redis-publisher-access.ca-certificate`, `redis-publisher-access.create`, `redis-publisher-access.get`, `redis-publisher-access.handoff`, `redis-publisher-access.list`, `redis-publisher-access.reactivate`, `redis-publisher-access.revoke`, `redis-publisher-access.rotate-password`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `services/topology/src/domains/topology/topology.controller.ts`               |   103 | `agents.create`, `agents.delete`, `agents.health`, `agents.heartbeats.ingest`, `agents.list`, `ai-rule-criteria.activate`, `ai-rule-criteria.active-for-calibration`, `ai-rule-criteria.list`, `ai-rule-measurements.validate`, `camera-calibration-frame.create`, `camera-calibration-frame.get`, `camera-calibration-frame.image`, `camera-calibration-readiness.get`, `camera-calibration-readiness.ingest`, `camera-calibration.delete`, `camera-calibration.draft.save`, `camera-calibration.get`, `camera-calibration.publish`, `cameras.delete`, `cameras.list`, `cameras.registry`, `cameras.stream-policy.set`, `cameras.upsert`, `dashboard.events`, `dashboard.history`, `dashboard.snapshot`, `device.bootstrap-cert`, `device.bootstrap-token.issue`, `device.ca`, `device.certificate.active`, `device.certificate.revoke-active`, `device.certificates.list`, `device.csr`, `device.delete`, `device.enroll`, `device.get`, `device.list`, `device.mappings.add-agents`, `device.mappings.add-cameras`, `device.mappings.conflicts`, `device.mappings.get`, `device.mappings.remove-agent`, `device.mappings.remove-camera`, `device.mappings.replace`, `device.mappings.resolve`, `device.mappings.violations`, `device.rotate-cert`, `device.rtsp.publish-authorize`, `device.rtsp.publish-paths`, `features.create`, `features.delete`, `features.list`, `iam.allowed_cameras.resolve`, `iam.audit.list`, `iam.audit.record`, `iam.bindings.delete`, `iam.bindings.list`, `iam.bindings.upsert`, `iam.permissions.delete`, `iam.permissions.list`, `iam.permissions.resolve`, `iam.permissions.resolve_allowed_in_any_scope`, `iam.permissions.resolve_any_scope`, `iam.permissions.upsert`, `iam.revocations.check`, `iam.revocations.create`, `iam.revocations.list`, `iam.roles.delete`, `iam.roles.list`, `iam.roles.migrate-legacy-permissions`, `iam.roles.seed-built-in`, `iam.roles.upsert`, `iam.session-history.list`, `integration.subscription.get`, `integration.subscription.upsert`, `legal.acceptance.accept`, `legal.acceptance.audit.list`, `legal.acceptance.status`, `legal.documents.current`, `live.cameras`, `live.hd`, `live_state.upsert`, `polygons.delete`, `polygons.list`, `polygons.replace`, `polygons.upsert`, `service-client.bootstrap-cert`, `service-client.bootstrap-token.issue`, `service-client.certificate.revoke-active`, `service-client.certificates.list`, `service-client.registry.create`, `service-client.registry.get`, `service-client.registry.list`, `service-client.registry.update`, `service-client.rotate-cert`, `sites.delete`, `sites.list`, `sites.upsert`, `topology.sync.changes`, `topology.sync.snapshot`, `zones.delete`, `zones.list`, `zones.upsert` |
| `services/watchlist/src/domains/watchlist/watchlist.controller.ts`            |    11 | `watchlist.changes`, `watchlist.create`, `watchlist.delete`, `watchlist.get`, `watchlist.ingest_alert_match`, `watchlist.list`, `watchlist.policy.upsert`, `watchlist.snapshot`, `watchlist.sync-config.get`, `watchlist.sync-config.upsert`, `watchlist.update`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## Direct Gateway Send Inventory

The generated inventory found 107 gateway-side direct command sends. These are not runtime bugs by themselves; they are the Phase 0 extraction backlog. Future phases should wrap them in typed clients and a tenant-aware internal envelope before moving handlers or changing transports.

High-risk gateway call families:

- Topology and identity: `device.*`, `service-client.*`, `iam.*`, `topology.sync.*`, `redis-publisher-access.*`.
- Analytics and operations: `analytics.*`, `operations.ledger.*`.
- Media and machine ingest: `alerts.ingest`, `recordings.ingest`, `forensics.callbacks.ingest`.
- Public data reads: `cameras.*`, `sites.*`, `zones.*`, `polygons.*`, `watchlist.*`, `recordings.*`, `reports.*`.

## Shared Data Boundary Findings

The generated inventory found 9 files with shared Mongo URI or database fallback behavior:

- `services/alerts/src/config/mongo.module.ts`
- `services/analytics/src/config/mongo.module.ts`
- `services/integration-dispatcher/src/main.mjs`
- `services/recordings/src/config/mongo.module.ts`
- `services/reports/src/config/mongo.module.ts`
- `services/runtime-config-controller/src/topology-source.ts`
- `services/runtime-config-refresher/src/main.mjs`
- `services/topology/src/config/mongo.module.ts`
- `services/watchlist/src/config/mongo.module.ts`

These files are the Phase 4 data-ownership preparation backlog. Production hardening should move toward service-specific Mongo database names and least-privilege users while keeping tenant-scoped filters in each service.

## Unsafe Internal Fallback Findings

Phase 0 found 9 files with `ALERTS_HOST` or `ALERTS_PORT` fallback usage outside alerts. Phase 1A removed those findings. The generated inventory should now report `unsafeEnvFallbacks.length === 0`.

Former Phase 0 finding list:

- `services/analytics/src/main.ts`
- `services/analytics/src/services/analytics.service.ts`
- `services/api-gateway/src/api/alerts/alerts.service.ts`
- `services/api-gateway/src/api/media/media.service.ts`
- `services/api-gateway/src/services/alert-types.service.ts`
- `services/recordings/src/main.ts`
- `services/reports/src/main.ts`
- `services/topology/src/main.ts`
- `services/watchlist/src/main.ts`

These fallbacks no longer survive Phase 1. Future phases should continue requiring explicit service endpoint configuration and fail closed when a required internal dependency is missing.

## Loose Payload Type Findings

The generated inventory found 3 controller files with loose payload typing:

- `services/forensics/src/domains/forensics/forensics.controller.ts`
- `services/recordings/src/domains/recordings/recordings.controller.ts`
- `services/reports/src/domains/reports/reports.controller.ts`

Future contract work should replace loose payloads with DTOs or typed envelopes that include tenant context and validation.

## Health Check Findings

The generated inventory found 20 TCP-only health check locations. TCP checks can prove socket reachability but not tenant-aware domain readiness or dependency health. Future readiness work should add HTTP or command-level health signals where feasible.

## External Contract Documentation Findings

The inventory checked five external-contract documents. Phase 1B installs the GKE AI Service Integration Bible and the guardrail now fails if any required external contract document is missing:

| File                                        | Exists | Tenant | Service client | Redis | mTLS |
| ------------------------------------------- | ------ | ------ | -------------- | ----- | ---- |
| `docs/external-service-ingest-spec.md`      | yes    | yes    | yes            | yes   | yes  |
| `docs/ai-service-hub-integration-manual.md` | yes    | yes    | yes            | yes   | yes  |
| `docs/external-service-ingest-guide.md`     | yes    | yes    | yes            | yes   | yes  |
| `docs/gke-ai-service-integration-bible.md`  | yes    | yes    | yes            | yes   | yes  |
| `docs/premium-shared-tenant-catalog.md`     | yes    | yes    | no             | no    | no   |

`docs/gke-ai-service-integration-bible.md` is the GKE operating guide for multitenant AI runtime partitioning, tenant/cell operations, endpoint grounding, onboarding, removal, and service-client behavior. Existing reusable AI and external-service contract material remains in `docs/external-service-ingest-spec.md`, `docs/ai-service-hub-integration-manual.md`, and `docs/external-service-ingest-guide.md`.

## Boundary Drift Summary

Current drift areas to address in later phases:

- `api-gateway` is broad and still carries many gateway-to-service command sends.
- `topology` combines inventory, identity, IAM, legal, runtime, sync, and publisher-access concerns.
- `analytics` combines analytics, LPR/LNPR, AI-rule measurement ingest, and operations ledger concerns.
- Shared Mongo defaults blur service data ownership.
- TCP-only health checks do not prove domain readiness.
- Loose payload typing weakens future contract validation.

Phase 1A closed the unsafe `ALERTS_HOST` and `ALERTS_PORT` fallback class outside alerts. Phase 1B installed the GKE AI Bible and made the required external contract documentation set a guardrail. Shared Mongo defaults, loose payloads, TCP-only health checks, direct gateway sends, and service extraction remain future scope.

## Phase 2A Internal Contract Catalog

Phase 2A introduces `@veyviz/contracts`, `@veyviz/internal-rpc`, and `libs/contracts/src/generated/internal-command-catalog.ts` as scaffolding only. The catalog is generated from `artifacts/architecture/latest/architecture-inventory.json` and records the union of current `@MessagePattern` command names and gateway `client.send({ cmd })` command names.

This phase does not replace any gateway sends or handlers. The expected baseline remains:

- `@MessagePattern` handlers: 200
- gateway direct `client.send` commands: 107
- unsafe env fallbacks: 0

The catalog can be refreshed with `pnpm run contracts:catalog` and checked with `pnpm run contracts:check`.

## Phase 2B API Gateway Adapter Scaffolding

Phase 2B adds API Gateway adapter scaffolding only. Gateway direct-send migration remains a later phase, so the gateway direct send count is expected to remain unchanged.

## Phase 2C Status

Phase 2C reduces the gateway direct-send inventory by one by migrating only `alert-types.list` through the adapter. The remaining direct sends are intentionally preserved for later phased migration.

## Phase 2D Status

Phase 2D reduces the gateway direct-send inventory by one more by migrating only `report-settings.getEmails` through the adapter. The remaining direct sends are intentionally preserved for later phased migration.

## Phase 3A Database Authority Catalog

Phase 3A adds a target database authority catalog and guardrail for configurable database-per-service isolation. It does not change runtime database wiring. Shared Mongo default findings remain tracked for later phases.

## Phase 3B Database Config Schema

Phase 3B adds source-only service database environment schema and startup validation scaffolding in `@veyviz/data-authority`. It introduces `tools/architecture/check-database-config-schema.mjs` and the `architecture:db-config` guardrail, then wires that guardrail into `architecture:guardrails`.

This phase does not reduce the shared Mongo default count, does not change service Mongo modules, does not change `.env.vm.example`, and does not alter deployment manifests. Shared Mongo defaults remain the later runtime cutover backlog, and tenant filters remain mandatory inside every service-owned database.

## Phase 3C DB Env Reference

Phase 3C adds generated service-specific DB env reference files. It does not change service Mongo modules, deployment manifests, `.env.vm.example`, Docker Compose, or runtime DB wiring.

## Phase 3D Reports DB Opt-In

Phase 3D allows only `services/reports/src/config/mongo.module.ts` to import `@veyviz/data-authority`, and only to support an explicit opt-in DB config path. Runtime default DB behavior remains unchanged.

## Phase 3E Reports DB Opt-In Tests

Phase 3E adds runtime-level resolver tests and non-production validation documents for the reports DB opt-in path. It does not change deployment config.

## Phase 3F Reports DB Opt-In Overlay

Phase 3F adds a non-production-only reports DB opt-in overlay. It is not referenced by production entrypoints and is not deployed by this phase.

## Phase 3G Reports DB Opt-In Manual Validation

Phase 3G adds manual non-production validation documentation and evidence templates only:

- `docs/architecture/reports-db-opt-in-manual-nonprod-runbook.md`
- `docs/architecture/reports-db-opt-in-manual-validation-runbook.md`

## Phase 3I QA GCP Readiness Inventory

Phase 3I records a read-only inventory of the `veyviz-qa` GCP project before any QA provisioning or deployment. It creates no cloud resources and performs no deployment.

## Phase 3J QA GCP Provisioning Plan

Phase 3J creates a plan-only QA GCP foundation provisioning document. It creates no resources and performs no deployment.

## Phase 3K-A QA API Enablement

Phase 3K-A enables only `cloudresourcemanager.googleapis.com` in the `veyviz-qa` project if it was missing. It creates no cloud resources and performs no deployment.

## Phase 3K-B QA Artifact Registry

Phase 3K-B creates only the QA Docker Artifact Registry repository `veyviz-qa` in `asia-south1`, or records that it already exists. It does not build or push images and performs no deployment.

## Phase 3K-C QA Service Account And IAM Plan

Phase 3K-C creates a plan-only QA service account, IAM, and Workload Identity map. It creates no service accounts, IAM bindings, Kubernetes ServiceAccounts, namespaces, secrets, DB resources, images, or deployments.

## Phase 3K-D QA Service Account Creation

Phase 3K-D creates only the five approved QA Google service accounts. It does not create IAM bindings, service account keys, Kubernetes ServiceAccounts, GKE clusters, secrets, DBs, or deployments.

## Phase 3K-E QA Secret Manager Metadata

Phase 3K-E creates only the five approved QA Secret Manager metadata entries. It creates no secret versions, stores no secret payloads, and changes no IAM bindings.

## Phase 3K-F QA Secret Access IAM Plan

Phase 3K-F creates a plan-only map for future secret-level `roles/secretmanager.secretAccessor` bindings. It changes no IAM bindings and grants no secret access.

## Phase 3K-G QA Secret Access IAM Binding

Phase 3K-G applies only the approved secret-level `roles/secretmanager.secretAccessor` bindings. It does not create secret versions, store payloads, create workloads, or deploy anything.

## Phase 3K-H-PLAN QA Network And Firewall Plan

Phase 3K-H-PLAN creates a plan-only QA network and firewall hardening strategy. It changes no VPC, subnet, firewall, GKE, or deployment resource.

## Phase 3K-I-PLAN QA GKE Autopilot Cluster Plan

Phase 3K-I-PLAN creates a plan-only QA GKE Autopilot cluster design. It creates no cluster, namespace, Kubernetes ServiceAccount, Workload Identity binding, or deployment.

## Phase 3K-J QA VPC And Subnet

Phase 3K-J creates only the dedicated custom-mode QA VPC `veyviz-qa-vpc` and subnet `veyviz-qa-gke-subnet`. It creates no firewall rules, GKE clusters, Kubernetes resources, or deployments.

## Phase 3K-K-PLAN QA Reports DB Connection Plan

Phase 3K-K-PLAN creates a plan-only decision document for the future reports DB connection. It creates no DB, DB user, secret version, workload, or deployment.

## Phase 3K-L-PLAN QA Image Build And Tagging Plan

Phase 3K-L-PLAN creates a plan-only image naming, tagging, SBOM, scanning, and rollback strategy for QA. It builds no image, pushes no image, grants no Artifact Registry IAM, and deploys nothing.

## Phase 3K-M-PLAN QA Reports DB Secret Value Runbook

Phase 3K-M-PLAN creates an operator-only runbook for adding future reports DB secret values. It creates no secret versions, stores no payloads, creates no DB, and deploys nothing.

## Phase 3K-N-PLAN QA Namespace, KSA, And Workload Identity Plan

Phase 3K-N-PLAN creates a plan-only namespace, Kubernetes ServiceAccount, Workload Identity, and kubectl context safety plan. It fetches no cluster credentials, creates no Kubernetes resource, changes no IAM binding, and deploys nothing.

## Phase 3K-O-PLAN QA GKE Node Service Account Plan

Phase 3K-O-PLAN creates a plan-only GKE node service account and IAM boundary for the future QA Autopilot cluster. It creates no service account, changes no IAM binding, creates no cluster, and deploys nothing.

## Phase 3K-P QA GKE Node Service Account Creation

Phase 3K-P creates only the approved QA GKE node service account `veyviz-qa-gke-node`. It changes no IAM binding, creates no service account key, creates no GKE cluster, fetches no cluster credentials, and deploys nothing.

## Phase 3K-Q QA GKE Node Service Account IAM

Phase 3K-Q grants only the approved minimal IAM bindings to the QA GKE node service account: `roles/container.defaultNodeServiceAccount` at project scope and repository-scoped `roles/artifactregistry.reader`. It creates no cluster, fetches no credentials, creates no Kubernetes resources, and deploys nothing.

## Phase 3K-S-PLAN QA GKE Cluster Creation Final Gate

Phase 3K-S-PLAN creates a final plan-only gate before QA GKE cluster creation. It creates no cluster, fetches no credentials, creates no Kubernetes resource, and deploys nothing.

## Phase 3K-T-PLAN QA GKE Create Command Resolution

Phase 3K-T-PLAN resolves the GKE Autopilot create command syntax conflict found in Phase 3K-S. It creates no cluster, fetches no credentials, creates no Kubernetes resource, and deploys nothing.

## Phase 3K-U-STD QA Standard GKE Bootstrap

Phase 3K-U-STD supersedes the previous Autopilot-only next step after explicit operator authorization for QA Standard GKE cost and infrastructure execution. It creates the QA Standard GKE cluster, fetches only the QA kube context, creates the `veyviz-qa` namespace and approved Kubernetes ServiceAccounts, applies Workload Identity bindings and annotations, and builds/pushes the `reports` and `api-gateway` QA images. It does not deploy workloads, create application Services, create Ingress, change production config, change service source, change external contracts, or alter tenant semantics.

## Phase 3K-V-STD QA Runtime Smoke

Phase 3K-V-STD deployed internal-only QA runtime smoke workloads in `veyviz-qa`: temporary QA MongoDB, `reports-service`, and `api-gateway`. It created ClusterIP Services only, created no public Ingress, changed no production config, changed no service source, changed no external contracts, and left tenant semantics unchanged.

## Phase 3K-W-STD QA Authenticated Reports Smoke

Phase 3K-W-STD added QA-only internal authenticated smoke coverage for reports. It did not expose public ingress, change production config, change service source, or change external contracts. The smoke uses a temporary QA OIDC client-principal assertion against the internal `qa-smoke-jwks` issuer to verify health, missing credential, valid summary, valid recipients, missing permission, and tenant-host mismatch behavior while keeping Services ClusterIP-only and tenant authorization unchanged.

## Phase 3K-X-STD QA Runtime Validation Evidence Pack

Phase 3K-X-STD collects final QA runtime validation evidence for the Standard GKE QA smoke stack and records the ingress decision. It performs no live mutation, keeps `api-gateway`, `reports-service`, `qa-reports-mongo`, and `qa-smoke-jwks` internal behind ClusterIP Services, confirms no Ingress/LoadBalancer/NodePort exists, and keeps public ingress blocked until a separate explicit QA ingress/DNS/TLS approval. Production config, service source, external contracts, and tenant semantics remain unchanged.

## Phase 3K-Y-STD QA Runtime Foundation Closure

Phase 3K-Y-STD closes the Phase 3 QA Standard GKE runtime foundation as a read-only evidence, documentation, and checker gate. It records that Standard GKE, internal runtime smoke, authenticated reports smoke, tenant-negative smoke, and ClusterIP-only exposure are complete for Phase 3, while public ingress, production promotion, DB opt-in expansion beyond reports, shared Mongo fallback removal, NATS, service mesh, CQRS, sagas, read models, deep health runtime implementation, cleanup, and teardown are explicitly deferred outside Phase 3. It changes no service source, production config, deployment path, external contract, or tenant semantic behavior.

## Phase 4A-A Health Readiness Foundation

Phase 4A-A creates only the health/readiness architecture foundation, criteria, and guardrail checker. It defines why TCP-only health is insufficient, the future `/health/live`, `/health/ready`, `/health/deep` and `health.live`, `health.ready`, `health.deep` contract shape, service-by-service readiness criteria, tenant-safe readiness rules, external-contract-safe readiness rules, and future implementation sequence. It changes no service source, deployment path, Kubernetes probe, production config, external contract, live resource, or tenant semantic behavior.

## Phase 4A-B Health Contract Source Guardrails

Phase 4A-B adds shared health contract constants and bounded response types in `@veyviz/contracts` only. It exports future HTTP paths, internal TCP command names, service ids, tenant safety fields, external contract safety fields, bounded metadata keys, and `HealthResponse` for future implementation phases. It creates no runtime endpoints, changes no service source, changes no deployment path, changes no Kubernetes probe, changes no production config, changes no external contract, and leaves tenant semantics unchanged.

## Phase 6D Reports Observability QA Evidence

Phase 6D validates the Phase 6C reports-only observability implementation with read-only QA inspection. It confirms `reports-service` is ready, remains ClusterIP-only, has no namespace ingress, emits only tenant-safe startup metadata, and keeps TCP health pass/pass/pass. It performs no live mutation, Kubernetes patch, image build or push, new instrumentation, collector, exporter, sidecar, agent, service source change, deployment manifest change, production config change, tenant semantic change, external contract change, NATS, service mesh, CQRS, saga, read model, or global observability rollout. Observability expansion, NATS, and CQRS/Sagas remain blocked pending separate approval.

## Phase 6E Observability Expansion Decision

Phase 6E is a decision-only gate. It approves exactly one next observability implementation candidate, `api-gateway`, while keeping `reports` as the previously approved service. No instrumentation, SDK, collector, exporter, sidecar, agent, service source change, deployment manifest change, image build or push, Kubernetes mutation, production config change, tenant semantic change, external contract change, public exposure, NATS, service mesh, CQRS, saga, read model, or global observability rollout occurred.

The approved observability services are exactly `reports` and `api-gateway`. `topology`, `alerts`, `recordings`, `analytics`, `watchlist`, `forensics`, `lpr`, `operations-ledger`, `device-identity`, `runtime-config`, `legal`, and `policy-audit` remain blocked until separate service-by-service approval. NATS and CQRS/Sagas remain locked until more observability and eventing evidence exists.

## Phase 6G API Gateway Observability QA Evidence

Phase 6G validates the Phase 6F API Gateway metadata-only observability rollout with read-only QA inspection. It confirms `api-gateway` is ready, remains ClusterIP-only, has no namespace ingress, keeps the tenant-safe `observability.veyviz.com/*` annotations live, and has `endpoint-configured=false`.

The validation records bounded log-scan counts only and commits no raw logs. API Gateway health is pass/pass/warn with HTTP 200, with all required deep checks passing and the warning limited to the optional downstream reports deep check. Phase 6G performs no live mutation, source change, deployment manifest change, production config change, tenant semantic change, external contract change, public exposure, new instrumentation, collector, exporter, sidecar, agent, NATS, service mesh, CQRS, saga, read model, or global observability rollout.

## Phase 6H NATS Eventing Decision

Phase 6H is a read-only decision gate after approved reports and API Gateway observability evidence. It concludes that the evidence is sufficient to start a NATS eventing architecture and evaluation phase, but it does not approve NATS implementation.

No live mutation, service source change, deployment manifest change, production config change, secret operation, DB operation, IAM change, public exposure, NATS resource, JetStream resource, service mesh, CQRS, saga, read model, or global observability rollout occurred. CQRS and sagas remain blocked until eventing design and observability evidence are approved.

## Phase 6I NATS Eventing Architecture Plan

Phase 6I plans the QA NATS eventing architecture without runtime implementation. It defines tenant-safe subject partitioning, a minimal message envelope, initial least-privilege publish/subscribe boundaries, and a QA retention posture while keeping NATS implementation blocked.

The planned subject family is `qa.tenant.<tenantId>.<service>.<event>.v1`, with the tenant token derived from authenticated tenant context. The first runtime pilot candidate is reports event publication only, but that pilot still requires a separate approval. No live mutation, service source change, deployment manifest change, production config change, secret operation, DB operation, IAM change, public exposure, NATS resource, JetStream resource, OpenTelemetry runtime component, service mesh, CQRS, saga, read model, or global observability rollout occurred.

## Phase 6J NATS Runtime Pilot Boundary Decision

Phase 6J approves the boundary for a future QA-only Core NATS pilot, but it does not implement NATS. The approved future pilot is reports event publication only, using Core NATS and the subjects `qa.tenant.<tenantId>.reports.report-generated.v1` and `qa.tenant.<tenantId>.reports.report-failed.v1`.

JetStream remains blocked because the pilot does not require replay, retention, durable consumers, dead-letter handling, outbox behavior, or Redis bridging. No live mutation, service source change, deployment manifest change, production config change, secret operation, DB operation, IAM change, public exposure, NATS runtime resource, JetStream resource, service mesh, CQRS, saga, read model, or global observability rollout occurred.

## Phase 6K NATS Runtime Pilot Implementation

Phase 6K implements reports-only Core NATS publish-only pilot source code. The implementation adds a reports publisher module, QA-only disabled-by-default config gates, approved subject construction, authenticated-tenant-context enforcement, and metadata-only event envelopes for `report-generated` and `report-failed`.

This phase performs no live mutation and does not deploy the code. It creates no broker, NATS runtime resource, Kubernetes mutation, Docker build or push, production config mutation, deployment manifest mutation, secret mutation, DB mutation, IAM mutation, public exposure, JetStream resource, runtime consumer, outbox, Redis bridge, service mesh, CQRS, saga, read model, or global observability rollout. The Core NATS subjects remain internal QA implementation details and all external contracts remain unchanged.

## Phase 6L QA Core NATS Reports Runtime Validation

Phase 6L validates the reports-only Core NATS publish pilot in QA. The runtime scope creates and keeps a QA-only `qa-core-nats-reports` broker as ClusterIP, reuses `qa-core-nats-reports-auth`, and patches only `reports-service` with env-preserving JSON patching and a digest-pinned reports image.

The validated subject is `qa.tenant.qa-nats-smoke.reports.report-generated.v1`, using authenticated tenant context and metadata-only envelope fields. The phase records the initial failed reports env-list patch, the accepted rollback, the subsequent source remediation for the publisher Nest constructor dependency and NATS auth option parsing, and the final successful reports rollout. No public ingress, production config, deploy manifest, DB, IAM, Secret Manager, JetStream, consumers, CQRS, sagas, read models, outbox, Redis bridge, service mesh, or global observability rollout was added.

## Phase 6M JetStream Necessity Decision

Phase 6M reviews the successful Phase 6L Core NATS reports publish pilot and keeps JetStream blocked. Core NATS remains sufficient for the current reports publish-only pilot because no replay, retention, durable consumer, redelivery, persisted event log, acknowledged stream publish, or exactly-once need has been proven.

This phase performs no live mutation and approves no eventing expansion. No source, deployment manifest, production config, NATS broker, NATS secret, JetStream resource, stream, consumer, durable consumer, public exposure, CQRS, saga, read model, outbox, Redis bridge, service mesh, or global observability rollout was changed.

## Phase 6N QA Core NATS Pilot Retention Decision

Phase 6N keeps the existing QA Core NATS reports pilot running for further evidence. It does not expand eventing to another service, does not tear down the QA broker, does not rotate the NATS secret, and does not enable JetStream.

Core NATS remains limited to the reports publish-only pilot and the approved subjects `qa.tenant.<tenantId>.reports.report-generated.v1` and `qa.tenant.<tenantId>.reports.report-failed.v1`. No live mutation, source change, deployment manifest change, production config change, NATS runtime resource change, public exposure, CQRS, saga, read model, outbox, Redis bridge, service mesh, or global observability rollout occurred.

## Phase 6O Eventing Pilot Track Closure

Phase 6O closes the current eventing pilot decision track. It keeps the QA Core NATS reports pilot retained, approves no NATS expansion, approves no NATS teardown, keeps JetStream not required yet and blocked, and keeps CQRS/Sagas/read models blocked.

The closure performs no live mutation and changes no source, deployment manifest, production config, NATS broker, NATS secret, public exposure, tenant semantic behavior, external contract, outbox, Redis bridge, service mesh, or global observability rollout.

## Phase 8A Production Readiness Gate Plan

Phase 8A creates the production-readiness, security, load-test, and go/no-go gate plan only. It does not approve production promotion, public ingress, load-test execution, security execution, backup/restore execution, DR execution, NATS expansion, JetStream, CQRS/Sagas, or shared Mongo fallback removal.

Read-only QA inspection observed ClusterIP-only services and absent ingress, but `recordings-service` was not ready. The gate decision is `no-go-until-required-evidence-passes`; production promotion remains blocked until all required evidence passes and the not-ready QA service is remediated or explicitly dispositioned.

## Phase 8J Product-Wide Non-Mutating E2E Readiness

Phase 8J creates a product-wide non-mutating E2E readiness packet and Playwright suite for dashboard, alerts, recordings, analytics, LPR, drawing/calibration, access-control, site-topology, settings, watchlist, forensics, reports, live-video, and external AI/service-client ingest.

Execution is blocked because approved QA web/auth route material is unavailable in this environment. Every feature is recorded as `blocked` by `QA web/auth route unavailable for non-mutating E2E`. The phase performs no live mutation, Kubernetes mutation, Docker build or push, service source change, deployment manifest change, production config change, DB mutation, Secret/IAM mutation, public ingress creation, fixture seeding, or write-method E2E call.

## Phase 8K Tenant-Negative Auth Regression Packet

Phase 8K creates a tenant-negative and auth/permission regression packet and Playwright suite for the same 14 product feature areas. It plans tenant A positive reads, tenant B negative reads, permission-denied cases, and cross-tenant leak checks.

Execution is blocked because an approved QA web/auth tenant pair is unavailable. The phase performs no live mutation, production mutation, DB mutation, fixture seeding, write test, destructive test, service source change, app implementation source change, library change, deploy manifest change, auth/tenant middleware change, production config change, live secret access, Secret Manager change, IAM mutation, public ingress change, tenant semantic change, tenant authorization change, or external contract change.

## Phase 8L Load And Soak Baseline Execution Packet

Phase 8L creates a non-mutating product-wide load and soak baseline packet and Playwright suite for the same 14 product feature areas. It defines read-only route/API load cases, bounded concurrency, bounded duration, summary-only metrics, and planned acceptance thresholds.

Execution is blocked because an approved QA web/API target, read-only auth/session, tenant scope, non-mutating mode, and operator-approved request-rate ceiling are unavailable. The phase performs no live mutation, production mutation, DB mutation, fixture seeding, write test, destructive test, public ingress creation, deployment patch, image build or push, service source change, app implementation source change outside product-readiness tests, library change, deploy manifest change, generated client change, auth/tenant middleware change, production config change, live secret access, Secret Manager change, IAM mutation, Kubernetes apply/patch/delete/restart, raw response body commit, raw log commit, tenant payload persistence, tenant semantic change, tenant authorization change, or external contract change.

## Phase 8M Backup Restore DR Validation Packet

Phase 8M creates a backup/restore and disaster-recovery validation packet. It defines backup, restore, DR, rollback, service DB boundary, reports DB recovery, recordings DB recovery, shared Mongo risk, QA Mongo `emptyDir` risk, recordings least-privilege residual risk, and NATS pilot recovery decision evidence requirements.

Execution is blocked because an approved disposable restore target, approved backup source, approved non-production credentials path, and approved rollback command are unavailable. The phase performs no live mutation, production mutation, DB mutation, DB restore execution, DB deletion, secret rotation, Kubernetes patch/apply/delete, Docker build/push, service source change, app change, library change, deploy manifest change, generated client change, production config change, live secret access, Secret Manager change, IAM mutation, production DB access, public ingress change, NATS expansion, JetStream, CQRS, service mesh, raw backup data commit, raw log commit, tenant payload commit, or destructive command execution.

## Phase 8M-X Pre-Onboarding Backup Restore DR Execution

Phase 8M-X executes the approved pre-onboarding QA backup/restore/DR proof. The operator asserted `clientDataPresent=false`, so the QA runtime was treated as a production-candidate environment before real customer onboarding.

The execution backed up `veyviz_reports` and `veyviz_recordings_health`, restored them into disposable DBs `veyviz_reports_restore_smoke` and `veyviz_recordings_restore_smoke`, validated collection count summaries only, and dropped only those disposable restore DBs after evidence. It also recreated the non-customer QA recordings least-privilege DB user from existing Kubernetes secret refs after confirming it was absent, then validated read-only app-user auth and reports/recordings health.

The phase changed no service source, deploy manifest, production config, public ingress, Secret Manager value, IAM binding, external AI contract, service-client contract, mTLS contract, Artifact Registry image, main namespace, non-disposable secret, NATS expansion, JetStream, CQRS, Saga, or read-model implementation. Production readiness remains false.

- `artifacts/architecture/reports-db-opt-in-manual-nonprod-evidence-template.json`
- `artifacts/architecture/reports-db-opt-in-manual-validation-evidence-template.json`

The Phase 3G checker pair verifies the runbook, evidence fields, operator-only apply placeholder, and production/root path guardrails. It does not reduce shared Mongo defaults, change service source, change deployment manifests, or apply the overlay.

## Phase 3H DB Opt-In Expansion Gate

Phase 3H adds a guardrail that allows only the reports DB opt-in resolver and non-production overlay. Any expansion to another service must wait for approved manual non-production evidence.

## Multi-Tenant Baseline

The current platform operates as a multi-tenant system. This Phase 0 inventory does not alter that behavior. Future work must preserve:

- tenant-aware authentication and authorization;
- tenant-scoped query filters;
- tenant catalog derived route/menu/capability behavior;
- tenant-partitioned service-client identities;
- tenant-partitioned connector device identities;
- tenant-aware Redis keys, event payloads, cache keys, and outbox records.
