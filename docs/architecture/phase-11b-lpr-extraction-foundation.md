# Phase 11B - LPR Extraction Foundation

## Objective

Phase 11B starts the LPR extraction boundary inside the analytics service without changing public API behavior. LPR owns its internal command contract and controller registration, while existing gateway callers keep using the legacy `analytics.*` command names.

This phase is source-only: `liveMutationPerformed=false`, `publicApiBehaviorChanged=false`, `routeChangesPerformed=false`, `dbChangePerformed=false`, and `redisStreamMutationPerformed=false`.

## LPR-Owned Internal Boundary

The LPR boundary is:

- `services/analytics/src/modules/lpr.module.ts`
- `services/analytics/src/domains/lpr/lpr.controller.ts`
- `services/analytics/src/domains/lpr/lpr.commands.ts`

`lpr.commands.ts` is the LPR-owned command contract. It records all compatibility command names currently needed by API Gateway and internal callers:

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

## Legacy Analytics Compatibility

The command names above intentionally remain `analytics.*` names. That preserves current API Gateway behavior and avoids route, contract, and client churn during this foundation step.

LPR command handlers are declared by `LprController`, and `AnalyticsModule` registers `LprModule` for runtime ownership. The legacy mixed analytics controller remains source-only compatibility context and is not registered by `AnalyticsModule`; keeping those literals preserves internal command catalog stability until the broader contracts owner approves a generated catalog update. Analytics-core commands and operations-ledger commands keep their existing module boundaries from Phase 11A.

## No Route, DB, Or Redis Change

No API Gateway source was changed. No public route, route handler, command name, service-client ingest path, database migration, model collection name, Redis stream key, Redis publisher, Redis consumer, deploy file, production config, package manifest, or lockfile was changed.

The LPR ingest compatibility command remains `analytics.lpr_recognitions.ingest`.

## Future LPR Service Extraction Criteria

Future extraction to a standalone `lpr-service` should wait for these conditions:

- A typed gateway compatibility client exists for LPR commands.
- Tenant-aware internal envelopes and bounded payload contracts exist for LPR reads and mutations.
- LPR model registration and Mongo authority have an approved DB isolation or migration plan.
- Compatibility tests prove the legacy `analytics.*` path and any future LPR-owned path during transition.
- Operational evidence proves retry, replay, retention, and failure-mode needs before any JetStream or CQRS decision changes.

JetStream/CQRS decision remains deferred. There is no explicit evidence in Phase 11B requiring event-stream persistence, durable consumers, CQRS read models, or a saga boundary.

## Guardrails

- `LprModule` owns LPR controller registration.
- `lpr.commands.ts` owns the LPR command contract.
- Legacy `analytics.*` command compatibility is preserved.
- No DB/schema/collection change is allowed.
- No Redis stream change is allowed.
- No public route change is allowed.
- JetStream/CQRS remains deferred.

## Validation

Required validation:

- `node --test tools/architecture/check-phase-11b-lpr-extraction-foundation.test.mjs`
- `node tools/architecture/check-phase-11b-lpr-extraction-foundation.mjs`
- `pnpm --filter @veyviz/analytics run build`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

## Residual Risks

- LPR still delegates through shared `AnalyticsDomainService` and `AnalyticsRuntimeModule`.
- LPR models remain registered in the shared analytics runtime until an approved DB/package extraction.
- Legacy `analytics.*` command names remain intentionally public to internal callers.
- This phase is not a production service extraction; `productionReady=false`.
