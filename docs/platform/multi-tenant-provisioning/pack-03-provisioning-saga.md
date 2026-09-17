# Pack 03 — Tenant Creation Saga + Runtime Tenant Catalog

**Outcome:** creating a tenant is one command that drives realm creation, IAM bootstrap,
catalog projection, verification, and activation — resumable at every step, idempotent,
with a visible timeline. For Tier S (shared cell) the whole path is runtime API calls:
**zero Terraform, zero Helm, zero deploys.** This pack is what makes the 10-minute pizza
physically possible.

**Depends on:** Pack 01. Phase-0 items C7/C8 (IAM write path) fixed first.
**Blocks:** Packs 04, 06, 09.

## Current state (verified)

Today's tenant-add is the 21-step runbook (00-current-state §A). The specific
deploy-time surfaces the saga must replace are:

1. **Keycloak**: realm/clients/roles created by the Helm-hook Job whose script is
   already idempotent (`ensureRealm`/`ensureClient`/`ensureRealmRole`/`ensureUser`,
   `keycloak-prod-bootstrap.yaml:408-688`) — the logic is portable, only its trigger
   (Helm hook) and its user/password creation are wrong for runtime provisioning.
2. **IAM**: `prod.admin`/`prod.viewer` roles + bindings seeded via the runtime internal
   endpoint the Job calls (`/internal/iam/demo-access-bootstrap` →
   `bootstrapDemoAccess`, `iam.service.ts:789-825`) — reuse this path shape directly.
3. **Catalog env JSONs + allowlists**: the five deploy-time surfaces of C1, enforced by
   the chart validator (C2).
4. **Terraform per-tenant entries**: today mostly bootstrap-credential plumbing (C22),
   which Pack 04's invitation flow eliminates for new tenants.
5. **Hardcoded validator array** (`validate-veyviz-product-greenfield-config.mjs:12`)
   and the tenant-isolation gates' static tenant assumptions (C11/C12).

## Owner decision D2 (recommendation recorded)

**Catalog distribution = internal RPC + short-TTL cache, not env vars, not GitOps PRs,
not runtime-config-controller.** The controller's apply path restarts workloads (C17) —
unacceptable per tenant-create. GitOps PR loops cannot meet 10 minutes reliably.
Mechanism:

