# `project-catalog` — implementation plan (P1 blocker 3, pack 03 WI-4)

**Lane:** L1 (tenancy control plane). **Owned paths:** `services/tenancy/src/**` plus new spec files. Nothing else is written.
**Branch this lands on:** a fresh lane branch off `integration/mtp`. Rebase onto `mtp/l1-placement` if that merges first (both touch `tenant-operation.engine.ts`; the edits are in disjoint regions — placement at `:409-414`, this at `:449-454`, plus both append to the two code tables).

---

## 0. Read this first — what this does, and what it costs

The saga step at `services/tenancy/src/tenant-operation.engine.ts:449-454` is wired to `notImplementedStep` and throws `catalog_projection_not_implemented`, non-retryable. This plan replaces it with a real body: build a tenant-catalog projection from the `tenants` aggregate, validate it against the shared schema, publish it under a monotonic global revision, stamp that revision as the tenant's *desired* configuration revision, and exit on the acknowledgements it is actually owed.

**The product consequence, stated plainly for the owner:**

- **A tenant still does not reach ACTIVE after this lands.** The next step, `verify`, is a stub (`:456-460`) and fails terminally. This moves the death of a tenant create from step 6 to step 7. It removes one of the remaining reasons, not all of them. On today's trunk the create still dies earlier still, at step 3 (`reserve-placement`), unless `mtp/l1-placement` merges first.
- **Every tenant this service creates will show "configuration behind" on the operator console, permanently**, until some service is switched to read the catalog. That is true and deliberate: the catalog was published and nothing has confirmed it. It renders as a *reason* on the tenant row, not as an alarm — `apps/web/lib/platform/operator-portal.ts:176-179` ranks attention purely off `lifecycleState`, and `isConfigurationBehind` at `:197-199` is a label. Verified by reading, not assumed.
- **A newly created tenant is switched OFF for the operations-ledger module**, and the reason is recorded on its operation timeline as `catalog:entitlements-unavailable`. Nothing in this repository can read what a customer's plan bought (see §1), so the alternative is granting a paid module to everyone because we cannot check. Off is the safe direction; the operator sees why and can turn it on.
- **A newly created tenant has no report identity** (site name, prepared-for). Scheduled reports fall back to a derived site name. There is no field on the create request to carry it — contract request **CR-1**.

---

## 1. Verification pass — what I checked myself, and three corrections

Every claim this plan leans on was re-run against `E:/vw/integration` on `integration/mtp`. Three things the design inputs got wrong:

| claim | verdict | command / evidence |
|---|---|---|
| "`ENTITLEMENT_SNAPSHOT_READER` is unprovided at `services/iam/src/iam.module.ts:70`" | **WRONG — the token does not exist anywhere on the trunk.** `iam.module.ts:60-71` is the providers array, ending at `AuthorizationSnapshotSigner`. The citation describes the unmerged `mtp/l2-iam-bootstrap` lane. | `grep -rn "ENTITLEMENT_SNAPSHOT_READER" --include=*.ts services/ libs/` → **zero matches**. The conclusion (no entitlement source exists) survives and is *stronger*. `context/CURRENT_TASK.md` carries the same bad citation and should be corrected when it is next edited. |
| "an existing spec pins `project-catalog` failing with `catalog_projection_not_implemented` and must be replaced" | **WRONG.** The only spec occurrence of `project-catalog` is the step-order `deepEqual` at `tenant-operation.engine.spec.ts:524`, and the step order does not change. **No existing spec has to move.** | Grep over `services/tenancy` for `project-catalog\|catalogProjectionNotImplemented\|catalog_projection_not_implemented`: 4 hits in `tenant-operation.engine.ts`, 1 in the spec (the order list). |
| "`tools/security/check-tenant-isolation-source.mjs:1324-1345` is a coupled gate change" | **Not for this lane.** Those five rules pin source text in `services/reports/src/services/reports.service.ts` only. This plan does not touch reports, so they stay green and are **not** in the same commit. | `sed -n '1320,1350p' tools/security/check-tenant-isolation-source.mjs` — every `requireContains`/`requireNotContains` names that one file. |

Also verified, because the design depends on them:

- **`services/tenancy/src/testing/fake-mongo.ts` needs no change.** `findOneAndUpdateSync:172-183` has no upsert branch, and `matchesFilter:56-65` supports only `$or`, `$and`, `$lte` (**Date bounds only** — a numeric `$lte` fails the `instanceof Date` check and returns false), `$exists`, and equality. The design below therefore uses `create()` + a narrow duplicate-key catch and equality-filter compare-and-set, both of which the fake already supports. `insert:126-140` throws a real `code: 11000`.
- **Nothing sends either command.** `tenancy.catalog.get` and `tenancy.component-status.report` appear only in docs, `libs/contracts`, `libs/shared`, `tools/contracts`, and four `tools/diagrams` specs. No service, no app.
- **The producer defaults are exactly as cited** (`deploy/helm/veyviz-hub/templates/_helpers.tpl`): `emails`/`emailDomains` default `list` at `:187-188`; discovery `displayName` defaults to the realm at `:189`; workspace `siteName` defaults to `displayName` at `:203`; the report entry is emitted only `if and $realm $report` at `:219` and copies every string-valued key at `:222`; ops-ledger `$enabled := true` at `:240`.
- **The tenancy command-ownership gate tolerates a new handler.** `tools/contracts/tenancy-contract-set.test.mjs:265-284` pins the fourteen owner command *names*, which do not change. Its collision guard at `:298-340` explicitly documents the absent→present transition as automatic, provided the handler lives under `services/tenancy`. **But** the generated catalog must be regenerated in the same commit or `contracts:check` goes red.
- **`tenancy.service.ts:93-113` already fails the pod closed when a required unique index is missing**, with `tenancy-boot-index.spec.ts` as the mutation-proof template. This plan extends that idiom to the two new collections.
- **`libs/data-authority/src/database-authority.ts:267-272`** lists exactly `tenants`, `tenant_operations`, `tenant_create_requests`, `ai_integrations`, and **`tools/contracts/tenancy-contract-set.test.mjs:887-895` pins that list by sorted `deepEqual`.** Two new collections means both must move — and they are in another lane's paths. Contract request **CR-3**.

---

## 2. The scoping decision, and it is the one that closes the judge's shared flaw

**`tenancy.catalog.get` gets NO handler in this PR.**

The judge found a defect shared by all three candidate designs: each served a read API returning a catalog that is knowingly incomplete, protected only by the convention "no consumer migrates". That is real. The `tenants` collection is **empty**. The four live tenants — `kgf-studio`, `sparemate`, `bhive-workspace`, `pukalakkatt-builders` — exist only in `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml`. Pack 01 WI-2's import is not built. A served `tenancy.catalog.get` would answer *"here is the tenant catalog"* while holding a fraction of the tenant list, and the schema's own `superRefine` cannot catch it — it checks internal coherence, not completeness against reality.

The projection schema has no field for "this is partial", and adding one is a `libs/shared` change, i.e. out of lane. So the honest answer is the small one: **do not serve the read.** Closing blocker 3 needs only the publish half.

