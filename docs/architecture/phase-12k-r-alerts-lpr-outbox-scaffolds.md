# Phase 12K-R Alerts/LPR Outbox Scaffolds

Phase 12K-R closes the source-level blocker that Phase 12K recorded for alerts and LPR DB-backed outbox scaffolds.

This phase is source-only. It does not enable dispatch workers, publish events, enable JetStream, mutate live databases, alter tenant semantics, or change public routes.

## Implemented Evidence

- Alerts now has a tenant-scoped Mongo outbox model at `services/alerts/src/models/alerts-outbox-event.model.ts`.
- Alerts now has an append service at `services/alerts/src/services/alerts-outbox.service.ts`.
- Alerts wires the outbox model and provider through the existing alerts module imports.
- LPR now has a tenant-scoped Mongo outbox schema at `services/lpr/src/domains/lpr-outbox.schemas.ts`.
- LPR now has an append service at `services/lpr/src/domains/lpr-outbox.service.ts`.
- LPR wires the outbox model and provider through `services/lpr/src/lpr.module.ts`.

Both outbox scaffolds persist pending records with tenant scope, aggregate identity, schema version, attempt metadata, next-attempt timing, payload, optional metadata, and optional idempotency key support. Alerts and LPR keyed appends now use the idempotency key as the primary append path through an atomic Mongo upsert with `$setOnInsert`, so retries return the existing outbox record instead of relying on duplicate-key failure handling.

- `alertsPrimaryIdempotentAppendProven=true`
- `lprPrimaryIdempotentAppendProven=true`
- `primaryIdempotentOutboxDesignProven=true`

## Safety Boundary

- `liveMutationPerformed=false`
- `dbMutationPerformed=false`
- `dispatchRuntimeEnabled=false`
- `jetstreamImplemented=false`
- `tenantSemanticsChanged=false`
- `secretValuesPrinted=false`
- `rawTenantPayloadsCommitted=false`
- `productionReady=false`

## Remaining Blockers

- Device-identity/runtime-config private DB ownership execution remains pending.
- Observability closure remains pending.
- Outbox dispatch workers and runtime publication remain disabled until service-specific rollout evidence is approved.

## Validation

- `pnpm --filter @veyviz/alerts exec jest src/services/alerts-outbox.service.spec.ts --runInBand`
- `pnpm --filter @veyviz/lpr run test -- src/domains/lpr-outbox.service.spec.ts --runInBand`
- `pnpm --filter @veyviz/alerts run build`
- `pnpm --filter @veyviz/lpr run build`
- `node --test tools/architecture/check-phase-12k-r-alerts-lpr-outbox-scaffolds.test.mjs`
- `node tools/architecture/check-phase-12k-r-alerts-lpr-outbox-scaffolds.mjs`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`
