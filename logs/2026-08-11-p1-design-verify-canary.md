# `verify` saga step — implementation plan (P1 blocker 4, pack 03 WI-5)

**Repository:** `E:/vw/integration`, branch `integration/mtp`, trunk at `2b010175`.
**Lane:** owns `services/tenancy/src/**` plus new test files. Nothing else.
**Status of this document:** design complete, executable. Every file:line below was re-read on the trunk while writing this, not carried from the recon.

---

## 0. What this replaces, and what it does not

`services/tenancy/src/tenant-operation.engine.ts:455-461` is the last of eight saga steps and is `notImplementedStep(TENANCY_DETAIL_CODES.verificationCanaryNotImplemented)` — it throws `tenancy_step_not_implemented` with `retryable: false`, so no tenant can ever reach `ACTIVE`.

This plan replaces it with **five real read-only probes executed against the live IAM service and the live Keycloak realm**, plus **two probes that are honestly and permanently recorded as skipped** because the product does not yet contain the thing they would probe. It needs **no new internal command, no catalog regeneration, no probe principal, no write of any kind, and no `libs/`, `tools/`, `deploy/` or `apps/` change to function.**

It does not make a tenant creatable on its own. Read §9 before promising anything to the owner.

---

## 1. Verified facts this plan rests on

Each was checked by reading the file on the trunk. Where the plan sentence you were handed is wrong, the correction is here.

### 1.1 There IS a read-only observation of a real Keycloak realm today. The recon says there is not.

The recon (`logs/2026-08-11-p1-recon-five-unknowns.md`, cited fact on `internal-command-catalog.ts:107`) says *"no read-only realm/client/role describe command anywhere in the catalog"*. That is true of the **provisioner** commands and false as a statement about what tenancy can observe.

`iam.users.list` is in the catalog (`libs/contracts/src/generated/internal-command-catalog.ts:132`, handler `services/iam/src/iam.controller.ts:347`) and returns `this.keycloak.listUsers(...)` **verbatim** — the controller does not reshape it. `KeycloakAdminService.listUsers` (`services/iam/src/clients/keycloak-admin.service.ts:101`) issues:

```
GET {baseUrl}/admin/realms/{encodeURIComponent(tenantId)}/users?briefRepresentation=true&max=N
```

(`adminUrl`, `:612-614`). It **creates nothing**. Its three failure paths all return `degradedList(reason)` = `{ data: [], degraded: true, reason }` (`:668-670`):

| Reality | Reply |
|---|---|
| Realm exists, no users yet | `{ data: [] }`, **no `degraded` key** |
| **Realm does not exist** (Keycloak 404) | `{ data: [], degraded: true, reason: 'keycloak_user_lookup_failed_404' }` (`:119-121`) |
| Admin creds absent | `{ data: [], degraded: true, reason: 'keycloak_admin_lookup_not_configured' }` (`:106`) |
| Keycloak unreachable / throw | `{ data: [], degraded: true, reason: 'keycloak_user_lookup_error' }` (`:149-151`) |

`request()` (`:539-573`) retries only on `>= 500`, so a 404 returns on the first attempt; timeout is 5 s, retries capped (`:600-605`).

**Consequence: the `ensure-realm` trap is DEFUSED, not deferred.** The canary never calls an `ensure-*`. `iam.keycloak.describe-realm` (pack-03 C14) is filed below as a nice-to-have, and **nothing in this design stays broken without it.**

**Consequence 2, and it is the whole probe:** reading only `data.length` collapses "empty because authorized" with "empty because the realm is gone" — RCA class 2. **Reading `degraded` IS the probe.**

### 1.2 `iam.roles.list` returns a NON-EMPTY array for a tenant where nothing was ever provisioned

`services/iam/src/domain/iam.service.ts:1155-1206`. `listRoles` **synthesises** every `BUILT_IN_ROLE_SPECS` entry that has no stored row:

```ts
return existingRole ? { ...existingRole, permissionIds }
                    : { tenantId, id: spec.id, name: spec.name, ..., builtIn: true, ... };
```

The four specs are `device.runtime-publisher`, `forensics.viewer`, `forensics.operator`, `forensics.admin` (`:297-345`) — none of which any provisioning step creates.

**So `data.length > 0` — the obvious implementation of pack-03 step 5's own exit evidence ("roles present via `iam.roles` read-back", `pack-03-provisioning-saga.md:63`) — passes for a completely unprovisioned tenant.** That is a faked check one level below the `ensure-realm` trap, and any design that ships it has shipped a lie.

The honest read: `nonBuiltInRoles` (`:1195-1200`) is strictly real DB rows, and `upsertRole` persists `builtIn: existingRole?.builtIn ?? false` for a new role. **Count entries whose `builtIn !== true`.** That number is zero for an unprovisioned tenant and non-zero once real roles exist. It uses IAM's own marker from IAM's own reply rather than re-implementing IAM's built-in list in tenancy (which would be a twin).

### 1.3 `iam.permissions.resolve` cannot carry the wrong-tenant negative probe, and on a fresh tenant its two arms are byte-identical

`resolvePrincipalPermissions` (`iam.service.ts:2133-2189`):

```ts
if (!bindings.length) {
  return finish([]);   // 200, { data: [] } — never a throw, never a 403
}
```

There is **no refusal**. And pack-03 step 5 creates **zero bindings** by design, so on a freshly provisioned tenant the "positive" arm and the "negative" arm both return `{data: []}`. A twin that cannot disagree with the thing it copies — the exact class-3 defect this repo already shipped once. **The recon's suggestion to use this command as the positive+negative pair is rejected.**

### 1.4 Tenancy's credential is cross-tenant by construction, so no seam it can reach will ever refuse it

`services/iam/src/internal-auth.ts:4-12` — `requireInternalServiceToken` compares one shared secret with `timingSafeEqual` and reads nothing about a tenant. `iam.controller.ts:470-473`:

```ts
private tenant(payload: IamCommandEnvelope) {
  this.authorize(payload);
  return this.requiredString(payload.tenantId, 'tenantId');
}
```

Any holder of the internal token may name any `tenantId` and gets that tenant's data with a 200. A probe written to expect 403/404 fails forever; a probe written to expect what actually happens **asserts that cross-tenant access works**. Both are worse than not running it, and running it would read a second customer's records from inside a create operation. **`WRONG_TENANT_REFUSED` is not implementable from tenancy. It is skipped, named, and persisted — never passed.**

### 1.5 The adapter's 4xx classification is wrong for this step, and must not be reused as-is

`iam-identity-provisioner.ts:298-305` maps any 4xx to `upstreamRejected` with **`retryable: false`**. `pack-03-provisioning-saga.md:74` requires a verify failure to be **retryable**. The canary must catch what the adapter throws and re-throw at step level with `retryable: true`, keeping the adapter's already-safe detail code for diagnosis.

