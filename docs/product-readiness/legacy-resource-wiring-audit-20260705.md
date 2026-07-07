# Legacy Resource Wiring Audit

Generated: 2026-07-05T17:12:45Z

Result: **PASS WITH OWNER EXCLUSION FOR PRE-PRODUCTION DATA**

## Direct Answer

The current `vevyiz-tenants` project has the expected Terraform-owned tenant
buckets, and live Helm/runtime configuration points product services at those
buckets.

Existing alert and recording metadata still contains many legacy phase bucket
references, but the owner decision is explicit: existing pre-production/test
audit and media data may be reset or excluded. Production readiness is proven
from fresh current-path data only.

Because of that, the legacy bucket references are not a production GO blocker
and do not require an external bucket IAM compatibility bridge.

## Current Runtime Buckets

Live runtime uses:

- `GCS_PROJECT_ID=vevyiz-tenants`
- `GCS_ALERTS_BUCKET=vevyiz-tenants-alerts`
- `GCS_RECORDINGS_BUCKET=vevyiz-tenants-recordings`
- `GCS_REPORTS_BUCKET=vevyiz-tenants-reports`
- `GCS_WATCHLIST_BUCKET=vevyiz-tenants-watchlist`

Terraform state contains the tenant media buckets for alerts, recordings,
reports, watchlist, and forensics.

## Active External Bucket IAM

The active tenant tfvars now has no external legacy bucket IAM bindings.

Validation:

- Targeted Terraform plan for
  `module.tenant_cell.google_storage_bucket_iam_member.external_workload_bucket_access`
  returned exit `0`.
- No external legacy bucket IAM changes are modeled for the active environment.

## Fresh Current-Path Proof

The current handoff path works against tenant-owned buckets:

- `POST https://ingest.veyviz.com/ingest-api/api/media/alerts/upload-url`
  issued a Pukalakkatt-scoped upload URL for `vevyiz-tenants-alerts`.
- Snapshot bytes uploaded successfully.
- Alert ingest returned HTTP `201`.
- Alert recording upload and ingest succeeded.
- Recording ingest using current-path media returned HTTP `201`.

Proof artifacts:

- `artifacts/product-readiness/current-bucket-alert-media-pukalakkatt-proof.json`
- `artifacts/product-readiness/current-bucket-alert-recording-media-pukalakkatt-proof.json`
- `artifacts/product-readiness/current-bucket-recording-ingest-pukalakkatt-proof.json`
- `artifacts/product-readiness/current-path-media-rollout-final-proof-20260705.json`

## UI Behavior

Old legacy media rows are no longer advertised as fetchable browser media.
They render as `No image` without direct GCS signed-read URLs and without
backend `500`/browser health failures.

Fresh current-path media remains available through authenticated Veyviz media
proxy routes.

## Remaining Non-Storage Gaps

- MongoDB scheduled/native backup proof is still incomplete.
- Velero proof is still incomplete; owner approved mock data for testing.
- Existing policy-audit hash-chain broken links still require approved
  repair/backfill or exclusion decision.
- Webhook receiver still rejects watchlist/topology canaries.
- Shared-viewer passworded session did not complete Keycloak-to-app return.

Machine artifact:
`artifacts/product-readiness/legacy-resource-wiring-audit-20260705.json`.
