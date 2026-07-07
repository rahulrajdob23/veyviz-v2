# DB Ownership Migration Production Proof

Agent 6 source proof for database authority, migration, rollback, and restore ownership. This packet is source-only:
No live migration, No collector deployment, No Helm or Terraform mutation.

## Authority Inventory

| Domain                             | Current authority                                                                                                       | Production target                                                                                                    |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| LPR                                | Analytics compatibility remains authoritative for public API reads/writes until approved native cutover.                | Native LPR service owns LPR outbox/read-model state after ADR-backed migration and replay proof.                     |
| Operations Ledger                  | Analytics compatibility remains active for product behavior; operations-ledger owner package and private DB path exist. | Operations Ledger service owns `veyviz_operations_ledger` after migration parity, outbox replay, and rollback proof. |
| Notifications and reports delivery | Alerts and reports services own provider delivery attempts and tenant-safe failure events.                              | Same owner services, with provider canary evidence before production GO.                                             |
| Analytics                          | Analytics owns current analytics, LPR compatibility, and Operations Ledger compatibility collections.                   | Analytics retains analytics-only state after LPR/Ledger cutover.                                                     |
| Reports                            | Reports service owns reports metadata and delivery configuration.                                                       | Reports service owns `veyviz_reports` through service DB config and mounted secret-only production access.           |

## Collection, Index, And Migration Inventory

- LPR source collections include `lpr_workflow_outbox`, `lpr_read_model_projections`, and native LPR outbox schemas under `services/lpr/src`.
- Operations Ledger source collection target is `operation_outbox` plus logical database `veyviz_operations_ledger`.
- Analytics compatibility collections remain the production authority until a separate reviewed migration changes traffic.
- Reports Mongo ownership is represented in `libs/data-authority/src/service-database-config.ts` and `services/reports/src/config/mongo.module.ts`.
- Existing indexes are source-owned in their service schemas. No new production index build is executed by this lane.
- Migration/index required for this commit: no.
- Migration/index required before authoritative LPR or Ledger production cutover: yes, through a separately approved migration, replay, parity, restore, and rollback run.

## Least Privilege And Secrets

- Production database validation requires logical database names, logical users, and mounted secret file variables.
- Inline database URI/password alternatives are rejected for production ownership validation when mounted secrets are required.
- IAM/secret access must stay service-scoped: LPR, Operations Ledger, reports, analytics, notifications, and forensics do not share database authority credentials.
- Do not print or commit Secret Manager payloads, DB URIs, Redis URLs, SMTP credentials, Twilio tokens, bearer tokens, or mTLS material.

## Restore Ownership And Rollback

- Restore owner: platform/SRE runs provider restore; domain owner validates tenant-scoped readback for the affected service; release owner approves traffic movement.
- Restore proof could not be run in this source-only lane; see `artifacts/ops-proof/BLOCKED-db-restore-proof.json`.
- Rollback for this commit is a git revert only.
- Rollback for future DB cutover is traffic back to the current compatibility authority, followed by read parity, replay idempotency, and dead-letter review.
