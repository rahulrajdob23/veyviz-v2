# Phase 6N - QA Core NATS Pilot Retention Decision

## Phase

Phase 6N decides whether to keep, expand, or tear down the existing QA Core NATS reports pilot after the Phase 6L runtime validation and Phase 6M JetStream necessity decision.

## Objective

Keep the QA Core NATS reports pilot running for further evidence while explicitly blocking eventing expansion, broker teardown, JetStream, CQRS, Sagas, read models, outbox, Redis bridge, service mesh, and global observability rollout.

## Phase 6L Evidence Reviewed

Phase 6L proved the reports publish-only Core NATS pilot in `veyviz-qa`: the QA broker was ClusterIP-only, `reports-service` rolled out successfully, the publisher was enabled only through QA gates, one approved metadata-only `report-generated` subject was published, NATS ingress increased, and reports TCP health was accepted.

## Phase 6M JetStream Decision Reviewed

Phase 6M concluded that JetStream is not required yet. The only approved runtime evidence remains one metadata-only reports publication path, with no proven need for replay, retention, durable consumers, persistence, acknowledged stream publish, exactly-once behavior, key-value storage, or object storage.

## Current QA Core NATS State

Read-only QA inspection found:

- Project: `veyviz-qa`
- Context: `gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1`
- Namespace: `veyviz-qa` active
- Deployment `qa-core-nats-reports`: ready `1/1`
- Deployment `reports-service`: ready `1/1`
- Service `qa-core-nats-reports`: `ClusterIP`
- Service `reports-service`: `ClusterIP`
- Namespace ingress: absent

Secret metadata may be referenced only as `qa-core-nats-reports-auth` with keys `username`, `password`, and `servers`. No secret value, NATS URL, raw log, or tenant payload was decoded, printed, committed, or persisted.

## Retention Decision

Phase 6N keeps the QA Core NATS reports pilot for further evidence.

The retention decision is `keep` because the broker is already running in QA, the reports pilot is healthy, and keeping it gives operators time to collect more evidence before deciding whether to close, expand, or clean up the eventing pilot track.

## Why Expansion Is Not Approved

Phase 6N does not expand NATS.

No second service has proven an eventing need through observability evidence. No tenant-safe second-service event contract, runtime rollback packet, or external-contract preservation packet has been approved. Core NATS remains limited to the reports publish-only pilot.

The only approved runtime subjects remain:

- `qa.tenant.<tenantId>.reports.report-generated.v1`
- `qa.tenant.<tenantId>.reports.report-failed.v1`

## Why Teardown Is Not Approved

Phase 6N does not tear down NATS.

The QA broker is still useful for further reports-pilot evidence. Teardown requires a separate cleanup packet that explicitly approves deleting the `qa-core-nats-reports` Deployment, Service, and `qa-core-nats-reports-auth` Secret.

## Why JetStream Remains Blocked

Phase 6N does not enable JetStream.

JetStream remains blocked because no replay, retention, durable consumer, persistence, stream storage, redelivery, key-value store, object store, or exactly-once requirement has been proven. Streams and consumers are still not approved.

## Why CQRS/Sagas Remain Blocked

Phase 6N does not unlock CQRS/Sagas.

The current runtime evidence is broader than planning but still narrow: reports publishes metadata-only events and no service consumes them for business logic. CQRS, Sagas, and read models require approved event contracts, consumer behavior, ordering/failure semantics, and broader runtime evidence.

## Tenant Safety

Tenant partitioning remains tied to authenticated tenant context from the approved reports publisher. Tenant IDs from request bodies, query strings, unauthenticated headers, or event payloads remain disallowed. Tenant payloads and raw report contents remain forbidden in event metadata.

## External Contract Safety

NATS subjects remain internal QA pilot subjects, not external integration contracts. Public ingress, LoadBalancer, NodePort, DNS, TLS, Redis contract changes, machine mTLS changes, and production promotion were not performed.

## Future Expansion Criteria

Expansion requires:

- second service eventing need proven by observability evidence
- tenant-safe event contract approved
- runtime rollback plan approved
- external Redis and mTLS contracts preserved
- JetStream need proven separately before enabling streams or consumers

## Future Teardown Criteria

Teardown requires:

- operator chooses cost cleanup
- reports pilot no longer needed for evidence
- teardown packet explicitly approves deleting `qa-core-nats-reports` Deployment, Service, and Secret metadata

## What Was Not Changed

No live mutation occurred. No Kubernetes apply, patch, delete, rollout restart, set env, or set image occurred. No Docker build or push occurred. No service source, app source, library source, deploy manifest, production config, Secret Manager entry, IAM binding, DB resource, NATS broker config, NATS secret, public exposure, JetStream, stream, consumer, durable consumer, outbox, Redis bridge, service mesh, CQRS, Saga, read model, or global observability resource changed.

## Rollback Note

No live mutation occurred. Rollback is git revert if the Phase 6N artifact, report, checker, or test is incorrect.

## Audit Criteria

Approve Phase 6N when the artifact, report, checker, and test exist; Phase 6L and Phase 6M evidence are reviewed; `pilotRetentionDecision=keep`; `teardownApproved=false`; `nextEventingExpansionApproved=false`; Core NATS remains limited to the reports publish-only pilot; JetStream remains not required yet and blocked; CQRS/Sagas remain blocked; no live mutation or source/deploy/prod/NATS secret/runtime change occurred; tenant and external contracts remain unchanged; secret-looking and protected production-path scans are clean; guardrails pass; and the commit is pushed.