### 1.6 Output constraints, confirmed at the source

- `TENANCY_EVIDENCE_REF_PATTERN` (`engine.ts:208-217`) admits only `slug:|realm:|role:|client:`, bounded, no whitespace. `safeEvidenceRefs` (`:254-262`) is **all-or-nothing** — one unreadable ref replaces the whole list with `WITHHELD_EVIDENCE`. Encoding per-probe results as evidence refs would either widen the grammar (class 3) or erase the identity step's refs.
- `safeDetail` (`:224-227`) replaces any token not in `TENANCY_DETAIL_CODES` with `detail_withheld_unsafe`.
- `upsertStepResult` (`:1086-1103`) rebuilds a `cleaned` object from exactly six named fields. **A new field that is not added there is silently dropped**, and the schema's `strict: 'throw'` (`models/tenant-operation.model.ts:28`) means an undeclared field throws at write time.
- The FAILURE branch of `drive` (`:744-750`) writes only `step/startedAt/state/completedAt/detailSafe` — no evidence, no report. Carrying a report onto a failed step is a deliberate addition, not something that happens for free.

### 1.7 Tenancy cannot import `tools/product-proof`, and does not want to

`services/tenancy/package.json` deps are `@nestjs/*`, `@veyviz/contracts`, `@veyviz/shared`, `mongoose`, `rxjs`, `reflect-metadata`. There is no path to `tools/`, which is not a workspace package. `services/tenancy/tsconfig.json` sets `"module": "commonjs"` and `"include": ["src/**/*"]`; the product-proof scripts are ESM `.mjs` outside `src`, and `tools/` does not ship in the service image.

Each named helper also has no subject here:
- `redactSensitive` — this design emits **no free text**; `detailSafe` is a closed enum. A regex redactor next to a closed allowlist is strictly weaker, and the engine's own comment (`:168-183`) already records why (`hunter2` is a lowercase alphanumeric token).
- `summarizeSamples` — rolls up availability % over a sampling window. There is no window; seven one-shot gates.
- `classifyHttpFailure` — maps status to *media* causes. Its 401/403-vs-404 distinction has no subject, because §1.4 proves no refusal occurs.

**Reuse that is real:** `IamIdentityProvisioner.send` (TCP proxy, per-call CSI token read, reconnect), the inverted-default posture of `convergeRejection` (`:167-191`), `IAM_PROVISIONER_COMMANDS` as the one place command names live, `safeDetail`, `TenancyStepError`, and the outcome-vocabulary **shape** of `modules/ai-integration/ai-integration.readiness.ts:45-79`.

### 1.8 The catalog already carries every command this needs

`internal-command-catalog.ts` — `iam.bindings.list:105`, `iam.permissions.list:111`, `iam.roles.list:120`, `iam.users.list:132`, all with IAM handlers. **No `contracts:catalog` regeneration is required by this lane**: the generator records handlers and *api-gateway* senders only; a tenancy `.send()` adds nothing. The tenancy→IAM NetworkPolicy on 7013 merged at `91a3df93`.

---

## 2. The design

### 2.1 New file: `services/tenancy/src/tenant-verification.canary.ts`

Sits beside its consumer, exactly as `ai-integration.readiness.ts` does, rather than inside the 1,134-line engine.

```ts
export const TENANCY_VERIFY_STAGES = [
  'KEYCLOAK_REALM_ANSWERS',       // iam.users.list(slug)            — real
  'KEYCLOAK_REALM_SCOPED',        // iam.users.list(<operationId>)   — real, negative control
  'IAM_ROLES_READ_BACK',          // iam.roles.list(slug)            — real
  'TENANT_HAS_NO_BINDINGS',       // iam.bindings.list(slug)         — real
  'RESERVED_KEYS_WITHHELD',       // iam.permissions.list(slug)      — real
  'MODULE_ENDPOINTS_AUTHORIZED',  // SKIPPED_NO_MODULE_CATALOGUE
  'WRONG_TENANT_REFUSED',         // SKIPPED_NO_PROBE_PRINCIPAL
] as const;

export const TENANCY_VERIFY_OUTCOMES = {
  pending: 'PENDING',
  passed: 'PASSED',
  failed: 'FAILED',
  skippedNoProbePrincipal: 'SKIPPED_NO_PROBE_PRINCIPAL',
  skippedNoModuleCatalogue: 'SKIPPED_NO_MODULE_CATALOGUE',
  skippedPermissionCatalogEmpty: 'SKIPPED_PERMISSION_CATALOG_EMPTY',
} as const;

export type TenancyVerifyGate = {
  stage: TenancyVerifyStage;
  outcome: TenancyVerifyOutcome;
  detailSafe?: string;   // only on FAILED and SKIPPED; a PASS says everything by being a pass
};
```

**Three distinct skip reasons, not one word `SKIPPED`.** Each is unblocked by a different lane, and collapsing them is the repo's own class-2 rule applied to skips. Precedent: `AI_INTEGRATION_GATE_OUTCOMES.skippedTenantWideScope` (`ai-integration.readiness.ts:71-76`) — *"mark the gate SKIPPED rather than lying with a pass"*.

Entry point:

```ts
export async function runVerificationProbes(
  reader: TenancyIamReader,
  tenant: { slug: string },
  operation: { operationId: string },
): Promise<{ gates: TenancyVerifyGate[]; verdict: 'PASSED' | 'PARTIAL' | 'FAILED'; failedStage?: TenancyVerifyStage }>
```

Pure function of `(reader, tenant, operation)`. No Mongo, no Nest, no clock. That is what makes it unit-testable while `project-catalog` is still a stub two steps upstream.

### 2.2 The five live probes

**Stop on the first FAILED.** Later stages are then emitted explicitly as `PENDING` — the list always has exactly seven entries, one per stage, in ladder order, with no duplicates. This is asserted in the canary before it returns, so the "absent means pending" question never reaches a caller.

---

**1. `KEYCLOAK_REALM_ANSWERS`** — `iam.users.list`, `tenantId = tenant.slug`, body `{ limit: 1 }`.

PASSED **iff** the reply is a record, `Array.isArray(data)`, **and `degraded !== true`**.
FAILED with `verify_realm_absent` if `degraded === true` and `reason` ends `_404`; `verify_realm_unreadable` for any other degraded reason; `verify_iam_read_malformed` if the reply is not `{data: Array}`.

Inverted default, copied from `convergeRejection`: anything not positively recognised is a failure.

This is literally WI-5's *"module endpoints answer empty-but-authorized"* for the identity module: a freshly provisioned realm has no users (pack-03 step 4: "no users, no passwords"), so the correct answer is an empty list, and `degraded` is what separates "empty because authorized" from "empty because broken".

