# Phase 6A Observability Foundation Plan

## Phase

Phase 6A - Observability Foundation And Runtime Evidence Plan.

## Objective

Create the observability and tracing foundation without implementing OpenTelemetry, agents, exporters, sidecars, collectors, runtime instrumentation, NATS, CQRS, sagas, read models, or service mesh.

## Current QA Runtime Status

Read-only QA inspection was performed against project `veyviz-qa`, namespace `veyviz-qa`, and context `gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1`.

Observed runtime summary:

- Namespace `veyviz-qa` exists.
- `alerts-service`, `api-gateway`, `qa-smoke-jwks`, `recordings-service`, `reports-service`, `topology-health-redis`, and `topology-service` deployments reported ready.
- `qa-reports-mongo` statefulset reported ready.
- Services observed were ClusterIP-only.
- No ingress was observed.
- Log tails were inspected in-memory only for `api-gateway`, `reports-service`, `recordings-service`, `topology-service`, and `alerts-service`.
- Raw logs were not committed or copied into repo artifacts.
- Secret-looking log scan observed two pattern matches in `topology-service` tail output by count only; the raw lines were not persisted.

## Observability Gaps

- There is no distributed trace correlation across API Gateway and internal services.
- There is no tenant-safe trace attribute allowlist for future spans.
- There is no centralized log redaction contract for future telemetry.
- There is no metrics taxonomy for service health, dependency latency, queue backlog, retry pressure, saturation, or error budget.
- Current QA health evidence proves readiness, but it does not show request paths, dependency timing, or cross-service bottlenecks.
- There is not enough runtime evidence to choose NATS, CQRS, sagas, read models, service mesh, or broad instrumentation safely.

## Tenant-Safe Trace Rules

- Trace attributes may include service name, route group, command name, bounded context, deployment namespace, synthetic request class, outcome, status class, latency bucket, and explicit tenant-safe labels.
- Tenant identifiers must be stable, bounded, and intentionally allowed before they appear in traces.
- Cross-tenant identifiers must not be recorded unless they are explicit tenant-safe labels approved for comparison.
- Span events must summarize behavior, not payload content.
- Trace sampling must never be raised by copying raw request or response bodies into span attributes.
- Internal TCP command traces must keep tenant context as authenticated metadata, not arbitrary body fields.

## Tenant-Safe Log Rules

- Logs may record bounded operational facts: service, route group, command name, status class, duration bucket, dependency name, retry count, and synthetic health check result.
- Logs must not record tenant payloads, identity credential material, media credentials, private connection strings, or raw request bodies.
- Error logs must prefer stable error codes, safe exception class names, and bounded messages.
- Debug logging must be disabled or tightly bounded for tenant-bearing paths.
- Health and readiness logs must remain metadata-only.
- Any future log export must include redaction before storage or indexing.

## Metric Rules

- Metrics should be low cardinality and bounded.
- Required future metric families: request count, error count, latency histogram, dependency latency, dependency failures, rollout health, pod restarts, queue depth where a queue exists, and resource saturation.
- Tenant labels are blocked by default unless explicitly approved as tenant-safe and low-cardinality.
- Camera IDs, service-client IDs, connector IDs, person IDs, stream IDs, signed URL IDs, and raw tenant object IDs must not be metric labels.
- Metrics must be useful before NATS/CQRS decisions: latency hotspots, failure frequency, retry pressure, and backlog indicators.

## Redaction Rules

- Redaction must run before telemetry leaves the process, pod, node, collector, or future backend boundary.
- Redaction must cover headers, query strings, request bodies, response bodies, exception messages, stack metadata, span attributes, log fields, and metric labels.
- Redaction must fail closed for unknown credential-like fields.
- Raw logs may be inspected transiently by an operator, but raw logs must not be committed into repo evidence.
- Evidence artifacts may record counts, summaries, and boolean findings only.

## Forbidden Telemetry Fields

Telemetry must never include:

- tenant payloads
- JWTs
- bearer tokens
- internal service tokens
- bootstrap tokens
- service-client certificates
- mTLS material
- private keys
- Mongo URIs
- Redis URLs
- passwords
- camera stream credentials
- RTSP credentials
- signed URLs
- raw watchlist/person data
- cross-tenant identifiers outside explicit tenant-safe labels

## External Contract Boundary

Phase 6A changes no external contract. External AI, connector, service-client, mTLS, Redis, topology sync, watchlist sync, alerts ingest, recordings ingest, reports, forensics, and public API Gateway contracts remain unchanged.

Future observability must not expose internal Nest TCP services, service DNS names, database names, private connection strings, internal tokens, or tenant payloads as external integration contracts.

## Why NATS Is Still Blocked

NATS remains blocked because the current evidence does not show which paths need eventing, which bottlenecks are caused by synchronous calls, what delivery semantics are required, which failures need replay, or which tenant-safe event metadata is sufficient.

Observability must first prove latency, retry, dependency, and failure patterns before event backbone work can be chosen responsibly.

## Why CQRS/Sagas Are Still Blocked

CQRS and sagas remain blocked because there is no measured evidence yet for read/write separation pressure, long-running workflow failure patterns, compensating action needs, read model lag, or tenant-safe event history.

The platform needs eventing evidence and telemetry evidence before adding sagas, read models, or CQRS complexity.

## Future Implementation Sequence

1. 6B choose observability backend and minimal OpenTelemetry approach.
2. 6C instrument one low-risk service only.
3. 6D validate tenant-safe traces and logs in QA.
4. 6E decide whether to expand instrumentation service-by-service.
5. NATS decision remains blocked until observability evidence exists.
6. CQRS/Saga decision remains blocked until eventing and observability evidence exist.

## Later NATS Decision Status

