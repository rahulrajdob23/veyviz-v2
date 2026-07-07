# Phase 6I NATS Eventing Architecture Plan

## Phase

Phase 6I - NATS Eventing Architecture Plan And Non-Runtime Decision.

## Objective

Plan the NATS eventing architecture for QA using the approved reports plus API Gateway observability evidence. Decide tenant-safe channel partitioning, message topology, minimal permissions, retention policy, and a safe future expansion sequence.

This phase is architecture planning only. It does not approve or implement NATS runtime resources.

## Read-Only QA Inspection

Phase 6I used read-only QA inspection against project `veyviz-qa`, cluster `veyviz-qa-gke-asia-south1`, and namespace `veyviz-qa`.

The active account was `quadbridgeltd@gmail.com`, the active project was `veyviz-qa`, and the current Kubernetes context was `gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1`.

`deployment/api-gateway` and `deployment/reports-service` are ready with one ready replica, one updated replica, and one available replica. `service/api-gateway` and `service/reports-service` remain `ClusterIP`. No ingress exists in namespace `veyviz-qa`.

Bounded log-tail scans inspected 20 lines each for API Gateway and reports in memory only. The scan recorded zero secret-looking findings. Raw logs were not committed or persisted.

## Prior Evidence Reviewed

Phase 6H approved the decision to unlock NATS eventing evaluation after reports plus API Gateway observability evidence. Phase 6I uses that approval as the input boundary for architecture planning only.

Reports evidence from Phase 6D remains accepted: reports is ready, ClusterIP-only, tenant-safe startup telemetry was observed, endpoint configured is false, and TCP health is pass/pass/pass.

API Gateway evidence from Phase 6G remains accepted: API Gateway is ready, ClusterIP-only, tenant-safe observability annotations are present, endpoint configured is false, and health is pass/pass/warn with HTTP 200 and required deep checks passing.

## Eventing Topology

The planned QA subject format is:

```text
qa.tenant.<tenantId>.<service>.<event>.v1
```

Initial planned examples:

```text
qa.tenant.<tenantId>.reports.report-generated.v1
qa.tenant.<tenantId>.reports.report-failed.v1
qa.tenant.<tenantId>.api-gateway.request-observed.v1
```

The first runtime pilot candidate is reports event publication only. API Gateway event publication stays design-only until a later explicit approval decides the pilot boundary.

## Tenant-Safe Channel Partitioning

Every tenant-scoped subject must include the tenant partition token. The token is derived from authenticated tenant context, never from untrusted body fields.

Cross-tenant wildcard consumers are operator diagnostics only and must be read-only. Service runtime consumers must subscribe only to the service-owned subject family required by the approved pilot.

No tenant payloads, raw request bodies, media payloads, camera stream credentials, report contents, watchlist/person data, or signed URLs may be placed in subjects or telemetry metadata.

## Message Envelope

The future event envelope must include:

- `eventId`
- `eventType`
- `eventVersion`
- `tenantId`
- `sourceService`
- `occurredAt`
- `correlationId`
- `schemaVersion`

The future envelope must not include tenant payloads, JWTs, service credentials, Mongo URIs, Redis URLs, private keys, camera stream credentials, signed URLs, raw watchlist/person data, or cross-tenant identifiers outside explicit tenant-safe labels.

## Minimal Permissions

The planned least-privilege permission model is:

- API Gateway may publish only `qa.tenant.*.api-gateway.*.v1` and has no default subscriptions.
- Reports may publish only `qa.tenant.*.reports.*.v1`.
- Reports may subscribe only to `qa.tenant.*.reports.commands.*.v1` if a later approved pilot needs command-style events.
- Operator diagnostics may subscribe read-only to QA tenant-safe subjects and may not publish.

No production account, Secret, IAM binding, deployment manifest, or runtime config is approved by this phase.

## Retention Policy

The planned QA default retention is 24 hours with a 64 KiB maximum message size. Tenant payload retention is not allowed.

Before runtime implementation, a later phase must approve dead-letter behavior, replay boundaries, stream naming, consumer naming, backpressure behavior, and tenant-safe operational evidence.

## Dependency Readiness

Reports and API Gateway are ready and ClusterIP-only. Observability evidence exists for both services. That is sufficient to design eventing boundaries, but not sufficient to deploy a broker or introduce JetStream.

NATS runtime readiness still needs a separate pilot decision, broker sizing, credentials plan, Kubernetes manifest plan, stream/consumer policy, rollback plan, and QA validation packet.

## External Contract Compatibility

Future NATS work must preserve existing external contracts. Public API routes, machine-ingress mTLS routes, service-client behavior, connector behavior, topology/watchlist sync, reports behavior, recordings behavior, and external AI contracts remain unchanged.

Documented Redis stream compatibility must remain intact until a separately approved, versioned migration changes it. Internal NATS subjects must not become an external integration contract by accident.

## NATS Implementation Status

NATS implementation remains blocked. Phase 6I does not create a broker, JetStream stream, consumer, subject, credential, Secret, IAM binding, Kubernetes resource, deployment patch, Docker image, production config, or runtime workload.

## CQRS/Sagas Remain Blocked

CQRS, sagas, read models, workflow orchestration, and global event-driven refactors remain blocked. They require approved NATS runtime evidence, event contract evidence, tenant-safety evidence, and a separate implementation packet.

## What Was Not Changed

- No live mutation.
- No Kubernetes apply, patch, delete, rollout restart, image update, or environment update.
- No Docker build or push.
- No service source change.
- No app or library source change.
- No deployment manifest change.
- No production config change.
- No secret decode, print, creation, update, or persistence.
- No DB migration, seed, delete, user creation, query, or tenant data movement.
- No IAM change.
- No public ingress, LoadBalancer, NodePort, DNS, TLS, or cert-manager change.
- No OpenTelemetry SDK, collector, exporter, sidecar, or agent.
- No runtime instrumentation.
- No NATS broker, JetStream resource, stream, subject, consumer, credential, or bridge.
- No shared Mongo fallback removal.
- No service mesh, CQRS, saga, read model, or global observability rollout.

## Future Implementation Sequence

1. 6J decide first NATS runtime pilot boundary without implementation.
2. 6K implement QA-only NATS broker and one reports publication path only if explicitly approved.
3. 6L validate tenant-safe NATS runtime evidence in QA.
4. CQRS/Saga decision remains blocked until NATS runtime evidence and event contracts are approved.

## Rollback Note

No live mutation occurred in Phase 6I. Rollback is git revert of the Phase 6I artifact, report, checker, test, package wiring, documentation updates, and inventory update if the repository evidence is incorrect.

## Audit Criteria

- Phase 6I artifact, report, checker, and test exist.
- Read-only QA inspection only.
- Eventing topology is documented.
- Tenant-safe channel partitioning is documented.
- Minimal permissions are documented.
- Retention policy is documented.
- Message envelope and forbidden fields are documented.
- NATS implementation remains blocked.
- CQRS and sagas remain blocked.
- No live mutation.
- No source, deployment, image, production, DB, secret, IAM, tenant, external-contract, public exposure, NATS, CQRS, service mesh, OpenTelemetry, or global observability drift.
- Secret-looking scans are clean.
- Protected production-path scans are clean.
- Architecture, contract, and security guardrails pass.
