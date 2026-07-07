# Phase 6J NATS Runtime Pilot Boundary Decision

## Phase

Phase 6J - Decide First NATS Runtime Pilot Boundary.

## Objective

Decide the first NATS runtime pilot boundary after the approved Phase 6I architecture plan.

Phase 6J approves the boundary for a future QA-only Core NATS pilot.
Phase 6J does not implement NATS.
Phase 6J does not approve JetStream.
Phase 6J does not approve CQRS/Sagas.

## Decision Summary

The first runtime pilot boundary is approved for the next phase only:

- pilot environment: QA
- pilot type: Core NATS
- pilot service: reports
- pilot action: publish-only
- pilot events: report-generated and report-failed
- pilot subscriber: not approved
- operator diagnostics subscriber: approved as read-only only

No runtime implementation occurs in this phase.

## Phase 6I Input Reviewed

Phase 6I planned the NATS eventing architecture and identified `reports-event-publication-only` as the first runtime pilot candidate. Phase 6I kept NATS implementation blocked until a later explicit implementation approval.

Phase 6J uses that architecture decision and approves only the boundary for a future implementation phase.

## Why Reports Is The First Pilot

Reports is the lowest-risk approved eventing candidate because reports already has accepted QA health and observability evidence, has a bounded publication need, and can emit metadata-only completion/failure events without requiring a runtime consumer.

The pilot stays limited to `reports-service` and does not touch API Gateway, recordings, topology, alerts, analytics, watchlist, forensics, LPR, operations-ledger, device-identity, runtime-config, legal, or policy-audit.

## Why Publish-Only

Publish-only is the smallest useful runtime eventing surface. It validates broker connectivity, tenant-safe subject construction, envelope shape, and event emission without introducing consumers, retries, command handling, workflow orchestration, read models, or external contract changes.

No runtime subscriber is approved for the pilot. Operator diagnostics may subscribe read-only to verify events in QA if the next implementation phase explicitly adds that operational evidence path.

## Why Core NATS Is Enough For The First Pilot

Core NATS is enough because the pilot is transient internal event publication. It needs publish/subscribe and best-effort delivery only. Core NATS is the base NATS publish-subscribe model, while JetStream adds persistence and stronger delivery capabilities according to the NATS documentation.

The pilot does not need replay, retention, durable consumers, dead-letter handling, outbox behavior, or Redis bridging.

## Why JetStream Is Not Approved

JetStream is not approved because this pilot does not require persistence, replay, stream retention, durable consumers, or persisted history. JetStream adds those capabilities, and they should remain blocked until Core NATS runtime evidence proves they are needed.

## Approved Pilot Subjects

The approved pilot subjects are:

```text
qa.tenant.<tenantId>.reports.report-generated.v1
qa.tenant.<tenantId>.reports.report-failed.v1
```

The approved pilot subject prefix is:

```text
qa.tenant.<tenantId>.reports
```

## Tenant Partitioning Source

The tenant partition must come from authenticated tenant context. The future implementation must not trust tenant identifiers from request bodies, report payloads, log lines, or telemetry metadata.

## Message Envelope

The future event envelope is approved with these required fields:

- `eventId`
- `eventType`
- `eventVersion`
- `tenantId`
- `sourceService`
- `occurredAt`
- `correlationId`
- `schemaVersion`

## Forbidden Envelope Fields

The future event envelope must not contain:

- tenant payloads
- JWTs
- service credentials
- Mongo URIs
- Redis URLs
- private keys
- camera stream credentials
- signed URLs
- raw report contents
- raw media payloads

## Operator Diagnostics Boundary

Operator diagnostics may be read-only only. Diagnostics may verify tenant-safe subject names and envelope metadata in QA, but must not publish, mutate, replay, persist, decode secrets, query tenant data, or expose public endpoints.

## What Is Not Approved

- No NATS implementation in Phase 6J.
- No NATS broker.
- No JetStream.
- No Kubernetes apply, patch, delete, rollout restart, image update, or environment update.
- No Docker build or push.
- No service source change.
- No app or library source change.
- No deployment manifest change.
- No production config change.
- No secret creation, update, decode, print, or persistence.
- No DB migration, seed, delete, user creation, query, or tenant data movement.
- No IAM change.
- No public ingress, LoadBalancer, NodePort, DNS, TLS, or cert-manager change.
- No runtime event publisher.
- No runtime event consumer.
- No outbox implementation.
- No Redis bridge implementation.
- No shared Mongo fallback removal.
- No service mesh, CQRS, saga, read model, or global observability rollout.

## External Contract Safety

Phase 6J changes no external contract. Public API Gateway routes, machine-ingress mTLS routes, service-client behavior, connector behavior, external Redis stream compatibility, topology/watchlist sync, reports behavior, recordings behavior, and external AI integration contracts remain unchanged.

Internal Core NATS subjects must remain internal implementation details and must not become an external integration contract by accident.

## Tenant Safety

Tenant semantics and tenant authorization are unchanged. Future pilot subjects must be tenant-partitioned, and tenant identity must be derived from authenticated tenant context. The pilot must not emit tenant payloads, raw report contents, media payloads, credentials, private connection strings, JWTs, signed URLs, or cross-tenant identifiers outside explicit tenant-safe labels.

## Future Implementation Sequence

1. 6K implement QA-only Core NATS broker and reports publish-only pilot if explicitly approved.
2. 6L validate tenant-safe NATS runtime evidence in QA.
3. 6M decide whether JetStream is needed after Core NATS pilot evidence.
4. CQRS/Saga decision remains blocked until NATS runtime evidence and event contracts are approved.

## Rollback Note

No live mutation occurred in Phase 6J. Rollback is git revert of the Phase 6J artifact, report, checker, test, package wiring, documentation updates, and inventory update if the repository evidence is incorrect.

## Audit Criteria

- Phase 6J artifact, report, checker, and test exist.
- First runtime pilot boundary is approved.
- Pilot is reports-event-publication-only.
- Pilot mode is Core NATS.
- Core NATS is approved only for the next phase, not implemented now.
- JetStream remains not approved and not implemented.
- No NATS runtime resources are created.
- Tenant partitioning and envelope rules are enforced.
- External Redis, mTLS, service-client, and connector contracts remain unchanged.
- CQRS and sagas remain blocked.
- No source, deployment, image, production, DB, secret, IAM, tenant, external-contract, public exposure, NATS, CQRS, service mesh, or global observability drift.
- Secret-looking scans are clean.
- Protected production-path scans are clean.
- Architecture, contract, and security guardrails pass.