**2. `KEYCLOAK_REALM_SCOPED`** — `iam.users.list`, `tenantId = operation.operationId`. PASSED **iff** `degraded === true`.

Not decoration. Without it, probe 1's pass is **unfalsifiable in production**: an `adminUrl` that ignored `tenantId`, or a Keycloak proxy that answered 200 for everything, would pass probe 1 for every tenant forever. That is the exact class-3 shape already recorded in this repo twice (the `l11-media-edge` "byte-identical twin", the public-IP validator). One extra read-only GET converts a possibly-vacuous pass into a controlled one.

`operation.operationId` is `randomUUID()` (`services/tenancy/src/tenancy.service.ts:246`) — 36 chars of lowercase hex and hyphens, URL-safe, and **collision-free by construction rather than by a reserved list**. Carry that as a `// ponytail:` comment naming the ceiling: if a reserved-slug list ever lands, prefer it.

FAILED with `verify_realm_scope_not_discriminated`.

**3. `IAM_ROLES_READ_BACK`** — `iam.roles.list`, `tenantId = tenant.slug`.

PASSED **iff** the reply is `{data: Array}` and **at least one entry has `builtIn !== true`**. FAILED with `verify_iam_roles_absent`.

This is pack-03 step 5's own stated exit evidence, with §1.2's vacuity fix. It is independent of step 5's success claim, which is the entire point of a read-back. `iam.tenant.bootstrap-roles` writes through `IamService.upsertRole` under `realm = input.tenantId = slug` (verified on `origin/mtp/l2-iam-bootstrap:services/iam/src/domain/tenant-role-bootstrap.service.ts`), so `iam.roles.list(slug)` reads back exactly what it wrote.

`// ponytail: a plan whose entitlement resolves to zero capability packs fails here. That is a broken plan, and failing loudly beats activating a tenant with no roles. Add a derived skip only if a legitimate zero-role plan ever exists.`

**4. `TENANT_HAS_NO_BINDINGS`** — `iam.bindings.list`, `tenantId = tenant.slug`. PASSED **iff** `{data: []}`.

`listBindings` (`iam.service.ts:1481-1487`) returns raw rows, no synthesis. Pack-03 step 5 mandates zero bindings ("the first binding is created when the invited admin accepts — pack 04"). **Non-empty is FAILED** (`verify_tenant_has_prior_bindings`): a freshly created tenant already carrying bindings means slug reuse over a deleted tenant's identity data — a re-created tenant silently adopting the previous one's grants. Nothing else in the repository looks for this.

**5. `RESERVED_KEYS_WITHHELD`** — `iam.permissions.list`, `tenantId = tenant.slug`.

PASSED **iff** `data` is a non-empty array and **no row's `key` begins with a reserved service segment**; FAILED with `verify_reserved_keys_visible` if any does; `SKIPPED_PERMISSION_CATALOG_EMPTY` (detail `verify_permission_catalog_empty`) if `data` is empty.

`listPermissions` (`iam.service.ts:976-992`) reads the **global** catalog and filters reserved keys for anyone whose tenantId is not `PLATFORM_OPERATOR_REALM` (`:82-97`), failing closed on an absent realm. This is the only tenant-isolation assertion tenancy can execute with the credentials it holds, and it catches the two catastrophic misconfigurations: the filter regressing, and `PLATFORM_OPERATOR_REALM` being pointed at a customer realm.

The empty-catalog skip is not padding: requiring non-empty would fail every tenant create on a cell whose global permission catalog was never seeded, and accepting empty as a pass would be vacuous. Three outcomes, all honest.

`// ponytail: proves the OUTCOME (no reserved key reached this tenant), not that the filter RAN. Strengthening it needs a second privileged read this canary must not make.`

**Tenancy must not re-implement `RESERVED_PERMISSION_SERVICES`.** Check the prefix against the segment list exported from `@veyviz/shared` if one exists; if it does not, check `key.split('.')[0] === 'platform'` and carry a `// ponytail:` naming that this is narrower than IAM's own set and is deliberately the one segment the brief names ("nothing may let a tenant bind `platform.*` keys").

### 2.3 The two skipped probes

**`MODULE_ENDPOINTS_AUTHORIZED` → `SKIPPED_NO_MODULE_CATALOGUE`** (`verify_no_module_catalogue`). `project-catalog` (`engine.ts:448-454`) is the stub immediately before this one. There is no per-enabled-module list to iterate, and no consumer that has been told about this tenant. Unblocked by P1 blocker 3.

**`WRONG_TENANT_REFUSED` → `SKIPPED_NO_PROBE_PRINCIPAL`** (`verify_no_probe_principal`). §1.4 proves this is structurally impossible from tenancy, not merely hard.

**The probe-principal decision, argued rather than hedged: do not create one.**

| Option | Rejected because |
|---|---|
| Ephemeral principal created and destroyed by the canary | The canary would create an identity, in the realm it is verifying, in order to verify the realm — **verifying its own side effect**. It also puts a credential-minting path into the provisioning saga, which is precisely what `iam-identity-provisioner.ts:110-113` deliberately refused to do (the direct-grant client is not sent, per AUTH-001). Rejected on security surface, not on effort. |
| Reuse an existing internal identity | The internal token is not a principal in IAM's binding model. `resolve` returns `[]`. Proves nothing (§1.3). |
| A configured foreign `(tenant, principal)` control pair | Puts a real customer's principal id in a deployment variable, makes the canary's pass depend on another tenant's data, and becomes class 4 the day that principal is deleted. |
| Contract-request a probe credential from L2 | Nobody has designed its lifecycle, revocation or blast radius. Filing it makes another lane invent a security primitive under saga deadline. **Not filed.** Named as pack-04/P3 work. |

**When it becomes runnable:** pack 04 creates the first human user and the first binding. At that point `iam.permissions.resolve(slug, userId)` returns non-empty and `iam.permissions.resolve(otherSlug, userId)` returns empty — two observably different values, which is what §1.3 says is missing today. The stage id is already on the ladder, so it is one function body later.

### 2.4 Verdict, and what the step does

| Situation | Step | `detailSafe` | Record |
|---|---|---|---|
| All five live probes PASSED, two (or three) skipped | **succeeds** | `verification_partial` | probes persisted on the step result |
| All seven PASSED (a future in which pack 04 and project-catalog have landed) | **succeeds** | `verification_passed` | as above |
| Any live probe FAILED | **throws** `TenancyStepError('tenancy_verification_probe_failed', <failed stage's detail code>, retryable: true)` carrying the gate list | operation → `PROVISIONING_FAILED`, `currentStep: 'verify'`, `failureDetailSafe` names the exact probe | probes persisted on the FAILED step result |

