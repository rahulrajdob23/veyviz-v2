# Phase 4A-A Health Check API And Readiness Guardrail Foundation

## Objective

Phase 4A-A creates the architecture foundation for proper health and readiness behavior. It is documentation, evidence, and guardrail work only. It changes no runtime behavior, service source, deployment manifests, production configuration, QA runtime resource, tenant semantics, or external integration contract.

## Why TCP-only health is insufficient

A TCP socket can prove that a process accepted a connection. It cannot prove that the service can safely receive traffic, that required local dependencies are usable, that tenant-safe application dependencies are coherent, or that external contracts are protected. TCP-only health is therefore insufficient for production readiness and must not be treated as deep readiness.

## Health Model

- Liveness: the process is running and can answer a minimal process check.
- Readiness: the service can safely receive traffic for its intended role.
- Dependency readiness: required local dependencies are available without crossing tenant or external contract boundaries.
- Deep readiness: tenant-safe application dependencies and contracts are verified using synthetic or metadata-only checks.

## Future HTTP Path Contract

Future HTTP-capable services should converge on:

- `/health/live`
- `/health/ready`
- `/health/deep`

The paths are a future contract only in this phase. Phase 4A-A does not implement endpoints.

## Future TCP Microservice Command Contract

Future internal Nest TCP services should converge on:

- `cmd: health.live`
- `cmd: health.ready`
- `cmd: health.deep`

The commands are a future contract only in this phase. Phase 4A-A does not implement commands and does not change internal RPC routing.

## Service-By-Service Readiness Criteria

| Service           | Future readiness criteria                                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| api-gateway       | Process is live; configured internal clients are initialized; required auth verifier metadata is loaded; internal downstream routes fail closed; no tenant data is returned by health responses. |
| reports           | Process is live; reports DB configuration is valid for reports-only scope; report generation dependencies are reachable; tenant-aware checks use synthetic or metadata-only probes.              |
| alerts            | Process is live; alert taxonomy and queue dependencies are initialized; tenant-scoped alert state is not read from real tenant payloads during readiness.                                        |
| recordings        | Process is live; storage and metadata dependencies are configured; readiness does not list tenant recordings or camera payloads.                                                                 |
| analytics         | Process is live; analytics dependency contracts are initialized; readiness does not infer cross-tenant visibility from shared processors.                                                        |
| topology          | Process is live; topology authority dependencies are reachable; readiness does not expose site, zone, camera, connector, or device ownership data.                                               |
| watchlist         | Process is live; watchlist storage and policy dependencies are configured; readiness does not expose watchlist subjects or tenant policy payloads.                                               |
| forensics         | Process is live; processor integration state is represented honestly; readiness must not claim processor readiness when the processor is intentionally disabled.                                 |
| lpr               | Process is live; plate event dependencies are configured; readiness does not reveal plate data or tenant camera mappings.                                                                        |
| operations-ledger | Process is live; ledger write/read dependencies are initialized; readiness does not expose ledger entries, actor identifiers, or tenant event payloads.                                          |
| device-identity   | Process is live; service-client and connector identity dependencies are configured; readiness does not expose certificates, bootstrap material, or identity secrets.                             |
| runtime-config    | Process is live; runtime config storage and publisher paths are initialized; readiness does not expose private Redis credentials or tenant runtime values.                                       |

## Tenant-Safe Readiness Rules

- Health responses must not expose tenant data.
- Health checks must not bypass tenant authorization.
- Tenant-aware deep checks must use synthetic or metadata-only probes.
- Readiness must not claim or test cross-tenant data visibility.
- DB isolation does not replace tenant authorization.
- Tenant semantics unchanged.
- Reports DB opt-in remains reports-only.
- No tenant data moved, seeded, migrated, deleted, or exported by this phase.

## External-Contract-Safe Readiness Rules

- External AI/service-client/mTLS/Redis contracts unchanged.
- External AI services must not call internal Nest TCP services directly.
- Machine mTLS ingest and private Redis contracts remain separate from internal readiness checks.
- Readiness checks must not expose service-client certificates, bootstrap tokens, Redis credentials, or internal tokens.

## Implementation Sequence

1. 4A-B implement shared health contract types and source-level guardrails only.
2. 4A-C implement reports and api-gateway runtime readiness first.
3. 4A-D implement topology, alerts, and recordings readiness after dependency mapping.
4. 4A-E update Kubernetes probes only after runtime endpoints are proven.
5. 4A-F add deep tenant-safe readiness evidence.
6. 4A-Y close the health readiness architecture track after audit approval.

## Phase 4A-B Follow-Up Status

Phase 4A-B is the source-only follow-up that adds shared `@veyviz/contracts` health constants and bounded response types. It does not implement runtime endpoints, internal TCP handlers, service source behavior, or Kubernetes probe changes.

## Phase 4A-C Follow-Up Status

Phase 4A-C is the first runtime follow-up and implements the shared contract for `reports` and `api-gateway` only. `reports` adds internal TCP handlers for `health.live`, `health.ready`, and `health.deep`; `api-gateway` adds `/health/live`, `/health/ready`, and `/health/deep` while preserving `/api/health` compatibility.

The Phase 4A-C health responses are metadata-only and include `tenantSafety` and `externalContractSafety` false exposure fields. The only public auth allowlist additions are the exact three health paths. This phase still does not change Kubernetes probes, deployments, public ingress, QA live resources, production config, tenant semantics, or external contracts.

## Phase 4A-F Follow-Up Status

Phase 4A-F collects final read-only QA health/readiness evidence after the approved QA probe rollouts. API Gateway health endpoints are healthy, reports TCP health is pass/pass/pass, topology TCP health is pass/pass/warn, alerts TCP health is pass/pass/warn, and recordings TCP health is pass/pass/warn.

Kubernetes probe evidence confirms the approved health endpoints and commands are in use. This phase performs no live mutation and changes no service source, deployment manifest, production config, public exposure, tenant semantics, external contracts, NATS, CQRS, service mesh, database state, IAM, or secrets.

## Phase 4A-Y Closure Status

Phase 4A-Y closes the health/readiness architecture track. The completed track includes the foundation, shared health contracts, runtime health for reports/API Gateway/topology/alerts/recordings, QA image and probe evidence, and deep tenant-safe readiness evidence.

Public QA ingress, production promotion, DB expansion, NATS/JetStream, service mesh, CQRS/sagas/read models, full observability rollout, and QA cleanup execution remain outside the closed Phase 4A scope.

## Out Of Scope

- Service source changes in 4A-A.
- Kubernetes probe changes in 4A-A.
- Production deployment.
- Public ingress.
- Tenant/auth middleware changes.
- External contract changes.
- NATS implementation.
- Service mesh implementation.

## Rollback Note

No runtime rollback is required because this phase is docs, artifact, and checker only. Rollback is a git revert of the commit. No live GKE, Kubernetes, database, secret, image, or production resource is changed.

## Audit Criteria

Approve when the 4A-A artifact, report, checker, and test exist; no runtime behavior, service source, or deploy config changed; the health model, future HTTP paths, future TCP commands, service-by-service criteria, tenant-safe readiness rules, external-contract-safe readiness rules, and implementation sequence are defined; architecture and contract guardrails pass; package builds pass; secret scans are clean; production path scans are clean; and the commit is pushed.