What *is* built: the store, the publish, the revision, the ack seam. The ack handler **is** built, and the asymmetry is deliberate and worth stating — accepting an acknowledgement nobody sends is inert; serving a wrong answer to a consumer is a defect waiting for its first caller. The ack store is also what the brief's hard part 5 requires: without it step 6 has nothing to poll and no exit evidence.

Serving `catalog.get` is two lines in the same file, and it belongs in the PR that lands the WI-2 import — the change that makes the catalog true. That is named as **CR-2**.

Everything else stays out too: no consumer migration, no import-parity test (there is nothing to import from yet), no aggregate field, no `_helpers.tpl` change, no env knob, no `activate`-time republish, no `tenancy.ai-integration.*` handlers.

---

## 3. The design

### 3.1 Two collections, both new

```
tenant_catalog_state       { key: 'catalog' (unique), revision, generatedAt, content }
tenant_component_status    { tenantId, component, observedRevision, state, reportedAt }
                           unique compound index { tenantId: 1, component: 1 }
```

`content` is the six projection surfaces — everything except `revision` and `generatedAt`. Keeping the revision *out* of `content` is what makes the content comparison in §3.3 possible without special-casing.

`detail` from the wire payload is **accepted and not persisted.** `tenant_component_status` is a cross-tenant collection; this service has already stored `hunter2` through a filter that "looked safe" (`tenant-operation.engine.ts:168-182`). Persisting caller-authored free text needs a closed vocabulary, and that is a later work item. Named ceiling with a comment, pinned by a test.

### 3.2 The producer — a pure function, no I/O

```ts
buildTenantCatalogProjection(tenants: TenantEntity[], revision: number, generatedAt: Date)
  -> { ok: true; projection } | { ok: false; issues: string[] }
```

Every non-`DELETED` tenant, sorted by realm (`slug`) so the output is byte-stable and the content comparison in §3.3 is meaningful. `realm = tenant.slug` — `TENANT_SLUG_PATTERN` (DNS label) is strictly inside `tenantRealmSchema` (`/^[A-Za-z0-9._-]+$/`, ≤100), a strict producer inside a lax consumer.

| surface | value for every tenant | source of that default |
|---|---|---|
| `discovery[]` | `{ realm, displayName, emails: [], emailDomains: [] }` | `_helpers.tpl:187-188` defaults both to `list`. Not an invented default — the producer's own. |
| `workspaceCatalog[realm]` | `{ displayName, siteName: displayName }` | `_helpers.tpl:203`, ported literally. |
| `reportCatalog[realm]` | `{}` — **entry present, all four keys absent** | Deliberate divergence from `_helpers.tpl:219`, which emits no entry at all when `.report` is absent. All four fields are `.optional()` (`tenant-catalog-projection.ts:88-93`), so `{}` validates; and presence is what stops `superRefine` rule (a) firing the moment this tenant is allowlisted at activation. `services/reports/src/services/reports.service.ts` falls back per field, so an empty entry produces a legible report, not a broken one. Emphatically **not** `siteName: displayName` — that fabricates a site name into a customer's report header. |
| `operationsLedgerConfig[realm].enabled` | **`false`** | The one place the producer's default is refused. See below. |
| `lifecycle[realm]` | `tenant.lifecycleState` | The aggregate is the only source, and it is the right one. |
| `allowlists.keycloakAllowedTenants` | realms of **ACTIVE tenants only** | A tenant mid-provision must not become sign-in eligible three steps before `activate`. |
| `allowlists.mobileApiV1AllowedTenants` | `[]` | Mobile access is an entitlement decision (`.Values.mobileApi.*`), independent of lifecycle. The projection cannot derive it and must not invent it. Empty makes `superRefine` rule (c) vacuous. |
| `allowlists.mobileNativeCredentialLoginAllowedTenants` | `[]` | Same. |

**Why `enabled: false` and not the producer's `true`.** `_helpers.tpl:240` defaults it `true`. Copying that is faithful to the producer and wrong, and the schema module says why two paragraphs above the field (`tenant-catalog-projection.ts:100-107`): *"an omitted `enabled` … means the consumer falls back to the global default of `true`. Making it optional would let a disabled tenant silently switch ON, which is fail-open on a feature gate."* A newly created tenant has no readable entitlement — `ENTITLEMENT_SNAPSHOT_READER` exists nowhere on the trunk (§1) — so `true` means *"grant every new customer a paid module because we cannot read what they bought"*. That is fail-open on a feature gate, arrived at by inheriting a default rather than deciding one.

The `false` that means "the plan says no" and the `false` that means "we cannot read the plan" are different facts and the wire has one boolean for both. That distinction cannot live on the wire, so it lives where it can: `catalog:entitlements-unavailable` on the operation record. That is the class-2 rule applied at the only place it is expressible. When the plan catalogue lands (**CR-4**), the default is replaced by the entitlement value and the divergence disappears.

The function ends with `tenantCatalogProjectionSchema.safeParse(...)`, imported as `@veyviz/shared/dist/domain/tenant-catalog-projection` — the same import form the engine already uses at `tenant-operation.engine.ts:13-16`, and for the same stated reason (the `@veyviz/shared` barrel is `export *` CommonJS and taking one symbol off it loads all 46 modules). **Do not import `z` or `ZodError` into tenancy**; use `safeParse` and read `.success` / `.error.issues`.

### 3.3 Publish — content-idempotent, and that is what makes the ack convergeable

This is the fatal flaw the judge found in two of the three designs. If the revision is bumped on every step attempt and an ack-pending failure is retryable, the revision the acks are chasing moves on every retry and the exit condition can never be met — a component that acks revision N is re-checked against N+1 forever, until `attemptsExhausted`. A spec that publishes once and acks once would never catch it.

```
publish():
  1. existing = findOne({ key: 'catalog' })
  2. content  = buildContent(tenants)                       // the six surfaces
  3. if existing && canonicalJson(existing.content) === canonicalJson(content):
         return existing.revision                            // NO WRITE. The idempotent path.
  4. if !existing:
         create({ key:'catalog', revision: 1, generatedAt, content })
         on code 11000 -> re-read, go to 1 (once)
  5. else:
         updateOne({ key:'catalog', revision: existing.revision },
                   { $set: { revision: existing.revision + 1, generatedAt, content } })
         matchedCount 0 -> re-read, go to 1 (once)
  6. still contended after one retry -> TenancyStepError(catalog_publish_contended, RETRYABLE)
```

`canonicalJson` is ~10 lines: recursive key sort, then `JSON.stringify`. Necessary because `existing.content` comes back through mongoose `.lean()` and key order is not a contract. It is the one non-trivial helper here and it gets its own test.

The compare-and-set on `revision` uses an equality filter, which `fake-mongo`'s `matchesFilter` supports natively — no harness change, no upsert. Two replicas creating two tenants concurrently cannot mint the same revision over different content: one CAS matches, the other misses and re-drives.

`// ponytail: two reads and one CAS, no transaction. Control-plane scale (tens of tenants). If the`
`// catalog ever gets a hot writer, move to a $inc counter and a separate content document.`

