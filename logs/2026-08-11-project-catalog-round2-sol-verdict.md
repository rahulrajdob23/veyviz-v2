al mismatch: first failure message contains `["reportCatalog"]`, not the recorded Zod prose |
| Bare throw on first-catalog E11000 | Yes | Matches: rejection is `E11000 duplicate key on key` |
| Bare throw on status E11000 | Yes | Matches: rejection names `tenantId+component` |
| Remove tenant `id` from stamp filter | Yes | Mismatch: the earlier sibling assertion fails first, expected `0`, received `1` |
| Remove `$lt` from stamp filter | Yes | Matches: expected `2`, received `1` |
| Change `Math.min` to `Math.max` | Yes | Matches: expected `1`, received `2` |
| Remove `maxlength: 200` | Yes | Matches the custom assertion |
| Accept any `@UseGuards` | Yes | Matches: `NotAGuard` produces no problem |
| Add third spec guard name | Yes | Matches the literal-pair `deepEqual` |
| Remove tenant-scoped spec guard name | Yes | Matches; both equality and whole-source scan fail |
| Remove `reportedAt` guard | Yes | Red is real, but output is “Missing expected rejection,” not an ISO-specific refusal |

### F — scope and generated files

Scope is otherwise clean: 30 changed files, confined to `services/tenancy/**`, the authorized security gate, L1 contract requests, and the three generated outputs.

The generated diffs are mechanically consistent:

- one new command in the sorted catalog;
- one matching handler-source record;
- architecture count 295 → 296;
- one matching JSON/Markdown inventory entry;
- regenerated timestamp only.

No hand-edit evidence appears statically. I could not regenerate them because generation writes files. The repository has no `trunk` ref; using current `integration/mtp`, whose merge base with the lane is exactly `ab81a9f7`, the read-only three-tree merge showed no conflicts.

## Verification limitations

I did not run Jest. I also did not run tenancy’s `node:test` runner because it deletes and creates `.tmp/test-dist` and builds outputs, violating the read-only instruction. Therefore I cannot independently confirm `296/296` or the complete six-gate claim.

Observed directly:

- worktree remained clean;
- tenant-isolation source gate: pass;
- i18n and internal-catalog checks could not launch in this detached worktree because `typescript` and `prettier` dependencies are absent;
- no live or MongoDB round-trip proof was performed.
tokens used
579,632
Verdict: `changes-required`

F1 and F2 are closed statically. C’s monotonic fence is sound for the current numeric writes. D is not clean, and declared ceiling 5 understates a durable failure.

## Findings

1. **MEDIUM — overlong display names consume the idempotency key before failing.**  
   [tenancy.service.ts:264](/E:/vw/review-catalog2/services/tenancy/src/tenancy.service.ts:264), [tenant.model.ts:70](/E:/vw/review-catalog2/services/tenancy/src/models/tenant.model.ts:70)

   `normalizeCreateInput` checks only nonblank at line 534. `createTenant` then claims the globally unique key at line 271 before `tenantModel.create` applies `maxlength: 200`. Counterexample:

   1. Caller sends 201 characters with key K.
   2. The request fingerprint and K are persisted.
   3. Mongoose rejects the tenant; no tenant or operation exists.
   4. Caller corrects the name and retries K.
   5. The corrected fingerprint differs, so `claimIdempotencyKey` returns a 409.

   There is no cleanup writer for the orphan claim. The consequence is not merely “Mongoose error instead of 400”; the key is durably poisoned and the caller must invent a new one.

2. **MEDIUM — the tenant-scoped guard authenticates the mesh, but does not authorize tenant or component.**  
   [tenant-scoped-command.guard.ts:30](/E:/vw/review-catalog2/services/tenancy/src/tenant-scoped-command.guard.ts:30), [internal-auth.ts:9](/E:/vw/review-catalog2/services/tenancy/src/internal-auth.ts:9), [tenant-scoped-command.controller.ts:99](/E:/vw/review-catalog2/services/tenancy/src/tenant-scoped-command.controller.ts:99)

   It checks exactly:

   - possession of the one shared internal token;
   - raw `tenantId !== 'platform'`.

   It does not identify the calling service, bind `component` to that identity, or authorize the caller for the target tenant. Any token holder can store `APPLIED` or `FAILED` as any known component for any existing customer tenant.

   Today `CATALOG_REQUIRED_COMPONENTS` is empty, so this cannot advance or block the saga. The unauthorized status-row write is real now; the convergence impact activates immediately when a component becomes required. This is weaker than the platform guard’s single exact scope and is not a closed tenant-authorization boundary.

