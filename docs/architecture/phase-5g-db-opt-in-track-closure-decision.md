# Phase 5G DB Opt-In Track Closure Decision

## Phase

Phase 5G - Close Recordings DB Opt-In Track And Decide Next DB Expansion Boundary.

## Objective

Close the reports and recordings DB opt-in track and decide whether database opt-in expansion continues now or remains held.

## Closure Decision

The DB opt-in track is closed for `reports` and `recordings` as the only approved runtime DB opt-in services.

Expansion is held.

## Reports DB Opt-In Status

`reports` remains approved for DB opt-in runtime validation and remains one of the exactly allowed services.

## Recordings DB Opt-In Status

`recordings` is approved as the second and final service in this closed track.

Completed recordings evidence:

- Source opt-in complete.
- QA runtime validation complete.
- Least-privilege secret execution complete.
- Runtime re-validation complete.

## Recordings Least-Privilege Validation Status

The recordings QA least-privilege path is validated by metadata-only evidence. Existing QA secret names may be referenced for operator verification, but secret values were not decoded, printed, copied, persisted, or embedded.

Referenced metadata-only names:

- `veyviz-qa-recordings-mongo-user`
- `veyviz-qa-recordings-mongo-password`
- `qa-reports-mongo-auth`

## Allowed DB Opt-In Services

- `reports`
- `recordings`

## Blocked DB Opt-In Services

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

## Expansion Decision

- Expansion status: `hold`
- Expansion approved: `false`
- Next DB opt-in service approved: none

## Why Expansion Is Held

Reports and recordings now have enough source, runtime, and evidence coverage to close this track. Additional services should wait for a separate boundary decision because each service needs its own ownership review, tenant-safety review, DB authority fit, health evidence, and rollback plan.

The hold is not a rejection. It prevents accidental expansion by making the next service a new explicit approval gate.

## Shared Mongo Fallback Status

Shared Mongo fallback removal remains blocked.

- Shared Mongo fallback removed: `false`
- Shared Mongo fallback removal approved: `false`

## Production Promotion Status

Production promotion remains blocked.

- Production promotion approved: `false`
- Production config changed: `false`

## Tenant Safety

- Tenant semantics changed: `false`
- Tenant authorization changed: `false`
- Database isolation does not replace tenant authorization.
- Tenant-scoped filters and authenticated tenant context remain mandatory.

## External Contract Safety

- External contracts changed: `false`
- Public ingress created: `false`
- NATS, service mesh, CQRS, and observability implementation added: `false`
- External AI, connector, service-client, mTLS, Redis, topology, watchlist, alerts, recordings, reports, and forensics contracts remain unchanged.

## What Was Not Changed

- No live mutation.
- No Kubernetes mutation.
- No Docker build or push.
- No DB migration, seed, delete, or user change.
- No secret mutation.
- No production mutation.
- No service source change.
- No deployment manifest change.
- No public Ingress, LoadBalancer, NodePort, DNS, or TLS change.
- No tenant or auth middleware change.
- No external contract change.

## Next-Track Candidates

- Observability foundation.
- DB expansion decision after observability evidence.
- QA cleanup or teardown decision.
- Public QA ingress only if explicitly approved.
- Production promotion only if explicitly approved.

## Rollback Note

No live mutation occurred. Rollback is git revert of the Phase 5G artifact, report, checker, test, and package wiring if incorrect.

## Audit Criteria

- Phase 5G artifact, report, checker, and test exist.
- DB opt-in track is closed for `reports` and `recordings`.
- Expansion status is `hold`.
- Next DB opt-in service approved is none.
- Allowed services are exactly `reports` and `recordings`.
- All other DB opt-in runtime services are blocked.
- Shared Mongo fallback removal remains false.
- Production promotion remains false.
- No live mutation occurred.
- No source, deploy, production, DB, secret, tenant, external, public, NATS, CQRS, or observability drift occurred.
- Architecture, contract, and security guardrails pass.
- Secret-looking and protected production-path scans are clean.
