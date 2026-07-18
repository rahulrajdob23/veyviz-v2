# ADR-001 TenantDeploymentProfile

> **Historical migration context.** Statements below about VM/Compose being the
> current production shape describe the state when this ADR was written. The
> migration is complete for production: `vevyiz-tenants` GKE via Cloud Build,
> Terraform, and Helm is now authoritative.

## Status

Final draft for phase 1 architecture freeze.

## Context

The Kubernetes migration must not preserve the current UI-only tenant menu
configuration model. The migration supervisor pack requires one tenant contract
to drive menu visibility, enabled capabilities, deployed ServicePacks,
environment profile, connectivity mode, and isolation tier.

The current VM and Docker Compose runtime remains the production shape, but the
Kubernetes target is GKE Standard, regional, with cell-based multi-tenancy:
shared tier, premium-cell tier, and dedicated-cluster tier only when explicitly
needed.

## Decision

Introduce `TenantDeploymentProfile` as the canonical tenant deployment
contract.

`TenantDeploymentProfile` owns:

- `tenant`
- `environmentProfile`
- `isolation`
- `connectivity`
- `security`
- `capabilityPacks`
- `servicePacks`
- `menuProjection`
- `validation`

`menuProjection` is generated from `capabilityPacks`. It is not a separate
product entitlement source.

`servicePacks` are rendered from enabled `CapabilityPack` entries. A
ServicePack cannot be deployed for a tenant unless at least one enabled
CapabilityPack references it.

## Required Behavior

- `TenantDeploymentProfile` is the source of truth for tenant capability
  enablement.
- `menuProjection` is derived from `capabilityPacks`.
- Existing tenant menu config becomes generated compatibility output, not the
  source of truth.
- API guards enforce `CapabilityPack.state`, not only IAM permissions or hidden
  menu state.
- Shared-tier tenants may reference shared ServicePacks, but disabled
  capabilities are denied for that tenant.
- Premium-cell tenants render only requested enabled ServicePacks into the
  tenant cell.
- Human auth and machine auth remain separate.
- Real secrets are referenced through Secret Manager, not stored inline.
- Workload Identity or WIF is used where possible.

## Non-Goals

- Do not design the runtime-config-refresher replacement in this ADR.
- Do not redesign storage in this ADR.
- Do not perform a full Mongo to Postgres rewrite in phase 1.
- Do not introduce a full service mesh everywhere in phase 1.

## Consequences

- Menu hiding is no longer accepted as feature disablement.
- Direct route and API access must fail when the owning CapabilityPack is
  disabled.
- GitOps rendering can reject drift between entitlement, MenuProjection, and
  ServicePack deployment.
- Shared services can continue to exist for other tenants while a disabled
  tenant receives no usable feature surface.

## Acceptance Criteria

- `TenantDeploymentProfile.spec.environmentProfile.name` is one of `dev`,
  `stage`, or `prod`.
- `TenantDeploymentProfile.spec.environmentProfile.platform` is
  `gke-standard-regional`.
- `TenantDeploymentProfile.spec.isolation.tier` is one of `shared`,
  `premium-cell`, or `dedicated-cluster`.
- `TenantDeploymentProfile.spec.connectivity.mode` is one of `tailscale`,
  `customer-vpn`, `dual`, or `public-mtls`.
- `TenantDeploymentProfile.spec.menuProjection.source` is `capabilityPacks`.
- `TenantDeploymentProfile.spec.menuProjection.independentConfigAllowed` is
  `false`.
- Every visible MenuProjection item maps to a `capabilityPacks` entry with
  `state: enabled`.
- Every `servicePacks` entry with `state: deployed` or
  `state: shared-reference` maps to at least one enabled `capabilityPacks`
  entry.
- A `capabilityPacks` entry with `state: disabled` produces no MenuProjection
  item, no direct route access, no API access, no tenant IAM seed, and no
  tenant-scoped jobs or machine credentials.
- `TenantDeploymentProfile.spec.security.workloadIdentity` is `true`.
- `TenantDeploymentProfile.spec.security.secretManager` is `true`.
