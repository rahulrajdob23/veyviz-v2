# Pack 01 — Platform Control Plane (`services/tenancy`)

**Outcome:** one service owns the canonical tenant record, its lifecycle state, its
entitlements, and the durable operation timeline. Everything later (portal, saga,
AI enablement) builds on this. After this pack, nothing about tenant *behavior* has
changed — the authority exists and mirrors today's committed reality.

**Depends on:** Phase 0. **Blocks:** every other pack.

## Owner decision D1 (recommendation recorded)

The control plane lives **in this repo** as a new NestJS service `services/tenancy`.
Rationale: the executing authorities it must command (Keycloak bootstrap path, IAM,
device-identity, redis-publisher-lifecycle, the catalog consumers, the gates) are all
here; the governed internal-RPC contract system is here; and the external AI control
plane's tenant model is metadata-only with a separate auth authority **[cross-repo]**.
The AI repo becomes a downstream reconciler behind an adapter (Pack 07).

## Current state (verified)

- No tenant CRUD exists anywhere (00-current-state §A). Tenant identity today *is* the
  realm string; the closest thing to a registry is `tenantCatalog.tenants` in Helm
  values plus a hardcoded validator array
  (`tools/deploy/validate-veyviz-product-greenfield-config.mjs:12`).
- Internal RPC requires a tenantId on every call (C3) — platform-scope commands use the
  reserved `platform` tenant string, consistent with IAM catalog governance
  (`iam.service.ts:767-787`).
- The repo has two mature outbox/idempotency references to copy from:
  IAM's security outbox (`live-reader-security-outbox.model.ts:13-79` — status,
  attempts, nextAttemptAt, claimOwner, claimExpiresAt) and operations-ledger's
  dedupe-keyed processing.

## Work items

### WI-1 — Scaffold + monorepo registration (the C13 checklist, verbatim)

1. `services/tenancy` NestJS service following an existing small service's layout
   (`legal` or `policy-audit` are good templates); Mongo authority database
   `tenancy` (service-prefixed per the data-plane invariant).
2. Register in `libs/data-authority/src/database-authority.ts`
   (`SERVICE_DATABASE_AUTHORITIES`) **and** add the id to
   `tools/architecture/check-database-authority-catalog.mjs:6-19` (hand list).