**Named residual, and it is bounded:** if a *different* tenant's create publishes different content between two attempts of this one, the revision genuinely moves and this step waits for the new one. That is correct — the catalog changed — and it is bounded by `MAX_ATTEMPTS = 8`.

### 3.4 The revision, and the half-built machinery it completes

`desiredConfigurationRevision` / `observedConfigurationRevision` (`models/tenant.model.ts:85-89`) are persisted, on the wire (`tenancy.service.ts:540-541`), and rendered (`operator-portal.ts:197-199`) — and **nothing has ever written either.** Both are permanently `0`, so `isConfigurationBehind` is dead code today. This step is the writer they were built for. No second per-tenant progress field is introduced.

- `desiredConfigurationRevision = N` is stamped **on the tenant this operation is provisioning, and on no other.** Another tenant's own configuration did not change because a stranger was created, and stamping a global counter across the whole collection is an unscoped write and an unscoped change to what the owner sees on the console.
- `observedConfigurationRevision` is advanced **only** by an acknowledgement, to `min(observedRevision)` across the **required** components in state `APPLIED`, and **only forward**.
- With the required set empty (today), `min()` over an empty set is **not** treated as converged and `observed` is not touched. Rendering a vacuous truth as "converged" is exactly the empty-result-as-success that class 2 forbids.

### 3.5 The step body

```
project-catalog (enterState PROVISIONING, failState PROVISIONING_FAILED):
  1. catalog = requireCatalog(context)                    // copies requireProvisioner:320-330
       absent -> TenancyStepError(tenancy_catalog_publisher_unavailable,
                                  catalog_publisher_not_wired, retryable FALSE)
  2. tenants = every non-DELETED row
  3. built = buildTenantCatalogProjection(tenants, candidateRevision, now)
       !ok  -> TenancyStepError(tenancy_catalog_projection_invalid,
                                catalog_projection_incoherent, retryable FALSE)
  4. N = publish(content)                                  // §3.3, may throw retryable
  5. stamp desiredConfigurationRevision = N on THIS tenant (idempotent $set)
  6. acks = component status rows for this tenant's realm, restricted to CATALOG_REQUIRED_COMPONENTS
       any FAILED at >= N -> TenancyStepError(tenancy_catalog_component_failed,
                                              catalog_component_reported_failure, retryable FALSE)
       required set empty -> SUCCESS  detailSafe catalog_published_unobserved
       all APPLIED at >= N -> advance observed; SUCCESS detailSafe catalog_published_observed
       otherwise          -> TenancyStepError(tenancy_catalog_acks_incomplete,
                                              catalog_acks_incomplete, retryable TRUE)
```

Evidence on success: `['realm:<slug>', 'catalog:revision-<N>']`, plus `catalog:entitlements-unavailable` and `catalog:report-identity-absent` whenever those defaults were applied — which is every tenant, today.

**Two success codes, not one, and that is the point.** `catalog_published_unobserved` and `catalog_published_observed` are different facts and must be readable apart on the operation timeline. Collapsing them is class 2. `unobserved` is not a bypass: the document was built, schema-validated, stored, and the tenant's desired revision was stamped from it. The detail names precisely what did not happen.

**A component that never acknowledges fails the operation, loudly.** `catalog_acks_incomplete` is retryable, so the engine's existing machinery re-drives it: `250 × 2^(n-1)` ms backoff capped at 60 s, `MAX_ATTEMPTS = 8` (`tenant-operation.engine.ts:1009-1026`), ≈64 s of budget. Then `failureCode` becomes `tenancy_attempts_exhausted` while `failureDetailSafe` keeps `catalog_acks_incomplete` — the reason survives onto the terminal record — and the tenant lands in `PROVISIONING_FAILED`. **There is no silent-pass branch and no in-step timer.**

Not a park. `parksForApproval` moves the operation to `WAITING_APPROVAL` (`:963-978`), which renders as "waiting on a human" and would be a lie: nobody is being waited on.

### 3.6 `CATALOG_REQUIRED_COMPONENTS` is a source constant, not a deploy knob

```ts
/** Who may report. Derived from the surfaces the projection actually has consumers for. */
export const CATALOG_KNOWN_COMPONENTS = [
  'api-gateway', 'reports', 'operations-ledger', 'analytics', 'topology',
] as const;

/**
 * Who MUST report before `project-catalog` exits.
 * Add a name here in the SAME PR that switches that consumer off its env var. Empty is a
 * measured statement about this deployment, not a placeholder: nothing reads the catalog yet.
 */
export const CATALOG_REQUIRED_COMPONENTS: readonly string[] = [];
```

Empty is verified truth (§1), not aspiration. It is a constant rather than an env variable precisely so it cannot be a class-4 knob someone flips with no code change. `TenantCatalogService` takes it as a third, defaulted constructor argument so a spec can construct with `['reports']` and prove the behaviour flip — that is the entire reason the parameter exists, and its comment says so.

### 3.7 The second controller, as a security boundary

`tenancy.component-status.report` carries a **customer** `tenantId`, so `PlatformCommandGuard.requirePlatformScope` (`platform-command.guard.ts:20-29`) refuses every call. It needs a second class.

**`TenantScopedCommandController`**, `@UseGuards(TenantScopedCommandGuard)` at class level — same rationale the existing guard's header (`:31-41`) gives for its own class-level application: a handler a later work item adds cannot forget the check. `TenancyHealthController` is the working precedent for a second, differently-guarded controller in this module.

The guard does two things:

```ts
requireInternalServiceToken(payload);   // proves a service inside the mesh
refusePlatformScope(payload);           // the INVERSE pin: tenantId must NOT be PLATFORM_TENANT_ID
```

`refusePlatformScope` is a new export in `platform-command.guard.ts` beside its opposite. Without it a caller-confusion bug lands a status row against a tenant literally named `__platform__`, and every operator screen then renders a tenant that does not exist.

**Should this controller also serve the six `tenancy.ai-integration.*` commands?** Eventually yes; **not in this PR.** `services/tenancy/src/modules/ai-integration/` is L4's module, wiring six handlers means learning six service methods and their DTOs, it roughly doubles the review surface of a lane whose job is one step, and it collides directly with L4's lane. The class is *named for its scope* (`TenantScopedCommandController`, not `ComponentStatusController`) precisely so L4 adds `@MessagePattern`s rather than a third class, and its header names the six and their owner. That captures the "one controller, seven commands" benefit without paying for six speculative handlers. **CR-5.**

**What the guard does not prove, stated rather than hand-waved.** `requireInternalServiceToken` proves the caller holds the shared mesh token. It does not prove *which* service. Four in-handler mitigations, all cheap, all tested:

1. `component` must be in `CATALOG_KNOWN_COMPONENTS`. Unknown → **refused**, not stored-and-ignored (accept-and-discard is class 2).
2. `observedRevision` must be a positive integer **≤ the currently published revision**. You cannot acknowledge a revision that was never published — without this, a caller fast-forwards the saga's exit condition by acking `999`.
3. The tenant must exist (one indexed `findOne({ slug })`). Unknown tenant → refused, not a silent no-op. Stops the store growing caller-chosen keys.
4. `state` must be `APPLIED` or `FAILED`. That taxonomy is this service's, exactly as `TENANCY_OPERATION_STATES` is (`libs/contracts` leaves operation state to L1 by explicit comment at `tenancy-commands.ts:163-166`).

