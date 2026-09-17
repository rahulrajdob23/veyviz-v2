# mtp/l1-placement - round-3 cross-engine re-review (codex sol, read-only, xhigh)

Run 2026-08-11 from a DETACHED worktree at a448166c so the lane could not move underneath it.
Verdict: changes-required. The HIGH is still open, for a reason worth reading.

# Verdict: `changes-required`

One HIGH remains. Fake fix incomplete at shared-infrastructure boundary.

## Round-2 findings

1. **HIGH — not closed.** Lifecycle fence has ABA hole. First park moves tenant to `PROVISIONING_FAILED`, but every 30-second reclaim moves it back to `PROVISIONING` before configuration validation. During that window, old issued placement CAS matches again. Relevant paths: [claim/re-drive](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:829), [state reset](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:905), [park fence](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:962), [stale CAS](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1117).

2. **MEDIUM — genuinely closed.** Configuration park now moves tenant to `PROVISIONING_FAILED`; inventory renders that as attention, not in-flight. Existing transition permits automatic recovery. See [park change](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:976), [inventory classification](/E:/vw/review-placement/apps/web/components/platform/tenant-inventory-workspace.tsx:19), [recovery edge](/E:/vw/review-placement/services/tenancy/src/tenant-lifecycle.ts:39). Contract text remains stale; separate LOW below.

3. **MEDIUM — not closed at root.** `find` and `findOne` now return snapshots, closing the exact round-2 alias. But `create` still returns the stored object directly: [insert return](/E:/vw/review-placement/services/tenancy/src/testing/fake-mongo.ts:134), [model create](/E:/vw/review-placement/services/tenancy/src/testing/fake-mongo.ts:233). A later `updateOne` retroactively changes that caller-visible result. Snapshot is also shallow and `$set` stores caller objects by reference at [fake-mongo.ts:91](/E:/vw/review-placement/services/tenancy/src/testing/fake-mongo.ts:91) and [fake-mongo.ts:171](/E:/vw/review-placement/services/tenancy/src/testing/fake-mongo.ts:171).

## A–G

**A. HIGH closure:** Not closed. Interleaving: A issues placement update with `lifecycleState: PROVISIONING`; B parks, moving tenant failed; 30 seconds later B/C reclaims `WAITING_CONFIGURATION`; `drive` changes failed back to `PROVISIONING`; A’s old update lands before unchanged configuration throws again; C then moves tenant failed and parks. Final state: operation `WAITING_CONFIGURATION`, tenant `PROVISIONING_FAILED` with A’s `cellId`. Existing test stops after first park and misses re-drive: [spec:1949](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:1949). Ordinary terminal failure ordering remains intact. Retryable ordinary failures share the same lifecycle ABA after retry.

**B. Recovery:** Works. Claim includes `WAITING_CONFIGURATION`; park refunds attempt and clears stale failures; `PROVISIONING_FAILED → PROVISIONING` permits deploy-only recovery without manual database work. See [claim](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:829), [refund/clear](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1290), [recovery test](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:2022). That recovery transition also reopens finding A.

**C. Fake:** Exact `findOne` alias fixed. Shared fake still lacks full wire-copy semantics through `create`, nested values, dates, and `$set` payloads. No other test was quietly changed to accommodate the stricter `find` shape. Current placement tests do not appear vacuous because of the remaining `create` alias, but infrastructure claim “nothing outside holds a reference” is false.

**D. Mutation proofs:** Stalled worker now retains old `PROVISIONING`; successor update cannot mutate it. With renewal removed, lifecycle CAS misses for the correct reason. Test intentionally stays green with either fence alone and reddens only when both disappear; comment admits this at [spec:1753](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:1753). Renewal isolation exists at [spec:1832](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:1832). Final lifecycle-CAS test still proves its filter, but its comment wrongly says `findOne` returns the live stored object at [spec:1895](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:1895).

**E. Comment honesty:** “Loudly, visibly” is now supported by inventory attention state. Other claims overreach: “closes that window” ignores re-drive ABA at [engine:966](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:966); fake says no outside reference survives at [fake-mongo:18](/E:/vw/review-placement/services/tenancy/src/testing/fake-mongo.ts:18); contract request still says tenant remains `PROVISIONING` at [l1-4.md:48](/E:/vw/review-placement/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-4.md:48).

**F. Scope:** Clean file scope: three files under `services/tenancy/src/**`, plus one contract request. L0 and referenced Helm files are real. L3 omission is acceptable because existing `PROVISIONING_FAILED` supplies the in-lane operator treatment. Request correctly says staging remains blocked until `TENANCY_CELL_ID` lands, but stale lifecycle text makes it internally inconsistent.

**G. Test-count honesty:** Round-3 declaration count is correct: engine spec `50 → 54`; full lane `40 → 54`. All tenancy lexical declarations `221 → 225`. Dynamic loops add three runtime registrations, producing claimed `224 → 228`. Engine assertions `251 → 274` in round 3; `189 → 274` across full lane. Round 3 deletes no assertion call. Full lane replaces 12 obsolete placement-stub assertions with downstream placement/catalog assertions; no weakening found.

| Test file | Declarations |
|---|---:|
| boot-proof-client | 6 |
| bootstrap-microservice | 9 |
| config/mongo.module | 9 |
| iam-identity-provisioner | 21 |
| models/tenant.model | 19 |
| ai-integration.model | 9 |
| ai-integration.readiness | 10 |
| ai-integration.service | 16 |
| tenancy-boot-index | 2 |
| tenancy-command.controller | 33 |
| tenancy-create | 14 |
| tenancy.service | 13 |
| tenant-lifecycle | 10 |
| tenant-operation.engine | **50 → 54** |

## New finding

**LOW — stale contract and comments.** Contract request states the pre-fix lifecycle, final CAS test describes the pre-fix fake, and source claims permanent closure where only an interval is fenced. Citations above.

## Execution needed

Source findings do not depend on execution. Still required after fixes:

- `pnpm --filter @veyviz/tenancy test`
- `pnpm --filter @veyviz/tenancy build`
- New adversarial test holding A’s update across first park and the next configuration recheck.
- Full tenancy suite covering all six fake-mongo consumers.
- Mongo-backed delayed-update test if actual driver ordering is disputed.

No tests run: dependencies absent; worktree read-only.
