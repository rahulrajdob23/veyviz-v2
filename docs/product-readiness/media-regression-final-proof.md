# Media Regression Final Proof

Date: 2026-07-05

Branch: `codex/product-readiness-integration`

Final media result: `PASS`

## What Changed

- API Gateway now refuses to read alert/recording media from buckets outside
  the current configured read allowlist before touching GCS. Old rows pointing
  at legacy buckets become `404 media not found`, not backend `500`.
- Alerts-service list responses no longer advertise proxy URLs for legacy
  alert media buckets outside the current alert bucket allowlist. The browser
  therefore renders `No image` for excluded old rows without making failing
  preview/download requests.
- The active Terraform deployment config no longer models external legacy
  bucket IAM bindings. Production readiness is proven from fresh current-path
  media in tenant-owned buckets.

## Owner Decision

Existing pre-production/test audit and media data may be reset or excluded.
Production readiness is proven from fresh current-path data only.

That means `veyviz-hub-veyviz-phase2-ai-alerts` and similar legacy media rows
are not part of the production GO proof. They are deliberately not kept alive
through external bucket IAM.

## Fresh Current-Path Proof

- Pukalakkatt alert snapshot upload URL issued for bucket `vevyiz-tenants-alerts`.
- Snapshot bytes uploaded through the signed upload URL.
- Alert ingest returned HTTP `201`.
- Alert recording upload and ingest returned success using the current tenant
  media path.
- Recording ingest returned HTTP `201` using current-path media reference.

Proof artifacts:

- `artifacts/product-readiness/current-bucket-alert-media-pukalakkatt-proof.json`
- `artifacts/product-readiness/current-bucket-alert-recording-media-pukalakkatt-proof.json`
- `artifacts/product-readiness/current-bucket-recording-ingest-pukalakkatt-proof.json`
- `artifacts/product-readiness/current-path-media-rollout-final-proof-20260705.json`

## Deployment

- API Gateway Cloud Build: `4d353460-d047-43a6-a21c-2044b542722f`
- API Gateway signing/attestation build:
  `74e3f211-836c-43ce-ab56-187175bbb461`
- API Gateway digest:
  `sha256:c52aaa814a4f6c2601998e1f8682194cfe75cd709d2f0cbe3ee31bbfcca71982`
- Alerts-service Cloud Build: `4747bcae-110e-4333-b831-0cf4e148d948`
- Alerts-service signing/attestation build:
  `960720f3-7f23-4d7d-8267-414f7a9596fe`
- Alerts-service digest:
  `sha256:fe2152c03781d084d37c8fab6166cabe9ab5ba10dc5ecf54e24c1d9ab9367f1b`
- Helm release: `vevyiz-tenants`
- Helm revision: `169`

Live running images match the pinned digests for `api-gateway-core`,
`api-gateway-alerts`, and `alerts-service`.

## Validation

Passed:

- `node --test tools/deploy/validate-product-deployment-config.test.mjs`
- `terraform plan ... -target=module.tenant_cell.google_storage_bucket_iam_member.external_workload_bucket_access -detailed-exitcode`
  returned exit `0` with no external legacy bucket IAM changes.
- `pnpm --filter @veyviz/api-gateway test -- media.service`
- `pnpm --filter @veyviz/alerts test -- alert-idempotency`
- `helm lint deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml`
- `helm template vevyiz-tenants deploy/helm/veyviz-hub -n vevyiz-tenants -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml`
- `helm upgrade vevyiz-tenants deploy/helm/veyviz-hub -n vevyiz-tenants -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml --wait --timeout 10m`
- `node tools/quality/runtime-slo-security-check.mjs` against
  `https://app.veyviz.com`
- `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium --grep 'admin can sign in and traverse'`

The admin browser product matrix passed after the rollout. This proves the
Alerts page no longer produces legacy-media `500` or `404` browser health
failures, and the UI does not expose direct `storage.googleapis.com` signed-read
URLs.

## Current Decision

`mediaRegressionPassed=true`

This does not make the overall production decision `GO`; webhook receiver
acceptance, ops hardening, and shared-viewer authentication still have open
blockers in the final GO/NO_GO artifact.
