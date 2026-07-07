# QA Runtime Validation Evidence Pack

## Phase

Phase 3K-X-STD collects the final QA runtime validation evidence for the current operator-approved Standard GKE QA runtime and records the ingress decision.

No live Kubernetes resource was created, patched, exposed, deleted, or scaled by this phase.

## Target

| Field           | Value                                                 |
| --------------- | ----------------------------------------------------- |
| Project         | `veyviz-qa`                                           |
| Active account  | `quadbridgeltd@gmail.com`                             |
| Active project  | `veyviz-qa`                                           |
| Cluster         | `veyviz-qa-gke-asia-south1`                           |
| Cluster mode    | Standard GKE                                          |
| Region          | `asia-south1`                                         |
| Namespace       | `veyviz-qa`                                           |
| kubectl context | `gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1` |

The live cluster is `RUNNING`, uses one node, is not Autopilot, and uses workload pool `veyviz-qa.svc.id.goog`.

## Runtime Stack Readiness

The existing QA runtime stack is ready:

| Resource                       | Result |
| ------------------------------ | ------ |
| StatefulSet `qa-reports-mongo` | ready  |
| Deployment `reports-service`   | ready  |
| Deployment `api-gateway`       | ready  |
| Deployment `qa-smoke-jwks`     | ready  |

The observed QA namespace resources are limited to the existing smoke stack resources from 3K-V-STD and 3K-W-STD.

## Authenticated Smoke Summary

3K-W-STD remains the authenticated reports smoke source of truth. The recorded statuses are:

| Check                                 | HTTP status |
| ------------------------------------- | ----------- |
| Public health                         | 200         |
| Missing bearer credential             | 401         |
| Valid reports summary                 | 201         |
| Valid reports recipients              | 200         |
| Missing required permission           | 403         |
| Tenant A assertion with tenant B host | 403         |

The reports protected smoke passed internally. The temporary QA auth harness preserved JWT validation, tenant host enforcement, role checks, permission checks, and reports route behavior without service source changes.

## Tenant Negative Result

The tenant negative check passed: a tenant A assertion used with the tenant B host returned `403`.

This confirms the smoke did not weaken tenant host enforcement. The Hub tenant rule remains unchanged: runtime and AI state must be tenant-partitioned, AI sends facts, and Hub decides policy and business meaning.

## Service Exposure Result

All QA Services remain `ClusterIP`:

| Service            | Type      |
| ------------------ | --------- |
| `api-gateway`      | ClusterIP |
| `qa-reports-mongo` | ClusterIP |
| `qa-smoke-jwks`    | ClusterIP |
| `reports-service`  | ClusterIP |

No Ingress exists in namespace `veyviz-qa`.

No LoadBalancer Service exists.

No NodePort Service exists.

## Image Digest Result

The running reports and API Gateway deployments use digest-pinned images:

| Workload          | Image                                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `reports-service` | `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/reports@sha256:c0f63b764d776a4514c9a87ccf75b73afcdaf3965d0bba8f931f8c6f2962287d`     |
| `api-gateway`     | `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/api-gateway@sha256:88575c4f22f56ef93138b1dffaba2de856a65a6dce523b84785c6146b06aa75d` |

No `latest` tag is used for the recorded reports or API Gateway runtime images.

## Secret And Credential Leakage Result

No secret value was printed by this phase.

No JWT value, private key, Mongo URI, cluster credential file, password, or internal secret value is committed in this evidence pack.

The evidence checker scans this report and the JSON artifact for secret-looking fragments before passing.

## Ingress Decision

Decision: `remain-internal-only-for-now`.

Public ingress is not approved by this phase.

Future controlled QA ingress, DNS, and TLS require separate explicit approval before any public exposure is created.

Reason: authenticated smoke and tenant negative validation are complete internally. Public exposure is a separate risk boundary and must be approved as its own QA ingress phase.

## Production Boundary

No production config changed.

No `.env.vm.example`, `docker-compose.vm.yml`, production Kubernetes manifests, Helm chart, or Terraform path was changed by this phase.

No production Secret Manager, DNS, traffic, VM, or production GKE resource was changed.

## Tenant Boundary

Tenant authorization remains unchanged.

Tenant semantics remain unchanged.

The reports controller continues to receive tenant context through the authenticated request path, and report route access remains guarded by role and permission checks.

## External Contract Boundary

No external contract changed.

The external AI and machine integration boundary remains unchanged: external AI services must not call internal Nest TCP services directly; mTLS machine ingest and private Redis contracts remain separate from this internal QA smoke stack.

No NATS or service mesh was added.

## Remaining Blockers

- Operator approval is required before any QA public ingress, DNS, or TLS resource is created.
- The operator must choose whether to keep internal-only validation or request a controlled QA ingress validation phase.
- Cleanup timing for the `qa-smoke-jwks` auth harness remains a separate decision.
- Temporary QA Mongo retention or replacement with a managed QA database remains a separate decision.

## Rollback And Cleanup Note

No live rollback is needed because this phase performed no live mutation.

If the operator later wants cleanup, use a separately approved cleanup phase for QA-only resources. Do not delete production resources, Secret Manager metadata, Artifact Registry images, or tenant data outside the QA runtime smoke scope.