- `tenancy.catalog.get` returns the **versioned catalog projection document**
  (revision + the exact five surfaces' content).
- Each consumer (api-gateway, reports, analytics, topology, mobile-experience) uses a
  small shared client (`libs/shared`) with a ≤30 s cache and the env JSON as
  **bootstrap fallback only** (used when the RPC has never succeeded since boot —
  never after; a failed refresh serves the last good revision and logs, it does not
  fall back to env, or a stale deploy value would silently shadow a live tenant).
- `apps/web` (Next.js, not a Nest service) reads through a gateway internal HTTP
  endpoint, exactly like the existing tenant-discovery fallback
  (`apps/web/lib/auth/keycloak-tenant-discovery.ts` →
  `POST /api/internal/iam/tenant-discovery`).

## The state machine and steps (Tier S)

```
DRAFT → VALIDATING → PENDING_APPROVAL → PLACEMENT_RESERVED →
IDENTITY_PROVISIONING → PRODUCT_CONFIGURING → VERIFYING → ACTIVE
```

| Step | Does | Exit evidence | Typical time |
| --- | --- | --- | --- |
| 1 Validate intent | slug/name/region/plan validation; slug uniqueness + reservation (unique index) | validated intent revision | seconds |
| 2 Approval | operator approval (Pack 05 permission); auto-approve policy comes with Pack 09/commerce | approval record | human |
| 3 Placement | pick cell; capacity check (per-cell tenant cap + headroom, Pack 09 WI-2); reserve names (realm = slug, DB names, key prefixes) | reservation rows in `tenant_resource_mappings` | seconds |
| 4 Identity | Keycloak realm + clients + realm roles via admin API (WI-2); **no users, no passwords** | realm exists, clients verified by read-back | 30–60 s |
| 5 IAM bootstrap | roles `prod.admin`/`prod.viewer` + permission sets via the bootstrap path; **zero bindings** (first binding is created when the invited admin accepts — Pack 04) | roles present via `iam.roles` read-back | seconds |
| 6 Catalog projection | write new catalog revision; wait until every consumer reports the revision observed (WI-4 ack) | all consumers ≥ revision N | ≤ 60 s |
| 7 Verification | automated canary: positive proof per enabled module + wrong-tenant negative proof (WI-5) | signed verification report on the operation | 1–3 min |
| 8 Activation | `ACTIVE` derived from component readiness; invitation dispatched (Pack 04) | invitation `pending`; readiness reasons clean | seconds |

Failure matrix (each encoded as an integration test with injected failure + resume):

- Identity ok, IAM fails → retry IAM; realm stays customer-invisible (no catalog entry
  yet, no invitation).
- Catalog projection partially observed → operation stalls `PRODUCT_CONFIGURING` with
  the lagging consumer named; no activation.
- Verification fails → `VERIFYING_FAILED` naming the exact probe; retryable.
- Duplicate create (same idempotency key) → same operation returned.
- Concurrent plan change during create → serialized on
  `desiredConfigurationRevision` (optimistic concurrency, second writer retries).
- Compensation: a tenant abandoned in `PROVISIONING_FAILED` can be swept — realm
  deleted, reservations released — only via an explicit operator action, never
  automatically.

## Work items

### WI-1 — Saga engine on Pack 01's operation records

Step execution with per-step idempotency (each step is a converge: "ensure realm",
"ensure roles", "ensure revision observed"), claim/lease from Pack 01 WI-3, exponential
retry with `failureCode` taxonomy.

### WI-2 — Keycloak runtime provisioner

- Port the bootstrap script's ensure-logic into a service module. Home: **IAM service**
  (it already owns the Keycloak admin client and credentials) exposing new commands
  `iam.keycloak.ensure-realm` / `ensure-clients` / `ensure-realm-roles`; tenancy calls
  them (catalog regen, C14).
- Converge-only, never touches passwords, never creates users (Pack 04 owns humans).
- Realm SMTP block written from platform config so Keycloak action emails work
  (Pack 04 WI-2 option 1).
- The Helm-hook Job remains for cell bootstrap (primary realm, system clients) and
  legacy tenants; new tenants are marked in the catalog so the Job **skips** them —
  the two writers must never converge on the same realm.

### WI-3 — IAM bootstrap step + prerequisite fixes

- Phase-0 C7 fix (narrow the swallow-catch, spec proving a failed insert surfaces and
  the transaction rolls back the delete) and C8 verification land **before** this WI.
- Reuse the `bootstrapDemoAccess` shape but through a first-class command
  (`iam.tenant.bootstrap-roles`) that takes the entitlement snapshot and derives the
  permission sets — the demo endpoint's caller-supplied role list stays for the legacy
  Job only.

### WI-4 — Runtime catalog projection (the biggest single change)

- Projection document = revision + the five C1 surfaces, generated from the tenant
  aggregate + entitlement snapshot by **one** function (shared with the Pack 01 WI-2
  import-parity test).
- Consumer client in `libs/shared` (cache, fallback discipline as in D2 above);
  consumers switched one at a time, each behind its own flag, in this order:
  1. gateway tenant labels + mobile availability + native-login allowlists
     (`tenant-labels.ts:13-53`, `mobile-availability.guard.ts:84-91`,
     `mobile-auth.service.ts:469-474`),
  2. web discovery (`app/api/auth/discovery/route.ts:59`) + `KEYCLOAK_ALLOWED_TENANTS`
     equivalent,
  3. reports scheduler (`reports.service.ts:228-297`) — **update the tenant-isolation
     reports rule (`check-tenant-isolation-source.mjs:1287-1349`) and the chart
     validator (C2) in the same change**,
  4. analytics workspace names (`operational-telemetry.service.ts:381`),
  5. topology + operations-ledger config.
- Consumers report their observed revision back (tiny RPC or a status field the saga
  polls) — that ack is step 6's exit evidence.
- End state: Helm env JSONs frozen as bootstrap fallback; the chart validator retargets
  to "fallback well-formed" instead of "authoritative".

### WI-5 — Verification canary

- Convert the manual proof scripts (`tools/product-proof/*`, currently CLI-only and
  wired to nothing — C15) into libraries callable by a tenancy verification job.
- Positive per enabled module: auth config resolves, IAM `/me` resolves for a probe
  principal, module endpoints answer empty-but-authorized.
- Negative: a probe principal from another tenant gets 403/404 on every surface probed.
- Report persisted on the operation with per-probe results.

### WI-6 — Tier D hook (design only in this pack)

Tier D inserts `INFRASTRUCTURE_PROVISIONING` between placement and identity, driving
the existing orchestrator (`invoke-veyviz-product-greenfield-deploy.ps1` path) as an
async adapter. Specified here, built when D7 says dedicated cells are sold.

## Repo gates this pack will trip

C2, C11 (reports rule at minimum), C14 (multiple new commands), the hardcoded validator
array (`validate-veyviz-product-greenfield-config.mjs:12` — retarget to the catalog),
`check:i18n` for any operator-facing strings, Helm parity for the fallback-freeze.

## Verification

- The failure matrix above, as automated integration tests with injected faults.
- Staging demo: create a tenant end-to-end with a stopwatch; every consumer serves the
  new tenant without any pod restart; wrong-tenant probes fail.
- Regression: the four imported tenants behave identically before/after each consumer
  switchover (existing suites + targeted diff of catalog projections).

## Added 2026-08-12 — the orphaned "topology bootstrap" step, and the first-site gap

**A four-agent walkthrough audit found a cross-pack dependency that no pack owns.**
Pack 09 (`:106`) and Pack 11 (`:130`) both forward-reference "Pack 03's topology
bootstrap" that creates named site/floor/zone placeholders at signup — and Pack 03 never
defined such a step. Verified: `grep "topology bootstrap"` across the whole pack set
returns only those two forward references. Consequence, measured on `origin/integration/mtp`:

- The provisioning saga's steps touch identity, roles, invitation and catalog — **none
  touches topology**. A freshly provisioned tenant lands with **zero sites**.
- The only thing that seeds a site is a **Helm day-one Job** with hardcoded
  `DEFAULT_SITE_ID='full_screen_cinemas'` / `DEFAULT_TENANT_ID='veyviz-prod'`
  (`services/topology/src/services/day-one-topology-bootstrap.ts:73-76`) — one deploy-time
  seed for one cell, not per-tenant provisioning.
- Site/camera CRUD IS fully self-serve and merged (`apps/web/app/[locale]/inventory` →
  `topology.sites.write`), so a customer is **not blocked** — they create their own first
  site. But Pack 11 WI-4's camera-matching ("drag cameras onto the placeholders created at
  signup") is built on placeholders that are never created.

**New WI (this pack owns it):** an optional `seed-topology` saga step that materialises the
sites/floors/zones the signup questionnaire (Pack 09) collected, through the existing
`topology.sites.upsert` RPC, tenant-scoped, idempotent, skipped cleanly when the
questionnaire carried none (operator-created tenants). It runs after `bootstrap-iam-roles`
and before `project-catalog`. Until it exists, Pack 09 must NOT claim signup pre-creates
sites, and Pack 11 WI-4 must treat "placeholder slots" as "the customer's own sites created
in Inventory", not a provisioning artefact. The first-admin-only scope of Pack 04 stands:
**adding a SECOND user has no owner** — Pack 11 checklist row 8 mis-attributes team
invitation to Pack 04, which is first-admin only. That is a genuine gap; assign it to L2 as
a Pack 04 extension (team-invitation WI) or record it as out-of-launch-scope.
