# Final Production Readiness After Blocker Burn GO/NO_GO

Generated: 2026-07-05T17:12:45Z

Final decision: `NO_GO`

## Cleared Or Improved

- Helm revision `169` deployed successfully.
- API Gateway media-read allowlist fix is built, signed, attested, deployed,
  and live.
- Alerts-service list-media allowlist fix is built, signed, attested,
  deployed, and live.
- Fresh current-path Pukalakkatt alert snapshot upload, alert recording upload,
  alert ingest, and recording ingest passed through tenant-owned buckets.
- Active Terraform deployment config no longer models external legacy bucket
  IAM bindings.
- Existing pre-production/test audit and media data is owner-approved for reset
  or exclusion. Production readiness is proven from fresh current-path data.
- The Alerts browser path no longer exposes direct `storage.googleapis.com`
  signed-read URLs.
- Old legacy media rows are no longer advertised to the browser as fetchable
  media, so excluded rows render as `No image` without backend `500` or browser
  health failures.
- Runtime health passed against `https://app.veyviz.com`.
- Admin production product matrix passed after revision `169`.
- Pukalakkatt service-client material and tenant-scoped live proof passed.
- Pukalakkatt Redis external TLS/ACL proof passed.
- Provider delivery IDs are captured in the provider canary artifact.
- Forensics live processor remains excluded by owner; disabled-state proof
  remains accepted.
- `cloud-processor` is intentionally rendered at `0/0` replicas by Helm. This
  is not a missing pod or crashloop; it is an inactive live AI/processor
  capability and must not be claimed as active.
- Supply-chain signing and attestation passed for the final first-party image
  digests used in this burn.

## Current Media Decision

`mediaRegressionPassed=true`

The earlier external legacy bucket IAM path is not a production requirement
after the owner decision to reset/exclude pre-production media. We do not need
to keep `veyviz-hub-veyviz-phase2-ai-alerts` alive for the production GO proof.

Current media proof:

- `artifacts/product-readiness/media-regression-final-proof.json`
- `artifacts/product-readiness/current-path-media-rollout-final-proof-20260705.json`
- `artifacts/product-readiness/current-bucket-alert-media-pukalakkatt-proof.json`
- `artifacts/product-readiness/current-bucket-alert-recording-media-pukalakkatt-proof.json`
- `artifacts/product-readiness/current-bucket-recording-ingest-pukalakkatt-proof.json`

## Deployment Evidence

- API Gateway build: `4d353460-d047-43a6-a21c-2044b542722f`
- API Gateway signing/attestation:
  `74e3f211-836c-43ce-ab56-187175bbb461`
- API Gateway digest:
  `sha256:c52aaa814a4f6c2601998e1f8682194cfe75cd709d2f0cbe3ee31bbfcca71982`
- Alerts-service build: `4747bcae-110e-4333-b831-0cf4e148d948`
- Alerts-service signing/attestation:
  `960720f3-7f23-4d7d-8267-414f7a9596fe`
- Alerts-service digest:
  `sha256:fe2152c03781d084d37c8fab6166cabe9ab5ba10dc5ecf54e24c1d9ab9367f1b`
- Helm release: `vevyiz-tenants`
- Helm revision: `169`

## Remaining Blockers

- `WEBHOOK-WATCHLIST-SIGNATURE`: signed runtime canary reached the receiver.
  Latest recorded rerun from `integration-dispatcher` at
  2026-07-05T13:27:22Z still returned HTTP `400` with
  `watchlist_webhook_signature_invalid` for `watchlist.person.upsert`.
- `WEBHOOK-TOPOLOGY-AUTH`: signed runtime canary reached the receiver. Latest
  recorded rerun from `integration-dispatcher` at 2026-07-05T13:27:22Z still
  returned HTTP `401` with `forensics_auth_required` for
  `topology.camera.upsert`.
- `OPS-ADJUSTED-HARDENING`: restore deferral is recorded and Cloud SQL backup
  posture is proven, but MongoDB scheduled/native backup proof, Velero proof,
  and the existing policy-audit hash-chain repair/backfill decision remain
  incomplete. The owner approved mock data for Velero testing, but that drill
  has not yet been completed in this artifact.
- `SHARED-VIEWER-AUTH-SESSION`: admin matrix passed, but the shared-viewer
  Playwright run using the supplied local credential source reached Keycloak
  and did not return to the app within 90 seconds.

## Validation

Passed:

- `node --test tools/deploy/validate-product-deployment-config.test.mjs`
- Terraform targeted external bucket IAM plan returned exit `0`, proving no
  active external legacy bucket IAM changes are modeled.
- `pnpm --filter @veyviz/api-gateway test -- media.service`
- `pnpm --filter @veyviz/alerts test -- alert-idempotency`
- `helm lint deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml`
- `helm template vevyiz-tenants deploy/helm/veyviz-hub -n vevyiz-tenants -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml`
- `helm upgrade vevyiz-tenants deploy/helm/veyviz-hub -n vevyiz-tenants -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml --wait --timeout 10m`
- `node tools/quality/runtime-slo-security-check.mjs` against
  `https://app.veyviz.com`
- `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium --grep 'admin can sign in and traverse'`

Blocked:

- `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium --grep 'viewer can sign in and traverse'`
  did not complete because Keycloak did not return to the app within 90
  seconds for the supplied shared-viewer credential source.

Production remains `NO_GO` until all required non-excluded blockers are green.
