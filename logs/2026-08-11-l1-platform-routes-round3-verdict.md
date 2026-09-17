# mtp/l1-platform-routes - round-3 cross-engine re-review (codex sol, read-only, xhigh)

Run 2026-08-11 from a DETACHED worktree at 4404d20c. Verdict: changes-required.
0 CRITICAL, 0 HIGH. Round-1 HIGH findings all remain closed.

## Verdict: `changes-required`

0 CRITICAL, 0 HIGH, 2 MEDIUM. Round-1 HIGH findings remain closed.

### New findings

- **MEDIUM — metric now hides real downstream failures.** [platform-tenants.service.ts:385](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:385) gates telemetry through the breaker predicate at [platform-tenants.service.ts:474](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:474). Unserved commands and every 4xx disappear—including tenancy 401/403 configuration refusals and 429 overload—even though 401/403 and unserved commands become gateway 502 responses at lines 431 and 443. RCA class 2 in observability plane.

- **MEDIUM — owned-path violation.** Commit contains four intentional files, but [services/api-gateway/package.json:11](E:/vw/review-routes/services/api-gateway/package.json:11) is outside supplied lane ownership. Lane rule says reviewers reject every outside-column diff at [delivery/README.md:67](E:/vw/review-routes/docs/platform/multi-tenant-provisioning/delivery/README.md:67); L1 gateway ownership is only `src/api/platform/**` at [delivery/README.md:82](E:/vw/review-routes/docs/platform/multi-tenant-provisioning/delivery/README.md:82). Related change, not formatter debris. Needs L0-owned commit or explicit ownership transfer.

- **LOW — contract text contains two inaccuracies.** [l1-3.md:81](E:/vw/review-routes/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-3.md:81) says clock skew and TTL can only tighten defaults. TTL can; clock skew can increase from 15 to 120 via [operator-assertion.ts:334](E:/vw/review-routes/services/tenancy/src/operator-assertion.ts:334). [l1-3.md:97](E:/vw/review-routes/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-3.md:97) also still says routes do not exist, while POST routes exist at controller lines 87 and 126.

### Round-2 findings

- **Finding 6: genuinely closed.** Gateway constants remain hardcoded at [platform-tenants.service.ts:60](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:60); verifier uses constants at [operator-assertion.ts:331](E:/vw/review-routes/services/tenancy/src/operator-assertion.ts:331). Repository search found no surviving live override promise. Remaining env-key test explicitly proves no effect at [tenancy-command.controller.spec.ts:686](E:/vw/review-routes/services/tenancy/src/tenancy-command.controller.spec.ts:686). `_MAX_TTL_SEC` remains implemented on both sides. LOW wording defects above remain.

- **Finding E: not closed.** Original 404 overcount is fixed, and both consumers use exactly one predicate at service lines 375 and 385. Fix moved drift in opposite direction by suppressing genuine downstream failures.

- **Finding F: technically effective, not merge-closed.** Hooks cover focused test/build and CI, but committed outside lane ownership. Root recursive-build safety also remains unproved.

### A–F

**A.** Retirement core truthful. Issuer, audience, subject hardcoded; verifier ignores corresponding env keys. No other document/comment/test promises active overrides. TTL contract remains. Clock-skew wording and stale route-status sentence need correction.

**B.** Same classifier, two consumers; no parallel predicate. Counted: transport errors, timeouts, unexpected statusless errors, and explicit 5xx. Not counted: circuit-open short-circuits, unserved commands, and every 4xx. Excluding circuit-open and ordinary 404/409 is defensible. Excluding unserved, internal 401/403, 408, and 429 is not. Breaker health and command-failure telemetry need distinct policies.

**C.** `pretest`/`prebuild` run before the named scripts by default, so focused commands and [mobile.yml:92](E:/vw/review-routes/.github/workflows/mobile.yml:92)–93 are covered. [pnpm documents automatic pre/post scripts](https://pnpm.io/cli/run). No recursion: the three library builds never invoke API Gateway. Separate worktrees write separate `dist` directories; shared store creates no output race. Root `pnpm -r run build` is riskier: pnpm runs dependents concurrently after topological sorting, while this nested prebuild re-emits shared `dist` behind the scheduler. [pnpm documents default concurrency 4 and topological sorting](https://pnpm.io/cli/recursive). Repo already has similar nested builds, so this broadens an existing race rather than creating its first instance.

**D.** `git show --stat 4404d20c`: exactly four files, 65 insertions, 9 deletions. No unrelated formatting. Worktree currently clean. Claim that all four are lane-owned is false solely because of `services/api-gateway/package.json`.

**E.** All three unchanged in round 3. Catalog omission remains report-only; merge-time regeneration is sufficient because literal handlers exist at [tenancy-command.controller.ts:109](E:/vw/review-routes/services/tenancy/src/tenancy-command.controller.ts:109) and line 132. Platform-wide query at [tenancy.service.ts:229](E:/vw/review-routes/services/tenancy/src/tenancy.service.ts:229) plus tenant-less serializer at line 612 remains report-only because no HTTP operation-list route exists. Generator still sees direct `.send({cmd})` only at [generate-architecture-inventory.mjs:323](E:/vw/review-routes/tools/architecture/generate-architecture-inventory.mjs:323); wrapper sender remains invisible. None newly blocking.

**F.** 893 tests do not prove:

- New POST/GET routes through real Nest HTTP routing, global guards, pipes, filters, and status serialization.
- Gateway commands through a real Nest TCP socket into real tenancy handlers; socket is mocked at [platform-tenants.service.spec.ts:27](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:27).
- Token minted by real gateway signer accepted by real tenancy verifier. Tenancy test reproduces signer independently at [tenancy-command.controller.spec.ts:28](E:/vw/review-routes/services/tenancy/src/tenancy-command.controller.spec.ts:28).
- Shared breaker behavior under concurrent routes or half-open concurrency; existing proof is sequential at [platform-tenants.service.spec.ts:229](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.spec.ts:229).
- New routes against real Redis rate limiting, real 429 behavior, or Redis-loss behavior. `main.ts` installs middleware at [main.ts:98](E:/vw/review-routes/services/api-gateway/src/main.ts:98), but route tests never traverse it.

### Execution needed

- Add/run metric cases for unserved, 403, 429, 404, and transport failure after splitting predicates.
- Repeat root `pnpm build` under normal workspace concurrency to settle shared-`dist` overlap.
- Loopback Nest HTTP→TCP integration: create, get, approve, operation get, plus error translation.
- Real gateway signer→tenancy verifier test, concurrent breaker/half-open test, and real Redis limiter test.

No execution performed in this read-only review. Established gate results accepted.