`// ponytail: a token holder can still forge an ack AS a required component. Closing that needs`
`// per-service identity on the internal seam (the operatorAssertion pattern, or mTLS), which does`
`// not exist service-to-service in this repo. Today the required set is empty, so no forged ack`
`// can move anything at all.`

**`tenantId` on this command is the tenant's REALM (slug), not the aggregate UUID.** This is a decision, and it diverges from `tenant_operations.tenantId`, which is the UUID (`tenant-operation.engine.ts:681-684` joins `{ id: operation.tenantId }`). The reason: a catalog consumer only ever sees the projection, and the projection is keyed by realm. It cannot know a UUID. So the ack must carry the realm, and tenancy resolves realm → aggregate with one indexed lookup. Recorded in the handler comment and filed as **CR-6** so pack 02 can overrule it in one line if it disagrees.

### 3.8 Row semantics for `tenant_component_status`

Pack 01 line 72 / pack 02 WI-1 say "one row per component, newest-wins". Refined:

- `state`, `reportedAt` are last-write-wins on the row.
- **`observedRevision` never decreases.** A component cannot un-apply a revision; accepting a lower value lets a replayed message rewind convergence. An out-of-order lower ack is accepted at the wire and does not move the row.

Implemented with read-then-CAS on the previously-read `observedRevision` (equality filter — the only kind `fake-mongo` supports; a `{$lte: <number>}` filter would **throw** there, `matchesFilter:56-60` casts to `Date`), one retry, then a retryable refusal.

---

## 4. Ordered work list

Each item names the file, the change, and what proves it. Do them in this order — later items depend on earlier ones compiling.

| # | file | change | proved by |
|---|---|---|---|
| 1 | `services/tenancy/src/catalog/tenant-catalog.projection.ts` **(new, ~150 lines)** | `canonicalJson()`; `buildTenantCatalogProjection(tenants, revision, generatedAt)` per §3.2; ends in `tenantCatalogProjectionSchema.safeParse`. Pure, no Nest, no I/O. | T1, T2, T3, T4 |
| 2 | `services/tenancy/src/models/tenant-catalog-state.model.ts` **(new, ~30)** | collection `tenant_catalog_state`, `@Schema({ versionKey:false, timestamps:true })`, unique index on `key`, `revision: number`, `generatedAt: Date`, `content: Record<string,unknown>` (`SchemaTypes.Mixed`). | T12 |
| 3 | `services/tenancy/src/models/tenant-component-status.model.ts` **(new, ~45)** | collection `tenant_component_status`, fields exactly `TenantComponentStatus` from `@veyviz/contracts` **minus `detail`**, unique compound `{ tenantId: 1, component: 1 }`. | T8, T12 |
| 4 | `services/tenancy/src/catalog/tenant-catalog.service.ts` **(new, ~180)** | `@Injectable`. `publish(tenants)` (§3.3), `currentRevision()`, `recordComponentStatus(...)` (§3.8), `acksFor(realm, revision)`. Holds `CATALOG_KNOWN_COMPONENTS` and `CATALOG_REQUIRED_COMPONENTS`; takes the required list as a defaulted third constructor arg. | T5, T6, T7, T8, T9 |
| 5 | `services/tenancy/src/platform-command.guard.ts` **(edit, +12)** | export `refusePlatformScope(payload)` beside `requirePlatformScope`. | T11 |
| 6 | `services/tenancy/src/tenant-scoped-command.guard.ts` **(new, ~35)** | `TenantScopedCommandGuard`: internal token, then `refusePlatformScope`. Header states exactly what is and is not proved. | T10, T11 |
| 7 | `services/tenancy/src/tenant-scoped-command.controller.ts` **(new, ~60)** | one handler, `@MessagePattern({ cmd: 'tenancy.component-status.report' })` — **a string literal, never an imported constant** (see §7 trap). The four boundary checks of §3.7. Header names the six `tenancy.ai-integration.*` commands and their owner. | T10, T11 |
| 8 | `services/tenancy/src/tenant-operation.engine.ts` **(edit, ~+90)** | 7 new `TENANCY_DETAIL_CODES` entries; **delete** `catalogProjectionNotImplemented`; 5 new `TENANCY_OPERATION_ERROR_CODES` entries; one new alternative in `TENANCY_EVIDENCE_REF_PATTERN`; `catalog?` on `TenancyStepContext` (mirrors `provisioner?`); `requireCatalog()` copying `requireProvisioner:320-330`; the step body of §3.5 replacing `notImplementedStep` at `:449-454`; pass `catalog: this.catalog` at the `step.run({...})` call site (`:722`); `@Optional() @Inject(...)` constructor param. | T13–T18 |
| 9 | `services/tenancy/src/tenancy.service.ts` **(edit, ~+25)** | extend the existing `onModuleInit` boot check (`:93-113`) to also verify `{ key: 1 }` unique on `tenant_catalog_state` and `{ tenantId: 1, component: 1 }` unique on `tenant_component_status`. Same fail-closed throw, same message shape. | T12 |
| 10 | `services/tenancy/src/tenancy.module.ts` **(edit)** | register the two schemas in `MongooseModule.forFeature`, add `TenantCatalogService` to providers, add `TenantScopedCommandController` to controllers. | compiles; T13 |
| 11 | `services/tenancy/src/index.ts` **(edit)** | barrel-export the new public symbols, matching existing style. | build |
| 12 | **regenerate** `libs/contracts/src/generated/internal-command-catalog.ts` and `artifacts/architecture/latest/*` | `pnpm run contracts:catalog` && `pnpm run architecture:inventory`. **Never hand-edited.** Same commit as item 7 or `contracts:check` goes red. | `pnpm run contracts:guardrails` |

**Explicitly NOT edited:** `services/tenancy/src/testing/fake-mongo.ts` (the design was chosen so it needs nothing), `services/tenancy/src/tenancy-command.controller.ts` (no `catalog.get` handler — §2), and every path outside `services/tenancy/src/**`.

### The vocabulary being added

```ts
// TENANCY_DETAIL_CODES
catalogPublishedUnobserved:      'catalog_published_unobserved',
catalogPublishedObserved:        'catalog_published_observed',
catalogAcksIncomplete:           'catalog_acks_incomplete',
catalogComponentReportedFailure: 'catalog_component_reported_failure',
catalogProjectionIncoherent:     'catalog_projection_incoherent',
catalogPublisherNotWired:        'catalog_publisher_not_wired',
catalogPublishContended:         'catalog_publish_contended',
// REMOVED: catalogProjectionNotImplemented — its only two references are the two lines this
// change deletes. Verified by grep: 4 hits in this file, 0 elsewhere in services/ or tools/.

// TENANCY_OPERATION_ERROR_CODES
catalogPublisherUnavailable: 'tenancy_catalog_publisher_unavailable',  // terminal
catalogProjectionInvalid:    'tenancy_catalog_projection_invalid',     // terminal
catalogAcksIncomplete:       'tenancy_catalog_acks_incomplete',        // RETRYABLE
catalogComponentFailed:      'tenancy_catalog_component_failed',       // terminal
catalogPublishContended:     'tenancy_catalog_publish_contended',      // RETRYABLE
```

