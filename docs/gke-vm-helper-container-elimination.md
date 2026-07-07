# GKE VM Helper Container Elimination Gate

This Phase 3 validation lane prevents VM/Docker Compose helper containers from leaking into the Kubernetes/GKE target.

It is non-mutating. It does not create a cluster, apply manifests, push images, change DNS, change IAM, write Secret Manager values, or provision databases, buckets, or networking.

## Why This Exists

The Docker Desktop and VM Compose profile currently shows many containers that are not all production GKE workloads.

Kubernetes should not blindly preserve those container names. Some are real product services. Some are one-shot migration/bootstrap jobs. Some are TLS or PKI helpers that should be replaced by Kubernetes/GKE platform primitives.

This gate makes that distinction mechanical.

## Classification

| Compose container              | GKE classification                               | Decision                                                                                        |
| ------------------------------ | ------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `web`                          | real GKE workload                                | Deployment owned by `platform-core`.                                                            |
| `api-gateway-core`             | real GKE workload                                | Deployment owned by `platform-core`.                                                            |
| `api-gateway-alerts`           | real GKE workload                                | Deployment owned by `alerts`.                                                                   |
| `topology-service`             | real GKE workload                                | Deployment owned by `platform-core`.                                                            |
| `keycloak`                     | real GKE workload or managed identity dependency | Keep as GKE workload in phase 1 unless replaced by managed/external identity later.             |
| `integration-dispatcher`       | real GKE workload                                | Real webhook/integration worker. Owned by optional `integrations` ServicePack.                  |
| `forensics-service`            | real GKE workload                                | Deployment owned by `forensics`.                                                                |
| `forensics-migrate`            | Kubernetes Job or CI/CD migration step           | DB schema migration for forensics PostgreSQL. Never run as permanent Deployment.                |
| `forensics-mock-processor`     | dev/test-only overlay                            | Test or stage proof only. Forbidden in base and production manifests.                           |
| `web-tls`                      | eliminated/replaced by platform primitive        | Use Kubernetes Service plus ingress/gateway/cert-manager/Istio TLS.                             |
| `api-gateway-core-tls`         | eliminated/replaced by platform primitive        | Use Kubernetes Service plus ingress/gateway/cert-manager/Istio TLS.                             |
| `api-gateway-alerts-tls`       | eliminated/replaced by platform primitive        | Use Kubernetes Service plus ingress/gateway/cert-manager/Istio TLS.                             |
| `mqtt-bridge-tls`              | eliminated/replaced by platform primitive        | Use service mesh, gateway, cert-manager, or Secret Manager delivered TLS.                       |
| `runtime-config-refresher`     | eliminated/replaced by platform primitive        | Replace with `runtime-config-controller`; no Docker socket or file-render restart loop.         |
| `internal-http-pki-init`       | eliminated/replaced by platform primitive        | Replace with cert-manager, Secret Manager, external-secrets, or approved certificate bootstrap. |
| `mqtt-pki-init`                | eliminated/replaced by platform primitive        | Replace with approved device/service-client CA provisioning and secret delivery.                |
| `webrtc-pki-init`              | eliminated/replaced by platform primitive        | Replace with certificate lifecycle management and Kubernetes secret delivery.                   |
| `demo-access-bootstrap`        | dev/test-only overlay                            | Dev/demo bootstrap job only, not base or production.                                            |
| `keycloak-demo-user-bootstrap` | dev/test-only overlay                            | Dev/demo bootstrap job only, not base or production.                                            |

## Explicitly Forbidden In Base And Production Manifests

These names must not appear in `deploy/k8s/base/**`, `rendered/k8s/prod/**`, or production overlay/profile manifests:

- `web-tls`
- `api-gateway-core-tls`
- `api-gateway-alerts-tls`
- `mqtt-bridge-tls`
- `runtime-config-refresher`
- `internal-http-pki-init`
- `mqtt-pki-init`
- `webrtc-pki-init`
- `demo-access-bootstrap`
- `keycloak-demo-user-bootstrap`
- `forensics-mock-processor`

## Special Rules

`forensics-migrate` is allowed only as:

- a Kubernetes `Job` or `CronJob`; or
- a documented CI/CD migration step before `forensics-service` rollout.

It must fail the gate if rendered as a `Deployment`.

`integration-dispatcher` is a real worker. It signs and dispatches integration webhooks from MongoDB/Redis-backed event state. It remains optional and ServicePack-controlled through `deploy/k8s/base/integrations/**`.

The `integrations` ServicePack keeps it out of `platform-core` so tenants without integrations do not get webhook dispatch runtime by default. MongoDB remains durable authority for `integration_subscriptions` and `topology_sync_events`; Redis remains transient watchlist stream input only. Base network policy denies unrestricted public webhook egress and requires overlays to add an approved webhook egress policy or gateway.

## Validator

Run:

```powershell
node tools/k8s/validate-vm-helper-elimination.mjs
```

The validator scans:

- `deploy/k8s/**`
- `rendered/k8s/**`

It reports:

- checked base/production files;
- skipped non-production files;
- blocked ownership decisions;
- failed forbidden references.

Expected current result:

```text
PASS VM helper elimination gate
```

The gate should fail only if forbidden VM helper names appear in base/production manifests or if `forensics-migrate` is rendered as a Deployment. It should block again if `integration-dispatcher` loses explicit ServicePack ownership.

## Required Validation

Run:

```powershell
node tools/k8s/validate-vm-helper-elimination.mjs
node --test tools/k8s/validate-vm-helper-elimination.test.mjs
node tools/k8s/validate-all-kustomize.mjs
git diff --check
```

Do not treat this gate as authorization for real GKE execution. It is a local, non-mutating enforcement check only.
