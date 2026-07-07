# QA Architecture Handoff And Deferred Track Decision

## Phase

Phase 4B-A records the QA architecture handoff, external-contract non-regression evidence, and deferred-track decision pack.

Objective ID: qa-architecture-handoff-non-regression-and-deferred-track-decision

## Objective

This phase combines the safe post-4A paperwork into one docs, artifact, checker, and test package. It does not start a new implementation track.

No live mutation happened in this phase.

## QA Runtime Handoff

- Project: veyviz-qa
- Cluster: veyviz-qa-gke-asia-south1
- Namespace: veyviz-qa
- Expected account: quadbridgeltd@gmail.com
- Runtime deployments: api-gateway, reports-service, topology-service, alerts-service, recordings-service
- Temporary QA dependencies: qa-reports-mongo, topology-health-redis, qa-smoke-jwks
- Services remain ClusterIP-only.
- Ingress remains absent.

## How To Inspect QA Safely

Approved read-only inspection commands for this handoff:

- `gcloud auth list --filter=status:ACTIVE --format="value(account)"`
- `gcloud config get-value project`
- `kubectl get namespace veyviz-qa`
- `kubectl get deployment,statefulset,svc,pod,ingress -n veyviz-qa`

Do not patch, apply, create, delete, rollout, build, push, mutate IAM, mutate Secret Manager, mutate databases, expose services, or change production configuration under this phase.

## What Is Internal-Only

QA application services and temporary dependencies remain internal ClusterIP services. Internal TCP health and readiness probes are kubelet/container checks only. They are not an external contract and must not be exposed as a public API.

The do-not-expose warning remains active for public QA ingress, LoadBalancer, NodePort, DNS, TLS, and certificate-manager work.

## External Contract Non-Regression

External AI, connector, service-client, mTLS, and API Gateway public contracts are unchanged. No external-to-internal TCP contract was created. No NATS, service mesh, CQRS, saga, read-model, observability, DB expansion, or production promotion implementation was approved by this pack.

## Tenant Safety

No tenant data was queried by this phase. No tenant payloads were printed. Tenant authorization semantics were unchanged. DB isolation still does not replace tenant authorization checks.

## Dependency Retention Decision

The QA runtime dependencies qa-reports-mongo, topology-health-redis, and qa-smoke-jwks are retained for the current internal QA runtime. Removal or replacement is not approved here. Cleanup remains a separate approval gate because deleting these dependencies would be a live mutation and could break the current QA evidence chain.

## Cleanup/Teardown Decision

QA cleanup and teardown execution is not approved. This pack documents the decision gate only. Any future cleanup must name exact resources, exact commands, expected effects, rollback or recreation steps, and separate approval.

## Public Ingress Prerequisites

Public QA ingress is not approved. Before any public exposure, a separate phase must define DNS, TLS, auth boundary, ingress controller or load balancer shape, allowed paths, tenant protections, negative tests, rollback, and production separation.

## Future-Track Decision Matrix

| Track                              | Current decision       |
| ---------------------------------- | ---------------------- |
| public QA ingress/DNS/TLS          | deferred, not approved |
| production promotion               | deferred, not approved |
| DB opt-in expansion beyond reports | deferred, not approved |
| shared Mongo fallback removal      | deferred, not approved |
| NATS/JetStream                     | deferred, not approved |
| service mesh                       | deferred, not approved |
| CQRS/sagas/read models             | deferred, not approved |
| full observability/tracing         | deferred, not approved |
| QA cleanup/teardown execution      | deferred, not approved |

## What Remains Explicitly Unapproved

- Public ingress, LoadBalancer, NodePort, DNS, TLS, or certificate-manager work
- Production promotion or production configuration changes
- Service source changes
- Deployment manifest changes
- Image builds or pushes
- Secret, IAM, or database mutation
- Tenant semantic changes
- External contract changes
- NATS, service mesh, CQRS, saga, read-model, observability, or DB expansion implementation
- QA cleanup or teardown execution

## Rollback Note

No live mutation happened in Phase 4B-A. Rollback is a git revert of this handoff and decision evidence commit only.

## Audit Criteria

Approve when the artifact, report, checker, and test exist; QA handoff, external contract non-regression, public ingress prerequisites, and runtime dependency retention are recorded; all implementation approval flags remain false; tenant, external contract, production, source, deployment, public exposure, secret, and tenant-data drift flags remain false; secret-looking fragments are absent; protected production paths do not contain reports DB opt-in markers; architecture and contract guardrails pass; and the commit is pushed.
