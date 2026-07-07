# Phase 6C - Minimal Tenant-Safe Observability Execution

## Phase

Phase 6C.

## Objective

Instrument one low-risk QA service, `reports-service`, with minimal tenant-safe observability startup metadata and a reports-only OpenTelemetry-ready configuration boundary.

## Runtime Scope

- Project: `veyviz-qa`
- Cluster: `veyviz-qa-gke-asia-south1`
- Namespace: `veyviz-qa`
- Deployment patched: `reports-service`
- Services touched: `reports-service` only
- Other services touched: `false`
- Production mutation: `false`

## Implementation

Reports now includes `ReportsObservabilityModule`, imported only by the reports domain import chain. The module resolves reports-only QA observability metadata, emits a bounded startup summary when enabled, and records only:

- phase id
- service name
- backend decision
- OTLP protocol metadata
- endpoint configured flag
- tenant-safe flag
- allowlisted trace attributes
- redaction rule id
- forbidden telemetry field count

No OpenTelemetry SDK, collector, exporter, sidecar, agent, service mesh, NATS, CQRS, saga, or read-model implementation was added.

## QA Rollout Evidence

- Image tag: `phase6c-observability-2a14ad2-20260606034634`
- Previous reports image digest: `sha256:cd6441250c97ff9f264c80295ee3022fca85310360166b68ba9c6593654d6166`
- Current reports image digest: `sha256:b57708af61360b1fba1d5dd128f07a1726e4513bb20b4e8196bb9d2a033cc69d`
- Image pinned by digest: `true`
- Rollout status: ready
- Ready replicas: `1/1`
- Service type: `ClusterIP`
- External IP present: `false`
- Ingress present in namespace: `false`

## Live Observability Metadata

The reports deployment has these reports-only metadata flags live:

- `REPORTS_OBSERVABILITY_ENABLED`
- `REPORTS_OTEL_ENABLED`
- `REPORTS_OTEL_SERVICE_NAME`
- `REPORTS_OBSERVABILITY_BACKEND`
- `REPORTS_OTEL_EXPORTER_OTLP_PROTOCOL`
- `REPORTS_OBSERVABILITY_TENANT_SAFE`
- `REPORTS_OBSERVABILITY_REDACTION_RULES`

No endpoint value, secret value, tenant payload, request body, or credential material is recorded in this report or the artifact. The QA runtime currently records `endpointConfigured=false`; this phase proves the reports-only instrumentation boundary and safe startup telemetry before a collector/exporter phase.

## Runtime Telemetry Evidence

The reports pod emitted the `ReportsObservability` startup summary with:

- `phase=6C`
- `serviceName=reports-service`
- `backend=google-cloud-observability-qa-baseline`
- `protocol=http/protobuf`
- `endpointConfigured=false`
- `tenantSafe=true`
- tenant-safe attributes limited to `service.name`, `service.namespace`, `deployment.environment`, `phase.id`, and `tenant.safe_label`
- `redactionRules=phase-6c-tenant-safe-v1`

Raw logs were inspected in memory only and were not committed. Secret-looking runtime log findings for the observability summary were `0`.

## TCP Health Evidence

Reports internal TCP health after rollout:

- `health.live`: `pass`
- `health.ready`: `pass`
- `health.deep`: `pass`
- Required deep checks pass: `true`
- Tenant-safety false fields present: `true`
- External-contract-safety false fields present: `true`

## Tenant-Safe Rules

Trace and log metadata is limited to stable, bounded, allowlisted labels. Tenant payloads, request bodies, query bodies, raw subject data, and cross-tenant identifiers outside explicit tenant-safe labels are forbidden.

## Metric Rules

Future metrics for this service must use bounded labels only: service name, environment, phase id, health status, and tenant-safe label when explicitly approved. Metrics must not include request payloads, raw tenant ids, user emails, stream credentials, database connection material, or signed link material.

## Redaction Rules

Runtime logs and telemetry must redact or omit:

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

The change is internal to QA `reports-service`. It does not expose a new API, public route, Ingress, LoadBalancer, NodePort, DNS record, TLS object, connector contract, external AI contract, service-client flow, mTLS behavior, Redis contract, DB contract, NATS contract, service mesh contract, or CQRS contract.

## What Was Not Changed

- No topology, alerts, recordings, API Gateway, app, or library source was changed.
- No repo deployment manifest was changed.
- No production config was changed.
- No Kubernetes resource outside `deployment/reports-service` in `veyviz-qa` was mutated.
- No live secret was created, decoded, printed, or persisted.
- No DB migration, seed, delete, or user change occurred.
- No IAM change occurred.
- No public exposure was created.

## Rollback Note

Rollback is limited to `reports-service`: roll the deployment back to the previous reports image digest and remove the reports-only observability environment metadata if QA regresses. Git revert this commit if artifact, checker, or source changes are incorrect.

## Audit Criteria

Approve when the artifact, report, checker, and test exist; `reports-service` is the only mutated deployment; the rollout is ready; the image is digest-pinned; the service remains ClusterIP-only; tenant-safe startup telemetry is observed; secret values and tenant payloads are not printed or persisted; TCP health is pass/pass/pass; no other service or namespace is touched; no production, deploy-manifest, external contract, public exposure, DB, IAM, secret, NATS, service mesh, CQRS, or global observability drift occurs; architecture, contract, and security guardrails pass; secret-looking scans and protected production-path scans are clean; and the commit is pushed.