3. Dockerfile (copy a Node service's; `files: ["dist"]` in package.json), step in
   `cloudbuild.images.yaml`, own `cloudbuild.tenancy-service.yaml`.
4. Kustomize base under `deploy/k8s/base/**` + entries in the renderer maps
   (`render-helm-runtime-bundle.mjs`: `IMAGE_KEYS`, `WORKLOAD_RESOURCE_VALUE_KEYS`,
   selector maps as applicable), then `pnpm run deploy:helm:render` and commit **both**
   regenerated bundle files; `audit-helm-runtime-bundle-parity.mjs --enforce` must pass.
5. Size-budget baseline via `node tools/quality/size-budget-check.mjs --update-baseline`
   against a real build (never hand-edited).
6. First `@MessagePattern` handlers + gateway `.send` calls →
   `pnpm run contracts:catalog`, commit the regenerated catalog.
7. Index migrations for the new collections in **both** copies (C16):
   `tools/migrations/` and `values.yaml` `mongodbIndexMigrations.authorities`.

Acceptance: service builds, tests, renders into both bundles, and every umbrella gate
(`architecture:guardrails`, `contracts:guardrails`, `deploy:config:test`) is green.

### WI-2 — Canonical tenant aggregate + resource mappings

Collections (all with schema-versioned documents):

```
tenants                  id (UUID, immutable) · slug (DNS/realm-safe, unique) ·
                         displayName · lifecycleState · planId · planRevision ·
                         entitlementRevision · dataRegion · isolationTier · cellId ·
                         desiredConfigurationRevision · observedConfigurationRevision ·
                         supportAccessPolicy · retentionPolicy · createdBy · approvedBy
tenant_resource_mappings tenantId · system (keycloak|iam|helm-catalog|mobile|
                         device-identity|redis-publisher|terraform|ai-runtime) ·
                         resourceType · externalId · desiredRevision · observedRevision
tenant_component_status  (Pack 02 WI-1)
tenant_operations        (WI-3)
entitlement_snapshots    (WI-5)
```

Lifecycle state machine enforced in code (illegal transitions rejected with stable
error codes):

```
DRAFT → VALIDATING → PENDING_APPROVAL → PROVISIONING → VERIFYING → ACTIVE
plus: PROVISIONING_FAILED, SUSPENDING, SUSPENDED, REACTIVATING,
      DELETION_REQUESTED, RETENTION_HOLD, PURGING, DELETED, MIGRATING
```

**One-time import:** a migration reads the committed
`veyviz-product-premium-shared-cost.yaml` `tenantCatalog` and creates the four existing
tenants (`kgf-studio`, `sparemate`, `bhive-workspace`, `pukalakkatt-builders`) as
`ACTIVE` with resource mappings. Acceptance: a projection built from tenancy's DB is
field-for-field identical to what the Helm helpers render today (`tenantDiscoveryConfigJson`,
`reportTenantCatalogJson`, `tenantWorkspaceCatalogJson`, allowlists) — proven by a test
that renders both and diffs.

### WI-3 — Durable operation engine

`tenant_operations`: `operationId`, `idempotencyKey` (unique per tenant+type),
`operationType`, `desiredRevision`, `state`, `currentStep`, `stepResults[]`,
`attemptCount`, `nextAttemptAt`, `failureCode`, `failureDetailSafe`,
`compensationState`, `actorId`, `reason`, `traceId`, `evidenceRefs[]`. Claim/lease
fields copied from the IAM outbox pattern so a second tenancy replica never
double-drives a step. `POST` endpoints return `202 { tenantId, operationId, state }` —
never block on execution.

Acceptance: duplicate create with the same idempotency key returns the same operation;
a killed worker's claim expires and another resumes the step; every step result is
persisted with timestamps.

### WI-4 — Gateway surface

- Routes under `/api/platform/**` in api-gateway → new RPC commands
  (`tenancy.tenant.list/get/create`, `tenancy.operation.get/list`), sent with
  `tenantId: 'platform'` (C3).
- Guarded by `@RequirePermission('platform.tenants.view' | 'platform.tenants.create')` —
  permissions seeded in the `platform` IAM tenant; only operator-realm principals can
  hold them (full model in Pack 05; until then create stays feature-flagged off).
- Web BFF routes under `apps/web/app/web-api/platform/**` (Pack 02 consumes).

### WI-5 — Entitlement snapshots (single writer)

`entitlement_snapshots`: `tenantId`, `revision`, `planId`, `modules{}` (same shape as
today's `tenantCatalog[].modules` so the projection is mechanical), `limits{cameras,
sites, streams, retentionDays, aiPacks[], redisPublishers}`, `signedBy`, `createdAt`.
Plans themselves are a small static config in this pack (`plan_definitions` seeded from
a committed JSON); commerce arrives in Pack 09. **Nothing else may write effective
entitlements** — the Helm catalog becomes a projection target, tenant self-service (if
ever added) becomes a request that produces a new snapshot through this service.

## Repo gates this pack will trip

All of C13 + C14; `check:tenant-isolation:*` gains rules for the new store (tenant rows
are cross-tenant by nature — add explicit rules that `tenant_component_status` and
operations carry no business payloads, mirroring Pack 02's payload discipline).

## Verification

- Unit: state machine exhaustive; idempotency; claim expiry.
- Import parity test (WI-2 acceptance) — this is the pack's keystone proof.
- Staging: service deployed, four imported tenants visible via `/api/platform/tenants`,
  zero behavior change anywhere else (full existing test suites stay green).
