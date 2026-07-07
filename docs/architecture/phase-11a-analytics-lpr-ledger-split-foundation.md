# Phase 11A - Analytics, LPR, And Ledger Split Foundation

## Objective

Phase 11A starts the analytics-core, LPR, and operations-ledger split inside `services/analytics/src` without changing external behavior. It separates internal Nest controller/module ownership, records target contract names, and adds a checker that rejects drift from the no-mutation foundation scope.

This phase is source-only. `liveMutationPerformed=false`, `routeChangesPerformed=false`, `dbChangePerformed=false`, and `redisStreamMutationPerformed=false`.

## Internal Split Foundation

`AnalyticsModule` now imports three internal ownership modules:

- `AnalyticsCoreModule`
- `LprModule`
- `OperationsLedgerModule`

Those modules register separate controllers:

- `services/analytics/src/domains/analytics-core/analytics-core.controller.ts`
- `services/analytics/src/domains/lpr/lpr.controller.ts`
- `services/analytics/src/domains/operations-ledger/operations-ledger.controller.ts`

The shared provider graph remains in `AnalyticsRuntimeModule`. That keeps the existing analytics runtime, query service, realtime websocket service, and operations-ledger service together while the command handlers are separated by future service owner.

## Contract Names And Ownership

Target ownership names:

- `analytics-core-service`
- `lpr-service`
- `operations-ledger-service`

Compatibility command names are intentionally preserved for Phase 11A. Analytics-core commands continue to use `analytics.*`, LPR/LNPR commands continue to use the existing `analytics.lpr_*` and `analytics.lnpr_*` names, and operations-ledger commands continue to use `operations.ledger.*`.

This creates an ownership boundary without requiring API Gateway source changes, package changes, or route compatibility shims.

## No Route, DB, Or Redis Change

No API Gateway source was changed. No HTTP route name, internal command name, websocket scope, service-client ingest path, database migration, model collection name, Redis stream key, deployment file, production config, package manifest, or lockfile was changed.

The LPR service-client ingest command remains `analytics.lpr_recognitions.ingest`. The operations-ledger event list command remains `operations.ledger.events`. Existing analytics-core read and mutation commands remain in place.

## Guardrails

- The Phase 11A checker validates the JSON artifact and Markdown report.
- The checker requires all three internal module names and target owners.
- The checker requires source controller files for analytics-core, LPR, and operations-ledger.
- The checker verifies required compatibility commands are still present in the owning controller files.
- The checker rejects live, route, DB, or Redis mutation flags.
- The checker scans the artifact and report for secret-looking fragments.

## Validation

Planned focused validation:

- `node --test tools/architecture/check-phase-11a-analytics-lpr-ledger-split-foundation.test.mjs`
- `node tools/architecture/check-phase-11a-analytics-lpr-ledger-split-foundation.mjs`
- `pnpm --filter @veyviz/analytics exec jest domains/analytics/analytics.service.spec.ts smoke.spec.ts --runInBand`
- `pnpm --filter @veyviz/analytics run build`
- `git diff --check`

## Residual Risks

- LPR still uses legacy `analytics.*` command names until package and gateway changes are allowed.
- Operations-ledger still derives events in-process from the shared analytics runtime until a replay-safe event contract is implemented.
- Shared metadata models remain registered together inside the analytics runtime module.
- This is not production-ready service extraction; `productionReady=false`.
