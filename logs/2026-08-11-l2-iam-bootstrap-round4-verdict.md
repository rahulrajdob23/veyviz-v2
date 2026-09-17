# mtp/l2-iam-bootstrap - round-4 cross-engine re-review (codex sol, read-only, xhigh)

Run 2026-08-11 from E:/vw/l2-identity against 6c8d9b9c. Verdict: changes-required, two MEDIUM.
Both round-3 runtime defects genuinely closed. Test harness and governance routing still wrong.

## Verdict: `changes-required`

Two MEDIUM findings. Runtime round-3 defects closed. Test harness and governance routing still wrong.

## New findings

1. **MEDIUM — concurrency proof fabricates retryability.** [tenant-role-bootstrap.service.spec.ts:192](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:192>) creates E11000, mutates shared rows, then manually adds `TransientTransactionError`; [line 252](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:252>) retries any object carrying that string, with no snapshot, rollback, commit, `MongoError` check, or commit-error handling. Repo’s stronger harness explicitly says plain transactional E11000 rejects and rolls back at [iam.role-permissions.spec.ts:176](</E:/vw/l2-identity/services/iam/src/domain/iam.role-permissions.spec.ts:176>). Real first contested write is role `findOneAndUpdate(...upsert:true)` at [iam.service.ts:1326](</E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:1326>), before permission DELETE. Installed mongodb@6.20 retries only actual `MongoError` carrying the label at [sessions.ts:760](</E:/vw/l2-identity/services/iam/node_modules/mongodb/src/sessions.ts:760>); MongoDB 7.0.22 specifically stopped retrying duplicate-key upserts inside multidocument transactions. [Driver transaction behavior](https://www.mongodb.com/docs/drivers/node/v6.20/crud/transactions/), [MongoDB 7.0 changelog](https://www.mongodb.com/docs/rapid/release-notes/7.0-changelog/). The concurrency test at [tenant-role-bootstrap.service.spec.ts:369](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:369>) can pass while a real replica set returns one retryable failure.

2. **MEDIUM — HIGH request has no dispatch owner.** [l2-4.md:4](</E:/vw/l2-identity/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-4.md:4>) says `To: unassigned`, despite [04-lane-handoffs.md:9](</E:/vw/l2-identity/docs/platform/multi-tenant-provisioning/delivery/04-lane-handoffs.md:9>) routing contract requests to L0 and [line 16](</E:/vw/l2-identity/docs/platform/multi-tenant-provisioning/delivery/04-lane-handoffs.md:16>) making L0 shared-surface serialiser/merge sequencer. Ownership may remain undecided; intake cannot. Address L0, asking it to assign `tools/architecture/**` to L0 or L10 and update matrix.

## Round-3 findings

1. **Genuinely closed.** Http verdict survives at [live-reader-security-outbox.service.ts:213](</E:/vw/l2-identity/services/iam/src/domain/live-reader-security-outbox.service.ts:213>). Harness now wires real wrapper at [tenant-role-bootstrap.service.spec.ts:263](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:263>).

2. **Genuinely closed.** Positive stored-revision and name-holder reads at [iam.service.ts:1360](</E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:1360>); absent evidence rethrows raw error at [line 1379](</E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:1379>).

3. **Report-only, with routing defect above.** False L10 ownership removed at [l2-3.md:10](</E:/vw/l2-identity/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-3.md:10>). Scanner hole remains reported, not fixed.

## A–G

**A. Wrapper.** Existing `SecurityEnforcementIncompleteError` pass-through confirmed at line 212; it preserves wrapper-originated verdict. Exactly five `withAuthorizationMutation` sites: permission delete 1104, role upsert 1427, role delete 1481, binding upsert 1658, binding delete 1754. Comment’s later four line numbers are stale. Four additional direct wrapper paths exist at [session-revocations.service.ts:64](</E:/vw/l2-identity/services/iam/src/domain/session-revocations.service.ts:64>), line 79, and outbox lines 256/273; none throws `HttpException`. Only inner 4xx paths are role-fence classifications after first write failed. No partial-write 4xx path found. Driver/topology errors remain non-HTTP and convert at line 214; startup topology refusal remains intact.

**B. Harness.** Not faithful enough. Wrapper presence fixes verdict testing, but fake transaction semantics do not match mongodb@6. Duplicate-key relabelling is convenient substitution, contradicted by repo’s transactional E11000 test and Mongo 7 behavior. Existing assertions were not weakened; concurrency proof changed meaning.

**C. Wrong-reason proofs.** Confirmed: lower-revision proof at [tenant-role-bootstrap.service.spec.ts:483](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:483>) and stalled-revision proof at line 526 previously bypassed wrapper. Removing HTTP pass-through would also fail permanent collision at line 633 plus direct wrapper test at [live-reader-security-outbox.service.spec.ts:54](</E:/vw/l2-identity/services/iam/src/domain/live-reader-security-outbox.service.spec.ts:54>): four tests logically. Other definite wrong-reason proof: concurrency test described above.

**D. TOCTOU.** Three outcomes correctly distinguished: newer stored revision wins; different-ID name holder is terminal; neither observation retries. Sessionless read errors remain retryable. `Promise.all` is not atomic, but no terminal verdict derives from absence. Declared lower-revision delete/recreate residue is honestly bounded: delete erases fence, then another writer recreates, alongside failing writer.

**E. Scope.** Cumulative extras: `artifacts/architecture/latest/*`, three `libs/contracts/**` files, and `tools/contracts/recurring-billing-entitlements.test.mjs`. `libs/contracts/**` deviation is acknowledged. Artifact and tool test remain outside stated lane paths. Round 4 widened none: only IAM plus contract-request files.

**F. Ownership.** Unaddressed HIGH request is wrong. Route to L0 as intake/serialiser; leave final `tools/architecture/**` code ownership explicitly undecided until matrix update.

**G. Counts.** Round 4 adds exactly three tests and seven assertions: HTTP pass-through, infrastructure conversion, vanished-conflict retry. No assertion deleted or weakened. IAM 204→207 is consistent. Tenancy untouched; 214 unchanged is consistent. Recurring contracts file contains exactly 18 static tests and is untouched in round 4.

## Execution needed

- Real `mongo:7` replica-set test: synchronize two first-ever bootstrap calls; capture actual error code/labels, both results, committed roles, permission rows.
- IAM Jest run confirming 207 and four-test mutation claim.
- Tenancy Jest confirming 214.
- Recurring-contract test confirming 18.
- After harness repair, repeat concurrency test with staged commit/rollback semantics.
