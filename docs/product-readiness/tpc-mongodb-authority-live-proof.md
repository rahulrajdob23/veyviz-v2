# TPC MongoDB Authority Live Proof

Captured on 2026-07-10 against project `vevyiz-tenants`, namespace
`vevyiz-tenants`, Helm release revision 262.

## Result

`PASS`

- MongoDB is running with authentication and an internal key file.
- Eleven long-lived services use service-specific Mongo authorities.
- Every authority could read and write its own database.
- Every authority was denied access to another service database.
- Device Identity authority migration copied and verified 118 records across
  two tenants and ten source collections, with no malformed or tenantless rows.
- Operations Ledger authority migration copied and verified 20 collections.
  Source and target digests matched and no tenantless rows were accepted.
- The authenticated backup/restore proof restored Analytics 32/32 collections
  and Operations Ledger 22/22 collections into disposable databases, verified
  readback, and removed every disposable database.
- Backup artifact:
  `gs://vevyiz-tenants-mongodb-backups/ops-backups/mongodb/tpc-enforced-20260710-2132/mongodb.archive.gz`
- Backup archive size: 9,611,826 bytes.
- Current release has one-time authority migrations, seed, and restore proof
  disabled. The daily logical backup remains enabled.

## Runtime Convergence

MongoDB, Analytics, LPR, Device Identity, Operations Ledger, Runtime Config,
Topology, Alerts, Recordings, Reports, and Watchlist workloads are ready.

The Runtime Config rollout initially exposed an invalid explicit Mongo `_id`
index declaration. The service now relies on MongoDB's built-in `_id` index,
keeps its tenant index, passed 45 focused tests and a build, and runs the
Cloud-Built digest pinned in revision 262.

## Guardrails

- No direct database mutation was used.
- No `kubectl apply`, `edit`, `patch`, or `delete` was used.
- Runtime changes were made through Helm and Cloud Build only.
- No secret payload was printed or committed.
- Rollback to a pre-authority revision is prohibited. Rollback must target a
  known-good revision that retains authenticated MongoDB and every extracted
  authority service.

## Remaining Scope

This proves database authority, migration, tenant isolation at the database
credential boundary, backup, restore readback, and cleanup. It does not by
itself prove Ledger business-event replay/dead-letter behavior, native LPR
current-path UI parity, Forensics callback, provider delivery, or stream load.
