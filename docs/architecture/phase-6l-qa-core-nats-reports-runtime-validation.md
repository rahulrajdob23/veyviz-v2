# Phase 6L - QA Core NATS Reports Runtime Validation

## Phase

Phase 6L validates the QA-only Core NATS reports publish pilot.

## Objective

Deploy and validate the reports publish-only Core NATS pilot in `veyviz-qa` without public exposure, production mutation, JetStream, consumers, persistence, CQRS, Sagas, read models, outbox, or Redis bridge.

## Live Mutation Scope

The live mutation scope was limited to QA. The existing `qa-core-nats-reports` Deployment, `qa-core-nats-reports` ClusterIP Service, and `qa-core-nats-reports-auth` Secret were kept from the initial attempt. Only `deployment/reports-service` was retried after source remediation, using an env-preserving JSON patch.

## NATS Broker Resource Evidence

- Deployment: `qa-core-nats-reports`
- Service: `qa-core-nats-reports`
- Service type: `ClusterIP`
- Monitor port: not publicly exposed
- Health endpoint summary: `ok`
- `/varz` message ingress before publish: `0`
- `/varz` message ingress after publish: `1`

## NATS Auth Secret Metadata Only

- Secret: `qa-core-nats-reports-auth`
- Keys: `username`, `password`, `servers`
- The existing secret was reused.
- The secret was not recreated or rotated.
- Secret values were not decoded, printed, persisted, or committed.

## Reports Source Remediation

The first 6L remediation retry exposed a Phase 6K source bug: `ReportsNatsPublisher` had a constructor env parameter, so Nest tried to resolve an `Object` dependency. The source fix removed all constructor dependencies from `ReportsNatsPublisher` and added a Nest instantiation test.

The runtime also proved the Core NATS client needed credential-bearing server URLs split into explicit auth options. The publisher now parses the secret-provided server URL internally and passes sanitized `servers` plus explicit auth options to the Core NATS client without printing values.

## Reports Image And Rollout Evidence

- Final reports image digest: `sha256:041c533ce24160edc3c6b747ea85a75045b7eae9c8a253343d61c7ba9233a776`
- `reports-service` rollout: ready `1/1`
- `reports-service` type: `ClusterIP`
- Namespace ingress: absent

## Reports Env Gate Evidence

The final patch preserved the existing non-NATS env list and added or overwrote only:

- `REPORTS_NATS_PUBLISH_ENABLED=true`
- `REPORTS_NATS_ENVIRONMENT=qa`
- `REPORTS_NATS_TENANT_SAFE=true`
- `REPORTS_NATS_SUBJECT_PREFIX=qa.tenant`
- `REPORTS_NATS_SERVERS` from Secret key ref `qa-core-nats-reports-auth / servers`

## Published Subject Evidence

The approved metadata-only smoke published:

```text
qa.tenant.qa-nats-smoke.reports.report-generated.v1
```

The synthetic tenant partition source was authenticated tenant context. The metadata contained only scalar smoke fields and no report body, signed URL, PDF, media, credential, Mongo URI, Redis URL, token, or tenant payload.

## Reports Health Evidence

- `health.live`: `pass`
- `health.ready`: `pass`
- `health.deep`: `pass`

The TCP health check used the approved `@nestjs/microservices` client pattern with `Observable.subscribe`.

## Tenant Safety

Tenant partitioning remains constrained to authenticated tenant context. Tenant ID from request body, query string, unauthenticated headers, or event payload remains disallowed. The message envelope is metadata-only.

## External Contract Safety

No external API contract changed. NATS subjects remain an internal QA eventing pilot and are not an external integration contract. Redis, mTLS, service-client, and machine contracts were not changed.

## JetStream Blocked Evidence

No JetStream runtime was enabled by this phase. No streams, durable consumers, pull consumers, key-value buckets, object stores, retention policy, replay, redelivery, or persistence semantics were implemented.

## Consumer/CQRS/Outbox/Redis Bridge Blocked Evidence

No runtime consumers, business consumers, CQRS, Sagas, read models, outbox, Redis bridge, service mesh, or global observability rollout were added.

## Rollback Record

Two reports rollout rollbacks occurred before final success:

1. Initial strategic merge patch replaced the env list and removed required runtime env entries.
2. First env-preserving retry exposed the `ReportsNatsPublisher` Nest DI `Object` dependency.

Both failed reports rollouts were rolled back. The existing QA NATS broker and auth secret were kept and not rotated.

## What Was Not Changed

No API Gateway, recordings, topology, or alerts deployment was patched. No production config, deploy manifest, Secret Manager entry, IAM binding, DB resource, public ingress, LoadBalancer, NodePort, DNS, TLS, JetStream, consumer, CQRS, Saga, read model, outbox, Redis bridge, service mesh, or global observability resource was changed.

## Audit Criteria

Approve when the artifact, report, checker, and test exist; the same NATS broker and secret are reused; the secret is not recreated or rotated; reports source fixes remove the Nest constructor dependency; reports rolls out on the final digest; existing env is preserved; the approved subject is published; NATS `/varz` ingress increases; reports TCP health live/ready pass; no JetStream, consumers, persistence, CQRS, outbox, or Redis bridge exist; exposure remains ClusterIP-only with no ingress; scans and guardrails pass; and the commit is pushed.
