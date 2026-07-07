# Phase 4A-D Topology Alerts Recordings Runtime Health Readiness

## Objective

Phase 4A-D adds runtime source health readiness for `topology`, `alerts`, and `recordings` only.

## Runtime Source Boundary

This phase adds TCP health handlers in the three service source trees. It does not change Kubernetes probes, deployments, QA runtime resources, production configuration, tenant/auth middleware, external ingest routes, service-client mTLS code, Redis external writer contracts, NATS, service mesh, CQRS, sagas, or read models.

## Per-Service Health Behavior

Each service implements:

- `health.live`
- `health.ready`
- `health.deep`

`health.live` is process-only and returns `pass`. `health.ready` includes a metadata-only Mongoose connection check and returns `fail` with `mongoose-not-connected` when the connection is not ready. `health.deep` includes the ready checks and adds a dependency-specific `warn` check instead of claiming unimplemented deep dependency verification is ready.

Topology deep readiness marks runtime-config dependency verification as `topology-deep-dependency-check-not-implemented`.

Alerts deep readiness marks notification dependency verification as `alerts-deep-dependency-check-not-implemented`.

Recordings deep readiness marks storage dependency verification as `recordings-deep-dependency-check-not-implemented`.

No health handler queries tenant collections, alert records, topology raw documents, recording records, watchlist data, signed URLs, object keys, or tenant payloads.

## Tenant Safety Behavior

Every response includes:

- `tenantDataExposed: false`
- `tenantAuthorizationBypassed: false`
- `crossTenantVisibilityClaimed: false`

DB isolation does not replace tenant authorization. Tenant semantics are unchanged. No tenant data is moved, seeded, migrated, deleted, exported, or returned.

## External Contract Safety Behavior

Every response includes:

- `externalContractsChanged: false`
- `serviceClientSecretsExposed: false`
- `redisCredentialsExposed: false`
- `mtlsMaterialExposed: false`
- `internalTokensExposed: false`

External AI, service-client, mTLS, and Redis contracts remain unchanged. External AI services must not call internal Nest TCP services directly. Machine mTLS ingest and private Redis contracts remain separate from readiness.

## What Was Not Changed

- No Kubernetes probe changes.
- No deployment manifest changes.
- No Helm changes.
- No Terraform changes.
- No QA runtime mutation.
- No production mutation.
- No tenant/auth middleware changes.
- No service domain/business logic changes.
- No DTO schema or generated client changes.
- No external ingest route changes.

## Deployment-Neutral Readiness

Runtime readiness remains deployment-neutral. Kubernetes probes stay unchanged until the approved 4A-E probe phase.

## Future Implementation Sequence

1. 4A-E update Kubernetes probes only after runtime endpoints are proven.
2. 4A-F add deep tenant-safe readiness evidence.

## Rollback Note

No live rollback is required because this phase does not deploy. Rollback is a git revert of the commit. If this code is later deployed and health behavior fails, redeploy the previous image. Do not change Kubernetes probes until 4A-E.

## Audit Criteria

Approve when topology, alerts, and recordings health controllers exist; each implements `health.live`, `health.ready`, and `health.deep`; readiness is honest and not unconditional pass; `HealthResponse` is used; tenant and external safety blocks are present; no tenant data reads appear in health source; no secrets are exposed; no deploy, probe, or live mutation occurred; service builds pass; health-focused tests pass; architecture and contract guardrails pass; secret grep is clean; production path grep is clean; and the commit is pushed.
