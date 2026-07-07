# Phase 5E DB Opt-In Expansion Decision

## Objective

Decide whether to expand DB opt-in beyond `reports` and `recordings` after the approved recordings QA execution.

## Decision

Expansion is held.

- Expansion approved: `false`
- Expansion deferred: `true`
- Expansion rejected: `false`
- Next service approved: none
- Current allowed runtime services remain: `reports`, `recordings`

This is a hold gate, not a permanent rejection. Any next service needs a separate approved packet before source changes, secret metadata, DB users, image builds, deployment patches, or runtime validation occur.

## Rationale

- `reports` and `recordings` are the only services with approved opt-in source and QA evidence.
- Recordings Phase 5D validated the least-privilege DB path, but `health.deep` still has the existing optional storage warning.
- Additional services need service-specific DB ownership review before mutation.
- Tenant semantics, tenant authorization, and external contracts must remain unchanged before any next-service opt-in.

## Read-Only Scope

- Live mutation performed: `false`
- QA resources allowed to mutate: none
- Kubernetes apply, patch, or delete performed: `false`
- Docker build or push performed: `false`
- DB migration, seed, delete, or DB user creation performed: `false`
- Secret creation, update, decoding, value printing, or value persistence performed: `false`

## Services

Allowed DB opt-in runtime services remain:

- `reports`
- `recordings`

Blocked pending separate approval:

- `alerts`
- `topology`
- `analytics`
- `watchlist`
- `forensics`
- `lpr`
- `operations-ledger`
- `device-identity`
- `runtime-config`
- `legal`
- `policy-audit`

## Safety

- Multi-tenancy remains enforced.
- Tenant semantics changed: `false`
- Tenant authorization changed: `false`
- External contracts changed: `false`
- Production config changed: `false`
- Source changed: `false`
- Deployment manifest changed: `false`
- Public ingress, LoadBalancer, NodePort, DNS, and TLS changed: `false`
- IAM changed: `false`
- NATS, service mesh, and CQRS added: `false`

## Next Approval Required For

- Choosing the next DB opt-in service
- Service source changes
- Secret metadata or value creation
- DB user creation
- Kubernetes deployment patch
- Docker build or push
- Production promotion

## Rollback Plan

No live mutation occurred. Rollback is git revert of the Phase 5E decision artifact, report, checker, test, and package script wiring if incorrect.

## Audit Criteria

- Artifact, report, checker, and test exist.
- Decision flags explicitly state expansion is held.
- No live mutation occurred.
- Tenant semantics and tenant authorization are unchanged.
- Multi-tenancy remains enforced.
- No production, source, deploy, secret, DB, IAM, or public exposure mutation occurred.
- Secret-looking and protected production-path scans are clean.
