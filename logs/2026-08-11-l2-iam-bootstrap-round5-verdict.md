# mtp/l2-iam-bootstrap - round-5 cross-engine re-review (codex sol, read-only, xhigh)

Run 2026-08-11 from E:/vw/l2-identity against d4b4bace. Verdict: changes-required.
One MEDIUM (merge-blocking proof defect) + one LOW. Customer reachability today: zero.

## Verdict

`changes-required`.

One MEDIUM, merge-blocking proof defect. Current customer reachability: zero. No snapshot reader provider exists at [iam.module.ts:70](</E:/vw/l2-identity/services/iam/src/iam.module.ts:70>), and refusal happens before writes at [tenant-role-bootstrap.service.ts:378](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:378>). Security severity therefore MEDIUM, not HIGH.

## Round-4 findings

1. **Concurrency proof: not genuinely closed.** Original fabricated label is removed at [tenant-role-bootstrap.service.spec.ts:193](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:193>). Replacement proof remains unfaithful: fake writes lack isolation/rollback, while test mandates exactly one loser at [tenant-role-bootstrap.service.spec.ts:393](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:393>).

2. **HIGH dispatch owner: genuinely closed.** L0 intake at [l2-4.md:4](</E:/vw/l2-identity/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-4.md:4>), concrete ask 0 at [l2-4.md:69](</E:/vw/l2-identity/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-4.md:69>), implementation ownership honestly undecided at [l2-4.md:105](</E:/vw/l2-identity/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-4.md:105>).

## A–G

**A.** Driver claims confirmed. [sessions.ts:760](</E:/vw/l2-identity/services/iam/node_modules/mongodb/src/sessions.ts:760>) rejects non-`MongoError` and explicitly excludes `MongoInvalidArgumentError`; [error.ts:130](</E:/vw/l2-identity/services/iam/node_modules/mongodb/src/error.ts:130>) stores labels in a private set. New gate is still not exact: [spec:260](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:260>) admits a labelled `MongoInvalidArgumentError`, and retries only once instead of the driver’s timed loop. Branch is unexercised. Manual old-gate mutation does not prove it. Remove it or add standing positive/negative assertions.

**B.** Exact one-winner/one-loser is not runtime truth. A concurrently launched second call can complete `listRoles` after first call commits and return `unchanged`; both succeed. If both pre-read empty, a labelled WriteConflict can make the driver rerun the callback and again permit two successes. An unlabelled duplicate-key path can instead produce one loser. Valid outcome cardinality therefore varies. Test’s “loser never reports success” claim at [spec:385](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:385>) is false. MongoDB documents callback retry for transient transaction errors in its [Drivers API](https://www.mongodb.com/docs/v7.0/core/transactions-in-applications/).

**C.** Re-drive really executes at [spec:427](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:427>). It traverses deployed service logic: `listRoles`, then `plannedOutcome` at [tenant-role-bootstrap.service.ts:493](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:493>). It proves idempotent convergence from final stored state. It does not prove saga dispatch, rollback, or that winner alone wrote that state.

**D.** Ceiling is not honestly bounded. Fake mutates global state immediately: role write at [spec:164](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:164>), permission delete at [spec:190](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:190>), permission add before failure at [spec:197](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:197>). Abort restores nothing. Exact loser, empty results, and admin failure assertions pass because loser observes winner’s uncommitted permission rows. MongoDB guarantees those writes remain invisible until commit and discarded on abort. [MongoDB transaction atomicity](https://www.mongodb.com/docs/v7.0/core/transactions/).

**E.** Round 5 changed one document, one comment-only service block, and this local spec fake. `store()` has no other consumer. No other test meaning changed statically; tenancy files untouched. IAM count could not be reverified: Jest attempted a forbidden haste-map write and stopped with `EPERM` before tests. Worktree remains clean. Tenancy runner inherently deletes/creates `.tmp/test-dist`, so not run.

**F.** Routing now correct. [04-lane-handoffs.md:9](</E:/vw/l2-identity/docs/platform/multi-tenant-provisioning/delivery/04-lane-handoffs.md:9>) routes requests to L0; [delivery README:38](</E:/vw/l2-identity/docs/platform/multi-tenant-provisioning/delivery/README.md:38>) makes L0 shared-surface serializer. Ask 0 is schedulable now; asks 1–3 become schedulable after that matrix row. Same row resolves `l7-1.md` Part 2.

**G.** Closed. No stale line citations remain in the two call-site notes. [live-reader-security-outbox.service.ts:182](</E:/vw/l2-identity/services/iam/src/domain/live-reader-security-outbox.service.ts:182>) correctly names `deletePermission`, `upsertRole`, `deleteRole`, `upsertBinding`, `deleteBinding`, with re-derive hint at line 190. [tenant-role-bootstrap.service.spec.ts:239](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:239>) correctly names `IamService.withAuthorizationMutation` and `IamModule`.

## New findings

- **MEDIUM — merge-blocking, RCA class 3:** concurrency contract derives exact outcome from nontransactional fake. [tenant-role-bootstrap.service.spec.ts:393](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:393>).
- **LOW — included in required harness fix:** retry shim admits `MongoInvalidArgumentError` and models only one retry. [tenant-role-bootstrap.service.spec.ts:256](</E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:256>).

## Execution needed

- Synchronized two-call harness against real `mongo:7` replica set. Capture callback count, error code/labels, returned outcomes, committed roles, permissions.
- Standing fake-gate tests: labelled `MongoError` retries; labelled `MongoInvalidArgumentError` does not.
- IAM 207 and tenancy 214 suites in writable disposable worktree/temp.
- Implementer’s mutation proof, also requiring writable tree.

No execution needed to settle verdict. Static dirty visibility and valid two-success path already invalidate exact one-loser assertion.
