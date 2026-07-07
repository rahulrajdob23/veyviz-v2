# Phase 8G Topology Device Runtime Legal Split Check

## Objective

Map the current topology super-service responsibilities and identify safe future extraction boundaries for topology inventory, device identity, runtime config, legal acceptance, and policy audit. Phase 8G is documentation and validation only.

## Current Responsibility Map

The current topology service owns site, zone, camera, agent, polygon, drawing calibration, AI rule criteria, dashboard, live state, IAM, device identity, service-client identity, runtime-config refresh requests, legal acceptance, and policy audit responsibilities.

Evidence:

- `services/topology/src/modules/topology.module.ts` wires inventory, calibration, IAM, device, service-client, runtime-config refresh, legal, and policy-audit providers into one module.
- `services/topology/src/modules/shared-domain-imports.ts` registers Mongo models for cameras, calibrations, devices, service-client certificates, runtime-config refresh state, policy audit, legal documents, and legal acceptances in one domain import set.
- `services/topology/src/domains/topology/topology.controller.ts` exposes one RPC controller for inventory, calibration, IAM, device, service-client, legal, and runtime-facing commands.
- `services/api-gateway/src/api-domain.module.ts` groups public topology, devices, service-clients, legal, calibration, agents, cameras, sites, zones, and polygons routes behind API Gateway.
- `apps/web/components/drawing/VideoCanvasOverlay.tsx`, `apps/web/components/service-clients/service-client-ops.tsx`, and `apps/web/components/legal/*` consume these surfaces through the existing API Gateway and web API route layer.

## Certificate Ownership

Current owner: `topology-service`.

Device certificate evidence:

- `services/topology/src/services/devices.service.ts` owns device records, mappings, bootstrap token exchange, active certificate lookup, certificate rotation, certificate revocation, RTSP publish authorization, and runtime permission setup.
- `services/topology/src/services/device-ca.service.ts` owns device CA certificate issuance from CSRs.
- `services/topology/src/models/device-certificate-authority.model.ts`, `device-certificate.model.ts`, `device-bootstrap-token.model.ts`, and `certificate-revocation.model.ts` are part of topology shared-domain imports.
- `services/topology/src/domains/topology/topology.controller.ts` exposes `device.csr`, `device.bootstrap-token.issue`, `device.bootstrap-cert`, `device.rotate-cert`, `device.certificate.revoke-active`, `device.certificate.active`, `device.certificates.list`, and `device.ca`.

Target owner: `device-identity-service`.

Split risk: certificate extraction is the highest-risk split because mTLS trust anchors, bootstrap-token recovery, revocation state, device mappings, publish authorization, and runtime permissions must remain consistent across API Gateway, edge ingest, and media publish flows.

## Service-Client Ownership

Current owner: `topology-service`.

Evidence:

- `services/topology/src/services/service-clients.service.ts` owns service-client registry, bootstrap tokens, CA-backed certificate issuance, certificate rotation, revocation, onboarding state, integration subscriptions, and runtime permission provisioning.
- `services/topology/src/models/service-client-registry.model.ts`, `service-client-certificate-authority.model.ts`, `service-client-certificate.model.ts`, and `service-client-bootstrap-token.model.ts` are registered with the topology service.
- `services/api-gateway/src/api/service-clients/service-clients.service.ts` bridges public service-client APIs to topology RPC commands.
- `services/topology/src/domains/topology/topology.controller.ts` exposes `service-client.registry.*`, `service-client.bootstrap-token.issue`, `service-client.bootstrap-cert`, `service-client.rotate-cert`, `service-client.certificates.list`, and `service-client.certificate.revoke-active`.

Target owner: `device-identity-service`.

Split risk: service-client extraction can break external vendor onboarding, mTLS rotate-cert flows, integration sync config, media ingest authorization, and service-client runtime permissions if the public API shape or certificate semantics drift.

## Runtime Config Ownership

Current owner: `topology-service` for refresh request authority plus `runtime-config-controller` for Kubernetes reconciliation.

Evidence:

- `services/topology/src/services/runtime-config-refresh.service.ts` owns request methods for ACL, processor, and transcoder targets and chooses Mongo or Kubernetes backend.
- `services/topology/src/models/runtime-config-refresh-state.model.ts` remains part of topology shared-domain imports.
- `deploy/k8s/base/platform-core/topology-service/configmap.yaml` configures topology-service with Kubernetes runtime-config request and status ConfigMap names.
- `deploy/k8s/base/runtime-config-controller`, `deploy/k8s/base/runtime-config`, and `services/runtime-config-controller` own the Kubernetes controller/reconciler path.

