# `codex gpt-5.6-sol` verdict - `mtp/l1-project-catalog` round 4 (`27483f4a`)

Read-only, xhigh, from `E:/vw/review-catalog2` detached and pinned at `27483f4a`.
Prompt: `E:/vw/.review-scratch/rereview-l1-project-catalog-round4.md` (7,821 chars).
Full run log: `E:/vw/.review-scratch/l1-catalog-round4-verdict.txt` (1,022,572 bytes).

**It could run nothing.** No `node_modules` in a detached worktree, so tenancy tests, `tsc`,
`contracts:*`, i18n, eslint and prettier were all unrunnable. It verified the tip, the
tenant-isolation source gate, the 296-entry committed catalog and the existence of mutation
assertions A-F statically, and states plainly that `304/304`, `91/91`, the mutation
executions and the pristine `301` baseline **remain unverified runtime claims.**

## Verdict

changes-required

No HIGH findings.

### MEDIUM

1. `observedConfigurationRevision === 0` is not a sound “never acknowledged” discriminator.

A required component can store `APPLIED` through `recordComponentStatus`, while the tenant aggregate remains at its default zero until a later `project-catalog` execution reads acknowledgements and stamps the aggregate. If the report arrives after retry exhaustion, zero can remain indefinitely despite a stored acknowledgement. The four cited guarantees prove only that a stamp is positive—not that every acknowledgement causes a stamp. [tenant-catalog.service.ts:360](</E:/vw/review-catalog2/services/tenancy/src/catalog/tenant-catalog.service.ts:360>), [tenant-catalog.service.ts:370](</E:/vw/review-catalog2/services/tenancy/src/catalog/tenant-catalog.service.ts:370>), [tenant-operation.engine.ts:908](</E:/vw/review-catalog2/services/tenancy/src/tenant-operation.engine.ts:908>), [tenant.model.ts:143](</E:/vw/review-catalog2/services/tenancy/src/models/tenant.model.ts:143>)

`l1-14` therefore proposes a false biconditional and can mislabel an acknowledged tenant “not monitored.” [l1-14.md:44](</E:/vw/review-catalog2/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-14.md:44>), [l1-14.md:74](</E:/vw/review-catalog2/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-14.md:74>)

2. Round-3 visible defect remains implemented.

Step 6 stamps desired revision and deliberately leaves observed at zero. Web still compares `observed < desired` and renders `configurationBehind`. `apps/web` is untouched. Filing `l1-14` records the defect; it does not close it. Coordinate the L3 change before this lane’s result ships. [tenant-operation.engine.ts:811](</E:/vw/review-catalog2/services/tenancy/src/tenant-operation.engine.ts:811>), [tenant-operation.engine.ts:839](</E:/vw/review-catalog2/services/tenancy/src/tenant-operation.engine.ts:839>), [operator-portal.ts:197](</E:/vw/review-catalog2/apps/web/lib/platform/operator-portal.ts:197>), [tenant-inventory-workspace.tsx:160](</E:/vw/review-catalog2/apps/web/components/platform/tenant-inventory-workspace.tsx:160>)

### LOW

1. Guard provenance still permits a local no-op through an aliased canonical import.

This compiles and satisfies both regexes:

```ts
import { TenantScopedCommandGuard as RealGuard } from './tenant-scoped-command.guard';
class TenantScopedCommandGuard { canActivate() { return true; } }
@UseGuards(TenantScopedCommandGuard)
class EvilController { /* message handler */ }
```

The regex sees the exported name plus canonical path but never proves that the decorator’s local binding is the imported binding. Existing probes test alternate paths, not import aliases. [check-tenant-isolation-source.mjs:1994](</E:/vw/review-catalog2/tools/security/check-tenant-isolation-source.mjs:1994>), [check-tenant-isolation-source.mjs:2000](</E:/vw/review-catalog2/tools/security/check-tenant-isolation-source.mjs:2000>), [tenancy-command.controller.spec.ts:1755](</E:/vw/review-catalog2/services/tenancy/src/tenancy-command.controller.spec.ts:1755>)

2. “15 compiled spec files executed” is incorrect for this commit.

`tsconfig.json` includes all `src/**/*`; the runner recursively finds every compiled `.spec.js`. The tree contains 18 tracked `.spec.ts` files, including three under `modules/ai-integration`. No runner exclusion removes them. [tsconfig.json:14](</E:/vw/review-catalog2/services/tenancy/tsconfig.json:14>), [run-tests.mjs:17](</E:/vw/review-catalog2/services/tenancy/scripts/run-tests.mjs:17>), [ai-integration.service.spec.ts:71](</E:/vw/review-catalog2/services/tenancy/src/modules/ai-integration/ai-integration.service.spec.ts:71>)

### Round-4 rulings

- Guard impostor path and nested-basename shapes: closed.
- Resolver `..`: normalized; acceptable when it resolves to the actual canonical file.
- Case differences, symlink aliases, index modules, package exports, TypeScript path aliases, bare imports, extensioned imports: false-rejected. Fail-closed.
- Symlink replacing the canonical file itself: same determined-committer ceiling as canonical re-export.
- Canonical re-export ceiling: ACCEPTABLE; resolver did not widen it.
- Bare/extensioned refusal: ACCEPTABLE. Misleading error, safe direction.
- Pack-02 reporting blocked until `l1-13`: ACCEPTABLE. Explicit 400 beats stored forged evidence.
- Two-digit-valued ISO years such as `0050`: ACCEPTABLE refusal.
- Operator false lag: BLOCKING.
- Date fix: sound. Invalid calendar days refused; real leap day and `+05:30` retained.
- MEDIUM 1 write refusal: sound and safer than migration. Writer and reader use the same `requiredComponents`; production registers no override; boot rejects a non-empty list. Direct-construction bypass exists only in specs. Given supplied fact that this lane was never deployed, no earlier-revision residue exists. [tenant-catalog.service.ts:120](</E:/vw/review-catalog2/services/tenancy/src/catalog/tenant-catalog.service.ts:120>), [tenant-catalog.service.ts:162](</E:/vw/review-catalog2/services/tenancy/src/catalog/tenant-catalog.service.ts:162>), [tenancy.module.ts:55](</E:/vw/review-catalog2/services/tenancy/src/tenancy.module.ts:55>)

### Governed-generator weakness

MEDIUM, pre-existing, non-blocking for this lane. Generator scans raw text from every service `.ts` file without stripping comments or excluding specs. A comment can create a phantom handler and command; generated catalog trusts that inventory. [generate-architecture-inventory.mjs:298](</E:/vw/review-catalog2/tools/architecture/generate-architecture-inventory.mjs:298>), [generate-internal-command-catalog.mjs:62](</E:/vw/review-catalog2/tools/contracts/generate-internal-command-catalog.mjs:62>)

Owner: L0 owns routing/catalog integrity. Implementation owner remains formally unassigned because `tools/architecture/**` has no ownership-matrix entry; existing `l2-4` already asks L0 to assign it. [l2-4.md:69](</E:/vw/review-catalog2/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-4.md:69>), [l2-4.md:96](</E:/vw/review-catalog2/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-4.md:96>)

### Verification limits

Verified: exact detached clean `27483f4a`; `git diff --check`; tenant-isolation source gate; committed catalog contains 296 entries; mutation assertions A–F exist and match the described failure branches statically.

Not run: tenancy tests, `tsc`, contracts guardrails/check, i18n, ESLint, Prettier. No `node_modules`; no install attempted. Therefore `304/304`, `91/91`, mutation executions, and pristine `301` baseline remain unverified runtime claims.