**`verification_partial` and `verification_passed` are two codes, not one, and that is load-bearing.** A single `verified` token would render a run that skipped the wrong-tenant negative identically to a complete one, on the operator's own screen. That is class 2 at the surface a human reads.

**`VERIFYING_FAILED` is not a lifecycle state and must not be added.** `tenant-lifecycle.ts:37` — `VERIFYING: ['ACTIVE', 'PROVISIONING_FAILED']`, two edges. Pack-03:74's "lands in VERIFYING_FAILED naming the exact probe" is rendered as `PROVISIONING_FAILED` + `currentStep: 'verify'` + `failureDetailSafe` + the persisted gate list. Named here so nobody "fixes" it by adding a state.

**Retryable, always.** Even a 4xx from IAM. §1.5. `MAX_ATTEMPTS = 8` plus `attemptsExhausted` (`engine.ts:1009-1018`) is the existing backstop for a permanently-refused probe; no new retry budget and no new timeout.

**No enable/disable flag, and no `TENANCY_VERIFY_STRICT` knob.** Every probe is a read; there is nothing to switch off. A default-off knob nobody sets is class 4, and a knob that turns the canary off is the mechanism by which the saga starts lying. The only lever that changes a skip into a pass is the blocking lane landing.

### 2.5 Budget

Five sequential sends. `rpcTimeoutMs` is 30 s (`iam-identity-provisioner.ts:91`); Keycloak's own timeout is 5 s with at most 1 retry (`keycloak-admin.service.ts:600-605`), so realistic worst case is ~50 s and absolute worst case 150 s. Pack-03's budget is 1-3 min. Inside the lease: `withRenewedLease` (`engine.ts:721`) renews at `LEASE_MS/3` = 20 s under the step body.

---

## 3. Ordered work list

Every item is inside `services/tenancy/src/**`.

### WI-1 — the seam (do this first; everything else compiles against it)

**`services/tenancy/src/identity-provisioner.ts`**

1. Add to `IAM_PROVISIONER_COMMANDS`:
   ```ts
   listRealmUsers: 'iam.users.list',
   listRoles: 'iam.roles.list',
   listBindings: 'iam.bindings.list',
   listPermissions: 'iam.permissions.list',
   ```
2. Add four read methods to `TenancyIdentityProvisioner`, each returning `Promise<unknown>` (the canary validates; the adapter transports):
   ```ts
   listRealmUsers(realm: string): Promise<unknown>;
   listRoles(realm: string): Promise<unknown>;
   listBindings(realm: string): Promise<unknown>;
   listPermissions(realm: string): Promise<unknown>;
   ```
   Export `TenancyIamReader` as a `Pick<TenancyIdentityProvisioner, 'listRealmUsers'|'listRoles'|'listBindings'|'listPermissions'>` so the canary depends on the four reads and not on the four converges.
   **No second injection token and no second interface implementation.** One implementation, one consumer, zero change to `tenancy.module.ts`.
3. **Scope the interface header.** The doc comment at `:45-65` says "Each method is a CONVERGE". Rewrite the opening sentence to name the four mutating methods explicitly and add one sentence: the four reads are GETs, trivially idempotent, and are on this interface so the canary reuses the one authenticated client rather than opening a second. Leaving the blanket claim standing would be a doc that has quietly become false.

**Proves it:** `pnpm --filter @veyviz/tenancy build` compiles; the existing converge-only test still passes with its title scoped (WI-6).

---

**`services/tenancy/src/iam-identity-provisioner.ts`**

4. Four thin methods on `IamIdentityProvisioner`, each one line through the **existing** `send()`:
   ```ts
   listRealmUsers(realm: string) { return this.send(IAM_PROVISIONER_COMMANDS.listRealmUsers, realm, { limit: 1 }); }
   listRoles(realm: string)      { return this.send(IAM_PROVISIONER_COMMANDS.listRoles, realm, {}); }
   listBindings(realm: string)   { return this.send(IAM_PROVISIONER_COMMANDS.listBindings, realm, {}); }
   listPermissions(realm: string){ return this.send(IAM_PROVISIONER_COMMANDS.listPermissions, realm, {}); }
   ```
   **`send`, never `converge`.** `converge` runs `convergeRejection`, which is written for a `{success, results[]}` shape these reads do not have. **A non-empty body object is mandatory** for `iam.users.list`: the controller runs `this.body(payload)` (`iam.controller.ts:349`, `:483-488`) which throws `BadRequestException` on a missing body — and a 400 becomes a **terminal** `retryable: false` step error at `:298-305`. `{}` satisfies it; `send` always passes `body`.
   Do **not** touch `toStepError`. Its disposition is right for the converges; the canary overrides retryability at its own level (WI-3).

**Proves it:** new cases in `iam-identity-provisioner.spec.ts` asserting each read sends the right `{cmd}` with `{internalToken, tenantId: realm, body}` over the fake socket.

---

### WI-2 — the canary

**`services/tenancy/src/tenant-verification.canary.ts` (NEW, ~200 lines)**

5. The stage array, the outcome vocabulary, the gate type, the five probe functions and `runVerificationProbes` per §2. Plus:
   - `assertWellFormed(gates)` — exactly `TENANCY_VERIFY_STAGES.length` entries, one per stage, in ladder order, no duplicates. Called before returning. A malformed list is a bug in this file and must not reach the store.
   - Every read wrapped: `catch (error)` → that gate `FAILED`, `detailSafe` = the adapter's own code if it is already in `TENANCY_DETAIL_CODES` (`iam_unreachable`, `iam_rejected_request`, `iam_command_not_served`, `iam_token_unavailable`), else `verify_iam_read_malformed`. **The step-level throw is always retryable regardless.**
   - No `process.env`, no options object, no injected config. **No skip may be produced by configuration** — every skip is a compile-time fact about what this build can call. Otherwise "skip" degrades into "turn the check off", which is class 3.

**Proves it:** `tenant-verification.canary.spec.ts` (WI-7).

---

### WI-3 — the engine

**`services/tenancy/src/tenant-operation.engine.ts`**

