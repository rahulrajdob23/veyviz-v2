# mtp/l1-placement - round-4 cross-engine re-review (codex sol, read-only, xhigh)

Run 2026-08-11 from a DETACHED worktree at 29315395. Verdict: changes-required.
The epoch closes the lifecycle ABA. A new HIGH sits in the guard added to protect it.

Verdict: `changes-required`.

Epoch closes lifecycle ABA. Declared ceiling remains understated. Security Architect lens: claim ownership is point-in-time authority; post-proof delay exposes remaining HIGH.

## Round-3 findings

1. HIGH — not genuinely closed to stated bound. Epoch filter at [tenant-operation.engine.ts:1135](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1135) rejects stale placement after a committed bump, including park/recheck ABA. But claim proof at [tenant-operation.engine.ts:1356](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1356) does not fence delayed unconditional `$inc`; details below.

2. MEDIUM — genuinely closed. Deep copy covers insert, read, `$set`, `findOneAndUpdate`, and returned create snapshots at [fake-mongo.ts:47](/E:/vw/review-placement/services/tenancy/src/testing/fake-mongo.ts:47), [fake-mongo.ts:121](/E:/vw/review-placement/services/tenancy/src/testing/fake-mongo.ts:121), and [fake-mongo.ts:161](/E:/vw/review-placement/services/tenancy/src/testing/fake-mongo.ts:161). Depth test exists at [tenant-operation.engine.spec.ts:1772](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:1772).

3. LOW — original three texts closed. Contract corrected at [l1-4.md:52](/E:/vw/review-placement/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-4.md:52); reserve header corrected at [tenant-operation.engine.ts:1102](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1102); fake-reference explanation corrected at [tenant-operation.engine.spec.ts:1957](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:1957). New stale statements remain.

## A–G

A. Epoch value itself does not ABA in current tree. Only runtime mutation is `$inc: 1`; no decrement, reset, replacement, upsert, import implementation, or tenant deletion exists. Fresh creation gets schema default `0` at [tenant.model.ts:106](/E:/vw/review-placement/services/tenancy/src/models/tenant.model.ts:106) through the sole create path at [tenancy.service.ts:379](/E:/vw/review-placement/services/tenancy/src/tenancy.service.ts:379). Fresh UUID means new lineage, not ABA. Missing legacy field fails closed.

B. Unconditional `$inc` is not safe to claimed bound. Interleave: A renews successfully; A’s tenant `$inc` stalls beyond 60 seconds; B claims and touches tenant; A’s unconditional increment then lands anyway, followed by lifecycle CAS at lines 1363–1367. It can invalidate B’s placement CAS or move B’s live tenant to `PROVISIONING_FAILED`. Test at [tenant-operation.engine.spec.ts:2181](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:2181) loses claim before A calls `renewOrAbandon`; it never holds an already-issued increment across takeover. Call paths are otherwise correct: configuration park and all ordinary failures advance; success and approval park do not. Retryable failure should advance because retry is a new attempt.

C. `?? 0` is load-bearing, but comment’s reasoning is wrong. Mongoose 8.x treats an undefined query value as `null`, not as a deleted key; Node driver also serializes undefined as null by default. Mongo equality against `null` matches missing fields. Without `?? 0`, legacy rows could therefore match—fail-open. [Mongoose API](https://mongoosejs.com/docs/8.x/docs/api/mongoose.html), [Node driver behavior](https://www.mongodb.com/docs/drivers/node/current/data-formats/bson/undefined-values/), [Mongo null matching](https://www.mongodb.com/docs/manual/tutorial/query-for-null-fields/index.html).

D. Ordinary-failure ABA uses the same epoch path: every retryable/non-retryable `failOperation` calls `abandonAttempt` at [tenant-operation.engine.ts:1379](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1379); retry rereads epoch before placement. Source coverage exists. No isolating ordinary-retry ABA test exists. Post-renew delayed-`$inc` HIGH affects both paths.

E. All six consumers share corrected fake. Every ORM-shaped output is copied: reads, find cursors, `findOneAndUpdate`, inserts. `updateOne` returns counts only. `FakeCollection.documents` and `findSync()` remain intentionally live test-control seams. No prior test reddened because no prior interleave mutated nested data; runtime Mongo behavior was already correct, coverage was shallow. Non-cloneable refusal branch has no test.

F. Re-measured claim is statically correct. In [tenant-operation.engine.spec.ts:1830](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:1830), successor failure advances epoch, so removing renewal plus lifecycle filter still leaves stale epoch mismatched. Older fences are not dead: renewal isolates claim loss before any tenant change; lifecycle clause catches state changes that do not advance epoch; epoch catches lifecycle ABA. Defense in depth, despite B’s post-proof gap.

G. Scope clean: four files under `services/tenancy/src/**` plus allowed contract request. Static per-file test counts: `8, 9, 9, 21, 19, 9, 10, 16, 2, 34, 14, 13, 10, 57 = 231`. Trunk engine count `40`; lane adds `17`; round 4 adds `3`. Round 4 removes no test or assertion. Whole lane rewrites obsolete `reserve-placement not implemented` assertions onto `project-catalog`; invariant becomes stronger, not weaker. `git diff --check` clean.

## New findings

- HIGH — post-proof delayed increment can mutate live successor. [tenant-operation.engine.ts:1356](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1356). This can land after successor’s first tenant write, directly disproving declared bound.

- LOW — stale/false text remains. [tenant-operation.engine.ts:1130](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.ts:1130) says Mongoose deletes undefined filters; it does not. [tenant-operation.engine.spec.ts:2227](/E:/vw/review-placement/services/tenancy/src/tenant-operation.engine.spec.ts:2227) again calls lifecycle movement “the fence.” [fake-mongo.ts:33](/E:/vw/review-placement/services/tenancy/src/testing/fake-mongo.ts:33) says class instances are refused; Node’s `structuredClone` can convert them into plain objects.

- LOW — non-cloneable refusal guarantee untested. [fake-mongo.ts:47](/E:/vw/review-placement/services/tenancy/src/testing/fake-mongo.ts:47).

## Declared residue

Two-collection stale-placement window is real. Bound is not: unconditional old `$inc` can land after successor tenant writes. Missing-epoch wedge is correct security direction—visible outage instead of silent placement—but rollout needs an explicit missing-field preflight/backfill decision.

## Needs execution

- Tenancy suite’s claimed `231/0`, build, and tenant-isolation gate.
- Mutation-result claims.
- Deterministic test holding `$inc` after successful renewal across lease expiry, successor claim, and successor tenant write.
- Exact Mongoose 8.19.1 command-capture test for undefined-filter serialization.
- Non-cloneable fake test through `create` and `$set`.
