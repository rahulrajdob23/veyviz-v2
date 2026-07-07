# Product Production Readiness Gap Grounding

Generated: 2026-07-03T14:33:19.9656051+05:30

Branch: `codex/product-readiness-integration`

Base: `codex/full-architecture-integration`

Scope: evidence-only architecture grounding. No deployment, runtime mutation, DB migration, route rename, API Gateway LPR traffic switch, service extraction, or merge is approved by this document.

## Executive summary

The branch contains real product-readiness work. The strongest improvements are: Analytics now has a source-backed queue breach card, Alerts detail/export carries AI-rule provenance, LPR visit decisions now support the requested decision set and ledger linkage, Operations Ledger has versioned envelopes with idempotency/checkpoints/dead letters, Reports carry queue-breach facts, and Forensics now truthfully reports disabled external processor state.

The branch is still not product-production-ready as a complete architecture. Notifications and report delivery are direct-send paths without durable delivery status. LPR and Operations Ledger still depend on analytics compatibility/runtime boundaries. Native `lpr-service` is explicitly non-authoritative. Product-wide observability, capacity proof, database ownership, and full UAT/backup/restore/audit evidence remain incomplete.

## What architecture migration solved

- Queue breach product evidence now exists through `analytics.queue_breaches`, API Gateway `/api/analytics/queue-breaches`, and Analytics UI filter/card rendering (`services/analytics/src/domains/analytics/analytics.controller.ts:66`, `services/api-gateway/src/api/analytics/analytics.controller.ts:201`, `apps/web/app/[locale]/analytics/page.tsx:1600`).
- Alert AI-rule provenance now flows into detail and export (`apps/web/lib/ai-rule-alert-summary.ts:101`, `apps/web/lib/ai-rule-alert-summary.ts:113`, `apps/web/app/[locale]/alerts/page.tsx:1173`, `apps/web/app/[locale]/alerts/page.tsx:1645`).
- LPR visit decisions now include `denied_entry`, `authorized_once`, `authorized_by_manager`, `false_read`, `escalated`, and `resolved`, with decision history in UI (`apps/web/app/[locale]/lnpr/page.tsx:121`, `apps/web/app/[locale]/lnpr/page.tsx:2726`).
- LPR decisions are recorded in visit `operatorActions` and Operations Ledger (`services/analytics/src/services/analytics-queries.service.ts:2168`, `services/analytics/src/services/operations-ledger.service.ts:525`).
- Operations Ledger has versioned envelope normalization, idempotency metadata, checkpoints, dead letters, and replay/duplicate tests (`libs/shared/src/domain/operations-ledger.ts:150`, `services/analytics/src/models/operations-ingestion-checkpoint.model.ts:5`, `services/analytics/src/services/operations-ledger.service.spec.ts:1195`).
- Forensics disabled-processor behavior is explicit in API and UI (`services/api-gateway/src/api/forensics/forensics.service.ts:1413`, `apps/web/components/forensics/forensics-workspace.tsx:152`, `apps/web/tests/e2e/forensics.spec.ts:236`).

## What remains as MVP/transitional architecture

- Notifications and report emails can work for UAT, but durable delivery attempts/status/retry/provider IDs are not proven.
- Analytics/LPR/Ledger boundaries are still transitional: compatibility paths are preserved and analytics remains active runtime authority for public LPR/ledger paths.
- Ledger replay is materially improved in source/tests, but a dedicated durable ledger event bus/topic and independent consumer are not proven.
- Native `lpr-service` exists as future-readiness scaffolding, not authoritative current runtime.
- Observability, capacity, DB ownership, and full UAT proof are not complete enough for final production certification.

## Per-area evidence matrix

### 1. Notifications

Claim: alert notifications are production-ready.

Status: Partly true.

Repo evidence:

- `services/alerts/src/notification.service.ts:4-5` imports Twilio and Nodemailer.
- `services/alerts/src/notification.service.ts:176` defines `NotificationService.notify`.
- `services/alerts/src/notification.service.ts:211`, `services/alerts/src/notification.service.ts:251`, and `services/alerts/src/notification.service.ts:288` use `Promise.allSettled`.
- `services/alerts/src/notification.service.ts:235` sends WhatsApp through Twilio.
- `services/alerts/src/notification.service.ts:272` sends email through Nodemailer.
- `services/alerts/src/notification.service.ts:244-245` and `services/alerts/src/notification.service.ts:281-282` catch and warn on provider send failures.
- `services/alerts/src/services/alerts-outbox.service.ts:25` and `services/alerts/src/models/alerts-outbox-event.model.ts:10` show an alert event outbox, not a durable per-recipient notification outbox.

