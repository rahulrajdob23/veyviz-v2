# Phase 8M Backup Restore DR Validation Packet

## phase

Phase 8M

## objective

Create the backup/restore and disaster-recovery validation packet for Veyviz.

## execution status

Execution is blocked. The blocker is `approved disposable backup/restore target unavailable`.

No backup/restore success is claimed until a disposable restore target exists.

No production backup or restore target is approved by Phase 8M.

No drop/delete/destructive command is approved.

Production readiness remains false.

## backup plan

The backup plan is metadata-only until separately approved. It requires an approved backup source, approved non-production credentials path, dry-run or plan output, and summary-only evidence. No backup payload, tenant data, credential, raw dump, or raw log is committed.

## restore plan

The restore plan requires a disposable QA restore namespace or disposable restore DB name, an approved restore target, and proof that the target is isolated from QA/prod. Restore execution remains blocked until the disposable target and rollback command are approved.

## DR plan

The DR plan verifies restore health, service readiness, reports and recordings recovery, tenant-negative checks after restore, and rollback proof. It must not use production as the restore target.

## rollback plan

Rollback requires an approved command that only removes or abandons the disposable restore target. Phase 8M does not approve namespace deletion, database drop, secret rotation, or production rollback execution.

## service DB boundaries

Service-owned DB boundaries must be preserved. Reports and recordings opt-in DB state must be recoverable without changing tenant semantics or reintroducing broad shared Mongo defaults as a production-ready claim.

## reports DB recovery

Reports DB recovery is included. Evidence must show the reports DB opt-in state can be restored to a disposable target and validated with read-only health and tenant-negative checks.

## recordings DB recovery

Recordings DB recovery is included. Evidence must show the recordings DB opt-in state can be restored to a disposable target and validated without public exposure or media-write mutation.

## shared Mongo risk

Shared Mongo remains a risk for services that have not completed durable service-owned DB isolation. Phase 8M documents this risk and does not claim product-wide DB isolation complete.

## QA Mongo emptyDir risk

QA Mongo uses `emptyDir` in the current evidence chain, so runtime state is non-durable. Backup/restore execution must use an approved source and disposable restore target before any success can be claimed.

## recordings least-privilege residual risk

The least-privilege recordings DB user remains non-durable while QA Mongo uses `emptyDir`. Durable least-privilege restoration requires a separately approved DB mutation.

## NATS pilot recovery decision

The Core NATS reports pilot is documented as retained or excluded from restore scope by explicit decision. JetStream remains unapproved, so no stream replay, durable consumer, or persisted NATS recovery is claimed.

## forbidden destructive commands

Drop database, delete namespace, destructive restore, production restore, secret rotation, Kubernetes patch/apply/delete, Docker build/push, Secret Manager mutation, IAM mutation, and public ingress changes are not approved.

## blocked execution reason

Approved disposable restore target, approved backup source, approved non-production credentials path, and approved rollback command are unavailable. Therefore backup/restore and DR validation are not executed.

## what was not changed

No live mutation, production mutation, DB mutation, DB restore execution, DB deletion, secret rotation, Kubernetes patch/apply/delete, Docker build/push, service source change, app change, library change, deploy manifest change, generated client change, production config change, live secret access, Secret Manager change, IAM mutation, production DB access, public ingress change, NATS expansion, JetStream, CQRS, service mesh, raw backup data commit, raw logs commit, tenant payload commit, or destructive command execution occurred.

## required remediation to execute

Provide `BACKUP_RESTORE_RUN=1`, explicit operator approval, a disposable QA restore namespace or disposable restore DB name, an approved backup source, an approved restore target, an approved rollback command, and confirmation that no production target is involved.

## audit criteria

Approve 8M only if the backup/restore/DR packet exists, execution is honestly blocked unless a disposable target exists, no destructive operation is approved or performed, reports and recordings recovery are covered, QA Mongo `emptyDir` and recordings least-privilege residual risk are documented, no secret/backup/tenant payloads are committed, `productionReady` remains false, contracts/security checks pass, and the commit is pushed.