**The evidence-grammar trap that would otherwise ship silently.** `TENANCY_EVIDENCE_REF_PATTERN` (`:208-217`) admits only `slug:`, `realm:`, `role:`, `client:`. `safeEvidenceRefs:254-262` is **all-or-nothing** — one unrecognised ref replaces the entire array with `evidence_withheld_unsafe`. So `catalog:revision-7` would erase the step's only proof of what it did. One new alternative:

```
|catalog:[a-z0-9][a-z0-9._-]{0,96}
```

Note the blast radius, because it is shared: `iam-identity-provisioner.ts:190-192` imports this same constant to filter IAM's replies, so widening the grammar also widens what IAM may return. `catalog:` is a prefix IAM never emits, and the header's own rule ("THE ONE PLACE THIS GRAMMAR IS WRITTEN") means the alternative must go here rather than in a local copy. Recorded, not hidden.

---

## 5. Tests, each with the mutation proof that shows it can fail

Jest, under `services/tenancy/src/**/*.spec.ts`, driven through `fake-mongo`. **A test with no mutation proof is not on this list.** The mutation is: break X, run the named test, watch it go red, restore, watch it go green — and the result is recorded in the commit message.

New files: `catalog/tenant-catalog.projection.spec.ts`, `catalog/tenant-catalog.service.spec.ts`, `tenant-scoped-command.controller.spec.ts`. Edits: `tenant-operation.engine.spec.ts`, `tenancy-boot-index.spec.ts`.

| # | assertion | mutation that must redden it |
|---|---|---|
| **T1** | A single `PROVISIONING` tenant projects `emails: []`, `emailDomains: []`, `siteName === displayName`, `reportCatalog[realm] === {}`, `operationsLedgerConfig[realm].enabled === false` | flip the ops-ledger default to `true` → red. **This is the fail-open guard.** |
| **T2** | A `PROVISIONING` tenant appears in `discovery` and `lifecycle` and is **absent** from `keycloakAllowedTenants`; an `ACTIVE` sibling is present in it | include non-ACTIVE tenants in the allowlist → red. A mid-provision tenant must not be sign-in eligible. |
| **T3** | A tenant whose `slug` is not a legal realm key, or a discovery entry with a blank displayName, returns `{ok:false}` with the `superRefine` issue named | make the `safeParse` result non-fatal → red; the producer returns a projection over an incoherent catalog. |
| **T4** | `canonicalJson` returns identical strings for two objects with the same content and different key insertion order, and different strings when one value differs | replace it with plain `JSON.stringify` → red on the key-order case, which is the case §3.3 actually depends on. |
| **T5** | Two successive `publish()` calls with an unchanged tenant set return **the same revision** and perform **no second write** (`tenant_catalog_state.documents.length === 1`, `generatedAt` unchanged) | delete the content comparison at step 3 → the revision bumps on republish → red. **This is the flaw the judge found in two of three designs; this is the test that catches it.** |
| **T6** | Adding a tenant between two publishes bumps the revision by exactly 1 | make step 5 write `revision: existing.revision` → red. |
| **T7** | Two `publish()` calls racing over **different** content yield two distinct revisions and neither loses its content | replace the CAS filter `{ key:'catalog', revision: existing.revision }` with `{ key:'catalog' }` → both write revision N+1, one content is lost → red. |
| **T8** | `recordComponentStatus` never lowers a stored `observedRevision`: report 5, then report 3, then read → 5 | drop the never-decrease guard → red. A replayed message rewinds convergence. |
| **T9** | **Behaviour flip.** Service constructed with `required: ['reports']`: with no ack the step throws retryable `catalog_acks_incomplete`; store an `APPLIED` ack at ≥ N and the same step returns `catalog_published_observed` and advances `observedConfigurationRevision` | delete the ack read and always return `unobserved` → red. **This is the anti-class-4 proof: the required list is not a knob that changes nothing.** |
| **T10** | The handler refuses each of four ways, with a distinguishable message: unknown `component`; `observedRevision` above the published revision; unknown tenant; `state` outside `{APPLIED, FAILED}` | make any one of them accept-and-ignore → red. (Four sub-assertions; the `observedRevision` ceiling is the one that matters most — without it a caller fast-forwards the saga.) |
| **T11** | `TenantScopedCommandGuard` refuses a missing/wrong internal token; refuses `tenantId === PLATFORM_TENANT_ID`; **accepts** a customer `tenantId` that `PlatformCommandGuard` refuses | remove `refusePlatformScope` → the `__platform__` case is accepted → red. Also: apply `PlatformCommandGuard` to this controller and *every* ack is refused → red. |
| **T12** | `detail` on the wire payload is accepted and **not** present on the stored row | persist it → red. |
| **T13** | Boot fails closed when `tenant_component_status` carries no unique `{tenantId, component}` index (extends `tenancy-boot-index.spec.ts`) | empty the new half of `onModuleInit` → a collection with no unique index boots without complaint → red. Template already in that file at `:35-38`. |
| **T14** | End-to-end through the engine: a tenant reaching `project-catalog` with the default (empty) required set records step `project-catalog` **SUCCEEDED**, `detailSafe: catalog_published_unobserved`, and evidence containing `catalog:revision-1` | return `catalog_published_observed` instead → red. Two success codes are two facts. |
| **T15** | `catalog:revision-7` survives `safeEvidenceRefs` and reaches the persisted step result | revert the `TENANCY_EVIDENCE_REF_PATTERN` alternative → the whole array becomes `['evidence_withheld_unsafe']` → red. |
| **T16** | The engine's `desiredConfigurationRevision` stamp lands on **this** tenant and a sibling tenant's stamp is unchanged | stamp with `updateMany({})` → the sibling assertion reddens. |
| **T17** | An unwired catalog service (`catalog` absent from the step context) fails the step **terminally** with `catalog_publisher_not_wired`, and the tenant lands `PROVISIONING_FAILED` — never a pass | make it retryable → red; make it return `{}` → red. |
| **T18** | With `required: ['reports']` and no ack, eight consecutive drives end `FAILED` with `failureCode: tenancy_attempts_exhausted` and `failureDetailSafe: catalog_acks_incomplete` | make `catalog_acks_incomplete` non-retryable → fails on attempt 1, the wait is lost → red. |

**Harness discipline, from this repository's own round-2 finding on `mtp/l1-placement`:** any second-writer or stale-snapshot test must **replace** the stored object in `fake-mongo`, never mutate the live object the first writer still holds — otherwise the stale reader sees the successor's new value and the CAS matches for the wrong reason. `tenant-operation.engine.spec.ts:1803` is the pattern that does it correctly. T7 and T8 are the tests here that must follow it.

---

## 6. Changes that MUST move in the same commit as the code

