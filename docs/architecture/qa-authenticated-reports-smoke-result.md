# QA Authenticated Reports Smoke Result

## Phase

Phase 3K-W-STD added QA-only internal authenticated smoke coverage for reports. It did not expose public ingress, change production config, change service source, or change external contracts.

## Target

| Field           | Value                                                 |
| --------------- | ----------------------------------------------------- |
| Project         | `veyviz-qa`                                           |
| Active account  | `quadbridgeltd@gmail.com`                             |
| Cluster         | `veyviz-qa-gke-asia-south1`                           |
| Namespace       | `veyviz-qa`                                           |
| kubectl context | `gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1` |
| Runtime mode    | `internal-clusterip-authenticated-smoke`              |

## RED First Evidence

The first authenticated report attempt used a human-user principal and returned HTTP 503 because `LegalAcceptanceGuard` requires topology legal acceptance RPCs. The reports-only QA smoke stack intentionally does not deploy topology-service.

The successful smoke used a temporary QA OIDC client-principal access assertion with the `viewer` role and report permissions. That path still exercised JWT validation, tenant host enforcement, role checks, permission checks, and the reports routes without changing service source.

## QA Auth Harness

- ConfigMap `qa-smoke-jwks`
- Deployment `qa-smoke-jwks`
- Service `qa-smoke-jwks`
- API Gateway QA auth environment patch
- API Gateway `KEYCLOAK_ALLOWED_TENANTS` unset

The temporary private signing key and temporary access assertions were deleted locally after the smoke. No JWT, private key, cluster credential file, Mongo URI, password, or internal secret value was committed.

No token or private key was printed.

## Smoke Status

| Check                                 | HTTP status |
| ------------------------------------- | ----------- |
| Public health                         | 200         |
| Missing bearer credential             | 401         |
| Valid reports summary                 | 201         |
| Valid reports recipients              | 200         |
| Missing required permission           | 403         |
| Tenant A assertion with tenant B host | 403         |

## Service Exposure

All Services remain ClusterIP:

| Service           | Type      |
| ----------------- | --------- |
| `qa-smoke-jwks`   | ClusterIP |
| `api-gateway`     | ClusterIP |
| `reports-service` | ClusterIP |

No Ingress exists.

No LoadBalancer Service exists.

No NodePort Service exists.

## Inventory Counts

| Field                         | Value |
| ----------------------------- | ----- |
| `gatewayClientSends`          | 105   |
| `messagePatterns`             | 200   |
| `sharedMongoDefaults`         | 9     |
| `unsafeEnvFallbacks`          | 0     |
| `requiredExternalDocsMissing` | 0     |

## Boundaries

No production config changed.

No service source changed.

No external contract changed.

Tenant authorization remains unchanged.

No NATS or service mesh was added.

## Remaining External Validation Blockers

- Controlled QA-only public ingress decision remains separate.
- Final evidence bundle and cleanup decision remain separate.

## Rollback Note

No rollback was run. If an operator later wants cleanup, use a separate approved teardown phase for the `qa-smoke-jwks` resources and API Gateway QA auth environment reset. Do not delete the runtime smoke stack unless explicitly approved.