Current behavior in plain English: `alerts-service` directly sends WhatsApp and SMTP email. Provider failures are logged as warnings and do not crash the whole notify call.

Why okay for MVP/UAT: direct send can prove alert notification integration in a configured environment.

Why not best long-term production architecture: no proven durable per-recipient job, retry scheduler, provider message ID, bounce/failure status, resend flow, or shared notification service.

Business impact: an operator may not know which recipients actually received a notification.

Technical risk: lost attempts, weak audit trail, manual provider debugging, and inconsistent notification behavior across product surfaces.

Fully solved would look like: alert creation enqueues durable notification jobs; provider adapters deliver; delivery attempts store recipient/channel/status/provider ID/failure/retry metadata.

Recommended next step: P1.

Owner service/module: `services/alerts`; future notification outbox/worker.

Service extraction required now: no.

DB migration required now: no.

Deployment required now: no.

### 2. Report delivery

Claim: report delivery is production-ready.

Status: Partly true.

Repo evidence:

- `services/reports/src/services/reports.service.ts:263` uses in-memory `scheduledRunKeys`.
- `services/reports/src/services/reports.service.ts:625-629` de-dupes scheduled runs by tenant/minute in memory.
- `services/reports/src/services/reports.service.ts:898` calls `sendEmail`.
- `services/reports/src/services/reports.service.ts:2543`, `services/reports/src/services/reports.service.ts:2590`, `services/reports/src/services/reports.service.ts:2593`, and `services/reports/src/services/reports.service.ts:2641` show direct SMTP send helpers.
- `services/reports/src/models/report-settings.model.ts:5` defines email delivery settings.
- `services/reports/src/domains/reports/reports.service.ts:267` and `services/reports/src/domains/reports/reports.service.ts:309` call attachment email delivery.

Current behavior in plain English: `reports-service` renders report email content and sends SMTP email directly. Scheduled run de-dupe is process-local memory.

Why okay for MVP/UAT: generated reports can be emailed from the service with configured SMTP and recipients.

Why not best long-term production architecture: no durable delivery outbox/status/retry/bounce/provider-ID/resend model.

Business impact: report delivery failures are not first-class operator-visible records.

Technical risk: duplicate or lost scheduled sends after restarts/replicas and poor failure recovery.

Fully solved would look like: durable report job queue plus shared notification outbox/status/retry/resend.

Recommended next step: P1.

Owner service/module: `services/reports`; future notification delivery model.

Service extraction required now: no.

DB migration required now: no.

Deployment required now: no.

### 3. Analytics/LPR/Ledger service boundaries

Claim: analytics, LPR, and ledger boundaries are fully production-separated.

Status: Partly true.

Repo evidence:

- `docs/architecture/current-boundary-inventory.md:31-38` says analytics package includes analytics, LPR/LNPR, AI-rule ingest, and operations-ledger commands.
- `docs/architecture/current-boundary-inventory.md:48` says API Gateway route groups are deployment scoping, not full extraction.
- `docs/architecture/current-boundary-inventory.md:62` says internal communication still relies on Nest TCP and string commands.
- `docs/architecture/current-boundary-inventory.md:121` lists analytics, LPR, and operations-ledger commands under analytics controller inventory.
- `services/analytics/src/modules/analytics.module.ts:4-8` registers LPR and Operations Ledger modules in analytics.
- `services/analytics/src/modules/shared-domain-imports.ts:95-130` registers analytics/LPR/operations models together.
- `services/operations-ledger/src/operations-ledger.service.ts:13-29` keeps analytics compatibility forwarding.

Current behavior in plain English: owner packages/modules exist, but current runtime/public paths remain compatibility-oriented and analytics still carries multiple domains.

Why okay for MVP/UAT: compatibility avoids public route and command breakage while product behavior stabilizes.

