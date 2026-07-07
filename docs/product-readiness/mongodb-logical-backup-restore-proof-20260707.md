# Mongo Logical Backup And Restore Proof

Date: 2026-07-07

Result: PASS for pre-customer-data backup/restore proof.

What changed:

- Added Helm-managed `mongodb-logical-backup` CronJob.
- Added Helm-managed `mongodb-backup-restore-proof` post-upgrade Job.
- Used existing `reports-service` workload identity and existing `vevyiz-tenants-reports` bucket to avoid a new bucket or new paid service.
- Stored backups under `gs://vevyiz-tenants-reports/ops-backups/mongodb/vevyiz-tenants/`.

Live proof:

- Helm revision `188` failed because the first pinned cloud SDK support image was the wrong architecture for the node.
- Helm revision `189` deployed successfully after switching to `gcr.io/google.com/cloudsdktool/cloud-sdk@sha256:7805e8f25c698ac26606177ae77f1d68a14e6e276570bab4ecbb75de898cb4cb`.
- Proof job completed.
- `mongodump` created a compressed Mongo archive.
- The archive was uploaded to GCS.
- `mongorestore` restored `veyviz_prod_analytics` into a disposable restore-smoke database.
- The restore-smoke database was verified and dropped.

Evidence:

- Archive: `gs://vevyiz-tenants-reports/ops-backups/mongodb/vevyiz-tenants/live-proof-20260707/mongodb.archive.gz`
- Restore proof: `gs://vevyiz-tenants-reports/ops-backups/mongodb/vevyiz-tenants/live-proof-20260707/restore-proof.json`
- Archive bytes: `8303673`
- Source collections: `31`
- Restored collections: `31`
- Restore smoke cleanup: passed

Operator note:
This proves the current no-extra-cost logical backup path before customer data onboarding. It does not replace a future stronger DR posture with dedicated backup identity, retention policy, monitored RPO/RTO dashboard, and scheduled restore drills.
