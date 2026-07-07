# Internal Contracts And RPC Chassis

## Status

Phase 2 Component A creates scaffolding only. It does not change runtime behavior.

## Why This Exists

Phase 0 found many MessagePattern commands and direct gateway sends. Before replacing them, Veyviz needs a generated command catalog and a reusable RPC wrapper.

## What This Does Not Change

- public APIs
- external AI/service-client contracts
- Redis stream contracts
- mTLS ingest routes
- tenant/cell/service-client semantics
- database wiring
- service extraction boundaries

## Internal Command Catalog

Generated from architecture inventory.

- source inventory: `artifacts/architecture/latest/architecture-inventory.json`
- generated catalog: `libs/contracts/src/generated/internal-command-catalog.ts`
- refresh: `pnpm run contracts:catalog`
- check: `pnpm run contracts:check`

## RPC Chassis

The `@veyviz/internal-rpc` package is not wired into production yet.

It provides:

- timeout helper
- retry loop
- circuit-breaker class
- typed errors
- trace/idempotency request shape

## Multi-Tenant Requirements

Every future internal RPC payload must preserve tenant identity. A body tenant must never override authenticated principal authority.

## Phase 2A Remediation

`InternalRpcRequest` requires `tenantId`.

The contract package explicitly separates:

- `serviceClientId`
- `connectorDeviceId`

This preserves the GKE rule that AI service-client identity and connector device identity are different authorities.

## Phase 2B Status

Phase 2B adds an API Gateway-local Nest TCP adapter around `@veyviz/internal-rpc`.

This is adapter scaffolding only.

The adapter exports `createNestTcpInternalRpcTransport` and `sendNestTcpInternalRpc` for later migrations.

No existing gateway `client.send(...)` call is migrated in this phase.

The adapter requires tenant consistency:

- `InternalRpcRequest.tenantId` must be present.
- If the payload contains a top-level `tenantId`, it must match the request tenant.
- The adapter does not fabricate a default tenant.
- The adapter does not change external AI/service-client contracts.

## Phase 2B Docker Build Remediation

Because `@veyviz/api-gateway` now depends on `@veyviz/internal-rpc`, the API Gateway Docker build must copy and build:

- `libs/contracts`
- `libs/internal-rpc`
- `libs/shared`
- `services/api-gateway`

This remediation keeps the adapter scaffolding buildable without changing runtime behavior.

## Phase 2C First Low-Risk Gateway Migration

Phase 2C migrates only `AlertTypesService.list()` through the API Gateway internal RPC adapter.

The migrated command remains:

```text
alert-types.list
```

This is a read-only, tenant-scoped call. It does not change public APIs, external AI/service-client contracts, Redis streams, mTLS routes, or database wiring.

No other gateway send is migrated in this phase.

## Phase 2D Second Low-Risk Gateway Migration

Phase 2D migrates only `ReportSettingsService.getSettings()` through the API Gateway internal RPC adapter.

The migrated command remains:

```text
report-settings.getEmails
```

This is a read-only, tenant-scoped call. It does not change public APIs, external AI/service-client contracts, Redis streams, mTLS routes, or database wiring.

No report write or report generation call is migrated in this phase.

## Phase 2E Build Validation

Phase 2E validates the Phase 2 contract/RPC packages and API Gateway integration in a dependency-installed environment before any further gateway-send migration.

## Future Phases

Later phases will add schemas for high-risk machine-ingest and tenant-sensitive paths.
