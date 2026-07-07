# Phase 11D LPR Runtime Package Integration

## Objective

Move the LPR skeleton toward a real runtime package while preserving current runtime behavior. This phase validates `@veyviz/lpr` as a workspace package with build and test coverage, but it does not switch API Gateway traffic, deploy the package, move data authority, mutate Redis streams, or change production configuration.

## Runtime Package Integration

- lprWorkspaceIntegrated=true
- lprBuildPasses=true
- lprTestsPass=true
- runtimeTrafficSwitched=false
- legacyAnalyticsCompatibilityPreserved=true
- dbMigrationPerformed=false
- jetstreamDecision=deferred
- cqrsDecision=deferred
- productionReady=false

`services/lpr` is included by the existing `services/*` workspace glob and has an importer entry in `pnpm-lock.yaml`. The package exposes build and test scripts, and `services/lpr/src/runtime/lpr-runtime-package-readiness.ts` records Phase 11D readiness as metadata-only health evidence.

## Legacy Analytics Compatibility

Legacy Analytics Compatibility remains preserved. LPR command compatibility continues to use the existing `analytics.*` command names, including:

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

No public route, API Gateway client, or internal command traffic is changed in Phase 11D.

## No Traffic Switch, Deploy, DB, Redis, Or Production Change

No API Gateway traffic switch was made. No deployment manifest was added or changed. No DB migration, schema authority move, seed, or backfill was performed. No Redis stream, consumer, publisher, ACL, or topic behavior changed. No production configuration or live environment was mutated.

## JetStream And CQRS

JetStream and CQRS decisions remain deferred. Phase 11D does not enable JetStream, durable consumers, CQRS read models, outbox behavior, sagas, or Redis stream changes.

## Validation

- `node --test tools/architecture/check-phase-11d-lpr-runtime-package-integration.test.mjs`
- `node tools/architecture/check-phase-11d-lpr-runtime-package-integration.mjs`
- `pnpm --filter @veyviz/lpr run build`
- `pnpm --filter @veyviz/lpr run test -- --runInBand`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

## Residual Risks

- LPR behavior still runs through the existing analytics compatibility path.
- The LPR package now has local runtime package build/test evidence, but it is not deployed and not production ready.
- Future runtime ownership still needs approved gateway compatibility clients, DB authority movement, deployment manifests, rollout evidence, and an explicit traffic migration decision.
