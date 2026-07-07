# Phase 11F-X LPR Private DB Execution

## Objective

Create the pre-onboarding LPR private logical DB/schema and least-privilege DB user, wire LPR DB secret metadata through GCP and Kubernetes secrets, patch `lpr-service` to use the private DB contract, and validate private LPR health without switching API Gateway traffic.

## Live Scope

- Project: `veyviz-qa`
- Cluster: `veyviz-qa-gke-asia-south1`
- Namespace: `veyviz-qa`
- Context: `gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1`
- Scope: pre-onboarding candidate only
- Managed runtime resources: `deployment/lpr-service`, `secret/qa-lpr-mongo-auth`
- GCP Secret Manager metadata: `veyviz-qa-lpr-mongo-uri`, `veyviz-qa-lpr-mongo-password`

## Required Fields

LPR private DB created: `true`.

LPR DB user created: `true`.

LPR service uses private DB: `true`.

LPR health live: `pass`.

LPR health ready: `pass`.

LPR health deep: `pass`.

API Gateway traffic switched: `false`.

Legacy analytics compatibility preserved: `true`.

Production ready: `false`.

## Private DB/User Execution

The QA pre-onboarding Mongo candidate now has logical database `veyviz_lpr` with marker collection `_phase_11f_x_private_db_execution`.

The application principal `veyviz_lpr_app` was created/updated with `readWrite` scoped only to `veyviz_lpr`. Verification proved the app user can read its own DB and is denied access to the legacy reports DB.

No analytics LPR collections were deleted. No analytics backfill was run.

## Secret Wiring

GCP Secret Manager secrets were created/updated in project `veyviz-qa`:

- `veyviz-qa-lpr-mongo-uri`
- `veyviz-qa-lpr-mongo-password`

Kubernetes Secret `qa-lpr-mongo-auth` was created in namespace `veyviz-qa` with key names:

- `MONGO_DB`
- `MONGO_PASSWORD`
- `MONGO_URI`
- `MONGO_USER`

Secret payload values were not printed into the report or artifact.

## LPR Deployment Patch

`deployment/lpr-service` now mounts `qa-lpr-mongo-auth` read-only at `/run/secrets/qa-lpr-mongo`.

The deployment uses these private DB env/file references:

- `LPR_DATABASE_ISOLATION_MODE=logical-db-per-service`
- `LPR_DATABASE_CLUSTER_REF=temporary-in-cluster-qa-mongo`
- `LPR_MONGO_URI_FILE=/run/secrets/qa-lpr-mongo/MONGO_URI`
- `LPR_MONGO_DB=veyviz_lpr`
- `LPR_MONGO_USER=veyviz_lpr_app`
- `LPR_MONGO_PASSWORD_FILE=/run/secrets/qa-lpr-mongo/MONGO_PASSWORD`
- `MONGO_URI_FILE=/run/secrets/qa-lpr-mongo/MONGO_URI`
- `MONGO_DB=veyviz_lpr`

The rollout completed successfully.

## Health Proof

Health was validated through a temporary localhost port-forward to the private ClusterIP service.

- `/health/live`: HTTP `200`, `status=pass`, `serviceId=lpr`, `kind=live`
- `/health/ready`: HTTP `200`, `status=pass`, `serviceId=lpr`, `kind=ready`
- `/health/deep`: HTTP `200`, `status=pass`, `serviceId=lpr`, `kind=deep`

## Guardrails Honored

- `apiGatewayTrafficSwitched=false`
- `analyticsBackfillPerformed=false`
- `analyticsLprCollectionsDeleted=false`
- `redisStreamChanged=false`
- `jetStreamEnabled=false`
- `cqrsEnabled=false`
- `publicIngressCreated=false`
- `productionDeploymentChanged=false`
- `legacyAnalyticsCompatibilityPreserved=true`
- `productionReady=false`

## Validation

- `node --test tools/architecture/check-phase-11f-x-lpr-private-db-execution.test.mjs`
- `node tools/architecture/check-phase-11f-x-lpr-private-db-execution.mjs`
- `pnpm --filter @veyviz/lpr run build`
- `pnpm --filter @veyviz/lpr run test -- --runInBand`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

## Rollback

Rollback is scoped to the QA candidate:

```powershell
kubectl -n veyviz-qa rollout undo deployment/lpr-service
kubectl -n veyviz-qa delete secret qa-lpr-mongo-auth --ignore-not-found
```

After approval, disable the current GCP Secret Manager versions for `veyviz-qa-lpr-mongo-uri` and `veyviz-qa-lpr-mongo-password`. If rollback requires removing DB state, run an approved Mongo admin command to drop `veyviz_lpr_app` and `veyviz_lpr`.

No API Gateway rollback is needed because traffic was not switched.

## Blockers

No blocker remains for the Phase 11F-X QA pre-onboarding candidate execution. Production readiness remains `false`.
