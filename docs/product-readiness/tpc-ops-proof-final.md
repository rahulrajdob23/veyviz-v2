# TPC Ops Proof Final

## Result

`PASS_WITH_PRE_CUSTOMER_DATA_CONDITION`.

The current release has scheduled Mongo logical backup, all-owner Mongo restore
readback, GCS backup artifacts, tenant-isolation release gates, signed-upload
expiry denial, Cloud SQL backup/PITR/deletion protection, and a real Helm
rollback/re-forward rehearsal.

## Live Rollback

- Revision 347 rolled back the release to revision 345.
- Revision 348 restored revision 346.
- The final app health endpoint returned HTTP 200.
- All deployments converged; Alerts ran the expected digest and its SMTP
  authentication preflight passed.

## Backup And Restore

- Eleven service-owned Mongo databases passed authenticated backup and
  disposable restore/readback with matching collection counts.
- The scheduled no-extra-cost path uses Helm-owned `mongodump`, existing GCS
  storage, lifecycle controls, and mock restore proof. Velero is not installed
  and is not required for this database restore path.
- Cloud SQL backups, PITR, and deletion protection are enabled.

## Owner Condition

No production customer data is claimed. A disposable Cloud SQL restore is still
required before customer data onboarding. It was not claimed as passed.

No direct Kubernetes mutation, direct DB edit, Secret Manager mutation, or local
image build/push was used.
