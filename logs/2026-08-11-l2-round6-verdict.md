# l2-round6 cross-engine verdict (codex sol, read-only, xhigh) - 2026-08-11

Verdict: `changes-required`

### Round-5 findings

1. **MEDIUM — not closed.** Exact 1-winner/1-loser requirement disappeared, but replacement permits zero successes. Both loops become vacuous when both fulfilled outcomes report failure ([spec:482](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:482), [spec:496](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:496)). Because aborted fake writes remain visible ([spec:116](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:116)), those writes can satisfy final-state and `unchanged` assertions despite real transactions rolling them back. Require at least one successful outcome—common to all three claimed legitimate interleavings—without restoring exact cardinality.

2. **LOW — genuinely closed.** Exclusion, label test, timed retry loop implemented at [spec:74](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:74) and [spec:94](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:94). Four direct tests cover retry, invalid-argument exclusion, fabricated plain-error label, and unlabelled MongoError at [spec:1055](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:1055).

### A

First three invariants hold for this controlled, healthy same-revision scenario. `upsertRole` cannot classify supersession because stored revision cannot exceed the shared revision; same ID/name prevents permanent name collision ([iam.service.ts:1336](/E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:1336)). Remaining write errors become fulfilled `role_converge_failed` results ([bootstrap service:269](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:269)). “No rejection” is not universal: snapshot, `listRoles`, validation, or audit failures can reject. Fourth invariant checks correct fields—`plannedOutcome` requires revision, name, description, and permissions ([bootstrap service:493](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:493))—but does not prove durability because zero successes plus unrolled-back fake writes remains allowed.

### B

Test still catches rejected calls, wrong retry reason/resource, incomplete success results, wrong permissions/revisions, and failed re-drive. It misses both initial calls failing retryably after late transactional errors while fake residue supplies both roles. Real database rollback would leave no complete grant. Minimum-one-success assertion would catch this without asserting winner/loser cardinality.

### C

Default no-timeout callback-error path matches mongodb 6.20: non-`MongoError` and `MongoInvalidArgumentError` rethrow at [sessions.ts:761](/E:/vw/l2-identity/services/iam/node_modules/mongodb/src/sessions.ts:761); real `hasErrorLabel` plus `<120000` retry at [sessions.ts:774](/E:/vw/l2-identity/services/iam/node_modules/mongodb/src/sessions.ts:774). Helper omits CSOT, abort, commit, and return-value behavior, so it is not full `withTransaction`. Current fake calls without options; scoped transcription acceptable. Manifest uses `^6.20.0`, but lockfile pins installed 6.20.0 ([pnpm-lock.yaml:819](/E:/vw/l2-identity/pnpm-lock.yaml:819)).

### D

Ceiling comment accurately admits dirty visibility and missing rollback. Claim that remaining assertions “survive that” does not. Final-state assertions at [spec:503](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:503) can consume aborted fake writes when both outcomes are failures.

### E

No other existing test changes meaning statically. `store()` is local to this spec. Existing cases throw plain or unlabelled errors, for which old and new gates behave identically. New labelled-error behavior is exercised only by four added tests.

### F

Static delta verified: 31 → 35 `it()` declarations. Only one spec changed. No semantic assertion disappeared beyond exact 1/1 cardinality, empty loser results, and exact admin failure resource; `realm` and failure reason remain. Four added tests are exactly described gate tests. Absolute IAM/tenancy/contracts counts were not executed.

### New findings

None separate. Residual MEDIUM above remains round-5 finding 1.

### Execution needed

Read-only restriction honored; no tests run. To settle reported counts and mutation claims: rerun named IAM, tenancy, contracts, and tenant-isolation gates. To settle real concurrency behavior: synchronized first-bootstrap test against Mongo replica set. Static defect needs no execution to establish. Worktree remains clean.
