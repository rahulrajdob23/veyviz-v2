# `codex gpt-5.6-sol` verdict - `mtp/l1-project-catalog` round 3 (`57db7118`)

Read-only, xhigh, from `E:/vw/review-catalog2` detached and pinned at `57db7118`.
Prompt: `E:/vw/.review-scratch/rereview-l1-project-catalog-round3.md` (7,606 chars).
Full run log: `E:/vw/.review-scratch/l1-catalog-round3-verdict.txt` (1,315,551 bytes).

**Note on the counts:** sol could not run the suites - a detached worktree has no
`node_modules`, so `tsc` and `jest` were absent. It confirmed the claimed 296 -> 301 delta by
static accounting of test call sites instead, and said so rather than reporting a green it
had not seen. Treat the counts as Claude-measured.

## Verdict

changes-required

No HIGH findings.

### Findings

- MEDIUM — The startup interlock does not fully contain forged acknowledgements. Any mesh-token holder can persist an untrusted status row today; the row has no caller identity or trust marker ([tenant-scoped-command.guard.ts:43](/E:/vw/review-catalog2/services/tenancy/src/tenant-scoped-command.guard.ts:43), [tenant-catalog.service.ts:331](/E:/vw/review-catalog2/services/tenancy/src/catalog/tenant-catalog.service.ts:331)). When identity is later added and the interlock removed, unchanged catalog content retains its revision ([tenant-catalog.service.ts:246](/E:/vw/review-catalog2/services/tenancy/src/catalog/tenant-catalog.service.ts:246)), and `acksFor` will trust any matching pre-existing row ([tenant-catalog.service.ts:298](/E:/vw/review-catalog2/services/tenancy/src/catalog/tenant-catalog.service.ts:298)). Thus previously forged rows can become convergence evidence. Reject reports until identity exists, or require an explicit invalidation/revision bump and migration before enabling required components.

- MEDIUM — The interlock leaves every created tenant in a permanent, non-actionable “configuration behind” state. Step 6 stamps `desiredConfigurationRevision` ([tenant-operation.engine.ts:811](/E:/vw/review-catalog2/services/tenancy/src/tenant-operation.engine.ts:811)), deliberately skips the only observed-revision writer when no components are required ([tenant-operation.engine.ts:839](/E:/vw/review-catalog2/services/tenancy/src/tenant-operation.engine.ts:839), [tenant-operation.engine.ts:884](/E:/vw/review-catalog2/services/tenancy/src/tenant-operation.engine.ts:884)), and the console directly renders `observed < desired` as behind ([operator-portal.ts:197](/E:/vw/review-catalog2/apps/web/lib/platform/operator-portal.ts:197)). The saga reports step success while operators see an indistinguishable, permanently uncleared lag. This needs an explicit “not monitored/unobserved” state or equivalent semantics.

- LOW — ISO validation still accepts nonexistent calendar dates. The regex accepts `2026-02-30T12:00:00Z`, and JavaScript normalizes it to `2026-03-02T12:00:00.000Z`; therefore the `Date` validity check does not prove that the supplied calendar components existed ([tenant-scoped-command.controller.ts:27](/E:/vw/review-catalog2/services/tenancy/src/tenant-scoped-command.controller.ts:27), [tenant-scoped-command.controller.ts:100](/E:/vw/review-catalog2/services/tenancy/src/tenant-scoped-command.controller.ts:100)). `+05:30` remains accepted as claimed, but strict component validation is still missing.

- LOW — Import provenance is still basename-based, not module-identity-based. A controller can import a no-op `TenantScopedCommandGuard` from `./fake/tenant-scoped-command.guard`, and the regex accepts it because any path ending in that basename matches; a nested file with the same basename is also treated as the defining module ([check-tenant-isolation-source.mjs:1983](/E:/vw/review-catalog2/tools/security/check-tenant-isolation-source.mjs:1983), [check-tenant-isolation-source.mjs:1985](/E:/vw/review-catalog2/tools/security/check-tenant-isolation-source.mjs:1985)). I reproduced that match. Resolve the import and compare its exact canonical path. The same-commit ownership rule was followed, but the resulting two-name CLOSED list is not fail-closed.

### Declared ceilings

1. ACCEPTABLE — The door test proves refusal before the idempotency claim, while the compiled Mongoose schema separately proves the 200-character boundary ([tenant.model.spec.ts:151](/E:/vw/review-catalog2/services/tenancy/src/models/tenant.model.spec.ts:151)). This is sufficient despite fake-mongo omitting `maxlength`.

2. BLOCKING — Permanent, indistinguishable console lag is the second MEDIUM finding.

3. BLOCKING — The write remains unauthorized and creates durable, potentially future-trusted state; the boot interlock alone is insufficient.

4. ACCEPTABLE — Re-exports produce a false rejection, not a false acceptance, so this limitation remains fail-closed.

### Other verification

- Display-name and reserved-`platform` fixes are closed. Normalization and refusal occur before claiming the idempotency key ([tenancy.service.ts:522](/E:/vw/review-catalog2/services/tenancy/src/tenancy.service.ts:522)); platform acceptance remains exact while refusal normalizes.
- Both round-2 HIGHs stayed closed: `minimize: false` remains set ([tenant-catalog-state.model.ts:30](/E:/vw/review-catalog2/services/tenancy/src/models/tenant-catalog-state.model.ts:30)), its test uses a real Mongoose document through `toObject()` ([tenant-catalog.service.spec.ts:161](/E:/vw/review-catalog2/services/tenancy/src/catalog/tenant-catalog.service.spec.ts:161)), and the stub-step assertion now targets `verify` ([tenant-operation.engine.spec.ts:612](/E:/vw/review-catalog2/services/tenancy/src/tenant-operation.engine.spec.ts:612)).
- `$lt` type-bracketing premise holds: both fields remain required numeric defaults, and `tenantModel.create` is the only runtime insert. No conflicting writer was found.
- No Helm value, rendered bundle, base ConfigMap, or module provider sets a non-empty required-component list today; the current deployment therefore does not hit the startup refusal.
- Platform literals cannot drive the tenant-scoped controller. Tenant queries and acknowledgement reads remain realm-scoped. The mesh-token cross-tenant status write is the remaining boundary exception identified above.
- Catalog source/artifacts contain 296 commands.

Requested test rerun was limited by the dependency-free, read-only checkout:

```text
Test Suites: not emitted
Tests: not emitted
```

The tenancy command stopped before Node’s test runner because `tsc` was unavailable. Static accounting confirms the claimed 296→301 delta: 293→298 test call sites, with loop expansion adding three in each revision.

- `check:tenant-isolation`: passed, despite the demonstrated provenance bypass.
- Architecture subsets: 21/22, 9/9, and 5/7; failures were sandbox `spawn EPERM`/temporary-directory failures.
- Direct contract run: 20/27; seven failed from missing compiled contracts, TypeScript, or Prettier.
- `check:i18n`: could not complete because `typescript` is absent.

The checkout remains clean and detached at `57db7118`.
