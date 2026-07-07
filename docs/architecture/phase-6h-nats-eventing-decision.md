# Phase 6H NATS Eventing Decision

## Phase

Phase 6H - Decide Whether Reports Plus API Gateway Evidence Is Sufficient To Evaluate NATS Eventing.

## Objective

Decide whether the approved QA observability evidence from `reports-service` and `api-gateway` is sufficient to start a NATS eventing evaluation track.

This phase is a decision gate only. It does not approve NATS runtime implementation.

## Read-Only QA Review Scope

Phase 6H used read-only QA inspection against project `veyviz-qa`, cluster `veyviz-qa-gke-asia-south1`, and namespace `veyviz-qa`.

The active account was `quadbridgeltd@gmail.com`, the active project was `veyviz-qa`, and the current Kubernetes context was `gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1`.

The QA namespace is active. `deployment/api-gateway` and `deployment/reports-service` are both ready with one ready replica, one updated replica, and one available replica. `service/api-gateway` and `service/reports-service` remain `ClusterIP`. No ingress exists in namespace `veyviz-qa`.

No raw logs were committed. No secret values were decoded, printed, copied, persisted, or embedded.

## Reports Evidence Reviewed

Phase 6D reports observability evidence is approved. The accepted reports evidence is:

- read-only QA validation only
- `reports-service` ready 1/1
- `reports-service` remains `ClusterIP`
- no ingress
- tenant-safe startup telemetry observed
- endpoint configured false
- TCP health live/ready/deep is pass/pass/pass
- no raw logs committed
- no production, source, deployment, tenant, external, NATS, CQRS, or global observability drift

## API Gateway Evidence Reviewed

Phase 6G API Gateway observability evidence is approved. The accepted API Gateway evidence is:

- read-only QA validation only
- `api-gateway` ready 1/1
- `api-gateway` remains `ClusterIP`
- no ingress
- tenant-safe observability annotations present
- endpoint configured false
- HTTP health live/ready/deep is pass/pass/warn with HTTP 200 and required deep checks passing
- no raw logs committed
- no production, source, deployment, tenant, external, NATS, CQRS, or global observability drift

## NATS Eventing Decision

The reports plus API Gateway observability evidence is sufficient to unlock a NATS eventing evaluation and architecture-planning phase.

The decision is limited to evaluation. NATS implementation is not approved by Phase 6H. No broker, JetStream stream, consumer, subject, sidecar, service config, deployment config, Secret, IAM binding, DB migration, or runtime workload is approved by this phase.

## Why NATS Implementation Is Not Approved Yet

The current evidence proves service health and tenant-safe observability metadata for reports and API Gateway. It does not yet define event subjects, tenant partitioning, replay semantics, retention, dead-letter policy, backpressure handling, service ownership, outbox boundaries, or Redis compatibility.

Implementation must wait for a separate phase that defines those boundaries and receives explicit approval.

## Eventing Evaluation Boundary

The next eventing phase may evaluate NATS architecture, tenant-safe subject naming, message metadata, delivery and retry semantics, Redis bridge compatibility, operational risks, and a first pilot boundary.

It must not create runtime NATS resources unless a later implementation packet explicitly approves that mutation.

## Observability Expansion Boundary

No additional observability expansion is approved by Phase 6H. The approved observability evidence remains limited to reports plus API Gateway.

## CQRS/Sagas Remain Blocked

CQRS, sagas, and read models remain blocked. They require eventing design approval and additional observability evidence before any implementation decision.

## Tenant Safety

Tenant semantics and tenant authorization are unchanged. Any future eventing design must carry tenant context as authenticated metadata, preserve tenant partitioning, avoid cross-tenant identifiers outside explicit tenant-safe labels, and avoid tenant payloads in telemetry or event metadata unless an approved contract requires them.

## External Contract Safety

Phase 6H changes no external contract. Public API Gateway routes, machine-ingress mTLS routes, service-client behavior, connector behavior, Redis stream compatibility, topology/watchlist sync, reports behavior, recordings behavior, and external AI integration contracts remain unchanged.

Future NATS work must not replace documented external Redis and machine-ingress contracts without a separately approved, versioned migration.

## What Was Not Changed

- No live mutation.
- No Kubernetes apply, patch, delete, rollout restart, image update, or environment update.
- No Docker build or push.
- No service source change.
- No deployment manifest change.
- No production config change.
- No secret decode, print, creation, update, or persistence.
- No DB migration, seed, delete, user creation, query, or tenant data movement.
- No IAM change.
- No public ingress, LoadBalancer, NodePort, DNS, TLS, or cert-manager change.
- No OpenTelemetry SDK, collector, exporter, sidecar, or agent.
- No runtime instrumentation.
- No NATS broker, JetStream resource, stream, subject, consumer, or bridge.
- No service mesh, CQRS, saga, read model, or global observability rollout.

## Future Implementation Sequence

1. 6I create NATS eventing architecture plan without runtime mutation.
2. 6J decide first eventing pilot boundary only after 6I approval.
3. NATS implementation remains blocked until explicit implementation approval.
4. CQRS/Saga decision remains blocked until eventing design and observability evidence are approved.

## Rollback Note

No live mutation occurred in Phase 6H. Rollback is git revert of the Phase 6H artifact, report, checker, test, package wiring, documentation updates, and inventory update if the repository evidence is incorrect.

## Audit Criteria

- Phase 6H artifact, report, checker, and test exist.
- Read-only QA inspection only.
- Reports and API Gateway observability evidence are reviewed and approved.
- NATS evaluation is unlocked.
- NATS implementation remains unapproved and unimplemented.
- JetStream and runtime NATS resources remain absent from this phase.
- CQRS and sagas remain blocked.
- No live mutation.
- No source, deployment, image, production, DB, secret, IAM, tenant, external-contract, public exposure, NATS, CQRS, service mesh, or global observability drift.
- Secret-looking scans are clean.
- Protected production-path scans are clean.
- Architecture, contract, and security guardrails pass.
