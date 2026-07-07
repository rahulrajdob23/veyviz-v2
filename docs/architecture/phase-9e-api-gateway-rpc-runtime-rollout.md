# Phase 9E API Gateway RPC Runtime Rollout

Project: `veyviz-qa`
Namespace: `veyviz-qa`
Deployment: `api-gateway`
Live mutation: `veyviz-qa only`

## Required Fields

- phase: 9E
- apiGatewayImageBuiltAndPushed: true
- apiGatewayDeploymentPatched: true
- apiGatewayRolloutReady: true
- internalRpcAdoptionLive: true
- gatewayHealthLive: pass
- gatewayHealthReady: pass
- gatewayHealthDeep: warn
- publicUrlChanged: false
- tenantSemanticsChanged: false
- productionReady: false

## What Rolled

The QA runtime `api-gateway` deployment was rebuilt from the branch carrying the Phase 9D internal RPC alert-types adoption and pushed to:

- `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/api-gateway:phase-9e-0a63d9c-20260609133440`
- `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/api-gateway@sha256:b2af1c7459b6c0a6a818fcd92b6abf102511295dd591ef7f15e135d88b03af95`

The live deployment was patched by digest only with:

```bash
kubectl --context gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1 -n veyviz-qa set image deployment/api-gateway api-gateway=asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/api-gateway@sha256:b2af1c7459b6c0a6a818fcd92b6abf102511295dd591ef7f15e135d88b03af95
```

That preserves the existing environment and secret references while updating only the image digest.

## Rollout Result

- rollout status: `passed`
- deployment revision: `13`
- ready replicas: `1`
- available replicas: `1`
- observed image: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/api-gateway@sha256:b2af1c7459b6c0a6a818fcd92b6abf102511295dd591ef7f15e135d88b03af95`

Observed env metadata after rollout still includes the existing route-group, internal token, auth, Redis, alerts, watchlist, recordings, and reports settings. No public URL change or tenant shortcut was introduced.

## Health Proof

Temporary local port-forward probes against the ClusterIP service returned:

- `/health/live` -> `200`, body status `pass`
- `/health/ready` -> `200`, body status `pass`
- `/health/deep` -> `200`, body status `warn`

The `deep` warning is limited to `api-gateway.downstream.reports.deep` with reason code `reports-deep-check-not-implemented`. It is an honest runtime warning, not a failed rollout.

## Alert-Types Route Smoke

An unauthenticated `GET /api/alert-types` probe through the rolled image returned `401`. No operator credential or tenant shortcut was used. This is consistent with the public path remaining present behind auth instead of disappearing behind a `404`.

## Guardrails Held

- publicUrlChanged: false
- tenantSemanticsChanged: false
- authTenantMiddlewareChanged: false
- generatedClientsChanged: false
- productionConfigChanged: false
- tenantShortcutAdded: false

No public ingress, auth middleware change, tenant middleware change, generated client churn, or production config file edit was performed.

## Validation

- `node --test tools/architecture/check-phase-9e-api-gateway-rpc-runtime-rollout.test.mjs`
- `node tools/architecture/check-phase-9e-api-gateway-rpc-runtime-rollout.mjs`
- `pnpm --filter @veyviz/api-gateway run build`
- `pnpm --filter @veyviz/internal-rpc run build`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

## Rollback

```bash
kubectl rollout undo deployment/api-gateway -n veyviz-qa
kubectl rollout status deployment/api-gateway -n veyviz-qa --timeout=300s
```