1. **`pnpm run contracts:catalog`** — `tenancy.component-status.report` becomes a served command. Not regenerating it turns `contracts:check` red. Never hand-edited.
2. **`pnpm run architecture:inventory`** — same reason. Expect a `generatedAt` churn; that file is a known hard serialisation point against other lanes, so regenerate at merge rather than hand-resolving.
3. **The `TENANCY_DETAIL_CODES` deletion and the step-body replacement.** `catalogProjectionNotImplemented` and its only consumer are removed together. Leaving the constant behind is a code with no emitter.
4. **`tenancy-boot-index.spec.ts`** grows T13 in the same commit as the `onModuleInit` change (item 9). A boot check whose failure mode is untested is a gate that fails open.

**Explicitly NOT coupled, verified in §1:** `tools/security/check-tenant-isolation-source.mjs:1324-1345` (reports is untouched); `tools/contracts/tenancy-contract-set.test.mjs:265-284` (the fourteen command *names* do not change) and `:435-584` (the projection module is untouched); `tools/deploy/validate-helm-runtime-chart.mjs:755-764` (it validates rendered chart output, not the RPC catalog); and no existing tenancy spec (§1, correction 2).

**One gate WILL go red if CR-3 does not land:** `tools/contracts/tenancy-contract-set.test.mjs:887-895` pins `ownsCollectionsOrTables` by sorted `deepEqual`. It stays green while the collections are undeclared — which is the honest problem, not the gate's fault. See CR-3.

---

## 7. Build order and three traps

- **`pnpm --filter @veyviz/shared build` before `pnpm --filter @veyviz/tenancy test`.** The projection schema resolves through `@veyviz/shared/dist/...`. A stale `dist` compiles the wrong schema and the tests pass against it. This repository has already lost a lane to exactly this with `libs/internal-rpc/dist`, which is gitignored and was stale in source-vs-artifact.
- **`@MessagePattern({ cmd: 'tenancy.component-status.report' })` must be a string literal.** `tools/architecture/generate-architecture-inventory.mjs` resolves a cmd only from a string literal or a dotted member of an exported `*_INTERNAL_COMMANDS` object in `libs/contracts/src/`. A bare imported constant silently drops the command from the governed catalog — measured on this repo at 293 → 292, and the reason `iam.demo-access.bootstrap` and two siblings are ungoverned today.
- **Pre-commit will fight you.** `logs/` is gitignored (`git add -f` for the plan file); commitlint's `type-enum` has no `merge` or `wip` and rejects an upper-case subject start; and `eslint --max-warnings=0` runs on staged TS.

Focused gates for this lane:

```bash
pnpm --filter @veyviz/shared build
pnpm --filter @veyviz/tenancy build
pnpm --filter @veyviz/tenancy test
pnpm run contracts:catalog && pnpm run architecture:inventory
pnpm run contracts:guardrails
pnpm run architecture:guardrails
pnpm run check:tenant-isolation
node tools/contracts/tenancy-contract-set.test.mjs
```

---

## 8. Contract requests — full text, ready to drop in

Files go in `docs/platform/multi-tenant-provisioning/delivery/contract-requests/`. Next free L1 number on the trunk is `l1-4`; `l1-5` is already claimed on `mtp/l0-tenancy-config`. **Take `l1-6` … `l1-11` and reconcile the numbering at merge.**

---

### `l1-6.md`

```markdown
# Contract request — the tenant create request carries no report identity, so every tenancy-minted tenant gets an empty report catalog entry

**From:** L1 (tenancy control plane), the `project-catalog` lane
**To:** **L0** (`libs/contracts/src/tenancy-commands.ts`), then **L1-platform-routes** (gateway
field) and **L3** (operator console field). All three or none — see "class 4" below.
**Status:** Non-blocking. `project-catalog` ships without it, degraded and honest.

## What L1 found

`tenantCatalogProjectionSchema` carries a `reportCatalog` surface with `siteName`,
`siteLocation`, `preparedFor` and `siteScope` (`libs/shared/src/domain/tenant-catalog-projection.ts:88-93`).
Those four fields are the header of a customer's scheduled PDF report.

None of the 17 persisted `TenantEntity` fields carries them, and neither does
`TenancyTenantCreateInput` (`libs/contracts/src/tenancy-commands.ts:202-212`). Today they come
from free-form Helm values (`_helpers.tpl:214-229`). The alternative source — the entitlement
snapshot — does not exist: `ENTITLEMENT_SNAPSHOT_READER` returns **zero matches** across
`services/` and `libs/` on `integration/mtp`.

So a tenant created by the saga projects `reportCatalog[realm] = {}` — an entry that is present
and carries nothing.

## The ask

Add an optional group to `TenancyTenantCreateInput`, and a matching optional group to
`TenancyTenantRecord`:

```ts
report?: {
  siteName?: string;
  siteLocation?: string;
  preparedFor?: string;
  siteScope?: string;
};
```

Length bound 160 to match `REPORT_IDENTITY_FIELD_MAX_LENGTH` in
`services/reports/src/services/reports.service.ts`, past which that service truncates.

## THE CLASS-4 WARNING, and it is why this is one request and not three

A `@Prop` with no writer is a required field that changes nothing. This contract change is only
worth making if the gateway create route and the operator console create form gain the field in
the same wave. **If either half slips, do not merge the contract change alone** — an optional
field nobody can populate is worse than the honest gap it replaces, because it reads as capability.

## What stays broken until it lands

Every tenancy-minted tenant projects an empty report entry. `reports.service.ts:283-292` falls
back per field — `siteName` -> `REPORT_SITE_NAME` -> derived from agents; `preparedFor` ->
`REPORT_PREPARED_FOR` -> `preparedForFallback` — so the report is **legible, not broken**. It just
does not carry the customer's own words. Recorded on the operation timeline as the evidence ref
`catalog:report-identity-absent`, so nobody has to guess why.
```

---

### `l1-7.md`

