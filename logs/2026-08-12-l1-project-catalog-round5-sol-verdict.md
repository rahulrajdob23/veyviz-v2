# `codex gpt-5.6-sol` verdict - `mtp/l1-project-catalog` round 5 (`7cdae1ab`)

Read-only, xhigh, from `E:/vw/review-catalog2` detached and pinned at `7cdae1ab`.
Prompt: `E:/vw/.review-scratch/rereview-l1-project-catalog-round5.md`.
Full run log: `E:/vw/.review-scratch/l1-catalog-round5-verdict.txt` (411,329 bytes).

**No HIGH. No MEDIUM. Two LOW.** It ran the dependency-free isolation gate for real and
drove adversarial in-memory probes through the ACTUAL gate functions - which is how it
refuted the round's own duplicate-identifier reasoning. It could not run the tenancy, web,
contracts, i18n, lint, TypeScript or prettier suites (no `node_modules`).

## Verdict

changes-required

## Findings

- HIGH — None.
- MEDIUM — None.
- LOW — Removed local-class check was load-bearing. Current gate accepts an exact canonical import anywhere in file, without checking decorator scope ([check-tenant-isolation-source.mjs:2036](</E:/vw/review-catalog2/tools/security/check-tenant-isolation-source.mjs:2036>)). Measured valid nested scope: canonical import, nested no-op `class TenantScopedCommandGuard`, nested exported controller with real `@MessagePattern`. Actual gate helpers reported canonical import accepted and controller guarded. Duplicate-identifier claim only holds within same scope, contradicting [check-tenant-isolation-source.mjs:2006](</E:/vw/review-catalog2/tools/security/check-tenant-isolation-source.mjs:2006>) and [tenancy-command.controller.spec.ts:1477](</E:/vw/review-catalog2/services/tenancy/src/tenancy-command.controller.spec.ts:1477>). Add regression and retain a load-bearing check or move provenance validation to TypeScript now.
- LOW — False round-4 invariant remains in two authoritative descriptions. Predicate comment says zero means no acknowledgement was “recorded” ([operator-portal.ts:211](</E:/vw/review-catalog2/apps/web/lib/platform/operator-portal.ts:211>)); contract table repeats it ([l1-14.md:55](</E:/vw/review-catalog2/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-14.md:55>)). Round-5 counterexample proves an acknowledgement can be stored while zero remains. Both must say “folded into the tenant aggregate.”

## Rulings

- Corrected aggregate invariant: true in code. Default is zero; sole observed writer stamps positive applied revisions.
- Sentinel refusal: correct. L0 contract and web schema both require governed changes.
- UI change: correct and narrow—7 TSX lines, 2 locale lines, 31 changed operator-helper lines, 38 test lines. Zero renders muted “Configuration not confirmed”; real lag remains secondary; Arabic entry exists.
- Declared alternative bindings: alias/`const`, namespace import, and intermediate rebind are rejected fail-closed, not accepted bypasses. Canonical re-export ceiling remains accepted. No real type-only consumer found.
- Duplicate-identifier claim: refuted outside top-level scope. Removed guard therefore not dead.
- Mutation C description: correct; first alias assertion shadows reverse-alias failure.
- Neutral-state conflation: ACCEPTABLE currently.
- Hand-copied gate/spec mirror: ACCEPTABLE debt for this commit.
- String-based provenance: BLOCKING for approval because nested-scope bypass is concrete.
- Existing web type errors: ACCEPTABLE ceiling; count not independently run.
- Unmeasured pristine 301: ACCEPTABLE.

## Verification

Statically verified: clean detached `7cdae1ab`; diff scope/counts; 18 tracked tenancy spec files; two added tests; aggregate writers; UI branches/locales; no functional `@MessagePattern` change; `git diff --check` clean.

Executed dependency-free isolation gate: passed. Adversarial in-memory probes used actual gate functions.

Could not run tenancy 306 tests, contracts 91/count 296–293, i18n, web 512 Jest tests, lint, TypeScript, Prettier, or compiled-spec count. Missing `node_modules`; direct attempts stopped on missing `typescript`/`prettier`.
