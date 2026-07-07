# Phase 6B Observability Backend Minimal OpenTelemetry Decision

## Phase

Phase 6B - Observability Backend And Minimal OpenTelemetry Approach Decision.

## Objective

Decide and document the minimal observability backend and OpenTelemetry approach for QA without implementing runtime instrumentation.

## Current QA Runtime Status

Read-only QA inspection was performed against project `veyviz-qa`, namespace `veyviz-qa`, and context `gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1`.

Observed summary:

- Active account: `quadbridgeltd@gmail.com`.
- QA deployments and the `qa-reports-mongo` statefulset reported ready.
- Services were observed as ClusterIP-only.
- No ingress was observed.
- Log tails were inspected in memory only for `api-gateway`, `reports-service`, `recordings-service`, `topology-service`, and `alerts-service`.
- Raw logs were not committed or copied into repo evidence.
- Secret-looking log findings are recorded only as a count summary.
- Current logs do not provide reliable distributed trace or tenant-safe span context evidence across services.

## Backend Decision

Decision: use Google Cloud Observability as the QA baseline for future logs, metrics, and trace evaluation.

Selected value:

- `backendDecision=google-cloud-observability-qa-baseline`

This matches the current QA GKE location, avoids a new public surface, and keeps IAM and operational ownership inside the existing Google Cloud boundary.

## Minimal OpenTelemetry Approach

Decision: future single-service OpenTelemetry instrumentation should use OTLP-compatible wiring through a QA-only collector boundary, after separate approval.

Selected value:

- `minimalOtelApproach=future-single-service-otlp-via-qa-collector`

Phase 6B does not add the SDK, collector, exporter, sidecar, agent, env vars, code, deployment manifests, or runtime instrumentation. The decision only defines the future shape: one low-risk service first, tenant-safe attributes only, OTLP-compatible export, and expansion only after QA evidence.

## Tenant-Safe Trace Rules

- Use W3C trace context for request correlation.
- Allowlist service name, route group, internal command name, status class, latency bucket, dependency name, synthetic operation class, and bounded deployment metadata.
- Do not record request bodies, response bodies, tenant payloads, credentials, connection strings, stream credentials, signed URLs, or raw tenant object identifiers.
- Tenant labels are blocked unless explicitly approved as tenant-safe and low-cardinality.
- Internal TCP spans must carry authenticated tenant context as metadata, not arbitrary body fields.

## Tenant-Safe Log Rules

- Logs must be structured, bounded, and redacted before export.
- Logs may record safe operational metadata: service, route group, command name, status class, duration bucket, dependency name, retry count, and health result.
- Logs must not include raw request bodies, raw response bodies, tenant payloads, credential material, media credentials, private connection strings, or signed URLs.
- Raw runtime logs must not be committed into repo evidence.

## Metric Rules

- Metrics must use low-cardinality labels.
- Required future metric families are request count, error count, latency histogram, dependency latency, dependency error count, retry count, pod restart count, rollout health, saturation, and queue depth where a queue exists.
- Tenant object identifiers, camera identifiers, service-client identifiers, connector identifiers, person identifiers, stream identifiers, signed URL identifiers, and raw tenant payload fields must not be metric labels.
- Metrics must produce evidence for latency, errors, retries, dependency pressure, and backlog before NATS or CQRS decisions.

## Redaction Rules

- Redaction must happen before telemetry leaves the process or future collector boundary.
- Redaction must cover headers, query strings, request bodies, response bodies, exception messages, stack metadata, span attributes, log fields, and metric labels.
- Unknown credential-like fields must fail closed.
- Evidence may record counts, booleans, and summaries only.

## Forbidden Telemetry Fields

Telemetry must never include tenant payloads, JWTs, bearer tokens, internal service tokens, bootstrap tokens, service-client certificates, mTLS material, private keys, Mongo URIs, Redis URLs, passwords, camera stream credentials, RTSP credentials, signed URLs, raw watchlist/person data, or cross-tenant identifiers outside explicit tenant-safe labels.

## Runtime Evidence Gaps

- No distributed traces across API Gateway and internal services.
- No proven tenant-safe span attribute allowlist.
- No centralized redaction boundary.
- No backend-specific QA trace evidence.
- No measured request path latency across service hops.
- No evidence that eventing, NATS, CQRS, sagas, read models, or service mesh are needed.

## NATS And CQRS Block

NATS remains blocked until observability evidence identifies an eventing need, delivery semantics, failure patterns, and tenant-safe event metadata.

CQRS and sagas remain blocked until observability and eventing evidence prove read/write separation pressure, workflow failure modes, compensating action needs, or read-model lag.

## Future Instrumentation Sequence

1. 6C instrument one low-risk service with approved minimal OpenTelemetry SDK wiring only.
2. 6D validate tenant-safe traces, logs, and metrics in QA before expansion.
3. 6E decide service-by-service instrumentation expansion from evidence.
4. NATS decision remains blocked until observability evidence identifies eventing need.
5. CQRS/Saga decision remains blocked until observability and eventing evidence exists.

## What Was Not Changed

- No live mutation.
- No Kubernetes apply, patch, delete, or rollout.
- No Docker build or push.
- No OpenTelemetry SDK.
- No collector.
- No exporter.
- No sidecar.
- No agent.
- No runtime instrumentation.
- No service source change.
- No deploy manifest change.
- No production config change.
- No secret decoded, printed, or persisted.
- No public ingress.
- No NATS implementation.
- No CQRS, saga, or read-model implementation.
- No service mesh.

## Rollback Note

No live mutation occurred. Rollback is git revert of the Phase 6B artifact, report, checker, test, and package wiring if incorrect.

## Audit Criteria

- Artifact, report, checker, and test exist.
- No live mutation occurred.
- Backend decision is documented.
- Minimal OpenTelemetry approach is documented but not implemented.
- Tenant-safe trace, log, metric, and redaction rules are defined.
- NATS and CQRS remain blocked.
- No secret or raw log paths are committed.
- Protected production-path scan is clean.
- Architecture, contract, and security guardrails pass.