```markdown
# Contract request — serve `tenancy.catalog.get` in the PR that lands the WI-2 tenant import, not before

**From:** L1 (tenancy control plane), the `project-catalog` lane
**To:** **L1**, pack 01 WI-2 (tenant import). Same lane, different work item.
**Status:** Blocking nothing today. It is a REFUSAL to build something, recorded so the next
session does not read the gap as an oversight.

## What L1 found

`tenancy.catalog.get` is declared in `TENANCY_OWNER_COMMANDS`, its request type exists
(`TenancyCatalogGetRequest`, `libs/contracts/src/tenancy-commands.ts:271-274`), and the response
shape is fully written and gate-pinned. **It has no handler, and this lane deliberately did not
add one.**

The reason: the `tenants` collection is EMPTY. The four live tenants — `kgf-studio`, `sparemate`,
`bhive-workspace`, `pukalakkatt-builders` — exist only in
`deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml`. Nothing in
`services/tenancy/src` seeds or imports them.

A served `tenancy.catalog.get` would therefore answer *"here is the tenant catalog"* while holding
a fraction of the tenant list, and the projection's own `superRefine` cannot catch it: that rule
checks internal COHERENCE, not COMPLETENESS against reality. Switching any consumer onto such a
catalog deletes four live tenants from login discovery and from the reports scheduler's only
tenant source.

The projection schema has no field for "this is partial", and `libs/shared` is not this lane's
path. So the honest small answer was to not serve the read at all. A handler that does not exist
cannot return a wrong answer; a convention that says "nobody migrates yet" is not a mechanism.

## The ask

In the PR that lands the WI-2 import, add to `TenancyCommandController` (the existing
platform-scope class — `TenancyCatalogGetRequest.tenantId` is pinned to `PLATFORM_TENANT_ID`, so
`PlatformCommandGuard` already covers it):

```ts
@MessagePattern({ cmd: 'tenancy.catalog.get' })
async catalogGet() {
  return this.catalog.current();   // parse with tenantCatalogProjectionSchema before returning
}
```

Two lines plus a regeneration of the command catalog. `TenantCatalogService` already stores the
document and can serve it.

## The import-parity test, and the class-3 rule that governs it

The pack's acceptance criterion is that a projection built from the aggregate is field-for-field
identical to what the Helm helpers render. **That test must run a real `helm template` and diff
the rendered ConfigMap JSON against the projection.** A JavaScript re-implementation of
`_helpers.tpl` compared to `_helpers.tpl` is a twin, and a twin cannot disagree with the thing it
copies. This repository has already shipped that exact defect once (`l11-media-edge`'s
"byte-identical proof").

Two producer divergences to settle before writing it — both verified LATENT today, neither red:

1. `_helpers.tpl:222` copies EVERY string-valued key from `.report` onto the wire, while a Zod
   `z.object` silently STRIPS unknown keys. No committed values file carries a fifth key, so
   nothing diverges yet.
2. `_helpers.tpl:219` (`if and $realm $report`) emits NO report entry for a tenant with no
   `.report` block. No committed tenant lacks one. The runtime projection always emits an entry
   (`{}` when empty), which is a deliberate divergence in the SAFE direction: absence is what
   `superRefine` rule (a) rejects for an allowlisted realm.

## What stays broken until it lands

`project-catalog` publishes a document nobody can read. That is inert, not wrong. Blocker 3 is
closed by the PUBLISH half; this is the READ half and it is worthless until the catalog is true.
```

---

### `l1-8.md`

