# Phase 12A Topology Split Foundation

## Objective

Phase 12A starts the topology/device/runtime/legal split foundation without live mutation. The change creates internal `topology-service` module boundaries for future extraction and records the intended ownership split.

Production ready: `false`.

Live mutation performed: `false`.

External route changed: `false`.

mTLS or certificate behavior changed: `false`.

First extraction candidate: `legal-service`.

## Legal Boundary

Current owner: `topology-service`.

Future owner: `legal-service`.

Internal boundary module: `services/topology/src/modules/legal-boundary.module.ts`.

The boundary exports `LegalService` for current required document lookup, principal acceptance status, required document acceptance writes, and legal acceptance audit listing. Phase 12A does not change routes, persistence, product-access checks, document contents, or acceptance semantics.

## Policy Audit Boundary

Current owner: `topology-service`.

Future owner: `policy-audit-service`.

Internal boundary module: `services/topology/src/modules/policy-audit-boundary.module.ts`.

The boundary exports `PolicyAuditService` for security audit persistence, hash chaining, retention, and tenant audit listing. Device, service-client, IAM, and legal callers must preserve correlation and idempotency before any future service split.

## Device Identity Boundary

Current owner: `topology-service`.

Future owner: `device-identity-service`.

Internal boundary module: `services/topology/src/modules/device-identity-boundary.module.ts`.

The boundary exports `DevicesService`, `DeviceCaService`, `ServiceClientsService`, `ServiceClientCaService`, and `IntegrationSubscriptionsService`. This captures device registry, device mappings, bootstrap tokens, device and service-client mTLS certificate lifecycle, service-client registry, scoped runtime permissions, and integration subscriptions as the future device identity surface.

Phase 12A does not move CA material, alter certificate issuance, change revocation behavior, modify publish-ticket authorization, or change any mTLS trust behavior.

## Runtime Config Boundary

Current owner: `topology-service request authority`.

Future owner: `runtime-config-service`.

Reconciler owner: `runtime-config-controller`.

Internal boundary module: `services/topology/src/modules/runtime-config-boundary.module.ts`.

The boundary exports `RuntimeConfigRefreshService` for ACL, processor, and transcoder refresh request authority plus applied-generation reads/waits. The Kubernetes `runtime-config-controller` remains the reconciler; Phase 12A does not apply or mutate live runtime targets.

## Target Boundaries

- `legal-service`
- `policy-audit-service`
- `device-identity-service`
- `runtime-config-service`

## What Was Not Changed

- No live deployment, smoke mutation, Secret/IAM mutation, or production config edit.
- No external route, API Gateway, package, or deploy source change.
- No certificate material, CA wiring, mTLS, bootstrap-token, certificate rotation, revocation, or publish-ticket behavior change.
- No Mongo collection migration or cross-service data ownership change.

## Validation

Phase 12A is validated by `tools/architecture/check-phase-12a-topology-split-foundation.mjs` and its focused test. The checker enforces the future-only ownership map, required report fragments, source boundary files, forbidden secret-looking fragments, forbidden mutation markers, and owned-path constraints.

## Residual Risks

- Boundary modules still share topology-service Mongo model registration, so extraction needs a future data ownership and migration plan.
- Policy audit remains a shared dependency of device identity and future legal decisions; correlation and idempotency must be preserved before service split.
- Runtime-config request authority is separated from the reconciler only by module boundary; cross-service handoff still needs a contract before extraction.
- Device identity extraction remains high risk because certificate authorities, bootstrap tokens, publish authorization, and revocation semantics are security sensitive.
