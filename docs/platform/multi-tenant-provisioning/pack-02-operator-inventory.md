# Pack 02 — Operator Inventory: Health Read Model + Read-Only Portal

**Outcome:** Veyviz staff open one console and see every tenant with a truthful, derived
status — `Ready`, `Needs attention`, `Provisioning`, `AI paused`, `Suspended` — plus each
tenant's provisioning timeline and component health. Read-only in this pack; write actions
arrive with Pack 05's authorization model.

**Depends on:** Pack 01 (the tenant aggregate and operation records are the data source).
**Blocks:** nothing, but every later pack surfaces its state here.

## Current state (verified in this repo, 2026-08-04)

- **No cross-tenant or platform-operator screen exists anywhere in `apps/web`** — a
  repo-wide search for tenant-switcher / tenant-list / operator-console patterns matches
  only three E2E _test_ files, no app source. The only tenant-facing route is
  `apps/web/app/api/tenant/route.ts`, which returns the single tenant of the current
  session.
- The web session's tenant is fixed at sign-in: next-auth builds a single-realm
  `KeycloakProvider` per request (`apps/web/lib/auth/keycloak.ts:39-63`) and stores
  `token.tenant` (`apps/web/pages/api/auth/[...nextauth].ts:333-381`). An operator console
  therefore needs its own sign-in realm, not a switcher bolted onto a tenant session.
- The cell's **primary realm** (`tenant.id: veyviz-product`,
  `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:11`) already exists and
  is distinct from the customer realms — it is the natural operator realm.
- Every service's health contract hardcodes `crossTenantVisibilityClaimed: false`
  (`libs/contracts/src/health/health-contract.ts:48` and each health controller). This is
  a deliberate invariant: owner services must **stay** tenant-scoped, which is why the
  cross-tenant aggregation happens in the tenancy read model, not in the owners.
- Two audit sinks exist and should be reused, not duplicated: `policy-audit` (Postgres,
  per-tenant hash chain — `services/policy-audit/src/policy-audit-runtime.service.ts:59-63`)
  for security-relevant actions, and `operations-ledger` (`operations_audit_logs`) for
  operational actions.

## Work items

### WI-1 — Component-status ingestion into the tenancy read model

Each authority reports observed state into `services/tenancy` asynchronously; the portal
never fans out synchronous calls per tenant on page load.

Sources and transport:

- Saga steps (Pack 03) write their own step status — free.
- device-identity: service-client/certificate summary per tenant (new internal command;
  regenerate the command catalog).
- redis-publisher-lifecycle: per-publisher observed state (Pack 08 WI-3 fields).
- Verification canaries (Packs 03/07/08): last run, stage reached, pass/fail.
- Keycloak: realm exists/enabled, first-admin state (from Pack 04's invitation aggregate).

Store as `TenantComponentStatus { tenantId, component, observedRevision, state, detail,
reportedAt }` with one row per component, newest-wins.

### WI-2 — Derived readiness

A pure function `deriveTenantReadiness(components, lifecycleState) → label + reasons`,
unit-tested exhaustively. The label is **never** stored or hand-edited; the portal shows
the reasons ("catalog projection 2 revisions behind", "invitation not yet accepted",
"redis publisher canary stopped at BRIDGE_FORWARDED").

### WI-3 — Portal UI (read-only)

- New area `apps/web/app/[locale]/platform/**` with BFF routes under
  `apps/web/app/web-api/platform/**` (the browser never calls services directly — repo
  invariant).
- Sign-in against the operator realm; a customer-realm session gets 404 on the whole
  area (do not reveal the console exists to tenant users).
- Screens: tenant list (status, plan, region, revisions, last verification, open
  operation), tenant detail (component grid, operation timeline with per-step
  status/attempts, entitlement snapshot, AI integrations, Redis publishers), operations
  queue (running/failed operations across tenants, retry visible but disabled until
  Pack 05).
- All strings in `en` + `ar` (`check:i18n` gate); statuses use the design system's
  status tones.
- Payload discipline: the inventory carries counts, statuses, revisions, and names —
  never alert content, recordings, or other tenant business data.

### WI-4 — Access + audit (interim, hardened by Pack 05)

- Gate every `/web-api/platform/**` route on a new permission `platform.tenants.view`.

  **Corrected 2026-08-07 (L1).** This bullet used to read "seeded only in the operator realm's
  IAM tenant (`platform` is already the reserved governance tenant string)", which reads as
  _seed the binding into IAM tenant `platform`_. **That would not work**, and it is worth stating
  why rather than silently editing: the gateway resolves a caller's bindings in the realm they
  authenticated to — `resolvePermissions(req.user.tenantId, …)`,
  `services/api-gateway/src/auth/permissions.guard.ts:99-110` — so a binding sitting in tenant
  `platform` is never consulted for a human, and the console answers 403 to every operator even
  after the realm gate admits them.

  Three identifiers, kept apart:
  - **Seed the role binding under `PLATFORM_OPERATOR_REALM`** — the realm operators sign in to
    (`veyviz-staging`, `veyviz-product`). Deployment-set, no default; the api-gateway and the web
    workload both need the key.
  - **Catalog governance stays `platform`** — `IAM_CATALOG_GOVERNANCE_TENANT`,
    `services/iam/src/domain/iam.service.ts:822-824`. That gates who may _mutate the permission
    catalog_, which is a different question from who holds a binding. (The old
    `:767-787` citation was already stale.)
  - **`PLATFORM_TENANT_ID` (`'platform'`) stays the internal-RPC scope** on the gateway's fan-out
    to `services/tenancy`. It is not a realm and nobody signs in to it.

  The seeding itself is L2's and **is not done** — see
  `delivery/contract-requests/l1-1.md` §1. Until it lands the portal cannot show real data.

- Gate every `/web-api/platform/**` route on a new permission
  `platform.tenants.view`.
- **`platform.*` is now refused to every tenant, and nothing here will work until an
  operator realm is named.** iam-service treats the whole `platform.` prefix as
  operator-reserved: it will not grant one of those keys to a role, will not let a role
  carrying one be bound, and drops any it finds already stored when it resolves a
  principal's permissions. The single switch is **`PLATFORM_OPERATOR_REALM` on the
  iam-service Deployment**, set to the literal Keycloak realm name of the operator realm
  (case-sensitive, no default, no Helm plumbing yet). Unset means nobody, deliberately.
- **Do not read `platform` the governance tenant as the operator realm.** They are two
  different things and iam-service refuses the conflation explicitly: the catalog rows
  are seeded under `IAM_CATALOG_GOVERNANCE_TENANT` (`platform`), which is the
  catalog-mutation authority, and tenant `platform` is refused a `platform.*` grant like
  any other. See the header comment above `platformOperatorRealm()` in
  `services/iam/src/domain/iam.service.ts`.
- The refusal message deliberately names neither the variable nor the operator realm, so
  a 403 during this pack will not tell you what is missing — it is this line.
- Record every portal page/API access to policy-audit with the operator's identity.

## Repo gates this pack will trip

- `contracts:catalog` / `contracts:check` for the new status-report commands.
- `check:i18n` for every new string.
- `check:tenant-isolation:*` — the read model is a new cross-tenant store; add explicit
  rules asserting it holds only status metadata (no business-payload fields) so the gate
  defends the payload discipline above.

## Verification

- Staging: all provisioned tenants render with statuses derived from live reports;
  killing a component (scale bridge to 0) flips the derived label within one reporting
  interval.
- Negative: tenant-realm session → 404 on `/platform`; operator without
  `platform.tenants.view` → 403; read-model API returns no business-data fields
  (schema-asserted in tests).