```markdown
# Contract request — tenancy owns two new collections and the data-authority declaration cannot say so

**From:** L1 (tenancy control plane), the `project-catalog` lane
**To:** **L0** (`libs/data-authority/src/**`) **AND** **L10** (`tools/contracts/**`) — one PR, both
files, or the gate goes red.
**Status:** Non-blocking for the code. Blocking for the declaration being true.

## The ask

`libs/data-authority/src/database-authority.ts:267-272` currently declares tenancy's collections
as:

```ts
ownsCollectionsOrTables: ['tenants', 'tenant_operations', 'tenant_create_requests', 'ai_integrations'],
```

Add two:

```ts
'tenant_catalog_state',       // the published runtime catalog document, one row, cross-tenant
'tenant_component_status',    // pack 02 WI-1, one row per (tenant, component), cross-tenant
```

**AND in the same PR**, `tools/contracts/tenancy-contract-set.test.mjs:887-895` pins that list by
sorted `assert.deepEqual`. Moving one without the other turns a green gate red. That pairing IS
this request — a gate rule must move in the same PR as the thing it gates.

Both are metadata, not tenant business payload: a revision counter and a per-component
acknowledgement. Neither carries a business field or a credential. The purge conversation
(`TENANT_PURGE_SURVIVORS` in the same file) should decide whether `tenant_component_status` rows
are removed on tenant delete; L1's reading is that they should be, since they are per-tenant and
carry no tombstone value, but that is a decision for whoever owns purge.

## What stays broken until it lands

The code works and the gate stays green — because the gate checks the declaration against itself,
not against reality. So this is a SOFT violation: two live collections nobody has argued about.
`docs/platform/multi-tenant-provisioning/delivery/contract-requests/README.md:47` already records
that nothing enforces this list against the tree, which is precisely why the declaration has to be
kept honest by hand.
```

---

### `l1-9.md`

```markdown
# Contract request — nothing can resolve an entitlement snapshot, so every new tenant's operations-ledger module ships OFF

**From:** L1 (tenancy control plane), the `project-catalog` lane
**To:** **L1 pack-13** (plan catalogue, WI-1/WI-2) and **L2** (the IAM side of the snapshot reader)
**Status:** Non-blocking. `project-catalog` ships fail-closed and says so on the record.

## The measurement, and a correction to two documents

`grep -rn "ENTITLEMENT_SNAPSHOT_READER" --include=*.ts services/ libs/` on `integration/mtp`
returns **ZERO matches**. `services/iam/src/iam.module.ts:60-71` is the providers array and ends
at `AuthorizationSnapshotSigner`.

**Both `context/CURRENT_TASK.md` and `logs/2026-08-11-p1-recon-five-unknowns.md` cite
`services/iam/src/iam.module.ts:70` for an unprovided `ENTITLEMENT_SNAPSHOT_READER`. That citation
describes the unmerged `mtp/l2-iam-bootstrap` lane, not the trunk.** The conclusion survives and is
stronger: the token does not merely lack a provider, it does not exist.

`resolveEntitlementSnapshot` lives in `libs/contracts/src/billing-entitlements.ts` and no
`services/**` file imports it. No plan catalogue data exists anywhere.

## What L1 did about it

`tenantOperationsLedgerConfigEntrySchema.enabled` is REQUIRED, and the schema module says why
(`libs/shared/src/domain/tenant-catalog-projection.ts:100-107`): *"an omitted `enabled` does not
mean unknown, it means the consumer falls back to the global default of `true`. Making it optional
would let a disabled tenant silently switch ON, which is fail-open on a feature gate."*

The Helm producer defaults it to `true` (`_helpers.tpl:240`). Copying that default for a tenant
whose entitlement cannot be read means **granting every new customer a product module because we
cannot check what they bought.** That is fail-open on a feature gate, arrived at by inheritance
rather than decision.

**L1 emits `enabled: false`, with `catalog:entitlements-unavailable` on the operation record.**
"We could not read your plan, so the module is off" is truthful and safe; the customer notices and
asks, and nobody is silently given something they did not buy.

## The ask

Provide tenancy with a readable entitlement snapshot for a tenant and a plan revision. When it
exists, the `false` default is replaced by the entitlement value and this divergence from the Helm
producer disappears — for imported Helm tenants the value comes from their imported config, so
import parity is untouched.

## What stays broken until it lands

Every tenancy-minted tenant has the operations-ledger module OFF. A customer who paid for it does
not get it until an operator turns it on by hand. The reason is on the operation timeline, not
buried in a log.
```

---

### `l1-10.md`

```markdown
# Contract request — L4's six `tenancy.ai-integration.*` commands now have a controller to live on

**From:** L1 (tenancy control plane), the `project-catalog` lane
**To:** **L4** (`services/tenancy/src/modules/ai-integration/**`)
**Status:** Informational. Nothing L1 built is blocked on it, and nothing changes for L4 until it acts.

## What changed

The six `tenancy.ai-integration.*` commands are declared in `TENANCY_OWNER_COMMANDS` and served by
nothing. The reason is structural, not neglect: their payload `tenantId` is a CUSTOMER tenant, and
`PlatformCommandGuard` applies `requirePlatformScope` at CLASS level on `TenancyCommandController`
— deliberately not a per-method opt-out (`services/tenancy/src/platform-command.guard.ts:31-41`).
Every one of those calls is refused before its handler runs.

`tenancy.component-status.report` has exactly the same problem, so this lane built the missing
class:

- `services/tenancy/src/tenant-scoped-command.controller.ts`
- `services/tenancy/src/tenant-scoped-command.guard.ts` — internal token, plus the INVERSE pin
  `refusePlatformScope` (a tenant-scoped command must NOT carry the platform literal, or a caller
  confusion lands a row against a tenant named `__platform__`).

It is named `TenantScopedCommandController` rather than `ComponentStatusController` **precisely so
L4 adds `@MessagePattern`s to it instead of creating a third class.** Its header names the six
commands and this request.

## Why L1 did not wire them

Six handlers over an L4 service L1 has never read, none of them on the tenant-create saga path,
roughly doubling the review surface of a lane whose job is one step — and a direct merge collision
with L4's own lane. The controller is the shared half; the handlers are L4's.

## The ask

Register the six handlers on that controller. Use STRING LITERALS in `@MessagePattern`, not
imported constants: `tools/architecture/generate-architecture-inventory.mjs` resolves a cmd only
from a string literal or a dotted member of an exported `*_INTERNAL_COMMANDS` const in
`libs/contracts/src/`, and a bare imported constant silently drops the command from the governed
catalog. That is why `iam.demo-access.bootstrap` and two siblings are ungoverned today.

Regenerate `pnpm run contracts:catalog` in the same commit.
```

---

### `l1-11.md`

```markdown
# Contract request — `TenantComponentStatus.tenantId` is the tenant REALM, not the aggregate UUID. Confirm or overrule.

**From:** L1 (tenancy control plane), the `project-catalog` lane
**To:** **pack 02 WI-1** owner (component-status ingestion into the tenancy read model)
**Status:** L1 has made a choice and implemented it. This is the choice being put on the record so
it is a decision rather than an accident. Overruling it is one resolver line.

## The ambiguity

`TenantComponentStatus.tenantId` (`libs/contracts/src/tenancy-commands.ts:299-308`) is documented
as "the CUSTOMER tenant being reported on". Inside `services/tenancy` the string `tenantId` already
has a different meaning: `TenantOperationEntity.tenantId` is the aggregate UUID, joined as
`this.tenantModel.findOne({ id: operation.tenantId })` (`tenant-operation.engine.ts:681-684`).
`TenancyTenantRecord` exposes both `id` (UUID) and `slug` (realm), so the operator console renders
both and neither reading is obviously wrong.

## L1's choice, and the reason

**`tenantId` on `tenancy.component-status.report` is the realm (the tenant's `slug`).**

A catalog consumer sees only the projection, and the projection is keyed by realm
(`tenantRealmSchema`, every surface). It has no way to learn an aggregate UUID. So the
acknowledgement must carry the realm, and tenancy resolves realm -> aggregate with one indexed
`findOne({ slug })`. This also matches the runtime tenant identifier everywhere else on this
platform — the `x-veyviz-tenant` header and the Keycloak realm are both the slug.

Two meanings of `tenantId` in one service is a trap, so it is written in the handler comment and
in this request rather than left to be discovered.

## The ask

Confirm, or overrule. If pack 02 wants the UUID, the change is: swap `findOne({ slug })` for
`findOne({ id })` in `TenantCatalogService.recordComponentStatus`, and change what the store's
`tenantId` column holds. One line plus a test fixture.
```

---

## 9. `notImplemented` — what this deliberately does not do, what it costs, who picks it up

| # | not done | what it costs a real customer | lane |
|---|---|---|---|
| 1 | **`tenancy.catalog.get` is not served.** | Nothing today — no service or app sends it. The catalog is published and unread. | L1, pack 01 WI-2's PR. **CR-2 (`l1-7`)** |
| 2 | **No consumer is switched off its env variable.** All six still read `process.env`: `reports.service.ts`, `api-gateway`'s `tenant-labels.ts`, `operational-telemetry.service.ts`, `operations-ledger-domain.service.ts`, `apps/web/app/api/auth/discovery/route.ts`, `apps/web/lib/auth/tenant.ts`. | Creating a tenant still does not make it visible to any product surface. **Creating a tenant does not yet replace a deploy.** That is the C1 split-brain the projection exists to kill, and it is not killed by publishing alone. | pack 02, after the import |
| 3 | **The catalog is not the runtime catalog.** It holds only saga-created tenants; the four live ones exist in Helm values. | If anything consumed it today, four live tenants would vanish from login discovery and from the reports scheduler. Which is exactly why (1) and (2) are refused. | L1 pack 01 WI-2 |
| 4 | **No import-parity test.** | The pack's own acceptance criterion for WI-2 is unmet. Cannot be written before there is something to import. | with the import. Rule in **CR-2** |
| 5 | **No aggregate field for report identity.** | Every new tenant's scheduled reports carry a derived site name and a fallback "prepared for", not the customer's own words. | **CR-1 (`l1-6`)**, three lanes |
| 6 | **Operations-ledger module OFF for every new tenant.** | A customer who paid for it does not get it until an operator switches it on. Recorded, not silent. | **CR-4 (`l1-9`)**, pack 13 |
| 7 | **Mobile allowlists stay empty for new tenants.** | A newly created tenant cannot use the mobile app until `.Values.mobileApi.*` names it — still a deploy. Not invented, because mobile access is an entitlement and the projection cannot read one. | pack 13 + deploy |
| 8 | **Zero components ever acknowledge.** `CATALOG_REQUIRED_COMPONENTS` is empty; that is measured, not aspirational. | Every tenancy-minted tenant renders as "configuration behind" on the operator console, forever. True, visible, self-clearing on the first migration. | pack 02 |
| 9 | **`detail` is accepted on the wire and not persisted.** | An operator loses per-component free-text diagnosis. Needs a closed vocabulary first — this collection has already stored `hunter2` through a filter that looked safe. | later work item |
| 10 | **The ack seam authenticates the mesh, not the service.** Any internal-token holder can report as any known component. | Bounded to zero today (the required set is empty, so no forged ack moves anything). Closing it needs per-service identity on the internal seam. | platform security |
| 11 | **The six `tenancy.ai-integration.*` commands stay unserved.** Unchanged from today, but they now have a named home and a working guard. | Unchanged. | **CR-5 (`l1-10`)**, L4 |
| 12 | **`activate` does not republish.** A freshly activated tenant's allowlist entry lands on the next publish, not its own. | Unobservable — nobody reads the catalog. `ponytail:` comment names the upgrade: publish on every lifecycle transition, in the PR that migrates the first consumer. | pack 02 |
| 13 | **The saga still dies at `verify` (`tenant-operation.engine.ts:456-460`).** | **A tenant still cannot be created end to end.** This closes blocker 3 and nothing else. | P1 blocker 4 |
| 14 | **No live proof of any of it.** Every claim here is jest-level. No pod, no real Nest TCP socket, no consumer, nothing applied to a cluster. | Nothing is proven against a running system. | staging, when there is something to prove |