3. **MEDIUM — the create path accepts the reserved `platform` customer slug.**  
   [tenancy.service.ts:517](/E:/vw/review-catalog2/services/tenancy/src/tenancy.service.ts:517), [tenant.model.ts:42](/E:/vw/review-catalog2/services/tenancy/src/models/tenant.model.ts:42), [platform-command.guard.ts:41](/E:/vw/review-catalog2/services/tenancy/src/platform-command.guard.ts:41)

   `platform` satisfies the tenant slug regex and normalization. But the shared contract reserves it, the new tenant-scoped guard refuses it, AI integration refuses it, and IAM’s realm provisioner refuses it before writing.

   An operator can therefore receive an accepted create, persist a DRAFT tenant and operation, then hit an unrecoverable reserved-realm failure later. The slug remains occupied. Additionally, the guard checks before normalization: `" platform "` passes the guard and is then trimmed to `platform` by the handler.

4. **LOW — the claimed ISO 8601 validation accepts non-ISO dates.**  
   [tenant-scoped-command.controller.ts:83](/E:/vw/review-catalog2/services/tenancy/src/tenant-scoped-command.controller.ts:83), [tenancy-commands.ts:307](/E:/vw/review-catalog2/libs/contracts/src/tenancy-commands.ts:307)

   `new Date(value)` plus `isNaN` proves parseability, not ISO 8601. Values such as `"1"` and `"08/11/2026"` are accepted and normalized according to JavaScript parsing. That breaks the wire contract and can produce misleading operator timestamps.

5. **LOW — the L10 gate is closed over spellings, not guard semantics or provenance.**  
   [check-tenant-isolation-source.mjs:1991](/E:/vw/review-catalog2/tools/security/check-tenant-isolation-source.mjs:1991)

   A new controller can alias or locally define a no-op class as `TenantScopedCommandGuard`, use `@UseGuards(TenantScopedCommandGuard)`, and satisfy both source readers. Neither resolves the import nor inspects that guard’s body. The present controller imports the genuine guard, but the answer to the harder gate question is **yes: a new controller can carry a guard that verifies nothing and still pass**.

## Declared ceilings

1. **Acceptable today, wording understated.** Current repository production insertion uses `tenantModel.create`, and both revision fields were already required/defaulted at the base. No bulk/import/raw writer exists.  
   Corrected sentence: “Because `$lt` is type-bracketed, a missing, null, or wrong-BSON-type revision field does not match; because `matchedCount` is ignored, stamping silently no-ops and step 6 still reports success.” A future raw/bulk/import writer requires validation or migration.

2. **Acceptable for these two numeric fields.** `$lt` implements an order-independent maximum. I found no current writer-identity counterexample.  
   Concrete future counterexample: W0 loses its lease, W1 rotates a credential or sends an invitation, then W0 resumes and repeats or reverses that side effect. A later numeric stamp cannot fence the already-issued action. Such a future write needs ownership re-proof, not `$lt`.

3. **Acceptable documented LOW ceiling.** Removing the projection-error log leaves only a generic persisted code; operators lose the offending field and tenant. No test pins the log.

4. **Acceptable documented design ceiling.** The comment is accurate: activation itself does not republish, so the catalog remains `PROVISIONING` and excludes the tenant from the Keycloak allowlist. Nuance: a later unrelated catalog publish can repair it; “never” means “not as part of activation.”

5. **Blocking.** The ceiling omits the durable idempotency-key claim described in finding 1.

6. **Acceptable only as code-level proof.** The real-schema test proves Mongoose serialization behavior, not a MongoDB round trip, server indexes, race behavior, or deployment behavior.

## A–F

### A — F1

Closed.

- `SteppedEngine.build` takes the catalog as parameter seven and passes it as constructor argument four.
- The test reaches the real `verify` stub and asserts `verificationCanaryNotImplemented`.
- Six steps, including `project-catalog`, must be `SUCCEEDED`.
- A catalog failure produces an immediate, clear failure at the expected-step assertion: expected `verify`, received `project-catalog`.
- Separate unwired coverage exists at [tenant-catalog.step.spec.ts:248](/E:/vw/review-catalog2/services/tenancy/src/catalog/tenant-catalog.step.spec.ts:248).

