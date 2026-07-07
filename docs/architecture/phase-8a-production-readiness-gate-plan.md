# Phase 8A - Production Readiness Gate Plan

## Phase

Phase 8A creates the production-readiness, security, load-test, and go/no-go gate plan.

## Objective

Create the production-readiness gate for the architecture rework. This phase consolidates QA runtime status, production promotion blockers, security requirements, tenant isolation, load-test requirements, backup/restore and DR requirements, observability/eventing status, DB isolation status, public ingress status, and the go/no-go decision.

Phase 8A creates the go/no-go gate only.

## Current Completed Architecture Tracks

- Phase 3 QA runtime foundation is closed.
- Phase 4 health/readiness architecture track is closed.
- Phase 5 DB opt-in is closed for reports and recordings only.
- Phase 6 observability/eventing pilot decision track is closed.

## QA Runtime Status

Read-only QA inspection was performed in project `veyviz-qa`, cluster `veyviz-qa-gke-asia-south1`, namespace `veyviz-qa`, with active account `quadbridgeltd@gmail.com`.

Observed ready deployments:

- `qa-core-nats-reports`
- `reports-service`
- `api-gateway`
- `topology-service`
- `alerts-service`

Observed not-ready deployments:

- `recordings-service`

All services observed in the namespace are `ClusterIP`. Namespace ingress is absent. Because `recordings-service` is not ready in the read-only QA inspection, QA runtime readiness is not accepted as complete for production promotion.

## DB Isolation Status

Reports and recordings are the only approved runtime DB opt-in services. DB expansion remains held beyond reports and recordings. Shared Mongo fallback removal, production DB mutation, DB migration, DB seed, DB delete, and DB user changes are not approved by Phase 8A.

## Health/Readiness Status

The health/readiness architecture track is closed. Production promotion still requires current readiness evidence for every production candidate service, including remediation or explicit disposition of the currently not-ready QA recordings deployment.

## Observability Status

Reports and API Gateway observability evidence exists from the Phase 6 track. Global observability rollout is not approved by Phase 8A. Production promotion still requires alerting proof and operator-visible observability evidence.

## Eventing Status

The QA Core NATS reports pilot is retained. NATS expansion is not approved. JetStream remains blocked. CQRS/Sagas/read models remain blocked. The QA Core NATS pilot is not production approved.

## Public Ingress Status

Public ingress is not approved. Phase 8A does not approve public ingress.

Any future public QA or production exposure requires a separate Ingress/DNS/TLS decision and execution packet.

## Production Promotion Status

Production promotion is not approved. Phase 8A does not approve production promotion.

The current go/no-go decision is `no-go-until-required-evidence-passes`.

## Tenant Safety Requirements

Production promotion requires tenant-negative tests, tenant-scoped authorization regression tests, tenant data isolation checks, and proof that no tenant payloads, cross-tenant identifiers, raw logs, secrets, or credential-bearing URLs are committed or exposed.

Phase 8A changes no tenant semantics, tenant authorization, tenant data, tenant seed state, tenant deletion state, or tenant export state.

## External Contract Requirements

External AI, service-client, machine mTLS, connector, and Redis compatibility contracts must remain unchanged unless a separately approved versioned migration changes them. Phase 8A changes no external contract.

## Security Gate

Security execution remains unapproved in this phase. Before production promotion, the gate requires security scan execution evidence, secret hygiene proof, protected production-path proof, auth and permission regression proof, and a secret rotation procedure.

## Load-Test Gate

Load-test execution remains unapproved in this phase. Before production promotion, the gate requires a load-test baseline and soak-test baseline from an explicitly approved execution packet.

## Backup/Restore Gate

Backup/restore execution remains unapproved in this phase. Before production promotion, the gate requires backup and restore proof for the production candidate architecture.

## DR Gate

DR execution remains unapproved in this phase. Before production promotion, the gate requires a documented and validated disaster recovery procedure.

## Cost-Control Gate

Production readiness requires cost-control proof for retained QA resources, future production resources, and any load-test or observability resource expansion.

## Rollback/Release Gate

Production promotion requires a rollback/release runbook, deployment verification commands, service-specific rollback boundaries, and operator handoff notes.

## Go/No-Go Decision

The go/no-go decision is `no-go-until-required-evidence-passes`. `goNoGoApproved=false`.

## Current Blockers

- `recordings-service` is not ready in read-only QA inspection.
- No public ingress approval.
- No production promotion approval.
- No load-test execution evidence.
- No backup/restore execution evidence.
- No DR execution evidence.
- No security scan execution evidence.
- QA Core NATS is retained but not production approved.
- JetStream is blocked.
- CQRS/Sagas are blocked.
- DB expansion is held beyond reports and recordings.

## Future Sequence

1. 8B create load-test and security execution packet.
2. 8C execute QA load baseline if explicitly approved.
3. 8D execute backup/restore and DR validation if explicitly approved.
4. 8E production promotion gate if all evidence passes.

## What Was Not Changed

No live mutation occurred. No Kubernetes apply, patch, delete, rollout restart, set env, or set image occurred. No Docker build or push occurred. No service source, app source, library source, deploy manifest, production config, Secret Manager entry, IAM binding, DB resource, public ingress, LoadBalancer, NodePort, DNS, TLS, NATS expansion, JetStream, CQRS, Saga, read model, service mesh, shared Mongo fallback removal, or global observability rollout changed.

Phase 8A does not approve production promotion.
Phase 8A does not approve public ingress.
Phase 8A does not execute load tests.
Phase 8A does not mutate production.

## Rollback Note

No live mutation occurred. Rollback is git revert if the Phase 8A artifact, report, checker, or test is incorrect.

## Audit Criteria

Approve Phase 8A when the artifact, report, checker, and test exist; the phase is gate-only; `goNoGoApproved=false`; production promotion, public ingress, load test execution, security execution, backup/restore execution, and DR execution remain unapproved; required evidence and blockers are documented; QA runtime readiness is read-only observed; no live mutation occurred; no source/deploy/prod/secret/DB/IAM/public/NATS/JetStream/CQRS drift occurred; tenant and external contract boundaries are preserved; secret-looking and protected production-path scans are clean; architecture/contracts/security checks pass; and the commit is pushed.
