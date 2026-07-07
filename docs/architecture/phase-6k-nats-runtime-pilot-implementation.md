# Phase 6K NATS Runtime Pilot Implementation

## Phase

Phase 6K - Implement QA Core NATS reports publication pilot.

## Objective

Implement the first approved Core NATS runtime pilot boundary from Phase 6J: reports event publication only, QA-only, publish-only, and disabled by default unless QA explicitly enables it.

Phase 6K implements source code only. It does not deploy the code, create a broker, mutate Kubernetes, build or push Docker images, change production config, or create runtime NATS resources.

## Baseline

Phase 6J was completed at commit `a5423af` and approved only this boundary:

- pilot environment: QA
- pilot service: reports
- pilot action: publish-only
- pilot mode: Core NATS
- pilot subjects: report-generated and report-failed
- JetStream: blocked
- CQRS/Sagas: blocked

## Implementation Summary

Phase 6K adds a reports-only Core NATS publisher module under `services/reports/src/events/`. The publisher:

- builds only the two approved subjects;
- creates the approved Phase 6K envelope;
- requires authenticated tenant context for subject partitioning;
- rejects forbidden event metadata fields;
- is disabled by default;
- enables only when the QA, tenant-safe, and server metadata gates are explicit;
- uses Core NATS publish only;
- has no runtime consumer or request/reply flow.

The report generation path publishes metadata-only events after successful report generation and after report generation failures when authenticated tenant context is available. Publish failure is fail-safe and does not fail report generation.

## Approved Subjects

```text
qa.tenant.<tenantId>.reports.report-generated.v1
qa.tenant.<tenantId>.reports.report-failed.v1
```

No other subjects are approved by Phase 6K.

## Tenant Partitioning

Tenant partitioning must come from authenticated tenant context. Phase 6K does not accept tenant IDs from request bodies, query strings, unauthenticated client headers, event payloads, telemetry metadata, or logs.

The reports domain service passes the tenant context only after the internal service token and tenant checks succeed. Scheduled or direct service calls without authenticated tenant context do not publish.

## Event Envelope

The implemented envelope contains:

- `eventId`
- `eventType`
- `eventVersion`
- `tenantId`
- `sourceService`
- `occurredAt`
- `correlationId`
- `schemaVersion`
- scalar metadata only

Metadata is limited to bounded operational facts such as report run ID, site, window, email requested, link stored, status, and failure class. Error messages, report bodies, links, media, credentials, connection strings, and tenant payloads are not emitted.

## Forbidden Event Fields

The publisher rejects metadata keys matching forbidden field families:

- tenant payloads
- JWTs
- service credentials
- Mongo URIs
- Redis URLs
- private keys
- camera stream credentials
- RTSP credentials
- signed URLs
- raw report contents
- raw media payloads

## QA-Only Gate

The publisher is disabled unless all gates are true:

- `REPORTS_NATS_PUBLISH_ENABLED` is truthy
- `REPORTS_NATS_TENANT_SAFE` is truthy
- `REPORTS_NATS_ENVIRONMENT` resolves to QA
- `REPORTS_NATS_SERVERS` is configured
- `REPORTS_NATS_SUBJECT_PREFIX`, when provided, is exactly `qa.tenant`

No deployment manifest or production config was changed to set those values.

## What Was Not Changed

- No Kubernetes apply, patch, delete, rollout restart, set env, or set image.
- No NATS broker runtime was created.
- No Docker image was built or pushed.
- No production config changed.
- No deployment manifest changed.
- No live secret, DB, IAM, or cloud resource changed.
- No public Ingress, LoadBalancer, NodePort, DNS, TLS, or cert-manager resource was created.
- No service source outside reports changed.
- No API Gateway route or external contract changed.
- No tenant semantic or tenant authorization behavior changed.
- No external Redis contract changed.
- No machine mTLS contract changed.

## Explicit Blocks

Phase 6K does not implement:

- JetStream
- streams
- consumers
- durable consumers
- pull consumers
- key-value buckets
- object stores
- retention policies
- replay
- redelivery
- persistence semantics
- CQRS
- sagas
- read models
- outbox
- Redis bridge
- service mesh
- global observability rollout
- runtime business consumers

## Tests And Guardrails

Phase 6K adds focused reports tests for:

- report-generated subject construction
- report-failed subject construction
- authenticated tenant source enforcement
- unapproved event rejection
- event envelope shape
- forbidden metadata field rejection
- QA-only gating
- disabled-by-default behavior
- absence of JetStream, consumer, CQRS, saga, and read-model source API patterns

The Phase 6K architecture checker enforces the artifact, report, source boundary, approved subjects, envelope, QA-only gate, blocked runtime patterns, protected production paths, and secret-looking scans.

## External Contract Safety

The Core NATS subjects remain internal QA implementation details. Existing public API Gateway routes, machine-ingress mTLS routes, service-client behavior, connector behavior, external Redis compatibility, topology/watchlist sync, reports API behavior, recordings behavior, and external AI integration contracts remain unchanged.

## Tenant Safety

The pilot emits only metadata and requires authenticated tenant context. It does not publish tenant payloads, raw report contents, media payloads, credentials, connection strings, JWTs, signed URLs, or cross-tenant identifiers outside the explicit tenant partition label.

## Rollback Note

No live mutation occurred. Rollback is git revert of the Phase 6K source, artifact, report, checker, test, package wiring, lockfile update, documentation updates, and inventory update.

If a future QA deployment enables the publisher and it causes runtime issues, rollback is a reports-service deployment rollback or disabling the QA NATS env gate. Phase 6K itself performs no deployment.

## Audit Criteria

- Phase 6K artifact, report, checker, and test exist.
- Reports source implements only the approved Core NATS publish-only pilot.
- Publisher is disabled by default and QA-gated.
- Approved subjects are exactly report-generated and report-failed.
- Tenant partition comes only from authenticated tenant context.
- Event envelope contains the approved metadata-only fields.
- Forbidden fields are rejected.
- No JetStream, persistence, consumer, request/reply, CQRS, saga, read model, outbox, or Redis bridge is implemented.
- No live mutation, Kubernetes mutation, Docker build or push, production config mutation, deployment manifest mutation, secret mutation, DB mutation, IAM mutation, public exposure, tenant semantic change, or external contract change occurred.
- Architecture, contract, and security guardrails pass.
- Secret-looking scans and protected production-path scans are clean.
