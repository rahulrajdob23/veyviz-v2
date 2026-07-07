# Live Two-Tenant AI Rule Analytics and Ledger Proof - 2026-07-06

## Result

PASS for both tenants on Helm revision 183.

This proof used fresh live mock AI-rule measurement data against `https://app.veyviz.com` and `https://ingest.veyviz.com`. It verified that the current path writes through:

- Alerts downstream API/UI
- Analytics queue/dwell/restricted metrics
- Analytics queue-breaches API
- LNPR AI-rule context
- Operations Ledger event API
- Operations Ledger persisted events collection

## Deployment

- Helm release: `vevyiz-tenants`
- Namespace: `vevyiz-tenants`
- Revision: `183`
- Updated image: `analytics-service`
- Digest: `sha256:a1f5bbe66acda696641b5e08878e51229e16e56f9821676c2202502955d1fd41`
- Build tag: `ai-rule-ledger-fix-20260706-03`

## Fixes Proven

1. AI-rule threshold alerts are mirrored into the Analytics `alerts` collection so Analytics queue-breach reads no longer remain empty while Alerts service has data.
2. Operations Ledger area authorization now recognizes current `operations_areas.cameraIds`, not only legacy `area-camera-mappings`.
3. Operations Ledger outbox replay accepts persisted envelopes where optional fields were stored as `null`, preventing valid current-path events from being dead-lettered as malformed.
4. The live proof provisions a tenant-scoped Operations Ledger area and rule instance before ingesting the mock event.

## Tenant Proofs

### kgf-studio

- Run id: `1783318646651`
- Queue event id: `evt-ai-rule-queue-1783318646651`
- Plate text: `AIR646651`
- Operations area: `e2e-ai-rule-area-1783318646651`
- Camera/registry id: `e2e-ai-rule-cam-1783318646651`
- Ledger rule pack: `occupancy_above_limit`
- Ledger status: `reviewing`
- Proof artifact: `apps/web/artifacts/product-readiness/live-ai-rule-kgf-20260706-r183/live-ai-rule-downstream-ui-proof.json`

### pukalakkatt-builders

- Run id: `1783318683059`
- Queue event id: `evt-ai-rule-queue-1783318683059`
- Plate text: `AIR683059`
- Operations area: `e2e-ai-rule-area-1783318683059`
- Camera/registry id: `e2e-ai-rule-cam-1783318683059`
- Ledger rule pack: `occupancy_above_limit`
- Ledger status: `reviewing`
- Proof artifact: `apps/web/artifacts/product-readiness/live-ai-rule-pukalakkatt-20260706-r183/live-ai-rule-downstream-ui-proof.json`

## Validation Commands

- `pnpm --filter @veyviz/shared build`
- `pnpm --filter @veyviz/analytics test -- operations-ledger.service`
- `pnpm --filter @veyviz/analytics build`
- `helm lint deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml`
- `helm template vevyiz-tenants deploy/helm/veyviz-hub -n vevyiz-tenants -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml`
- `helm upgrade vevyiz-tenants deploy/helm/veyviz-hub -n vevyiz-tenants -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml --wait --timeout 15m`
- `kubectl rollout status -n vevyiz-tenants deploy/analytics-service --timeout=5m`
- `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-ai-rule-measurements-ingest.spec.ts --project=chromium --reporter=line` for `kgf-studio`
- `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-ai-rule-measurements-ingest.spec.ts --project=chromium --reporter=line` for `pukalakkatt-builders`

## Notes

- No direct Kubernetes patch/apply/edit/delete was used.
- No local Docker build/push was used.
- Runtime deployment was performed through Cloud Build image publication and Helm upgrade.
- Secret values were not printed or committed.
