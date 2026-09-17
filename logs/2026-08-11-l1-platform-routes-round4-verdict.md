# mtp/l1-platform-routes - round-4 cross-engine re-review (codex sol, read-only, xhigh)

Run 2026-08-11 from a DETACHED worktree at 7a5527f0. Verdict: changes-required.
0 CRITICAL, 0 HIGH, 3 MEDIUM. All round-3 findings closed; round 4 exposed three gaps.

## Verdict

`changes-required` — 0 CRITICAL, 0 HIGH, 3 MEDIUM.

Round-3 findings closed. Round 4 introduces/exposes three separate correctness gaps.

## Round-3 findings

1. **Metric-policy drift — genuinely closed for rejected RPCs.** `unserved`, non-404/409 4xx, and owner faults now increment telemetry; only owner faults affect breaker health. [platform-tenants.service.ts:489](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:489), [platform-tenants.service.ts:521](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:521), [platform-tenants.service.ts:540](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:540).

2. **Owned-path violation — closed by explicit orchestrator authorization.** Repository rule still says reject this path at [delivery/README.md:67](E:/vw/review-routes/docs/platform/multi-tenant-provisioning/delivery/README.md:67) and assigns L1 only `src/api/platform/**` at [delivery/README.md:82](E:/vw/review-routes/docs/platform/multi-tenant-provisioning/delivery/README.md:82). Authorization settles ownership, not package correctness; D fails independently.

3. **False documentation — genuinely closed.** TTL/skew distinction corrected at [l1-3.md:66](E:/vw/review-routes/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-3.md:66), route inventory at [l1-3.md:105](E:/vw/review-routes/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-3.md:105), current blocker statement at [l1-3.md:185](E:/vw/review-routes/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-3.md:185). Source matches [operator-assertion.ts:334](E:/vw/review-routes/services/tenancy/src/operator-assertion.ts:334).

## A–G

**A. Classification boundaries.** 401 and 408 → `call-refused`; 500, statusless socket errors and 504 timeout objects → `owner-fault`; raw Nest no-handler → `unserved`; circuit-open → `circuit-open`. `domain-refusal` is exactly 404/409. Current direct 409 producers are domain conflicts—idempotency, slug ownership, illegal approval state—while worker lease collisions do not surface as direct platform-command 409s. Problem: a resolved malformed reply is never classified; validation happens after `call()` returns. [service.ts:162](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:162), [service.ts:198](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:198), [service.ts:265](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:265).

**B. One classification, two policies.** Current kinds use one classifier, but policies are not total over `DownstreamFailureKind`. Adding a sixth kind and returning it from the classifier compiles while both consumers silently return false: breaker uses equality with `owner-fault`; telemetry lists three included values. A typed `Record<DownstreamFailureKind, …>` or exhaustive switch is required. [service.ts:474](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:474), [service.ts:521](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:521).

**C. Customer-impact accuracy.** Final rejected RPCs now count correctly; retried-and-succeeded calls do not reach the outer catch, and no internal probe calls this service. Circuit-open remains deliberately excluded because no downstream command occurred. Resolved malformed replies remain invisible: caller gets 502, counter stays unchanged, and the breaker has already recorded success. That is a current false-negative.

**D. Package hooks.** Incorrect. `"//prebuild"` is lifecycle-inert for `build`, but it is not a JSON comment or universally ignored—it remains an explicitly runnable script name. pnpm treats plain script names literally and auto-runs only matching `pre<name>`/`post<name>` scripts; npm follows the same model. [pnpm run documentation](https://pnpm.io/9.x/cli/run), [npm scripts documentation](https://docs.npmjs.com/cli/v10/using-npm/scripts/). Because real `prebuild` was removed at [package.json:11](E:/vw/review-routes/services/api-gateway/package.json:11), a clean focused gateway build again lacks untracked `libs/*/dist` declarations. The stated root-build two-writer race is therefore not current for this package; remaining `pretest` can instead widen writer overlap during recursive tests. Needs real scheduling fix, not this comment key.

**E. Test-count honesty.** Static arithmetic checks out: test diff is 117 insertions, zero deletions. Five table rows × two policies plus one circuit-open test = eleven; no suite file added, yielding 904/116 if 893/116 was accurate. Tests make substantive counter/breaker assertions. Tenancy files are untouched, so 231 is unchanged by this commit. No direct new row covers 401, 408, 409, 500, timeout telemetry, or malformed responses.

**F. Hygiene.** Commit-object inspection shows exactly four files: `l1-3.md`, gateway `package.json`, service spec, service implementation. No formatter stragglers. Commit is three ahead of `origin/integration/mtp`. Worktree state was not used.

**G. Round-4 regressions.** HTTP translation, retry policy, route contract, identity boundary, database authority, and breaker behavior remain extensionally unchanged. Additional metric increments are intentional; recorder adds no log line. Round 4 does break clean focused-build behavior by removing actual `prebuild`. Malformed-response behavior was not newly created, but the claimed unified classification still fails to cover it.

## New findings

- **MEDIUM — malformed owner replies are counted as breaker success and never reach failure telemetry.** Transport success triggers `recordSuccess()` before route-specific validation; later 502 bypasses the metric catch. [platform-tenants.service.ts:162](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:162), [platform-tenants.service.ts:363](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:363), [execute.ts:79](E:/vw/review-routes/libs/internal-rpc/src/execute.ts:79).

- **MEDIUM — new failure kinds can silently fall out of both policies.** No exhaustive consumer mapping. Exactly the future drift the abstraction claims to prevent. [platform-tenants.service.ts:474](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:474).

- **MEDIUM — inert `//prebuild` removes clean focused-build dependency preparation and states the wrong remaining race.** Dependency package entrypoints point exclusively at untracked `dist`; stale local output can still make the focused build misleadingly green. [api-gateway/package.json:11](E:/vw/review-routes/services/api-gateway/package.json:11), [contracts/package.json:5](E:/vw/review-routes/libs/contracts/package.json:5).

## Execution still needed

What moved from 893 to 904: caught-rejection counter/breaker policy now has eleven additional unit proofs, including both collapse directions.

Still unproved:

- Actual 904/116 and tenancy 231 execution on this exact commit.
- Clean `pnpm --filter @veyviz/api-gateway build` before any test or library build.
- Repeated recursive build/test runs proving shared `dist` has no concurrent-writer flake.
- Real Nest TCP serialization for no-handler, nested 4xx/5xx, timeout, and 409 responses.
- Malformed resolved replies affecting telemetry and breaker state.
- First-attempt transport failure followed by successful retry leaving command-failure telemetry unchanged.
- Claimed three mutation runs; statically credible, not executed here.
