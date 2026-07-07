# ADR-002 CapabilityPack Deployment Model

## Status

Final draft for phase 1 architecture freeze.

## Context

The Kubernetes migration uses cell-based multi-tenancy. Shared-tier tenants may
use shared runtime services, while premium-cell tenants must be able to run only
the requested runtime packs. Feature disablement must be honored at deployment,
route, API, job, stream, and menu levels.

Current menu config is mostly a visibility contract. The migration target
requires one contract to drive both MenuProjection and ServicePack deployment.

## Decision

Define a versioned deployment model with three terms:

- `CapabilityPack`: product capability contract.
- `ServicePack`: deployable runtime pack.
- `MenuProjection`: generated UI and route visibility projection.

A `CapabilityPack` declares:

- menu IDs
- routes
- permissions
- auth surface
- required `ServicePack` IDs
- connectivity needs
- validation checks

A `ServicePack` declares:

- deployable services
- allowed placement
- shared dependencies
- tenant-dedicated resources

A `MenuProjection` declares:

- visible menu IDs
- route availability
- compatibility output for existing UI menu consumers

`MenuProjection` never enables a capability by itself.

## Required Behavior

- `CapabilityPack.state: enabled` allows its menus, routes, permissions,
  validation checks, and required ServicePack references to be resolved for the
  tenant.
- `CapabilityPack.state: disabled` removes all tenant access to the capability.
- `ServicePack.state: deployed` renders tenant-scoped runtime resources.
- `ServicePack.state: shared-reference` references an existing shared runtime
  for this tenant.
- `ServicePack.state: omitted` renders no tenant runtime resources.
- Machine-auth CapabilityPacks and human-auth CapabilityPacks must be modeled
  separately when they expose different trust boundaries.

## Non-Goals

- Do not redesign the runtime-config replacement in this ADR.
- Do not redesign storage in this ADR.
- Do not replace every broker or streaming system in phase 1.

## CapabilityPack Catalog Requirements

Each catalog entry must declare:

- `id`
- `version`
- `menuIds`
- `routes`
- `permissions`
- `authSurface`
- `servicePackRefs`
- `connectivityModes`
- `validationChecks`

## ServicePack Catalog Requirements

Each catalog entry must declare:

- `id`
- `version`
- `services`
- `allowedPlacements`
- `sharedDependencies`
- `tenantDedicatedResources`
- `validationChecks`

## Consequences

- Premium-cell tenants can deploy only the requested enabled ServicePacks.
- Shared-tier tenants can use shared services without treating those services as
  enabled for every tenant.
- The validator can reject service deployment when the owning CapabilityPack is
  disabled.
- The validator can reject menu enablement when the owning CapabilityPack is
  absent or disabled.

## Acceptance Criteria

- Every `capabilityPacks[].servicePackRefs` value resolves to a valid
  `servicePacks[].id` or a known catalog ServicePack.
- Every `servicePacks[].capabilityPackRefs` value resolves to a valid
  `capabilityPacks[].id`.
- A disabled `capabilityPacks[]` entry cannot produce a deployed or
  shared-reference `servicePacks[]` entry for that tenant.
- An enabled `capabilityPacks[]` entry must produce a valid ServicePack state
  unless the catalog marks it metadata-only.
- A `servicePacks[]` entry with `state: deployed` must be allowed by
  `isolation.tier` and `servicePacks[].placement`.
- A `servicePacks[]` entry with `state: shared-reference` must be allowed by the
  ServicePack catalog for shared-tier or shared dependency use.
- Machine-auth routes cannot be satisfied by human-auth guards.
- MenuProjection output cannot contain menu IDs owned only by disabled or absent
  CapabilityPacks.