Target owner: `runtime-config-service`.

Split risk: runtime-config extraction needs a single generation owner and explicit status semantics. Otherwise topology events can trigger duplicate or stale ACL, processor, and transcoder config.

## Legal And Policy Audit Ownership

Current owner: `topology-service`.

Evidence:

- `services/topology/src/services/legal.service.ts` owns current legal documents, acceptance status, acceptance writes, and audit listing.
- `services/topology/src/models/legal-document.model.ts` and `legal-acceptance.model.ts` are registered in topology shared-domain imports.
- `services/topology/src/services/policy-audit.service.ts` owns policy audit persistence.
- `services/topology/src/models/policy-audit.model.ts` is registered in topology shared-domain imports.
- `services/api-gateway/src/api/legal` and `apps/web/components/legal/*` expose and consume the legal acceptance workflow.

Target owners:

- `legal-service` for legal document versions and acceptance state.
- `policy-audit-service` for immutable security audit records.

First extraction candidate: `legal-service`.

Reason: legal acceptance has a compact command surface and fewer runtime trust-anchor dependencies than device identity, service-client identity, or runtime-config generation.

## Drawing Calibration Ownership

Current owner: `topology-service`.

Evidence:

- `services/topology/src/services/camera-calibrations.service.ts` owns draft, publish, delete, and topology-sync outbox writes for camera calibration.
- `services/topology/src/services/camera-calibration-frames.service.ts` owns calibration frame metadata and image retrieval.
- `services/topology/src/services/camera-calibration-readiness.service.ts` owns service-client readiness reports for published calibration.
- `services/topology/src/services/ai-rule-criteria.service.ts` owns AI rule criteria sidecars tied to published calibration.
- `apps/web/components/drawing/VideoCanvasOverlay.tsx` consumes calibration, frame, readiness, criteria, and publish APIs.

Target owner: `topology-inventory-service`.

Split decision: drawing geometry should stay with topology inventory because it is camera-scoped topology metadata. Runtime-config-service should own rendered downstream target config, not drawing geometry itself.

## Target Services

- `topology-inventory-service`: sites, zones, cameras, agents, polygons, calibration, topology sync, and camera-scoped topology metadata.
- `device-identity-service`: device registry, device mappings, device CA/cert lifecycle, service-client registry, service-client CA/cert lifecycle, bootstrap tokens, revocation, and runtime identity permissions.
- `runtime-config-service`: request validation, generation state, ACL/processor/transcoder render targets, and controller-facing status.
- `legal-service`: legal document versions, acceptance status, acceptance writes, and acceptance audit reads.
- `policy-audit-service`: immutable security audit records, correlation IDs, retention policy, and query APIs.

## Split Risks

- Device and service-client certificate extraction can break mTLS trust anchors, publish-ticket flows, bootstrap-token recovery, and certificate rotation.
- Runtime-config extraction can double-apply or drop ACL, processor, and transcoder refresh requests unless generation ownership and status handoff are defined first.
- Drawing calibration and AI-rule criteria are topology-sync inputs and runtime-config consumers; splitting them from camera inventory too early can orphan topology cursors.
- Policy audit writes are invoked from device, service-client, IAM, and legal decisions; extracting audit storage without correlation and idempotency can reduce forensic value.
- API Gateway currently bridges route groups to topology RPC commands; extraction requires compatibility shims or route-by-route client rewiring to avoid external contract drift.
- Mongo model co-location means data ownership is not yet cleanly separated; collection indexes and migration order need an explicit dual-read or backfill plan.

## What Was Not Changed

Phase 8G did not mutate topology source, certificate or service-client source, runtime source, Kubernetes manifests, Terraform, Helm values, Secret Manager, IAM, package metadata, deployments, or production runtime state.

## Production Readiness

Production ready: `false`.

Reason: this is an architecture split map only. Extraction requires a future migration design, compatibility shims, data ownership plan, certificate trust-anchor runbook, and staged validation.

## Validation

Required validation commands:

- `node --test tools/architecture/check-phase-8g-topology-device-runtime-legal-split-check.test.mjs`
- `node tools/architecture/check-phase-8g-topology-device-runtime-legal-split-check.mjs`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `node tools/security/docker-build-context-check.mjs`
- `git diff --check`
- `git diff --cached --check`

## Audit Criteria

- `liveMutationPerformed` remains `false`.
- `productionReady` remains `false`.
- Current owner fields remain `topology-service` or the explicit current shared runtime-config ownership statement.
- Target service list remains exactly the five Phase 8G target services.
- First extraction candidate remains `legal-service`.
- No secret-looking fragments are committed in the Phase 8G artifact or report.