Why not best long-term production architecture: analytics is still a broad runtime dependency and authority boundary.

Business impact: analytics runtime health can affect LPR and ledger product workflows.

Technical risk: unclear data authority, scaling coupling, bigger blast radius, and harder contract evolution.

Fully solved would look like: analytics-core owns metrics, `lpr-service` owns LPR, `operations-ledger-service` owns ledger, and API Gateway routes typed owner-service contracts.

Recommended next step: P1.

Owner service/module: `services/analytics`, `services/lpr`, `services/operations-ledger`, `services/api-gateway`.

Service extraction required now: no; defer until ADR-backed cutover.

DB migration required now: no.

Deployment required now: no.

### 4. Ledger event streaming/replay

Claim: ledger event streaming/replay is fully production-ready.

Status: Partly true.

Repo evidence:

- `libs/shared/src/domain/operations-ledger.ts:150` and `libs/shared/src/domain/operations-ledger.ts:155-161` define versioned event envelope fields.
- `libs/shared/src/domain/operations-ledger.ts:184` and `libs/shared/src/domain/operations-ledger.ts:221-244` normalize and derive dedupe/replay metadata.
- `services/analytics/src/models/operations-ingestion-checkpoint.model.ts:5`, `services/analytics/src/models/operations-ingestion-checkpoint.model.ts:35`, and `services/analytics/src/models/operations-ingestion-checkpoint.model.ts:38` define checkpoint storage/indexes.
- `services/analytics/src/models/operations-dead-letter.model.ts:10-19` defines dead-letter source/reason fields.
- `services/analytics/src/services/operations-ledger.service.ts:1302`, `services/analytics/src/services/operations-ledger.service.ts:1519-1583`, and `services/analytics/src/services/operations-ledger.service.ts:1592-1608` normalize, checkpoint, and dead-letter events.
- `services/analytics/src/services/operations-ledger.service.spec.ts:1195` and `services/analytics/src/services/operations-ledger.service.spec.ts:1317` test replay and duplicate envelopes.

Current behavior in plain English: event contracts and replay/dedupe/dead-letter behavior exist in analytics-side ledger ingestion code.

Why okay for MVP/UAT: duplicate exceptions and malformed events have focused source/test coverage.

Why not best long-term production architecture: a durable independent ledger stream/topic and separately owned consumer are not proven.

Business impact: compliance proof is stronger, but still coupled to analytics runtime assumptions.

Technical risk: replay guarantees are bounded to implemented compatibility paths.

Fully solved would look like: durable domain event outbox/stream consumed independently by Operations Ledger with retention, replay, DLQ, and idempotent writes.

Recommended next step: P1.

Owner service/module: current analytics ledger service; future operations-ledger ingestion worker.

Service extraction required now: no.

DB migration required now: no.

Deployment required now: no.

### 5. LPR authoritative service ownership

Claim: native `lpr-service` is authoritative for current public LPR flows.

Status: False.

Repo evidence:

- `services/lpr/src/contracts/lpr-command-contracts.ts:2-15` preserves `analytics.*` LPR compatibility commands.
- `services/lpr/src/contracts/lpr-command-contracts.ts:46-50` sets `runtimeTrafficSwitched=false`, `dbMigrationPerformed=false`, and `productionReady=false`.
- `services/lpr/src/runtime/lpr-runtime-package-readiness.ts:21-26` records analytics compatibility RPC mode.
- `docs/architecture/phase-11g-direct-lpr-traffic-switch.md:9`, `docs/architecture/phase-11g-direct-lpr-traffic-switch.md:47-50`, and `docs/architecture/phase-11g-direct-lpr-traffic-switch.md:59` say public LPR reads remain on analytics compatibility and native `lpr.*` is private/non-authoritative without ADR.
- `services/api-gateway/src/api/lpr/lpr.controller.ts:16` and `services/api-gateway/src/api/lpr/lpr.controller.ts:45-46` delegate LPR controller work to `AnalyticsService`.
- `services/analytics/src/services/analytics.service.ts:3348-3505` shows HTTP LPR recognition validation, `lnpr_events` insert, sessionization, and `lnpr_update` broadcast.
- `services/analytics/src/services/analytics.service.ts:2783` and `services/analytics/src/services/analytics.service.ts:2822-3010` sessionize LPR events, check policy, and create derived alerts.

