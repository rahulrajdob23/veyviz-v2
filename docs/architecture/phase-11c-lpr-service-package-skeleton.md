# Phase 11C LPR Service Package Skeleton

## Objective

Create a source-only LPR service package skeleton while preserving current runtime behavior. This phase does not switch traffic, deploy a service, move data authority, mutate Redis streams, or change API Gateway routing.

## Skeleton Created

- `services/lpr/package.json`
- `services/lpr/src/main.ts`
- `services/lpr/src/lpr.module.ts`
- `services/lpr/src/health/lpr-health.controller.ts`
- `services/lpr/src/contracts/lpr-command-contracts.ts`
- `services/lpr/src/health/lpr-health.controller.spec.ts`
- `services/lpr/src/contracts/lpr-command-contracts.spec.ts`

The package is a source skeleton. `pnpm-lock.yaml` is intentionally unchanged in this phase, so production install, build, deploy, and runtime ownership remain blocked until a later approved package/lockfile and rollout phase.

## Legacy Analytics Compatibility

Legacy Analytics Compatibility remains preserved. The following command names remain the compatibility contract and are not removed, renamed, or switched to LPR runtime traffic in Phase 11C:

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

## Runtime Boundary

- lprServiceSkeletonCreated=true
- runtimeTrafficSwitched=false
- apiGatewayChanged=false
- dbMigrationPerformed=false
- redisStreamChanged=false
- legacyAnalyticsCompatibilityPreserved=true
- jetstreamDecision=deferred
- cqrsDecision=deferred
- productionReady=false

The LPR health controller is source-only and intentionally does not register `@MessagePattern` handlers. This avoids internal command catalog drift and avoids creating any new runtime handling path during this phase.

## No Route, Deploy, DB, Redis, Or Production Change

No API Gateway route switch was made. No deployment manifest was added. No DB migration was introduced. No Redis stream changes were made. No production config was touched. Live mutation is not part of this phase.

## JetStream And CQRS

JetStream and CQRS decisions remain deferred. Phase 11C only records future command surfaces and skeleton package boundaries.

## Validation

- `node --test tools/architecture/check-phase-11c-lpr-service-package-skeleton.test.mjs`
- `node tools/architecture/check-phase-11c-lpr-service-package-skeleton.mjs`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

## Residual Risks

- LPR behavior still runs through the existing analytics compatibility path.
- The new `services/lpr` package is not production ready.
- Future runtime ownership still needs approved package lockfile handling, typed gateway compatibility clients, DB authority movement, deployment manifests, and live rollout evidence.