6. `TENANCY_DETAIL_CODES` — **add** (each with a one-line doc comment; that constant block is where review happens):

   | Constant | Token |
   |---|---|
   | `verificationPassed` | `verification_passed` |
   | `verificationPartial` | `verification_partial` |
   | `verifyRealmAbsent` | `verify_realm_absent` |
   | `verifyRealmUnreadable` | `verify_realm_unreadable` |
   | `verifyRealmScopeNotDiscriminated` | `verify_realm_scope_not_discriminated` |
   | `verifyIamRolesAbsent` | `verify_iam_roles_absent` |
   | `verifyTenantHasPriorBindings` | `verify_tenant_has_prior_bindings` |
   | `verifyReservedKeysVisible` | `verify_reserved_keys_visible` |
   | `verifyIamReadMalformed` | `verify_iam_read_malformed` |
   | `verifyNoProbePrincipal` | `verify_no_probe_principal` |
   | `verifyNoModuleCatalogue` | `verify_no_module_catalogue` |
   | `verifyPermissionCatalogEmpty` | `verify_permission_catalog_empty` |

   and **delete** `verificationCanaryNotImplemented` (`:136`). A detail code for a stub that no longer exists is dead vocabulary. Verify zero remaining references first: `rtk proxy grep -rn "verificationCanaryNotImplemented\|verification_canary_not_implemented" services apps libs tools`.

7. `TENANCY_OPERATION_ERROR_CODES` — add `verificationProbeFailed: 'tenancy_verification_probe_failed'`, doc-commented as "IAM answered and the answer was wrong", which is neither `upstreamUnavailable` (unreachable) nor `upstreamRejected` (refused). It flows into `SAFE_FAILURE_CODES` automatically (`:237-240`).

8. `TenancyStepOutcome` gains `probes?: TenancyVerifyGate[]`.
   `TenancyStepError` gains an optional fourth constructor arg `readonly probes?: TenancyVerifyGate[]`.
   `toStepFailure` (`:1115-1134`) returns `probes` when the error is a `TenancyStepError`.

9. New `safeProbes(candidate): TenancyVerifyGate[] | undefined` next to `safeDetail`/`safeEvidenceRefs`, same posture and same neighbourhood: all-or-nothing. Accepts only an array of exactly `TENANCY_VERIFY_STAGES.length` entries whose `stage` is in the ladder, `outcome` is in the vocabulary, stages are unique, and whose `detailSafe` (when present) satisfies `safeDetail(d) === d`. Anything else → `undefined` plus a `logger.warn`.
   `// ponytail: drops the whole report rather than a filtered subset — a shorter list reads as a complete one. The verdict still reaches the record through detailSafe. The canary asserts well-formedness before returning, so a drop here is a code bug and the unit test is what catches it.`

10. `upsertStepResult` `cleaned` (`:1090-1097`) gains `...(next.probes ? { probes: next.probes } : {})`. **Without this the field is silently dropped.**

11. `drive`:
    - success path (`:754-761`) gains `probes: safeProbes(outcome?.probes)`.
    - failure path (`:744-750`) gains `probes: safeProbes(failure.probes)`. This is a deliberate spend: "failed at the roles read-back, having passed realm and scope and skipped two" is a different operator action from "verify failed".

12. Replace the `verify` step body (`:455-461`):
    ```ts
    {
      name: 'verify',
      enterState: 'VERIFYING',
      failState: 'PROVISIONING_FAILED',
      async run(context) {
        const provisioner = requireProvisioner(context);
        const { gates, verdict, failedStage } = await runVerificationProbes(
          provisioner, context.tenant, context.operation,
        );
        if (verdict === 'FAILED') {
          throw new TenancyStepError(
            TENANCY_OPERATION_ERROR_CODES.verificationProbeFailed,
            gates.find((g) => g.stage === failedStage)?.detailSafe,
            true,
            gates,
          );
        }
        return {
          detailSafe: verdict === 'PASSED'
            ? TENANCY_DETAIL_CODES.verificationPassed
            : TENANCY_DETAIL_CODES.verificationPartial,
          evidenceRefs: [`realm:${context.tenant.slug}`],   // already legal under the existing grammar
          probes: gates,
        };
      },
    },
    ```
13. Update the step-table doc comment (`:339-348`) — `verify` moves from the STUB list to the REAL list; `reserve-placement` and `project-catalog` remain stubs.

---

### WI-4 — persistence

**`services/tenancy/src/models/tenant-operation.model.ts`**

14. New embedded schema above `TenantOperationStepResultEntity`:
    ```ts
    @Schema({ _id: false, versionKey: false, strict: TENANT_OPERATION_STRICT })
    export class TenantVerificationGateEntity {
      @Prop({ required: true }) stage!: string;
      @Prop({ required: true }) outcome!: string;
      /** Operator-safe detail only. Never a business payload and never a credential. */
      @Prop() detailSafe?: string;
    }
    export const TenantVerificationGateSchema = SchemaFactory.createForClass(TenantVerificationGateEntity);
    ```
    **No `at` timestamp.** One pass, and the step result already carries `startedAt`/`completedAt`. **No counts, no free text.**
15. `TenantOperationStepResultEntity` gains:
    ```ts
    @Prop({ type: [TenantVerificationGateSchema], default: undefined })
    probes?: TenantVerificationGateEntity[];
    ```
    On the **step** result, not the operation: `stepResults` is already the per-step timeline and `upsertStepResult` makes a retry overwrite its own gate list in place. An operation-level field would need its own staleness rule.
16. **`services/tenancy/src/models/tenant.model.spec.ts` must move in the SAME commit** — the `deepEqual` over `Object.keys(stepResults.paths).sort()` at `:230` gains `probes`, and the `strict: 'throw'` discriminator sweep at `:256-262` gains the new sub-schema. This is in-lane. Skipping it turns the model gate red for a field the schema legitimately declares.

---

### WI-5 — the anti-rot device

17. In `tenant-verification.canary.spec.ts`, importing from `@veyviz/contracts` (already a tenancy dependency):
    ```ts
    assert.equal(
      INTERNAL_COMMAND_SET.has('iam.keycloak.describe-realm'), false,
      'the read-only realm describe command has landed — wire it into KEYCLOAK_REALM_ANSWERS and delete this assertion',
    );
    ```
    **Its facts come from the generated artifact another lane produces, not from a twin of our own constants.** The day L2 ships C1 and the catalog regenerates at merge, this goes red and tells the person who landed it what to do. Use whatever the generated module actually exports (`INTERNAL_COMMAND_SET` / the catalog array) — check `libs/contracts/src/generated/internal-command-catalog.ts` before writing the import.

    The probe-principal skip gets **no** automatic retirement: there is no artifact to key on. Declared ceiling, `// ponytail:` comment, contract request filed.

---

### WI-6 — existing tests that must move with the code

18. `services/tenancy/src/tenant-operation.engine.spec.ts`:
    - `fakeProvisioner` (`:1277`) gains the four reads.
    - The converge-only test title at `:1337` is scoped to the four mutating command names.
    - New cases per WI-7.

---

## 4. Tests, each with its mutation proof

Tenancy runs `node scripts/run-tests.mjs` → `tsc` to `.tmp/test-dist` → `node --test` over `*.spec.js`. **`node:test`, not jest.** Every proof below must be observed **red, then restored, then green**. A test with no observed red is not on this list.