Current behavior in plain English: LPR works through analytics compatibility. Native LPR package/contracts are future readiness scaffolding, not the public authoritative runtime.

Why okay for MVP/UAT: compatibility keeps `/api/lpr/*` stable while LPR workflow proof is built.

Why not best long-term production architecture: authority, scaling, DB ownership, and failure isolation remain analytics-coupled.

Business impact: do not market current runtime as an independently authoritative LPR service.

Technical risk: accidental `lpr.*` public traffic switch would split authority and violate guardrails.

Fully solved would look like: ADR-approved native LPR cutover owning ingestion, sessions, policies, decisions, alerts integration, DB collections, replay/idempotency, and typed public gateway contracts.

Recommended next step: P1.

Owner service/module: current `services/analytics`; future `services/lpr`.

Service extraction required now: no.

DB migration required now: no.

Deployment required now: no.

Required lifecycle today:

1. Camera/AI sends LNPR through `analytics:lnpr` or `POST /api/lpr/recognitions`.
2. Analytics resolves tenant/camera/agent/zone.
3. Analytics writes `lnpr_events`.
4. Analytics sessionizes to `lpr_visit_sessions`.
5. Analytics checks `lpr_vehicle_policies`.
6. Analytics creates monitor/restrict alerts when policy requires it.
7. Analytics broadcasts `lnpr_update`.
8. UI reads through API Gateway analytics compatibility commands.

### 6. Forensics live processor activation

Claim: Forensics live AI processor is production-active.

Status: Deferred by design.

Repo evidence:

- `docs/product-operations-manual.md:34`, `docs/product-operations-manual.md:329`, `docs/product-operations-manual.md:833`, and `docs/product-operations-manual.md:846` state the real processor is disabled/not wired and `cloud-processor` has 0 replicas.
- `services/forensics/src/services/processor-adapter.service.ts:49`, `services/forensics/src/services/processor-adapter.service.ts:100`, `services/forensics/src/services/processor-adapter.service.ts:110`, `services/forensics/src/services/processor-adapter.service.ts:352`, and `services/forensics/src/services/processor-adapter.service.ts:356` show enable flag and HTTPS callback requirements.
- `services/forensics/src/workers/forensics-dispatch.worker.ts:55` skips disabled dispatch.
- `services/api-gateway/src/api/forensics/forensics.service.ts:429-455` validates callback client identity.
- `services/api-gateway/src/api/forensics/forensics.service.ts:1413-1422` returns disabled processor contract.
- `apps/web/components/forensics/forensics-workspace.tsx:152-164` detects disabled/not-configured status.
- `apps/web/tests/e2e/forensics.spec.ts:236-276` tests disabled processor UI.

Current behavior in plain English: Hub has external processor scaffolding and callback state, but live processor execution is intentionally disabled and UI/API say so.

Why okay for MVP/UAT: processor-disabled mode can be tested without faking AI execution.

Why not best long-term production architecture: live value requires real endpoint, token, allowlist, callback client, canary, metrics, and runbook.

Business impact: Forensics can be shown as a workflow shell, not as live AI processing.

Technical risk: enabling prematurely risks an exposed external processor/callback surface.

Fully solved would look like: approved processor endpoint, HTTPS callback, Secret-backed token, callback service-client proof, live canary job/callback, metrics, and runbook.

Recommended next step: Deferred.

Owner service/module: `services/forensics`, API Gateway Forensics, web Forensics UI.

Service extraction required now: no.

DB migration required now: no.

Deployment required now: deferred.

### 7. API Gateway/internal command contracts

Claim: API Gateway/internal command contracts are fully typed and production-hardened.

Status: Partly true.

Repo evidence:

- `docs/architecture/current-boundary-inventory.md:48`, `docs/architecture/current-boundary-inventory.md:62`, `docs/architecture/current-boundary-inventory.md:116`, `docs/architecture/current-boundary-inventory.md:131`, and `docs/architecture/current-boundary-inventory.md:217` show route groups, string commands, 200 message patterns, 107 gateway sends, and scaffolding-only contracts.
- `services/api-gateway/src/common/internal-tcp-client.ts:23-31` creates Nest TCP clients.
- `services/api-gateway/src/common/internal-rpc-client.ts:9`, `services/api-gateway/src/common/internal-rpc-client.ts:12`, and `services/api-gateway/src/common/internal-rpc-client.ts:41-47` show RPC scaffolding still sends `{ cmd: request.command }`.
- `services/api-gateway/src/api/operations-ledger/operations-ledger.service.ts:501-504` sends generic ledger commands through analytics.

