# Phase 6M - JetStream Necessity Decision

## Phase

Phase 6M decides whether JetStream is needed after the Phase 6L Core NATS reports publish pilot.

## Objective

Review the successful Phase 6L Core NATS pilot evidence and decide whether the platform should enable JetStream now. This phase is a decision gate only.

## Core NATS Pilot Evidence Reviewed

Phase 6L proved the reports publish-only Core NATS pilot in QA:

- `reports-service` rolled out ready.
- `qa-core-nats-reports` remained ClusterIP-only.
- `reports-service` remained ClusterIP-only.
- Ingress was absent.
- The approved subject `qa.tenant.qa-nats-smoke.reports.report-generated.v1` was published.
- NATS `/varz` message ingress increased.
- Reports TCP health was accepted as `pass/pass/pass`.
- Secret values were not decoded, printed, persisted, or committed.

The Phase 6M read-only inspection confirmed the QA namespace was active, `qa-core-nats-reports` and `reports-service` were ready, both Services were ClusterIP, and ingress remained absent.

## JetStream Decision

JetStream is not required yet.

Phase 6M does not enable JetStream. Phase 6M does not create streams or consumers. Phase 6M does not unlock CQRS/Sagas.

Core NATS remains approved only for the current reports publish-only pilot.

## Why JetStream Is Not Required Yet

The current approved eventing scope is one reports-service metadata-only publication path. Phase 6L proved that Core NATS can publish the approved subject and increment broker message ingress. No requirement has been proven for replay, retention, durable consumers, redelivery, persisted event logs, acknowledged stream publication, or exactly-once behavior.

## Core NATS vs JetStream Trade-Off

The NATS documentation describes Core NATS as subject-based publish/subscribe with best-effort, at-most-once delivery. JetStream adds persistence capabilities and stronger delivery semantics such as replay, stream storage, consumers, retention policies, and at-least-once or exactly-once behavior. That extra machinery is useful only when the runtime evidence proves those semantics are needed.

For this pilot, adding JetStream now would add storage, stream policy, consumer policy, retention, replay, and operational rollback questions without a proven product requirement.

## Replay/Retention/Durable Consumer Assessment

Replay is not required. Retention is not required. Durable consumers are not required. Redelivery is not required. The pilot has no business consumer and no approved need to recover missed messages.

## Acknowledged Publish/Exactly-Once Assessment

Acknowledged stream publication is not required. Exactly-once behavior is not required. The reports pilot remains publish-only and metadata-only, with no approved downstream workflow that depends on persisted delivery semantics.

## Key-Value/Object-Store Assessment

NATS key-value buckets are not required. NATS object stores are not required. The reports pilot does not store state, report files, media, or tenant payloads through NATS.

## Tenant Safety

Tenant partitioning remains derived from authenticated tenant context. Tenant payloads are not logged or persisted. No cross-tenant wildcard consumer, durable consumer, stream retention, replay, or object store is approved.

## External Contract Safety

The internal QA NATS subjects remain implementation details. Public API Gateway routes, connector routes, service-client contracts, mTLS contracts, machine-ingress contracts, Redis compatibility contracts, and external AI contracts remain unchanged.

## What Was Not Changed

No live mutation occurred. No Kubernetes resource was patched, applied, deleted, restarted, or reconfigured. No Docker image was built or pushed. No service source, app source, library source, deployment manifest, production config, live secret, Secret Manager entry, IAM binding, DB resource, public ingress, LoadBalancer, NodePort, DNS, TLS, NATS broker config, JetStream setting, stream, consumer, durable consumer, pull consumer, KV bucket, object store, outbox, Redis bridge, service mesh, CQRS, Saga, read model, or global observability rollout changed.

## Future Implementation Sequence

1. 6N decide whether to keep, expand, or tear down QA Core NATS pilot.
2. JetStream remains blocked until replay, retention, durable consumers, or persistence is proven necessary.
3. CQRS/Saga decision remains blocked until eventing contracts and runtime evidence are broader than reports publish-only.

## Rollback Note

No live mutation occurred. Rollback is git revert if the Phase 6M artifact, report, checker, test, package wiring, or inventory update is incorrect.

## Audit Criteria

Approve when the artifact, report, checker, and test exist; Phase 6L pilot evidence is reviewed; JetStream decision is `not-required-yet`; JetStream, stream, consumer, replay, retention, redelivery, persistence, acknowledged publish, exactly-once, key-value, and object-store flags are false; Core NATS remains approved only for the reports pilot; no eventing expansion is approved; no live mutation or NATS runtime mutation occurred; no source, deploy, production, tenant, external, public, CQRS, Saga, read model, outbox, Redis bridge, service mesh, or global observability drift occurred; scans and guardrails pass; and the commit is pushed.