### `services/tenancy/src/tenant-verification.canary.spec.ts` (NEW)

The only injection point is a fake reader returning canned replies. No fake HTTP, no fake Keycloak, no Mongo.

| # | Test | Mutation proof |
|---|---|---|
| T1 | `{data: [], degraded: true, reason: 'keycloak_user_lookup_failed_404'}` → `KEYCLOAK_REALM_ANSWERS` FAILED, `verify_realm_absent`, verdict FAILED | **Delete the `degraded` check** in probe 1 → the missing-realm fixture passes. **This is the single most important proof: it is the fail-open the whole probe exists to close.** |
| T2 | Degraded with `reason: 'keycloak_admin_lookup_not_configured'` → FAILED with `verify_realm_unreadable`, **not** `verify_realm_absent` | Collapse the two reasons into one code → T2 reddens. Proves absent ≠ unreadable at the origin (class 2). |
| T3 | `{}`, `null`, `{data: 'x'}`, `[]` → FAILED `verify_iam_read_malformed`, never PASSED | Accept anything non-throwing → T3 reddens. Proves the inverted default. |
| T4 | Control realm answers **non**-degraded → `KEYCLOAK_REALM_SCOPED` FAILED | **Delete the control probe** → a reader that ignores `tenantId` passes every tenant. |
| T5 | `iam.roles.list` returns **only** synthesised built-ins (`builtIn: true` × 4) → `IAM_ROLES_READ_BACK` FAILED `verify_iam_roles_absent` | **Replace the `builtIn !== true` filter with `data.length > 0`** → T5 flips to a false PASS. **The second most important proof — it is §1.2, the faked read-back.** |
| T6 | One entry with `builtIn: false` present → PASSED | Invert the filter → reddens. |
| T7 | `iam.bindings.list` returns one row → `TENANT_HAS_NO_BINDINGS` FAILED `verify_tenant_has_prior_bindings` | Accept non-empty → reddens. Proves slug-reuse detection. |
| T8 | `iam.permissions.list` includes a `platform.*` key → `RESERVED_KEYS_WITHHELD` FAILED | Drop the prefix check → reddens. |
| T9 | `iam.permissions.list` returns `{data: []}` → `SKIPPED_PERMISSION_CATALOG_EMPTY`, **not** PASSED and **not** FAILED | Map empty to PASSED → reddens; map empty to FAILED → the "a fresh cell must not be blocked" case reddens. |
| T10 | All five live probes pass → verdict `PARTIAL`, and the two skipped gates carry **distinct** detail codes | Collapse both skips to one code → reddens. |
| T11 | A skipped gate is **never** counted as passed: verdict is `PARTIAL`, never `PASSED`, while any gate is skipped | Flip `SKIPPED_NO_PROBE_PRINCIPAL` to `PASSED` → reddens. |
| T12 | Probe 1 FAILED → probes 2-5 are emitted as `PENDING` and the reader was called **once** | Remove the stop-on-first-failure → the call-count assertion reddens. |
| T13 | The returned gate list has exactly 7 entries, one per stage, in ladder order | Drop a stage from the emitted list → `assertWellFormed` throws → reddens. |
| T14 | A read that throws (any error, including a 4xx-shaped one) → that gate FAILED and the **step-level error is `retryable: true`** | Re-throw the adapter's error unchanged → the retryable assertion reddens. **Guards against someone "reusing" `toStepError`'s disposition (§1.5).** |
| T15 | `iam.keycloak.describe-realm` is absent from the generated catalog (WI-5) | Add the string to a local copy of the catalog fixture → reddens. Facts come from the generated artifact. |

### `services/tenancy/src/tenant-operation.engine.spec.ts` (extend)

| # | Test | Mutation proof |
|---|---|---|
| T16 | Driving the create table with `reserve-placement`/`project-catalog` replaced by pass-throughs (`SteppedEngine`, `:85-110`, overrides `protected stepsFor`) reaches `ACTIVE` with `detailSafe: verification_partial` on the `verify` step result | Emit `verification_passed` for a run containing a skip → reddens. **A partial verification must never read as a full one on the operator's screen.** |
| T17 | A probe failure lands `PROVISIONING_FAILED`, `currentStep: 'verify'`, and the failing probe named in `failureDetailSafe` | Drop `failedStage` from the throw → reddens. Pack-03:74's "naming the exact probe". |
| T18 | The gate list is persisted on the **FAILED** step result, not only the succeeded one | Remove `probes` from the failure-path `upsertStepResult` call → reddens. |
| T19 | Every persisted gate `detailSafe` survives `safeDetail` unchanged | Remove one new code from `TENANCY_DETAIL_CODES` → the persisted value becomes `detail_withheld_unsafe` → reddens. **Proves the closed vocabulary is load-bearing, not decorative.** |
| T20 | A gate carrying an undeclared stage / outcome / free-text detail is dropped wholesale by `safeProbes` | Make `safeProbes` a filter instead of all-or-nothing → the "a shorter list reads as complete" assertion reddens. |

### `services/tenancy/src/models/tenant.model.spec.ts` (extend)

| # | Test | Mutation proof |
|---|---|---|
| T21 | Round-trip: a step result with seven gates saves and reads back; a gate carrying an undeclared field throws `StrictModeError` | Set `strict: true` on the gate sub-schema → the undeclared field is dropped instead of throwing → reddens. Same shape as the existing `:318-330` assertion. |

### `services/tenancy/src/iam-identity-provisioner.spec.ts` (extend)

| # | Test | Mutation proof |
|---|---|---|
| T22 | Each of the four reads sends the right `{cmd}` with `{internalToken, tenantId: realm, body}`; `listRealmUsers` sends a **non-empty body object** | Send `undefined` as the body for `iam.users.list` → the assertion reddens. Guards §1.5's 400-becomes-terminal trap. |

### Gate bundle for the lane

```
pnpm --filter @veyviz/tenancy build
pnpm --filter @veyviz/tenancy test
pnpm run check:tenant-isolation
pnpm run contracts:guardrails
pnpm run architecture:guardrails
```
**Baseline must be MEASURED on the rebased trunk first**, never carried from a handoff. The trunk log records tenancy at 214 → 224 → 231 depending on which lane you are standing in; re-measure.

---

## 5. Contract requests

Drop these into `docs/platform/multi-tenant-provisioning/delivery/contract-requests/`. **Both are additive and neither blocks this lane from merging.**

### `l1-6.md` — pin the `iam.users.list` reply shape (L2 / `services/iam`)

