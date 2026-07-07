# Native LPR Cutover Final Proof

## Status

Source cutover proof is complete for the approved `vevyiz-tenants` environment. No live deployment, Kubernetes mutation, Secret Manager mutation, Docker build/push, or live DB mutation was performed.

Machine artifacts:

- `artifacts/product-proof/native-lpr-cutover-source-proof.json`
- `artifacts/product-proof/native-lpr-cutover-live-proof-template.json`
- `artifacts/product-proof/native-lpr-cutover.BLOCKED.json`

## Source Behavior

- `LPR_SERVICE_AUTHORITY_ENABLED=true` routes public `/api/lpr` reads and writes to native LPR.
- `LPR_SERVICE_AUTHORITY_ENABLED=false` or absent preserves Analytics compatibility for rollback.
- `LPR_SERVICE_AUTHORITY_FALLBACK_TO_ANALYTICS=false` in the `vevyiz-tenants` overlay prevents silent fallback during native-authoritative operation.
- Native LPR owns recognition ingest, LNPR facts, visit sessions, vehicle policies, purposes, visitor logs, visit decisions, authority flags, LPR alerts, and report/export facts.
- Native LPR visit decisions publish `operations.ledger.lpr_visit_decision.record`; the operations-ledger owner service records that as a durable `lpr.visit_decision_recorded.v1` outbox event.

## Backfill And Parity

The native materializer supports scoped rebuild proof without unsafe clears:

- It counts existing native sessions and source LNPR events.
- It refuses unscoped `clearExisting`.
- It returns `requiresClearExisting=true` when sessions already exist and `clearExisting` is not explicitly approved.

Live backfill dry-run and live data parity remain operator-run items because this pass did not mutate or read live DBs.

## Tenant Isolation

Native reads and writes are tenant-qualified, and visit-session mutations also apply camera-scope filters from API Gateway permission resolution. The source proof verifier checks tenant filters across gateway routing, LPR read/materialization, LPR authority writes, LPR outbox, and operations-ledger outbox handoff.

## Rollback

Rollback is flag-only:

1. Set `LPR_SERVICE_AUTHORITY_ENABLED=false`.
2. Keep `LPR_SERVICE_AUTHORITY_FALLBACK_TO_ANALYTICS=false` unless explicitly using fallback during incident response.
3. Verify `/api/lpr` read/write paths return to Analytics compatibility.

No data-destructive rollback is required by this source change.

## Live Blockers

The source pack is ready, but live production proof is blocked until an operator approves:

- deployment to `vevyiz-tenants`;
- live native LPR backfill dry-run scope;
- live parity reads;
- live rollback rehearsal;
- live report/export and tenant-isolation verification.