Current behavior in plain English: API Gateway has route-group scoping and some RPC scaffolding, but many calls remain string-command Nest TCP sends.

Why okay for MVP/UAT: current compatibility remains stable.

Why not best long-term production architecture: command/payload drift and inconsistent timeout/circuit behavior remain risks.

Business impact: stable routes today, but more regression risk during future changes.

Technical risk: typos, loose payloads, broad gateway orchestration, and weak contract tests.

Fully solved would look like: typed command constants, versioned schemas, generated clients, contract tests, tenant-aware envelopes, explicit timeouts/circuit breakers, and health-aware calls.

Recommended next step: P1.

Owner service/module: `services/api-gateway`, `libs/contracts`, `libs/internal-rpc`.

Service extraction required now: no.

DB migration required now: no.

Deployment required now: no.

### 8. Observability

Claim: product observability is production-complete.

Status: Partly true.

Repo evidence:

- `docs/architecture/current-boundary-inventory.md:110-112` says Phase 6A was foundation/plan only and added no OTel runtime components.
- `docs/architecture/current-boundary-inventory.md:392` and `docs/architecture/current-boundary-inventory.md:396-398` record scoped observability evidence rather than global rollout.
- `docs/architecture/phase-12l-observability-closure.md:51-67`, `docs/architecture/phase-12l-observability-closure.md:95`, and `docs/architecture/phase-12l-observability-closure.md:138-145` show operations-ledger proof and remaining service-specific gaps.
- `services/api-gateway/src/main.ts:107-115` and `services/api-gateway/src/main.ts:362-371` expose protected metrics with a required non-weak token.
- `services/api-gateway/src/common/request-tracing.interceptor.ts:49-86` records request IDs and timing.
- `deploy/helm/veyviz-hub/templates/operations-ledger-observability.yaml:1-145` defines opt-in operations-ledger monitoring/rules resources.

Current behavior in plain English: Gateway, reports, and operations-ledger have useful evidence/source wiring, but full product logs/metrics/traces/alerts/runbooks are incomplete.

Why okay for MVP/UAT: health checks, request IDs, gateway metrics, and ledger metrics proof support focused validation.

Why not best long-term production architecture: provider, report, notification, forensics, LPR, and queue failure paths are not uniformly observable.

Business impact: incident response and operator support remain slower.

Technical risk: blind spots and uncorrelated cross-service failures.

Fully solved would look like: tenant-safe logs, OTel traces, metrics, dashboards, SLOs, alert rules, provider/queue failure metrics, and runbooks across every critical workflow.

Recommended next step: P1.

Owner service/module: platform observability and service owners.

Service extraction required now: no.

DB migration required now: no.

Deployment required now: no.

### 9. Capacity and scaling

Claim: sustained production capacity/scaling is proven.

Status: Partly true.

Repo evidence:

- `docs/product-operations-manual.md:15` and `docs/product-operations-manual.md:25-36` describe the `e2-standard-2` cost-cell and say it is not for sustained real camera/report/upload load.
- `docs/product-operations-manual.md:955-1032` records KEDA/HPA status and says KEDA is not enabled and `reports-service` is not HPA-enabled by default.
- `deploy/helm/veyviz-hub/templates/autoscaling-hpa.yaml:1-59` defines HPA rendering.
- `deploy/helm/veyviz-hub/templates/keda-scaledobjects.yaml:1-28` defines optional KEDA rendering.
- `deploy/terraform/modules/gke-foundation/main.tf:214-215` and `deploy/terraform/modules/gke-foundation/main.tf:291` configure VPA and autoscaling primitives.

Current behavior in plain English: scaling primitives exist, but current runtime profile is low-cost UAT/pilot posture.

Why okay for MVP/UAT: careful low/no-usage validation can proceed.

