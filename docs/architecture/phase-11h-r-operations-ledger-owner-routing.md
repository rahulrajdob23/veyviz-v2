# Phase 11H-R Operations-Ledger Owner Routing

Phase 11H-R moves operations-ledger routing forward without claiming final data ownership.

API Gateway now prefers `OPERATIONS_LEDGER_SERVICE_HOST` / `OPERATIONS_LEDGER_SERVICE_PORT`, falls back to the prior analytics env keys, and defaults to `operations-ledger-service:7001`. The operations-ledger owner service now forwards the full `operations.ledger.*` command surface to analytics compatibility so a source traffic switch does not turn existing read or write behavior into 501 responses.

This is not final architecture completion. Runtime rollout is not proven in this packet, private DB runtime ownership is still pending, data migration to `veyviz_operations_ledger` is not performed, and DB-backed outbox/rollback evidence remains required.

Required truth:

- `apiGatewayOperationsLedgerTargetsOwnerService=true`
- `operationsLedgerOwnerServiceCompatibilityForwarding=true`
- `operationsLedgerFullCommandSurfaceForwarded=true`
- `writeBehaviorPreservedThroughCompatibility=true`
- `operationsLedgerTrafficSwitchedInSource=true`
- `operationsLedgerTrafficSwitchedLive=false`
- `operationsLedgerPrivateDbRuntimeOwnership=false`
- `operationsLedgerDataMigrationPerformed=false`
- `operationsLedgerOutboxImplemented=false`
- `analyticsCompatibilityPreserved=true`
- `legacyAnalyticsLedgerCodeDeleted=false`
- `productionReady=false`

Validation:

- `pnpm --filter @veyviz/api-gateway exec jest src/api/operations-ledger/operations-ledger.service.spec.ts --runInBand`
- `pnpm --filter @veyviz/operations-ledger run test`
- `pnpm --filter @veyviz/api-gateway run build`
- `pnpm --filter @veyviz/operations-ledger run build`
- `node --test tools/architecture/check-phase-11h-r-operations-ledger-owner-routing.test.mjs`
- `node tools/architecture/check-phase-11h-r-operations-ledger-owner-routing.mjs`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`
