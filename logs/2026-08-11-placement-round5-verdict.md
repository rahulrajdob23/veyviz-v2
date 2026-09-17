# mtp/l1-placement round-5 cross-engine verdict (codex sol, read-only, xhigh) - 2026-08-11

# Verdict: `changes-required`

The generation-pinned `$inc` closes round 4’s stacking defect. The declared bound is still understated.

## Round-4 findings

- **HIGH — delayed unconditional `$inc`: genuinely closed.** The CAS on the observed epoch permits only one E→E+1 update; later same-E updates miss and skip the lifecycle write. [tenant-operation.engine.ts:1399](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1399)

- **Incorrect undefined-filter explanation: closed.** The corrected explanation at [tenant-operation.engine.ts:1138](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1138) is accurate.

- **Four stale-text edits: mechanically corrected, but the broader stale-text finding is not fully closed.** The corrected sites include the park description, null behavior, class-instance behavior, and “Three behaviours.” However, [tenant-operation.engine.ts:429](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:429) still calls missing cell configuration “terminal,” while it now parks; [tenant.model.ts:94](/E:/vw/review-placement/services/tenancy/src/models/tenant.model.ts:94) newly says a delayed worker cannot move the fence under its successor, contradicting the declared residue.

- **Non-cloneable refusal branch: genuinely closed.** The function-valued seed proves both refusal and no mutation. [tenant-operation.engine.spec.ts:1767](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:1767)

## A–G

**A.** Per generation, the `$inc` is sound: only one worker with E can match; another E worker misses after E+1. Workers that actually read different generations can sequentially produce E→E+1→E+2, so “cannot cascade” is only true per generation, not globally. No scoped code decrements or resets the field, so there is no E→E+1→E ABA path, excluding out-of-band mutation or astronomical IEEE-754 exhaustion.

**B.** The isolated stale advance cannot itself write a cell, and today’s single `tenant.create` operation becomes terminal after its first such divergence, so its direct damage is one lost operation. But “never a wrong cell” is false for the complete residue: W0 reads E/config A, renews and issues `reserveCell`; W1 replaces it, reads E/config B; W0’s delayed CAS then stores A because epoch, lifecycle, and missing-cell conditions still match. W1’s B CAS misses, rereads A, and parks on `placementCellDiverged`. A remains on the aggregate. [tenant-operation.engine.ts:1155](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1155), [tenant-operation.engine.ts:1170](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1170)

**C.** The “caller throws a line later” claim is conditional. A genuinely replaced worker’s `writeProgress` throws on its lost claim. But when a stale advance changes E underneath the still-live successor, that successor’s own abandon CAS misses, it still owns the operation claim, and `writeProgress` succeeds—recording a non-retryable failure while the tenant remains `PROVISIONING`. The missing-epoch case does the same deliberately. Thus a tenant can be stranded with no automatic recovery. [tenant-operation.engine.ts:1406](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1406), [tenant-operation.engine.ts:1432](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1432), [tenant-operation.engine.ts:1457](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1457), [tenant-operation.engine.spec.ts:2349](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:2349)

**D.** All four measurements check out. Mongoose 8.19.1 passes conditions through casting, and its number caster returns nullish values unchanged ([query source](https://raw.githubusercontent.com/Automattic/mongoose/8.19.1/lib/query.js), [number/schema-type source](https://raw.githubusercontent.com/Automattic/mongoose/8.19.1/lib/schema/number.js)). Driver 6.20 resolves `ignoreUndefined` to `false` by default ([pinned source](https://raw.githubusercontent.com/mongodb/node-mongodb-native/v6.20.0/src/bson.ts)), so undefined serializes as null. MongoDB documents that null equality matches missing fields, while ordinary numeric equality matches the specified value only ([null rules](https://www.mongodb.com/docs/manual/tutorial/query-for-null-fields/), [`$eq` rules](https://www.mongodb.com/docs/manual/reference/operator/query/eq/)). Therefore `?? 0` is fail-closed.

**E.** Only unreachable on today’s call paths. `?? 0` ensures these epoch filters contain a number, so [fake-mongo.ts:116](/E:/vw/review-placement/services/tenancy/src/testing/fake-mongo.ts:116) agrees with the server for the exercised case. The generic fake would still disagree with MongoDB if a future filter explicitly supplied `null` against a missing field.

**F.** Static accounting supports 231→234: the main spec has 57→60 test declarations, exactly three additions and zero removals. Assertion calls rise 292→308; no assertion expression was deleted or weakened—the only removed assertion-associated text was a message replacement. The runtime total remains unverified.

**G.** Scope is clean. Full lane diff from `integration/mtp` contains only the contract request and four files under `services/tenancy/src/**`. Round 5 itself touches only those four tenancy files. `git diff --check` passes.

## New findings

- **HIGH — declared bound omits the still-open stale `reserveCell` window and the stranded-successor outcome.** The statement “one lost operation, never a wrong cell” at [tenant-operation.engine.ts:1127](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1127) is false as a complete system bound.

- **LOW — false documentation remains.** “Terminally” at [tenant-operation.engine.ts:429](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:429), “cannot move the fence” at [tenant.model.ts:96](/E:/vw/review-placement/services/tenancy/src/models/tenant.model.ts:96), and “a miss means this worker is stale / caller throws” at [tenant-operation.engine.ts:1375](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1375) are not universally true.

## Execution still needed

- Exact tenancy Jest run to substantiate `234 pass / 0 fail`.
- Real MongoDB integration tests for the two delayed-write interleavings and the missing-epoch row.
- A read-only data audit for existing tenant documents missing `provisioningEpoch`; no migration or backfill exists in this lane.

No execution is needed to settle the HIGH: the counter-interleavings follow directly from the filters and caller flow.