Why not best long-term production architecture: no sustained load/soak proof for camera ingest, reports, uploads, media, or processor work.

Business impact: real tenant load could exceed the current cost cell.

Technical risk: CPU/memory pressure, pod scheduling issues, report/media backlogs, and noisy-neighbor effects.

Fully solved would look like: capacity model, larger/multiple node pools, worker separation, HPA/KEDA/VPA decisions, resource tuning, and load/soak tests.

Recommended next step: P0 before production promotion; P1 for UAT-only posture.

Owner service/module: platform/GKE, Helm, Terraform, service owners.

Service extraction required now: no.

DB migration required now: no.

Deployment required now: no.

### 10. Database ownership

Claim: database ownership is production-complete across services.

Status: Partly true.

Repo evidence:

- `docs/architecture/database-authority-and-isolation.md:9` says many services still have shared Mongo fallback behavior.
- `docs/architecture/database-authority-and-isolation.md:93`, `docs/architecture/database-authority-and-isolation.md:101`, `docs/architecture/database-authority-and-isolation.md:109-117`, `docs/architecture/database-authority-and-isolation.md:139-141`, and `docs/architecture/database-authority-and-isolation.md:400-402` say only reports/recordings have approved DB opt-in and product-wide isolation remains incomplete.
- `docs/architecture/current-boundary-inventory.md:98` and `docs/architecture/current-boundary-inventory.md:142` record approved opt-in scope and shared Mongo fallback inventory.
- `services/reports/src/config/mongo.module.ts:12` and `services/reports/src/config/mongo.module.ts:38` show reports DB opt-in.
- `services/recordings/src/config/mongo.module.ts:12` and `services/recordings/src/config/mongo.module.ts:51` show recordings DB opt-in.
- `services/analytics/src/modules/shared-domain-imports.ts:95-130` registers analytics/LPR/operations models together.

Current behavior in plain English: reports and recordings have approved opt-in tracks; product-wide DB ownership remains transitional.

Why okay for MVP/UAT: tenant filters and shared persistence can support UAT without risky migration.

Why not best long-term production architecture: shared DB defaults blur ownership, least privilege, restore, and blast-radius boundaries.

Business impact: enterprise recovery and data authority story remains incomplete.

Technical risk: broad credentials, hidden coupling, and unclear migration/restore ownership.

Fully solved would look like: service-owned logical DBs/collections, least-privilege users, approved migrations/indexes, restore drills, retention policies, tenant-negative tests, and staged fallback removal.

Recommended next step: P1.

Owner service/module: platform data authority and service owners.

Service extraction required now: no.

DB migration required now: deferred.

Deployment required now: no.

### 11. Full UAT, backup, restore, audit proof

Claim: full UAT, backup, restore, rollback, and audit proof are complete.

Status: Partly true.

Repo evidence:

- `docs/full-product-uat-regression-matrix.md:9-10` records ASVS L2 at 82/100 and full product UAT at 58/100 with remaining gaps.
- `docs/full-product-uat-regression-matrix.md:77-87`, `docs/full-product-uat-regression-matrix.md:153-173`, and `docs/full-product-uat-regression-matrix.md:192-207` show many rows not run or not fully run.
- `docs/production-uat-regression-matrix.md:134` records backup/restore/rollback drills as residual proof.
- `docs/adr/ADR-004-storage-strategy-phase-1-vs-phase-2.md:54-62` and `docs/adr/ADR-004-storage-strategy-phase-1-vs-phase-2.md:112-121` define backup/restore expectations.
- `docs/architecture/current-boundary-inventory.md:450-452` blocks production promotion until required evidence passes.
- `docs/architecture/current-boundary-inventory.md:474-482` shows backup/restore proof is limited to reports/recordings pre-onboarding QA scope.

Current behavior in plain English: a serious proof matrix exists, but full dependent business chains and ops proof are incomplete.

Why okay for MVP/UAT: the gap list gives a clear staged validation map.

Why not best long-term production architecture: production readiness needs repeatable evidence, not only partial route/source checks.

Business impact: product can be demonstrated, but should not be called final production-ready.

Technical risk: cross-page regressions, weak rollback/restore confidence, missing audit tamper proof, and untested tenant/scope combinations.