Phase 6H unlocked NATS eventing evaluation after reports plus API Gateway observability evidence. Phase 6I planned the QA NATS architecture without runtime implementation. Phase 6J approves only the boundary for a future QA-only Core NATS reports publish-only pilot.

This does not change the Phase 6A implementation boundary. NATS is still not implemented by the observability foundation track, JetStream remains blocked, and CQRS/Sagas remain blocked until NATS runtime evidence and event contracts are approved.

## Phase 6D Evidence Update

Phase 6D completed read-only QA validation for the Phase 6C reports-only observability boundary. It confirmed tenant-safe startup telemetry, `endpointConfigured=false`, ClusterIP-only service exposure, absent ingress, and reports TCP health pass/pass/pass. It added no live mutation, new instrumentation, collector, exporter, sidecar, agent, service source change, deployment manifest change, production config change, NATS, service mesh, CQRS, saga, read model, or global observability rollout.

The next decision remains service-by-service expansion only after Phase 6D audit approval. NATS remains blocked until observability evidence across more than one service exists, and CQRS/Sagas remain blocked until eventing and observability evidence exists.

## Phase 6E Decision Update

Phase 6E approved exactly one future next service for observability expansion: `api-gateway`. `reports` remains approved from Phase 6C and Phase 6D evidence, while topology, alerts, recordings, analytics, watchlist, forensics, lpr, operations-ledger, device-identity, runtime-config, legal, and policy-audit remain blocked.

Phase 6E performed no implementation, live mutation, source change, deployment change, image build, production change, OpenTelemetry SDK addition, collector, exporter, sidecar, agent, NATS, service mesh, CQRS, saga, read model, or global observability rollout. The next sequence is 6F API Gateway-only implementation, 6G API Gateway QA evidence, and 6H decision on whether reports plus API Gateway evidence is enough to evaluate NATS. CQRS/Sagas remain blocked until eventing and observability evidence exists.

## Phase 6G Evidence Update

Phase 6G completed read-only QA validation for the Phase 6F API Gateway metadata-only observability boundary. It confirmed live tenant-safe `observability.veyviz.com/*` annotations, `endpoint-configured=false`, ClusterIP-only service exposure, absent ingress, bounded log-scan findings of zero, and API Gateway health pass/pass/warn with HTTP 200 and required deep checks passing.

Phase 6G added no live mutation, new instrumentation, collector, exporter, sidecar, agent, source change, deployment manifest change, image change, production config change, NATS, service mesh, CQRS, saga, read model, or global observability rollout. The next decision remains 6H: decide whether reports plus API Gateway evidence is enough to evaluate NATS. CQRS/Sagas remain blocked until eventing and observability evidence exists.

## What Was Not Changed

- No live mutation.
- No Kubernetes mutation.
- No Docker build or push.
- No OpenTelemetry SDK install.
- No collector, exporter, sidecar, or agent.
- No tracing code.
- No logging code change.
- No runtime env patch.
- No service source change.
- No deployment manifest change.
- No DB mutation.
- No Secret or IAM mutation.
- No public ingress.
- No production promotion.
- No NATS.
- No CQRS, saga, or read-model implementation.
- No service mesh.

## Rollback Note

No live mutation occurred. Rollback is git revert of the Phase 6A artifact, report, checker, test, package wiring, and architecture inventory timestamp update if incorrect.

## Audit Criteria

- Artifact, report, checker, and test exist.
- Observability is planned but not implemented.
- No SDK, collector, exporter, sidecar, or agent was added.
- No service source changed.
- No deploy manifest changed.
- No live mutation occurred.
- No production change occurred.
- No tenant semantic change occurred.
- No external contract change occurred.
- NATS remains blocked.
- CQRS and sagas remain blocked.
- Secret-looking scan is clean for new doc and artifact.
- Protected production-path scan is clean.
- Architecture, contract, and security guardrails pass.

## Phase 6L Follow-Up Status

Phase 6L later validated a QA-only reports Core NATS publish pilot after observability evidence and NATS boundary decisions. The pilot stayed reports-only, metadata-only, and ClusterIP-only. It did not add JetStream, consumers, CQRS, sagas, read models, outbox, Redis bridge, service mesh, public ingress, production config, or global observability rollout.

## Phase 6M Follow-Up Status

Phase 6M later reviewed the successful Phase 6L reports publish-only Core NATS evidence and decided JetStream is not required yet. Core NATS remains enough for the current reports pilot because no replay, retention, durable consumer, redelivery, persisted event log, acknowledged stream publish, or exactly-once requirement has been proven.

## Phase 6N Follow-Up Status

Phase 6N later kept the QA Core NATS reports pilot running for further evidence. It did not expand NATS, tear down the broker, rotate the NATS secret, enable JetStream, unlock CQRS/Sagas, or add consumers, persistence, outbox, Redis bridge, service mesh, production config, public exposure, or global observability rollout.

## Phase 6O Follow-Up Status

Phase 6O later closed the eventing pilot decision track. It retained the QA Core NATS reports pilot, approved no expansion and no teardown, kept JetStream blocked, and kept CQRS/Sagas/read models blocked. It did not mutate Kubernetes, Docker images, service source, deployment manifests, NATS broker config, NATS secrets, production config, public exposure, or global observability.

## Phase 8A Follow-Up Status

Phase 8A later created the production-readiness gate plan. The go/no-go decision remains no-go until required evidence passes. Read-only QA inspection observed ClusterIP-only services and absent ingress, but `recordings-service` was not ready, so production promotion remains blocked. Phase 8A did not approve production promotion, public ingress, load tests, security execution, backup/restore execution, DR execution, NATS expansion, JetStream, CQRS/Sagas, service mesh, or global observability rollout.
