# Phase 8JK-X QA Web Auth Execution Target

## Objective

Create or prove a usable pre-onboarding QA web/auth execution target for Phase 8J, 8K, and 8L.

## Status

Blocked. `readyFor8J8K8LExecution=false`.

The live QA target is not usable for authenticated web execution because `veyviz-qa` has no `web` Deployment, no `web` ClusterIP Service, no public ingress, no QA Artifact Registry `web` image, and no Keycloak Deployment or Service with an existing admin path for creating or proving tenant A/B read-only principals.

## Required Evidence

| Evidence field                         | Value |
| -------------------------------------- | ----- |
| `qaWebTargetAvailable`                 | false |
| `qaAuthTenantPairAvailable`            | false |
| `tenantAReadOnlyStorageStateCreated`   | false |
| `tenantBReadOnlyStorageStateCreated`   | false |
| `storageStatesCommitted`               | false |
| `secretValuesPrinted`                  | false |
| `publicIngressCreated`                 | false |
| `readyFor8J8K8LExecution`              | false |

## Live Read-Only Probe

Target:

- Project: `veyviz-qa`
- Cluster: `veyviz-qa-gke-asia-south1`
- Context: `gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1`
- Namespace: `veyviz-qa`
- Active account observed: `quadbridgeltd@gmail.com`

Commands run:

```text
kubectl --context gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1 -n veyviz-qa get deploy,sts,svc,ingress -o wide
kubectl --context gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1 -n veyviz-qa get pods -o wide
gcloud artifacts docker images list asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa --project=veyviz-qa --include-tags --format=json
gcloud config get-value project
gcloud auth list --filter=status:ACTIVE --format='value(account)'
```

Observed Deployments:

- `alerts-service`
- `api-gateway`
- `qa-core-nats-reports`
- `qa-smoke-jwks`
- `recordings-service`
- `reports-service`
- `topology-health-redis`
- `topology-service`

Observed StatefulSets:

- `qa-reports-mongo`

Observed Services are all `ClusterIP`:

- `alerts-service`
- `api-gateway`
- `qa-core-nats-reports`
- `qa-reports-mongo`
- `qa-smoke-jwks`
- `recordings-service`
- `reports-service`
- `topology-health-redis`
- `topology-service`

Observed QA Artifact Registry packages:

- `alerts`
- `api-gateway`
- `recordings`
- `reports`
- `topology`

No `web` image package was observed.

## Mutation Boundary

No live mutation was performed.

The approved live mutation boundary allowed a `web` Deployment or `web` ClusterIP Service only if existing deploy assets/images existed. The live read-only inventory did not find a QA `web` image or existing `web` runtime resource, so creating a web target would require a separate build/deploy approval outside this packet.

The approved tenant/user/session mutation boundary allowed test tenant, user, or session creation only if an existing Keycloak/admin path was available and no real client data existed. The live read-only inventory did not find a Keycloak Deployment or Service in `veyviz-qa`, and no secret values were accessed.

## Storage States

No Playwright storage-state files were generated.

Storage states cannot be generated until all of the following exist:

- A reachable QA web origin.
- Existing tenant A read-only principal.
- Existing tenant B read-only principal.
- A known auth path for those principals.

No storage-state files were committed.

## What Was Not Changed

No public ingress, DNS, TLS, production customer data, secret values, API Gateway/auth middleware, tenant semantics, auth disabling, or business database fixture seeding was changed.

No `web` Deployment or Service was created or updated.

No Keycloak realm, tenant, user, password, client, or session was created.

## Blocker

QA web/auth execution target is not usable: `veyviz-qa` has no web Deployment/Service/image and no Keycloak/admin tenant A/B read-only auth path available within the approved mutation scope.

## Next Approval Needed

One of these follow-up paths is needed before Phase 8J, 8K, or 8L can execute:

- Build and push an approved QA `web` image, then create an internal-only `web` Deployment and `ClusterIP` Service in `veyviz-qa`.
- Provide an existing reachable QA web/auth origin with tenant A and tenant B read-only principals.
- Approve the required Keycloak/admin runtime path for QA tenant/user setup without exposing secrets or touching production data.

## Rollback Note

No rollback is required because no live mutation was performed. Revert this evidence packet if the recorded blocker is superseded by a later QA web/auth target.

## Validation Commands

- `node --test tools/architecture/check-phase-8jk-x-qa-web-auth-execution-target.test.mjs`
- `node tools/architecture/check-phase-8jk-x-qa-web-auth-execution-target.mjs`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`