Fully solved would look like: multi-tenant UAT chains, backup/restore/rollback drills, audit retention/tamper proof, provider canaries, signed URL expiry, i18n/RTL, and empty/error/timeout sweeps.

Recommended next step: P0 before production promotion.

Owner service/module: product QA, platform operations, web/API/service owners.

Service extraction required now: no.

DB migration required now: no.

Deployment required now: no.

## Human-readable examples

- Alert notifications: an alert can trigger direct WhatsApp/email sends, but delivery is not a durable, queryable per-recipient record.
- Report delivery: a generated report can be emailed, but delivery status and retry are not first-class durable state.
- LPR: visit decisions and ledger proof are now present, but public LPR remains analytics compatibility, not native `lpr-service` authority.
- Ledger: replay/idempotency is much stronger, but an independent durable ledger event stream is not proven.
- Forensics: disabled processor state is now truthful; live AI processor activation remains future/provider work.

## Recommended next-step roadmap

P0 before production promotion:

- Run multi-tenant API/UI UAT with mock data for draw rule to alert to analytics to ledger to report; LPR policy to visit decision to ledger; Forensics job to callback; report generation to delivery status.
- Complete backup/restore/rollback and audit retention/tamper proof.
- Run capacity/load/soak proof or explicitly cap launch to low/no-usage pilot.
- Keep public LPR on analytics compatibility until ADR-approved native cutover.

P1 architecture hardening:

- Add durable notification and report delivery outbox/status/retry/provider-ID models.
- Decide durable ledger event transport/outbox and independent consumer.
- Convert high-risk Gateway string commands to typed/versioned contracts with contract tests.
- Expand observability service-by-service.
- Continue DB authority planning beyond reports/recordings.

Deferred:

- Native `lpr-service` authoritative cutover and DB migration.
- Live Forensics processor activation.
- Service extraction not required to prove current product workflows.

## Do-not-do-now list

- Do not deploy this evidence report.
- Do not merge into `codex/full-architecture-integration`.
- Do not run `kubectl apply/edit/patch/delete`.
- Do not run `terraform apply`.
- Do not run `helm upgrade/install`.
- Do not build or push Docker images.
- Do not add DB migrations or indexes.
- Do not rename public routes.
- Do not switch API Gateway public LPR reads to native `lpr.*`.
- Do not mutate live data, secrets, or production config.

## Open questions for product owner / platform owner

1. Is the next target low/no-usage production pilot or sustained real camera/report/upload usage?
2. Should notification hardening be a central notification service or per-service outbox first?
3. Which durable event transport is approved for Ledger: DB outbox, Redis stream, Core NATS, JetStream, Pub/Sub, or another broker?
4. What ADR path makes native `lpr-service` authoritative?
5. Which tenant pairs, roles, and mock data are approved for multi-tenant UAT?
6. What Forensics processor endpoint, allowlist, token source, and callback service-client are approved?
7. What audit retention/tamper policy is acceptable?
8. What disposable restore target and credentials path are approved?
9. Should report delivery share notification delivery infrastructure?
10. Which provider canaries are mandatory before alerts/reports are production-ready?

## Validation commands run

- `rg -n "NotificationService|twilio|nodemailer|sendMail|Promise\.allSettled|notification" services docs`
- `rg -n "analytics.lpr|analytics.lnpr|lpr\." services docs`
- `rg -n "operations.ledger|OperationsLedger|deadLetter|checkpoint|idempotency" services docs`
- `rg -n --glob '!services/graphify-out/**' "@MessagePattern|cmd:" services`
- `rg -n --glob '!services/graphify-out/**' "OpenTelemetry|otel|trace|metrics|observability|SLO" services docs deploy`
- `rg -n --glob '!services/graphify-out/**' "e2-standard-2|HPA|autoscaling|resources|limits|requests" docs deploy terraform`
- `rg -n --glob '!services/graphify-out/**' "DB opt-in|shared Mongo|database ownership|migration|backup|restore|rollback|tamper" docs services`

Notes:

- The repo does not have a root `terraform` directory in this worktree; Terraform evidence is under `deploy/terraform`, covered by the `deploy` scan.
- Follow-up targeted scans excluded `services/graphify-out/**` because generated graph output was too noisy.
- No deployment/runtime mutation was performed.