```markdown
# l1-6 — pin the `iam.users.list` reply contract (`degraded` / `reason`)

**From:** L1, the tenancy verification canary (pack 03 WI-5).
**To:** L2, `services/iam`.
**Priority:** HIGH. This is a FAIL-OPEN risk, and it is one line of contract plus one spec.

## What tenancy now depends on

`services/tenancy/src/tenant-verification.canary.ts` treats `iam.users.list` as its
read-only observation of a real Keycloak realm. It is the only such observation available
on the trunk: `iam.controller.ts:347` returns `KeycloakAdminService.listUsers` verbatim,
and that method issues `GET /admin/realms/<tenantId>/users` (`keycloak-admin.service.ts:612`).

The probe's entire discriminating power is the `degraded` flag:

- `{ data: [...] }`, no `degraded`  -> realm exists and IAM authenticated to Keycloak admin. PASS.
- `{ data: [], degraded: true, reason: 'keycloak_user_lookup_failed_404' }` -> realm absent. FAIL.
- `{ data: [], degraded: true, reason: 'keycloak_admin_lookup_not_configured' | 'keycloak_user_lookup_error' }`
  -> unreadable. FAIL, with a DIFFERENT code.

`degraded` and `reason` are today an UNDOCUMENTED implementation detail of
`degradedList()` (`keycloak-admin.service.ts:668-670`). An IAM refactor that stops setting
`degraded` — or that starts returning `{ data: [] }` for a missing realm — turns every
verify failure into a silent pass, and tenancy cannot test IAM.

## Asked for

1. A declared reply type for `iam.users.list` in `libs/contracts`:
   `{ data: IamUserSummary[]; degraded?: true; reason?: string }`.
2. One IAM spec that pins, at the handler boundary: a non-2xx from Keycloak (in particular
   404) produces `degraded: true` with a reason ending in the status; a success produces
   NO `degraded` key.
3. Keep the three reason families distinguishable at the origin (`_404` vs
   `not_configured` vs `lookup_error`). Collapsing them is RCA class 2 and tenancy renders
   them as three different operator actions.

## What stays broken until it lands

Nothing today. The probe works. What is missing is the guarantee that it keeps working:
tenancy's realm probe depends on an unpinned field of another lane's reply, and the
failure mode of that dependency breaking is fail-OPEN.
```

### `l1-7.md` — read-only realm describe (L2 / `services/iam`) — pack-03 C14

```markdown
# l1-7 — a read-only `iam.keycloak.describe-realm`

**From:** L1, the tenancy verification canary (pack 03 WI-5).
**To:** L2, `services/iam`.
**Priority:** MEDIUM. Nice-to-have. Nothing is blocked on it.

## Why

`services/iam/src/iam.controller.ts:48,57,66` registers exactly three Keycloak commands and
all three are CONVERGES. Calling `ensure-realm` as a "check" would CREATE what it claims to
have verified and then report success. The canary therefore calls none of them.

Pack-03 step 4's own stated exit evidence is "clients verified by read-back"
(`pack-03-provisioning-saga.md:62`). The canary can observe the REALM today (via
`iam.users.list`, see l1-6) but it cannot observe the CLIENTS or the REALM ROLES: no
read-only command exposes them. Pack-03 already flags this as C14 (`:151`).

## Asked for

`iam.keycloak.describe-realm` -> `{ realm, exists, clients: [clientId], realmRoles: [name] }`.
- READ ONLY. It must not converge and must not create. That property is the whole request.
- Same `IamCommandEnvelope` + internal-token authorisation as every other IAM command.
- Then `pnpm run contracts:catalog` at merge; never hand-edit the generated catalog.

## What stays broken until it lands

The realm's clients and realm-roles are never read back. Their existence rests on IAM's own
converge reply from step 4 — a claim, not an observation. The canary is written so this
lands as one extra stage (`KEYCLOAK_CLIENTS_READ_BACK`) appended to
`TENANCY_VERIFY_STAGES`, plus one probe function. There is an assertion in
`tenant-verification.canary.spec.ts` that goes RED on the day this command appears in the
generated catalog, naming exactly this work.

## Explicitly NOT requested

A probe principal, or any per-tenant probe credential. Nobody has designed its lifecycle,
revocation or blast radius, and a canary that mints an identity in order to verify
provisioning is verifying its own side effect. That is pack-04 / P3 work and must not be
invented under saga deadline.
```

### `l1-8.md` — project the per-probe report to operators (L1-routes / L0-contracts)

```markdown
# l1-8 — project `stepResults[].probes` onto the operation read model

**From:** L1, the tenancy verification canary (pack 03 WI-5).
**To:** L0 (`libs/contracts/src/tenancy-commands.ts`) and the lane that owns
`tenancy.operation.get` (currently `mtp/l1-platform-routes`; no handler exists on the trunk).
**Priority:** LOW. Visibility gap, not a blocker.

## Asked for

1. `libs/contracts/src/tenancy-commands.ts:148-158`, `TenancyOperationStepResult` gains,
   additively:
   `probes?: { stage: string; outcome: string; detailSafe?: string }[]`
2. `tenancy.operation.get` / `.list` project it.

## The reader rule, which is the load-bearing half

A stage ABSENT from the array means PENDING — never passed. A stage appearing TWICE means
PENDING — never passed. That is the rule `ai-integration.readiness.ts:118-125` already
encodes for the same shape, and it exists because a record written by an older build, a
restored backup, or a direct `updateOne` all bypass the writer's validation.

## What stays broken until it lands

An operator cannot read the per-probe ledger. It is PERSISTED either way, and the step's
own `detailSafe` already distinguishes `verification_passed` from `verification_partial`
through the existing contract — which is what pack-03:74 actually demands. So this is a
visibility improvement, not a blocker.
```

---

## 6. Gate changes that must move in the SAME commit as the code

| Gate | Change | Why it is coupled |
|---|---|---|
| `services/tenancy/src/models/tenant.model.spec.ts:230` | Add `probes` to the `stepResults.paths` `deepEqual` | The schema allowlist goes red the moment the `@Prop` lands. In-lane. |
| `services/tenancy/src/models/tenant.model.spec.ts:256-262` | Add `TenantVerificationGateSchema` to the `strict`/discriminator sweep | The sweep's own comment says the paths equality is only an allowlist while `strict` is pinned on every schema in the tree. A new sub-schema that is not in the sweep is an unchecked hole. |
| `services/tenancy/src/tenant-operation.engine.spec.ts:1337` | Scope the converge-only test title and body to the four mutating command names | The interface now carries four GETs. Leaving the blanket claim makes the test title false, and the title is the documentation. |
| `services/tenancy/src/tenant-operation.engine.spec.ts` (step-table order test, ~`:1260`) | Nothing structural, but re-run it — the table's doc comment changed and the step list did not | Cheap check that the ladder order is still pack-03's. |

