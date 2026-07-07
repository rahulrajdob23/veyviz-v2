# Phase 10G-R Live Alerts Deep Health Rollout

## Objective

Roll out the Phase 10G alerts deep health source to `veyviz-qa` and record TCP health truth without alert seeding or notification sends.

## Live Scope

- Project: `veyviz-qa`
- Cluster: `veyviz-qa-gke-asia-south1`
- Namespace: `veyviz-qa`
- Context: `gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1`
- Target service: `alerts-service`
- Service type: `ClusterIP`
- Live mutation approved: `true`
- Live mutation performed: `true`
- Mutation scope: `veyviz-qa only`
- Production ready: `false`

## Image Rollout

The alerts image was built from `codex/direct-execution-round-integration` source commit `9cee0f6aef056a04d0fef829b484831d5b7752c4` and pushed to Artifact Registry.

- Image built and pushed: `true`
- Deployment patched by digest: `true`
- Environment preserved: `true`
- Before image: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts@sha256:fd8416cfc9afb5ddc05f28b7cda16ee05f52ce3cd7b5f0e4ea5c1a6a4c218b2c`
- After image: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts@sha256:435de7379daab404da797e317c803a8cd1cd0bd53ba05c50fb87b7b2313374ad`
- Env spec hash before and after: `f21a71769809c09eacadc289e680c8181a24e9474079f89d33ff70def928b077`
- Rollout status: `success`
- Ready replicas: `1`

## TCP Health Proof

Health was checked through a temporary localhost port-forward to the private `ClusterIP` service.

- `health.live`: `pass`
- `health.ready`: `pass`
- `health.deep`: `warn`

Deep health warning:

- `alerts-websocket-route-ownership-requires-gateway-proof`: the preserved QA alerts-service environment does not include the explicit websocket gateway proof flag, so deep health remains `warn` after the image rollout.

## Guardrails Honored

- `alertSeedingPerformed=false`
- `realNotificationSent=false`
- `publicMediaExposed=false`
- `authOrTenantShortcutUsed=false`
- `secretValuesPrinted=false`
- `productionReady=false`

No alert ingest, seed, real notification send, media signing request, public ingress change, auth shortcut, tenant shortcut, or secret-value print was performed.

## Validation

- `node --test tools/architecture/check-phase-10g-r-live-alerts-deep-health-rollout.test.mjs`
- `node tools/architecture/check-phase-10g-r-live-alerts-deep-health-rollout.mjs`
- `pnpm --filter @veyviz/alerts run build`
- `pnpm --filter @veyviz/alerts exec jest src/health/alerts-health.controller.spec.ts --runInBand`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

## Rollback

```powershell
kubectl --context gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1 -n veyviz-qa set image deployment/alerts-service alerts-service=asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/alerts@sha256:fd8416cfc9afb5ddc05f28b7cda16ee05f52ce3cd7b5f0e4ea5c1a6a4c218b2c; kubectl --context gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1 -n veyviz-qa rollout status deployment/alerts-service --timeout=300s
```

This rollback restores the previous alerts image digest only. It does not change environment, secrets, ingress, or tenant data.
