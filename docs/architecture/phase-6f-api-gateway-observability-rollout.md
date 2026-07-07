# Phase 6F API Gateway Observability Rollout

## Phase

Phase 6F - QA API Gateway Observability Minimal Rollout.

## Objective

Roll out tenant-safe observability metadata to `api-gateway` in QA and collect runtime evidence without adding service code, OpenTelemetry SDKs, collectors, exporters, sidecars, agents, public exposure, or production changes.

## Runtime Scope

Phase 6F performed a QA-only live mutation against `deployment/api-gateway` in namespace `veyviz-qa`.

The mutation was limited to pod-template annotations under `observability.veyviz.com/*`. It did not change environment variables, images, probes, service source, deployment manifests, secrets, IAM, DB resources, public exposure, NATS, service mesh, CQRS, sagas, read models, or global observability.

## Implementation

The pod template now carries tenant-safe metadata:

- `observability.veyviz.com/phase=6F`
- `observability.veyviz.com/enabled=true`
- `observability.veyviz.com/otel-enabled=true`
- `observability.veyviz.com/service-name=api-gateway`
- `observability.veyviz.com/backend=google-cloud-observability-qa-baseline`
- `observability.veyviz.com/otlp-protocol=http/protobuf`
- `observability.veyviz.com/tenant-safe=true`
- `observability.veyviz.com/redaction-rules=phase-6f-tenant-safe-v1`
- `observability.veyviz.com/endpoint-configured=false`
- `observability.veyviz.com/scope=metadata-only-no-sdk-no-collector`

These annotations are metadata only. They do not configure an exporter endpoint, do not install an SDK, and do not create runtime tracing code.

## QA Rollout Evidence

The `api-gateway` deployment rolled out successfully after the pod-template annotation patch.

- Ready replicas: 1
- Updated replicas: 1
- Available replicas: 1
- Image remains digest-pinned: `sha256:ceb87e3e762288db8047f316fdb4b7b1fa0842485125618bc7f74d5ebeebe0c8`
- Service type remains `ClusterIP`
- External IP is absent
- Namespace ingress is absent

## Live Observability Metadata

The live pod template contains the Phase 6F `observability.veyviz.com/*` annotations. `endpoint-configured=false` confirms there is no OTLP backend endpoint configured by this phase.

## Runtime Telemetry Evidence

A bounded `api-gateway` log-tail scan inspected 41 lines in memory only. It found zero secret-looking fragments. Raw logs were not committed or persisted in artifacts.

## HTTP Health Evidence

API Gateway health was checked through the in-pod HTTP health endpoints:

- `/health/live`: pass
- `/health/ready`: pass
- `/health/deep`: warn, HTTP 200

All required deep checks passed. The deep warning is optional and records `reports-deep-check-not-implemented` for the downstream reports deep check. Tenant-safety and external-contract-safety false fields were present.

## Tenant Safety

No tenant payloads were logged, queried, moved, copied, or persisted. Tenant authorization and tenant semantics were unchanged. The metadata is limited to service name, phase id, backend label, protocol label, tenant-safe flag, redaction-rule id, and endpoint configuration state.

## External Contract Boundary

Phase 6F changes no external contract. It does not change API Gateway routes, public HTTP behavior, service-client behavior, connector behavior, mTLS behavior, Redis behavior, internal TCP contracts, or external AI integration contracts.

## What Was Not Changed

- No service source change.
- No deployment manifest change.
- No image build or push.
- No image change.
- No environment variable patch.
- No probe change.
- No production config change.
- No secret creation, decode, print, or persistence.
- No IAM or DB mutation.
- No public ingress, LoadBalancer, NodePort, DNS, or TLS change.
- No tenant semantic or authorization change.
- No external contract change.
- No OpenTelemetry SDK, collector, exporter, sidecar, or agent.
- No NATS, service mesh, CQRS, saga, read-model, or global observability rollout.

## Rollback Note

If runtime behavior regresses, rollback is `kubectl rollout undo deployment/api-gateway -n veyviz-qa`. No secrets, DB resources, IAM bindings, production config, source code, deployment manifests, images, public exposure, NATS, service mesh, or CQRS components were created by this phase.

Git rollback is a normal revert of the Phase 6F artifact, report, checker, test, package wiring, and inventory update if the repository evidence is incorrect.

## Audit Criteria

- Phase 6F artifact, report, checker, and test exist.
- Only `api-gateway` in namespace `veyviz-qa` was patched.
- Patch is pod-template annotations only.
- API Gateway rollout is ready 1/1.
- Service remains ClusterIP-only.
- No ingress exists.
- Minimal observability metadata is present and tenant-safe.
- No OTEL SDK, collector, exporter, sidecar, agent, runtime instrumentation, source change, deployment manifest change, image build, image push, production mutation, secret mutation, IAM mutation, DB mutation, public exposure, NATS, service mesh, CQRS, saga, read model, or global observability rollout occurred.
- Secret-looking scan is clean.
- Protected production-path scan is clean.
- Architecture, contract, and security checks pass.
