# Phase 6D - Reports Observability QA Evidence

## Phase

Phase 6D.

## Objective

Validate the Phase 6C reports observability implementation in QA and prove the emitted startup telemetry is tenant-safe metadata only.

## Read-Only QA Validation Scope

- Project: `veyviz-qa`
- Cluster: `veyviz-qa-gke-asia-south1`
- Namespace: `veyviz-qa`
- Service validated: `reports`
- Deployment validated: `reports-service`
- Live mutation performed: `false`
- QA resource mutation: none

Only read-only Kubernetes inspection, bounded log inspection, and the existing internal TCP health check were used. No raw logs were committed.

## Reports Deployment Status

- Deployment: `reports-service`
- Ready replicas: `1/1`
- Updated replicas: `1`
- Available replicas: `1`
- Image remains the Phase 6C digest-pinned reports image.

## Reports Service Exposure Status

- Service: `reports-service`
- Service type: `ClusterIP`
- External IP present: `false`
- Ingress observed in `veyviz-qa`: `false`
- LoadBalancer created: `false`
- NodePort created: `false`

## Observability Metadata Evidence

The Phase 6C startup telemetry marker was observed in the bounded reports log tail. The safe marker included only these fields:

- `phase`
- `serviceName`
- `backend`
- `protocol`
- `endpointConfigured`
- `tenantSafe`
- `tenantSafeAttributes`
- `redactionRules`

The marker recorded `tenantSafe=true` and `endpointConfigured=false`.

## Log Inspection Safety

Logs were inspected in memory only. The repository stores no raw log lines, no request bodies, no tenant payloads, no tokens, no certificate material, and no endpoint value.

## Forbidden Telemetry Field Evidence

The bounded log scan found zero occurrences of forbidden fragments for private keys, JWT-like fragments, service tokens, secret payload markers, Mongo URI schemes, Redis URL schemes, or bearer-token markers.

The artifact records only booleans and counts:

- Mongo URI observed: `false`
- Redis URL observed: `false`
- JWT observed: `false`
- bearer token observed: `false`
- private key observed: `false`
- service-client material observed: `false`
- mTLS material observed: `false`
- forbidden telemetry field count catalogued by the startup marker: `15`

## Reports Health Evidence

Internal TCP health after read-only validation:

- `health.live`: `pass`
- `health.ready`: `pass`
- `health.deep`: `pass`
- Tenant-safety false fields present: `true`
- External-contract-safety false fields present: `true`

## Tenant Safety

No tenant payloads were queried, printed, logged, copied, or persisted. Tenant-safe telemetry remains limited to bounded metadata and the allowlisted attributes:

- `service.name`
- `service.namespace`
- `deployment.environment`
- `phase.id`
- `tenant.safe_label`

## External Contract Safety

Phase 6D changes no external contract. It adds no public endpoint, no API Gateway route, no connector route, no external AI contract, no service-client flow, no mTLS behavior, no Redis contract, no NATS contract, no service mesh contract, and no CQRS/Saga contract.

## What Was Not Changed

- No Kubernetes patch, apply, delete, rollout restart, image change, or env mutation.
- No image build or push.
- No new instrumentation.
- No OpenTelemetry SDK, collector, exporter, sidecar, or agent.
- No service source, app source, library source, deploy manifest, production config, or lockfile change.
- No secret value decode, print, or persistence.
- No DB migration, seed, delete, or user change.
- No IAM change.
- No public ingress, LoadBalancer, NodePort, DNS, TLS, or cert-manager change.
- No NATS, service mesh, CQRS, saga, read model, or global observability rollout.

## Why Observability Expansion Remains Blocked

This phase validates one low-risk service only. Expansion to another service remains blocked until the Phase 6D evidence is approved and a separate service-by-service expansion decision is made.

## Why NATS Remains Blocked

NATS remains blocked because this evidence covers only reports startup telemetry and reports health. It does not prove cross-service eventing need, delivery semantics, replay requirements, bottleneck patterns, or tenant-safe event metadata across multiple services.

## Why CQRS/Sagas Remain Blocked

CQRS and sagas remain blocked because this phase does not prove read/write separation pressure, long-running workflow failure patterns, compensating action needs, read-model lag, or tenant-safe event history.

## Rollback Note

No live mutation occurred in Phase 6D. Rollback is git revert of the Phase 6D artifact, report, checker, test, package wiring, and regenerated architecture inventory if the evidence packet is incorrect.

## Audit Criteria

Approve when the Phase 6D artifact, report, checker, and test exist; validation is read-only; `reports-service` is ready and ClusterIP-only; ingress is absent; tenant-safe startup telemetry is observed; raw logs are not committed; no secret-looking fields are persisted; reports health is pass/pass/pass; no new instrumentation, collector, exporter, sidecar, or agent is added; no other service is touched; no production, source, deploy, tenant, external, public, NATS, service mesh, CQRS, or global observability drift occurs; observability expansion, NATS, and CQRS/Sagas remain blocked; guardrails pass; scans are clean; and the commit is pushed.
