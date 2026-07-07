# Phase 11E LPR Live Health Rollout

## Objective

Deploy LPR as private ClusterIP service for health/runtime proof without switching API traffic.

## Live Scope

- Project: `veyviz-qa`
- Cluster: `veyviz-qa-gke-asia-south1`
- Namespace: `veyviz-qa`
- Context: `gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1`
- Managed resources: `deployment/lpr-service`, `service/lpr-service`
- Image: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/lpr-service@sha256:4c1190f6c2be4cf3c3cfafd90a8ddfc6dfac73192cfec86b28db653bc5118274`

## Private ClusterIP Rollout

The rollout created only `deployment/lpr-service` and `service/lpr-service` in `veyviz-qa`.

- `runtimeTrafficSwitched=false`
- `legacyAnalyticsCompatibilityPreserved=true`
- `productionReady=false`

The service stays private as `ClusterIP`. No API Gateway traffic switch, DB migration, Redis stream change, public ingress, customer data access, analytics compatibility removal, JetStream enablement, or CQRS enablement happened in this phase.

## Health Proof

Health was validated through a temporary localhost port-forward to the private ClusterIP service.

- `/health/live`: HTTP `200`, `status=pass`, `serviceId=lpr`, `kind=live`
- `/health/ready`: HTTP `200`, `status=pass`, `serviceId=lpr`, `kind=ready`
- `/health/deep`: HTTP `200`, `status=pass`, `serviceId=lpr`, `kind=deep`

Optional deferred checks still remain inside the ready/deep payloads as warnings for unswitched runtime traffic, JetStream, and CQRS, but the overall service health is pass/pass/pass.

## Guardrails Honored

- `apiGatewayTrafficSwitched=false`
- `dbMigrationPerformed=false`
- `redisStreamChanged=false`
- `publicIngressCreated=false`
- `customerDataTouched=false`
- `analyticsCompatibilityRemoved=false`
- `jetStreamEnabled=false`
- `cqrsEnabled=false`

## Validation

- `node --test tools/architecture/check-phase-11e-lpr-live-health-rollout.test.mjs`
- `node tools/architecture/check-phase-11e-lpr-live-health-rollout.mjs`
- `pnpm --filter @veyviz/lpr run build`
- `pnpm --filter @veyviz/lpr run test -- --runInBand`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

## Rollback

```powershell
kubectl delete deployment/lpr-service service/lpr-service -n veyviz-qa --ignore-not-found
```

This removes the private LPR runtime proof without changing any API traffic path.
