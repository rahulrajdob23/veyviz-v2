# Phase 6E Observability Expansion Decision

## Phase

Phase 6E - Observability Expansion Decision And Next-Service Gate.

## Objective

Decide whether tenant-safe observability may expand beyond `reports-service`, and approve exactly one future next service without implementing instrumentation in this phase.

## Decision Summary

Phase 6E approves one future observability expansion target: `api-gateway`.

`reports` remains approved from the already validated Phase 6C and Phase 6D evidence. The only services approved for tenant-safe observability after this decision are `reports` and `api-gateway`.

No implementation was performed by this phase.

## Why API Gateway Is Next

API Gateway is the safest and most valuable next service because it is the entry point for request routing, tenant and auth boundary evidence, route-group latency, and downstream internal RPC timing.

Gateway observability can show whether user-visible latency is coming from route handling, auth and tenant-boundary work, downstream service calls, or dependency waiting. That evidence is needed before choosing NATS, CQRS, sagas, read models, service mesh, or broader instrumentation.

## Why Only One Service Is Approved

Only one service is approved because the reports evidence proves a minimal pattern, not a global rollout. Expanding one service at a time keeps the telemetry surface small enough to verify redaction, tenant-safe attributes, log behavior, service exposure, health behavior, and rollback expectations.

All other services remain blocked until the API Gateway implementation and QA evidence are separately completed and approved.

## Reports Evidence Summary

Phase 6D approved the reports-only observability evidence. Read-only QA validation confirmed `reports-service` ready `1/1`, ClusterIP-only exposure, no namespace ingress, tenant-safe startup telemetry, no configured OTLP endpoint, no raw logs committed, no forbidden telemetry findings, and TCP health pass/pass/pass.

For Phase 6E, read-only QA inspection also observed `api-gateway` ready `1/1`, `reports-service` ready `1/1`, both services as ClusterIP, no ingress in namespace `veyviz-qa`, and zero secret-looking findings in bounded log-tail summaries. Raw logs were not committed.

## Blocked Services

The following services remain blocked for observability runtime expansion:

- `topology`
- `alerts`
- `recordings`
- `analytics`
- `watchlist`
- `forensics`
- `lpr`
- `operations-ledger`
- `device-identity`
- `runtime-config`
- `legal`
- `policy-audit`

## Tenant Safety

Future API Gateway observability must keep tenant context as authenticated metadata only. It must not log tenant payloads, raw request bodies, raw response bodies, credential material, media credentials, signed URLs, or cross-tenant identifiers outside explicit tenant-safe labels.

Approved future API Gateway environment names may be documented, but they were not applied in this phase:

- `API_GATEWAY_OBSERVABILITY_ENABLED`
- `API_GATEWAY_OTEL_ENABLED`
- `API_GATEWAY_OTEL_SERVICE_NAME`
- `API_GATEWAY_OBSERVABILITY_BACKEND`
- `API_GATEWAY_OTEL_EXPORTER_OTLP_PROTOCOL`
- `API_GATEWAY_OBSERVABILITY_TENANT_SAFE`
- `API_GATEWAY_OBSERVABILITY_REDACTION_RULES`

## External Contract Safety

Phase 6E changes no external contract. It does not change public routes, API Gateway response shapes, auth behavior, tenant authorization, service-client behavior, connector behavior, mTLS behavior, Redis contracts, or internal TCP contracts.

Future gateway observability must remain internal evidence. It must not expose internal Nest TCP services, service DNS names, private connection metadata, or telemetry endpoints as external integration contracts.

## NATS Remains Blocked

NATS remains blocked. Reports evidence plus this decision is not enough to prove eventing need, delivery semantics, replay requirements, retry behavior, dependency latency, failure pressure, or tenant-safe event metadata.

The next evidence step is API Gateway-only observability, followed by QA validation.

## CQRS/Sagas Remain Blocked

CQRS, sagas, and read models remain blocked. There is still no approved eventing decision, no measured read/write separation pressure, no workflow compensation evidence, and no tenant-safe event history evidence.

## What Was Not Changed

- No live mutation.
- No Kubernetes apply, patch, delete, rollout restart, environment update, or image update.
- No Docker build or push.
- No service source change.
- No deployment manifest change.
- No production configuration change.
- No new instrumentation.
- No OpenTelemetry SDK, collector, exporter, sidecar, or agent.
- No DB migration, seed, delete, user change, or tenant data query.
- No secret value decode, print, or persistence.
- No public ingress, LoadBalancer, NodePort, DNS, TLS, or cert-manager change.
- No tenant semantic or authorization change.
- No external contract change.
- No NATS, service mesh, CQRS, saga, read-model, or global observability rollout.

## Future Implementation Sequence

1. 6F implement minimal tenant-safe observability for api-gateway only.
2. 6G validate api-gateway observability evidence in QA.
3. 6H decide whether reports plus api-gateway evidence is enough to evaluate NATS.
4. CQRS/Saga decision remains blocked until eventing and observability evidence exists.

## Rollback Note

No live mutation occurred. Rollback is git revert of the Phase 6E artifact, report, checker, test, package wiring, and architecture inventory update if the decision packet is incorrect.

## Audit Criteria

- Phase 6E artifact, report, checker, and test exist.
- Decision approves only `api-gateway` as the next service.
- `reports` remains approved.
- All other services remain blocked.
- No implementation happened.
- No live mutation occurred.
- No source, deploy, image, or production change occurred.
- No tenant semantic or authorization change occurred.
- No external contract change occurred.
- NATS remains locked.
- CQRS and sagas remain locked.
- Secret-looking scan is clean.
- Protected production-path scan is clean.
- Architecture, contract, and security checks pass.