**No `tools/`, `deploy/`, `.github/` or `libs/` change is required.** Verified: `rtk proxy grep -rn "TENANCY_DETAIL_CODES\|TENANCY_EVIDENCE_REF_PATTERN\|TenantOperationEntity" tools/ .github/` returns nothing; `deploy:config:test` and `check:tenant-isolation` do not pin these fields.

**Do not regenerate `internal-command-catalog.ts` or `architecture-inventory.json` in this lane.** §1.8 — the four commands are already there, and the generator does not record tenancy `.send()`s at all. Regeneration happens at merge, per `delivery/03`.

**Rebuild `@veyviz/contracts` before running tenancy tests** if `@veyviz/contracts` moved on the trunk — `scripts/run-tests.mjs` already does this, but the trunk log records a whole lane lost half a day to a stale `libs/internal-rpc/dist`. The equivalent trap here is a stale `libs/contracts/dist` behind the WI-5 catalog import.

---

## 7. Deliberate rejections, so nobody re-litigates them

| Rejected | Because |
|---|---|
| Importing `redactSensitive` / `summarizeSamples` / `classifyHttpFailure` from `tools/product-proof` | §1.7. Not reachable (CommonJS service, no workspace dep, `tools/` not in the image), not wanted (a regex redactor next to a closed enum is strictly weaker), and no subject (no HTTP call, no sampling window, no refusal to classify). |
| `iam.permissions.resolve` as the positive/negative pair | §1.3. Both arms return `{data: []}` on a fresh tenant. A twin. |
| `tenancy.tenant.get` as a probe | Tenancy re-reading its own Mongo proves nothing about any other system. Class-3 twin. |
| A probe whose pass depends on `iam.tenant.bootstrap-roles` | It is WRITTEN-UNMERGED and, once merged, refuses every call with `entitlement_snapshot_reader_unconfigured` until a plan catalogue exists (verified on `origin/mtp/l2-iam-bootstrap:.../tenant-role-bootstrap.service.ts`). `IAM_ROLES_READ_BACK` reads what IS there, not what that command promises. |
| Generalising `gateOutcome` / `furthestPassedStage` from `ai-integration.readiness.ts` | The canary builds all seven gates in one in-memory pass and asserts well-formedness before returning, so duplicates cannot arise and "how far did it get" is known directly. Generalising two merged, tested functions to serve a caller that does not need them is a refactor with merge risk for zero benefit. The absent/duplicate reader rule is pushed to the reader, in `l1-8.md`, where it belongs. |
| A second injection token / `TenancyVerificationProbe` interface | One implementation, one consumer, new module wiring. An abstraction nobody asked for. |
| A `VERIFYING_FAILED` lifecycle state | `tenant-lifecycle.ts:37` has two edges out of `VERIFYING`. The pack's phrase is satisfied by `PROVISIONING_FAILED` + `currentStep` + `failureDetailSafe`. |
| Any enable/strict/timeout knob | Class 4, and the mechanism by which the canary gets turned off. |
| Parking the tenant on a human when a probe is skipped | It would ask an operator to approve a limitation of our own build, on every tenant, with nothing they can do about it. `parkForApproval` (`engine.ts:963-978`) also re-reads `tenant.approvedBy`, already set by step 2, so it would un-park on the first recheck. |

---

## 8. `notImplemented`

- **The wrong-tenant negative probe is not implemented.** Structurally impossible from tenancy (§1.4). **Cost to a real customer:** WI-5's negative half — "a probe principal from another tenant gets 403/404 on every surface probed" — is never proven for any tenant. What IS proven is that no `platform.*` key was shown to the tenant (`RESERVED_KEYS_WITHHELD`) and that the tenant carries zero pre-existing bindings. **Lane:** pack 04 (human users and the first binding), then this stage's body is one function.
- **Clients and realm-roles are never read back in Keycloak.** Only the realm is. **Cost:** step 4 could converge a realm and fail to create its clients, and nothing after it would notice until a customer tried to sign in. **Lane:** L2, contract request `l1-7.md`.
- **`MODULE_ENDPOINTS_AUTHORIZED` is skipped.** No module catalogue exists; `project-catalog` is the stub immediately before this one. **Cost:** "the tenant's modules answer empty-but-authorized" is never checked for any module other than identity. **Lane:** P1 blocker 3.
- **The permission catalogue emptiness check can skip.** On a cell whose global `iam_permissions` collection was never seeded, `RESERVED_KEYS_WITHHELD` records `SKIPPED_PERMISSION_CATALOG_EMPTY` rather than passing or failing. **Cost:** on such a cell the only tenant-isolation probe does not run. It is named on the record, and seeding the catalogue retires it with no code change.
- **Nothing here is proven live.** Every claim in this plan is `node:test`-level. No pod, no real Nest TCP socket, no real Keycloak 404, no chart applied. Same ceiling every lane in this programme currently carries — stated, not hidden.
- **`RESERVED_KEYS_WITHHELD` checks the outcome, not the mechanism.** It proves no reserved key reached this tenant; it does not prove the filter ran. Strengthening it needs a second privileged read the canary must not make.

### The product consequence, in plain words, because the owner needs it told

**This change does not let a tenant be created.** It removes the LAST of the reasons, not the first.

Creating a tenant runs eight steps in order. After this lands, the run still stops at **step 3** (`reserve-placement`) and would stop again at **step 5** (`bootstrap-iam-roles`, whose IAM handler is written but unmerged, and which refuses every call until a plan catalogue exists) and at **step 6** (`project-catalog`). Step 7 — the one this plan builds — is never reached until those land.

When they do land, and a real tenant runs all the way through, here is what the operator sees on the operation record:

> **Verified — partially.** The customer's login realm exists in Keycloak and answers; the realm name is genuinely scoped (a control probe proves the check can fail); the customer's roles read back from IAM as real records rather than system defaults; the tenant carries no inherited access from any previous tenant; and no platform-operator permission was ever shown to them.
> **Two checks did not run**, and the record says which and why: nobody in the product can yet create a test user to sign in as, and the customer's modules have not been told the tenant exists.

**The tenant does reach ACTIVE on that outcome.** That is a deliberate decision and the owner should know it: refusing to activate on a skip would mean shipping nothing at all, because the two skipped checks need a plan catalogue, a human-user feature and a projection that do not exist. The alternative — passing them quietly — is the thing this repository has an entire failure taxonomy about. So the record permanently distinguishes a partially-verified tenant (`verification_partial`) from a fully-verified one (`verification_passed`), on the operator's own screen, and the only way to turn a skip into a pass is for the blocking lane to land. There is no switch.

If a check does fail, the tenant stops at `PROVISIONING_FAILED`, the record names **the exact probe** that failed, and it is retryable — a re-run picks it up without an operator touching anything.