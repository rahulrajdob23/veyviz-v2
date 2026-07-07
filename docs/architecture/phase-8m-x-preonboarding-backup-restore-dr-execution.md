# Phase 8M-X Pre-Onboarding Backup Restore DR Execution

## phase

Phase 8M-X

## objective

Actually prove backup, restore, rebuild, recovery, and rollback before onboarding real clients.

Goal: can the team destroy, recreate, and recover the product data/runtime safely before real customer data exists?

## execution status

Execution completed for the approved QA production-candidate scope.

The operator assertion for this phase is `clientDataPresent=false`. The environment is treated as pre-onboarding production-candidate, not active-customer production. Production readiness remains false.

## scope and safety boundary

Live mutation was performed only in namespace `veyviz-qa`. The phase created temporary validation pods, recreated a non-customer QA recordings least-privilege DB user from existing Kubernetes secret refs, created in-pod backup archives, restored those archives into disposable DB names, validated count summaries, and dropped only disposable restore DBs.

No secret value, raw backup payload, raw tenant payload, raw log, connection URI, token, key, or credential was committed.

## cluster discovery

Read-only discovery confirmed:

| Check | Result |
| --- | --- |
| Active gcloud account observed | yes |
| GCP project | `veyviz-qa` |
| Kubernetes context | `gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1` |
| Namespace | `veyviz-qa` active |
| Namespace ingress | absent |
| Reports service | Ready `1/1` |
| Recordings service | Ready `1/1` |
| QA Mongo statefulset | Ready `1/1` |
| QA Core NATS reports | Ready `1/1` |

## backup execution

Backup executed from the QA Mongo statefulset pod `qa-reports-mongo-0`.

| Source DB | Summary evidence |
| --- | ---: |
| `veyviz_reports` | archive size summary recorded only |
| `veyviz_recordings_health` | archive size summary recorded only |

The backup archives remained inside the pod operation scope and were deleted after restore validation. Raw backup data was not copied out or committed.

## restore execution

Restore executed into disposable DB names only:

| Source DB | Disposable restore DB |
| --- | --- |
| `veyviz_reports` | `veyviz_reports_restore_smoke` |
| `veyviz_recordings_health` | `veyviz_recordings_restore_smoke` |

Collection count summaries were recorded for validation. No tenant payloads were recorded.

## restore validation

Reports recovery validated: the disposable reports restore DB existed and contained the expected collection shape with summary counts only.

Recordings recovery validated: the disposable recordings restore DB existed and contained the expected `recordings` collection shape with summary counts only.

## recordings least-privilege user durability

The recordings least-privilege DB user was absent before this phase, matching the Phase 8C residual risk after QA Mongo `emptyDir` reset. Under the approved pre-onboarding 8M-X scope, the non-customer QA user was recreated from existing Kubernetes secret refs without printing values.

Read-only auth using that app user then passed against `veyviz_recordings_health`.

## QA Mongo emptyDir risk

The QA Mongo `emptyDir` risk is explicitly accepted for this pre-onboarding production-candidate proof. The mitigation proven here is that backup/restore plus non-customer recordings app-user recreation can recover the current QA runtime before customer onboarding.

This does not make `emptyDir` durable storage. It does not approve production readiness.

## service health after restore

| Service | live | ready | deep |
| --- | --- | --- | --- |
| reports-service | pass | pass | pass |
| recordings-service | pass | pass | warn |

The recordings deep status remains `warn` because storage deep dependency checks are still metadata-only/not implemented. This matches the accepted Phase 8C health boundary.

`qa-core-nats-reports` remained Ready `1/1`. It was excluded from DB restore scope because it is not a durable database restore target and JetStream remains unapproved.

## rollback and rebuild procedure

Rollback validated by dropping only:

| Disposable DB | Result |
| --- | --- |
| `veyviz_reports_restore_smoke` | dropped |
| `veyviz_recordings_restore_smoke` | dropped |

No live DB name was dropped.

Rebuild procedure validated:

1. Backup reports and recordings DBs from QA Mongo without printing credentials.
2. Restore first into disposable `*_restore_smoke` DB names.
3. Validate collection count summaries only.
4. Recreate the non-customer recordings app DB user from existing Kubernetes secret refs if QA Mongo reset removed it.
5. Verify reports and recordings TCP health.
6. Drop only disposable `*_restore_smoke` DBs after evidence.

## destructive command scope

Destructive actions were scoped to disposable targets only. The only DB drops were the two `*_restore_smoke` DB names.

No live DB drop, main namespace delete, non-disposable secret delete, Artifact Registry image delete, public ingress change, production config change, Secret Manager change, IAM change, or external AI/service-client/mTLS contract mutation occurred.

## what was not changed

No public DNS, TLS, Ingress, deploy manifest, service source, production config, Secret Manager entry, IAM binding, external AI contract, service-client contract, mTLS contract, Artifact Registry image, main namespace, non-disposable secret, active customer data, NATS expansion, JetStream, CQRS, Saga, or read-model implementation was changed.

## production readiness

Production readiness remains false.

This phase proves a pre-onboarding QA backup/restore/rebuild drill, not full product production readiness.

## rollback note

The live rollback for this phase is complete: temporary validation pods were deleted and disposable restore DBs were dropped. If the committed evidence is wrong, rollback is a git revert of the artifact, report, checker, and package/docs inventory entries.

## audit criteria

Approve 8M-X only if backup executed, restore executed into disposable DBs, reports recovery validated, recordings recovery validated, restore DBs were deleted or explicitly retained with reason, no secrets/raw backups/tenant payloads were committed, destructive commands were scoped only to disposable targets, productionReady remains false, and guardrails pass.
