# Database Ownership Runbook

## Guardrails

- No live migration without explicit approval.
- No collector deployment without explicit approval.
- No Helm or Terraform mutation without explicit approval.
- Do not print Mongo/PostgreSQL URIs, passwords, user certificates, tenant rows, or backup contents.

## Preflight

1. Run `node tools/architecture/check-production-db-ownership-readiness.mjs`.
2. Confirm reports opt-in source still contains `REPORTS_DATABASE_CONFIG_OPT_IN`.
3. Confirm recordings opt-in source still contains `RECORDINGS_DATABASE_CONFIG_OPT_IN`.
4. Confirm `validateServiceDatabaseOwnershipEnvironment` is available for production cutover validation.
5. Save the shared Mongo fallback inventory from the checker output.

## shared Mongo fallback inventory

Treat the inventory as a map of code still capable of using legacy `MONGO_URI` or `MONGO_DB` fallback configuration. It is not proof that production is currently using the fallback.

Known opt-in transitional services:

- reports
- recordings

Do not remove fallback behavior until a live cutover is approved and rollback proof exists.

## Production Ownership Validation

For each service, validate:

- service-specific isolation is a production mode;
- `*_DATABASE_CLUSTER_REF` matches the data-authority catalog;
- `*_MONGO_DB` or `*_DB_NAME` matches the catalog logical database;
- `*_MONGO_USER` or `*_DB_USER` matches the least-privilege logical user;
- production secret material is supplied through mounted files when strict enforcement is enabled.

## Restore ownership

Restore ownership means the owning service is the only service allowed to restore, replay, or reconcile its owned data.

Restore steps:

1. Identify the owning service from `libs/data-authority/src/database-authority.ts`.
2. Restore only that service-owned logical DB or table set.
3. Keep tenant authorization checks enabled during validation.
4. Verify counts by tenant without printing tenant rows.
5. Replay only the owning service's outbox or retry queue.
6. Record the snapshot id, service id, target DB name, and validation commands in the incident notes.

## Service Plans

LPR:

- Restore `lnprEvents`, `lprVisitSessions`, `lprVehiclePolicies`, and `lprPurposes`.
- Verify ingest and sessionization lag after restore.
- Keep analytics compatibility until LPR service read/write ownership is approved.

Operations Ledger:

- Restore ledger events, rules, contexts, evidence health, reports, and outbox state.
- Check dead-letter metrics before and after replay.
- Do not replay failed events without confirming idempotency keys and tenant-scoped filters.

notifications:

- Restore alerts-owned notification attempt or outbox collections only if those collections exist.
- Do not restore report delivery attempts into alerts-owned collections.

report delivery:

- Restore reports-owned report delivery attempts only if those collections exist.
- Reconcile by report run id and tenant-scoped report settings.

reports:

- Confirm `REPORTS_DATABASE_CONFIG_OPT_IN` before service-owned production validation.
- Keep legacy fallback available until approved cutover.

recordings:

- Confirm `RECORDINGS_DATABASE_CONFIG_OPT_IN` before service-owned production validation.
- Preserve object-storage references and signed URL boundaries during restore.

## Rollback

Before cutover, disable service-specific opt-in and redeploy the affected service. After cutover, rollback requires restoring the prior service-owned DB snapshot and replaying only the owning service's queued work.
