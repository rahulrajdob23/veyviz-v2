# Ops Adjusted Final Proof

Generated: 2026-07-05T16:15:00Z

Result: `BLOCKED`

Canonical proof:

- Machine artifact: `artifacts/ops-proof/ops-proof-final-adjusted.json`
- Human document: `docs/product-readiness/ops-proof-final-adjusted.md`

Owner decision remains recorded:

- `restoreDrillDeferredBecauseNoProductionUserData=true`
- `restoreDrillRequiredBeforeCustomerData=true`
- Restore drill was not executed and is not claimed as passed.

Current checks show Helm revision `167` is deployed and rollback history exists.
Cloud SQL automated backups and PITR are enabled, with recent successful
automated backups observed. Cloud SQL live deletion protection is now `true`
after a targeted Terraform apply that changed only
`settings.deletion_protection_enabled` from `false` to `true`.

Additional audit integrity follow-up:

- A non-destructive aggregate verifier ran inside `policy-audit-service`
  against `policy_audit_entries`.
- It printed no tenant IDs, row payloads, DB URLs, or secrets.
- It checked `838337` rows across `6` tenants.
- Hash formats, expiry fields, and first-row/null-prev rules passed.
- The verifier found `6905` broken hash-chain links.
- Source hardening was added and tested so future writes use a transaction
  scoped per-tenant Postgres advisory lock before reading the previous hash and
  inserting the next row.
- That source fix was built through Cloud Build
  `6d98d346-7b5a-49aa-8541-dd1bd0bfdf38`, signed and attested through Cloud
  Build `8d6cb564-c360-4722-a98b-2842f8364839`, and deployed through Helm
  revision `163`; it remains live in revision `167`. Existing broken links
  still require an approved repair/backfill decision.
- Helm revision `167` removed stale executable release defaults for
  `surveillance-demo-490508` and old `veyviz-prod/*` media prefixes; live Helm
  values now point project, registry, runtime GCS project, buckets, and media
  prefixes at `vevyiz-tenants`. Cloud Build defaults now point at
  `asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz`.

Ops adjusted hardening remains blocked by:

- MongoDB StatefulSet and retained PVC are present, but no scheduled
  Mongo/native backup proof was found.
- Velero is not installed; volume snapshot APIs exist, but no Velero schedules,
  backups, restores, or backup storage location are configured.
- Live policy-audit hash-chain verification failed with existing broken links;
  no controlled tamper drill or approved repair/backfill has been completed.
