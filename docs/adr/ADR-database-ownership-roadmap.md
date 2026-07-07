# ADR: Database Ownership Roadmap

Status: proposed roadmap, source validation prepared

## Decision

Veyviz will move from shared Mongo fallbacks toward service-owned logical databases with least-privilege users. The immediate implementation is limited to validation scaffolding, source inventory, and operator runbooks.

## Guardrails

- No live migration was performed.
- No collector deployment was performed.
- No Helm or Terraform mutation was performed.
- No production DB users, passwords, URIs, or tenant rows were printed.

## Current State

The data-authority catalog defines service owners, logical database names, logical users, cluster references, and owned collections or tables.

Reports and recordings already have runtime opt-in resolvers:

- reports: `REPORTS_DATABASE_CONFIG_OPT_IN`
- recordings: `RECORDINGS_DATABASE_CONFIG_OPT_IN`

Both still preserve legacy fallback behavior until production cutover is approved.

## Shared Mongo Fallback Inventory

The production readiness checker inventories `services/**/mongo.module.ts` and `services/**/mongoose.module.ts` files that still reference shared Mongo fallback keys such as `MONGO_URI`, `MONGO_DB`, or the default shared URI pattern. At minimum, this inventory currently includes:

- `services/reports/src/config/mongo.module.ts`
- `services/recordings/src/config/mongo.module.ts`

The inventory is evidence, not a migration command.

## Strict Ownership Validation

`validateServiceDatabaseOwnershipEnvironment` is now available in `@veyviz/data-authority` as a pure helper. It prepares production cutover validation for:

- exact logical database name;
- exact least-privilege logical user;
- exact operator-owned cluster reference;
- optional enforcement that production secret values come from mounted files instead of inline environment values.

The helper is not imported into new runtime services by this change.

## Migration Plans

### LPR

Target owner: `lpr`

Owned collections:

- `lnprEvents`
- `lprVisitSessions`
- `lprVehiclePolicies`
- `lprPurposes`

Plan:

1. Freeze source schema compatibility in analytics.
2. Create the service-owned logical DB and user through approved infrastructure.
3. Backfill by tenant with idempotent cursors and source checksums.
4. Switch reads to the LPR service projection.
5. Switch writes after replay and lag metrics pass.
6. Retire analytics compatibility only after rollback proof exists.

### Operations Ledger

Target owner: `operations-ledger`

Owned collections include ledger events, rules, contexts, evidence health, reports, and outbox state.

Plan:

1. Keep analytics compatibility until outbox replay and dead-letter dashboards are stable.
2. Validate private DB readiness through read-only health checks.
3. Backfill tenant-scoped collections and compare counts by tenant and status.
4. Switch command traffic only after operator approval.
5. Preserve replay filters and dead-letter restore evidence.

### notifications

Target owner: `alerts`

Existing alert collections remain alerts-owned. If notification attempt/outbox collections are added, they must be owned by alerts and must not reuse topology or analytics DB credentials.

Plan:

1. Add notification attempt/outbox schemas under alerts.
2. Validate provider failure metric events before enabling retries.
3. Backfill only if historical delivery attempts exist.
4. Restore by alerts-owned DB snapshot only.

### report delivery

Target owner: `reports`

Existing report settings, reports, and report run records are reports-owned. If report delivery attempt/outbox collections are added, they must be reports-owned.

Plan:

1. Keep report generation data reads through APIs/projections.
2. Store delivery attempts in the reports DB only after schema approval.
3. Use report run ids for idempotency and restore reconciliation.
4. Do not share alerts notification attempt collections.

## Rollback

Rollback before cutover means disabling service-specific opt-in and returning to the legacy fallback path. Rollback after cutover requires restoring the service-owned DB snapshot and replaying only that service's owned outbox.
