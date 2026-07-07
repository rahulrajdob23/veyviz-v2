# Ops Proof Final Adjusted

Generated: 2026-07-05T16:15:00Z

Result: **BLOCKED**

Owner restore decision recorded:

- `restoreDrillDeferredBecauseNoProductionUserData=true`
- `restoreDrillRequiredBeforeCustomerData=true`
- Restore drill was not executed and is not claimed as passed.

Read-only proof gathered:

- Helm history exists; revision `167` is deployed.
- Rollback command is documented as `helm rollback vevyiz-tenants <revision> -n vevyiz-tenants --wait --timeout 10m`.
- Terraform backend is present: bucket `veyviz-tfstate-vevyiz-tenants`, prefix `premium-shared-cost`.
- Terraform state bucket has versioning and seven-day soft delete.
- Tenant GCS buckets have versioning, seven-day soft delete, and lifecycle transition to Nearline after 30 days.
- Cloud SQL backups and PITR are enabled with seven retained backups. Recent
  automated backups were observed with successful statuses on July 2, July 3,
  and July 4, 2026.
- Cloud SQL live deletion protection is now `true`. A targeted Terraform plan
  changed only `settings.deletion_protection_enabled` from `false` to `true`
  with `0` adds and `0` destroys; post-apply Terraform target planning now
  reports no changes.
- MongoDB StatefulSet `mongodb` is ready with retained PVC `data-mongodb-0`
  at `50Gi`, but no scheduled/native backup CronJob or backup artifact was
  found.
- Signed URL negative expiry proof passed in
  `artifacts/product-readiness/gcs-signed-url-expiry-final-proof.json`.
- A non-destructive aggregate policy-audit hash-chain verifier ran inside
  `policy-audit-service` and printed no tenant IDs, row payloads, DB URLs, or
  secrets. It checked `838337` rows across `6` tenants. Hash formats, expiry
  fields, and first-row/null-prev rules passed, but it found `6905` broken
  hash-chain links.
- Source hardening was added and tested so future policy-audit writes use a
  transaction scoped per-tenant Postgres advisory lock before reading the
  previous hash and inserting the next row. This source fix was built through
  Cloud Build `6d98d346-7b5a-49aa-8541-dd1bd0bfdf38`, signed and attested
  through Cloud Build `8d6cb564-c360-4722-a98b-2842f8364839`, and deployed
  through Helm revision `163` with digest
  `sha256:5767b9cb508be4562d85fd66d0706f3fff83b31b327a1c5def67e86cda429581`.
  It remains live in Helm revision `167`. Existing broken links still require
  an approved repair/backfill decision.
- Helm revision `167` also removed stale executable release defaults that still
  referenced `surveillance-demo-490508` and old `veyviz-prod/*` media prefixes;
  live Helm values now point project, registry, runtime GCS project, buckets,
  and media prefixes at `vevyiz-tenants`. Cloud Build defaults now point at
  `asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz`.
- Allowed Helm rollouts were executed for runtime/provider evidence after the
  original ops snapshot.
- A targeted Terraform apply was executed only to enable Cloud SQL live
  deletion protection through the approved reproducible Terraform path.
- No Helm rollback, kubectl apply/edit/patch/delete, restore drill, or local
  Docker build/push was executed for this ops proof.

Remaining blockers:

- No Mongo scheduled/native backup proof was found.
- Velero is not installed; volume snapshot APIs exist but no Velero schedules,
  backups, restores, or backup storage location are configured.
- Live policy-audit hash-chain verification failed with existing broken links;
  no controlled tamper drill or approved repair/backfill has been completed.

Machine artifact: `artifacts/ops-proof/ops-proof-final-adjusted.json`.