The implementer’s `:207` citation is stale; line 207 is now commentary. I could not execute the test read-only.

### B — F2

Closed.

Mongoose 8.19.1’s save options do not set `minimize`; new-document save calls `toObject(saveToObjectOptions)`, and `toObject` falls through to `schema.options.minimize`. The no-argument test therefore observes the same schema setting as production insert.

Four required empty maps disappear for an empty tenant set without the fix:

- `workspaceCatalog`
- `reportCatalog`
- `operationsLedgerConfig`
- `lifecycle`

`tenant-component-status.model.ts` has no object-valued property and has no equivalent exposure.

The fake asymmetry is real: removing `minimize: false` reddens the real-schema guard, while both fake-backed idempotency tests remain green. I could not prove an actual MongoDB round trip.

### C — F3

Closed for current writers.

`{id, [field]: {$lt: revision}}` makes both revision writes monotonic and tenant-scoped. Current production creation uses `tenantModel.create`; no insertMany, bulkWrite, raw collection insert, or import writer exists in `services/tenancy`.

I could not determine whether a live database contains manually written or legacy malformed documents. Static source proves only current repository writers.

### D — gate and guard

Not closed semantically.

The round-2 list mechanics are fixed:

- exact two-name `deepEqual`;
- hardcoded two-name probes;
- corrected `.mjs` explanation;
- unknown names remain rejected.

The direct tenant-isolation source gate passed in this review.

But the gate accepts names without provenance, and the accepted tenant guard has no target authorization. A shared-token caller can name a tenant it has no service-level right to and forge the component identity. I could not determine runtime token distribution or network-policy containment read-only.

### E — eleven mutation proofs

Source verdict only; mutations were not executed.

| Mutation | Would red? | Recorded failure accuracy |
|---|---:|---|
| Remove `minimize: false` | Yes | Partial mismatch: first failure message contains `["reportCatalog"]`, not the recorded Zod prose |
| Bare throw on first-catalog E11000 | Yes | Matches: rejection is `E11000 duplicate key on key` |
| Bare throw on status E11000 | Yes | Matches: rejection names `tenantId+component` |
| Remove tenant `id` from stamp filter | Yes | Mismatch: the earlier sibling assertion fails first, expected `0`, received `1` |
| Remove `$lt` from stamp filter | Yes | Matches: expected `2`, received `1` |
| Change `Math.min` to `Math.max` | Yes | Matches: expected `1`, received `2` |
| Remove `maxlength: 200` | Yes | Matches the custom assertion |
| Accept any `@UseGuards` | Yes | Matches: `NotAGuard` produces no problem |
| Add third spec guard name | Yes | Matches the literal-pair `deepEqual` |
| Remove tenant-scoped spec guard name | Yes | Matches; both equality and whole-source scan fail |
| Remove `reportedAt` guard | Yes | Red is real, but output is “Missing expected rejection,” not an ISO-specific refusal |

### F — scope and generated files

Scope is otherwise clean: 30 changed files, confined to `services/tenancy/**`, the authorized security gate, L1 contract requests, and the three generated outputs.

The generated diffs are mechanically consistent:

- one new command in the sorted catalog;
- one matching handler-source record;
- architecture count 295 → 296;
- one matching JSON/Markdown inventory entry;
- regenerated timestamp only.

No hand-edit evidence appears statically. I could not regenerate them because generation writes files. The repository has no `trunk` ref; using current `integration/mtp`, whose merge base with the lane is exactly `ab81a9f7`, the read-only three-tree merge showed no conflicts.

## Verification limitations

I did not run Jest. I also did not run tenancy’s `node:test` runner because it deletes and creates `.tmp/test-dist` and builds outputs, violating the read-only instruction. Therefore I cannot independently confirm `296/296` or the complete six-gate claim.

Observed directly:

- worktree remained clean;
- tenant-isolation source gate: pass;
- i18n and internal-catalog checks could not launch in this detached worktree because `typescript` and `prettier` dependencies are absent;
- no live or MongoDB round-trip proof was performed.
