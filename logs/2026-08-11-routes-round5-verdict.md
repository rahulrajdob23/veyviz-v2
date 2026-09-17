# routes-round5 cross-engine verdict (codex sol, read-only, xhigh) - 2026-08-11

Verdict: `changes-required`

0 CRITICAL, 0 HIGH, 1 MEDIUM remaining. One new LOW documentation defect.

### Round-4 findings

1. **Malformed owner reply — not closed. MEDIUM.** Telemetry now counts it, but breaker still records success before validation. [`platform-tenants.service.ts:393`](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:393), [`execute.ts:85`](E:/vw/review-routes/libs/internal-rpc/src/execute.ts:85), [`circuit-breaker.ts:55`](E:/vw/review-routes/libs/internal-rpc/src/circuit-breaker.ts:55). Every malformed reply clears accumulated breaker failures. No alert consumes the command-failure counter.

2. **Non-total policies — genuinely closed.** Both are exact `Record<DownstreamFailureKind, boolean>` literals with no cast, fallback, or index signature. [`platform-tenants.service.ts:569`](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:569), [`platform-tenants.service.ts:615`](E:/vw/review-routes/services/api-gateway/src/api/platform/platform-tenants.service.ts:615).

3. **Inert prebuild — genuinely closed.** Real hook restored at [`package.json:11`](E:/vw/review-routes/services/api-gateway/package.json:11), byte-identical to round 3 commit `4404d20c`.

### A. Shared `call()`

All five callers retain correct validators: list array at line 169; create keys at 209; get keys at 227; approve keys including `approvedBy` at 258; operation keys plus `stepResults` at 285. Valid results and pre-existing upstream failures retain behavior. `MalformedOwnerReplyError` remains a `BadGatewayException`; `failUpstream` falls through and `throwRpcHttpException` rethrows the same instance at [`rpc-http-error.ts:133`](E:/vw/review-routes/services/api-gateway/src/common/rpc-http-error.ts:133). Static wire behavior remains identical. New test checks class, status, and substring—not byte equality through `ProblemDetailsFilter`.

### B. Breaker decision

Not opening/resetting the breaker is wrong here. Arithmetic reason is circular: success fires only because validation remains outside `executeInternalRpc`’s operation boundary. A response-validator/transform hook could validate before line 85, producing one verdict rather than success-then-failure. Policy reason is materially false: `stepResults` is mandatory in the shared contract at [`tenancy-commands.ts:175`](E:/vw/review-routes/libs/contracts/src/tenancy-commands.ts:175) and tenancy always emits an array at [`tenancy.service.ts:623`](E:/vw/review-routes/services/tenancy/src/tenancy.service.ts:623). `approvedBy` is optional only on the general pre-approval aggregate; `approveTenant` always returns a nonblank value at [`tenancy.service.ts:187`](E:/vw/review-routes/services/tenancy/src/tenancy.service.ts:187). Genuine garbage gets no shedding, resets prior failures, and triggers no alert. Prefer validation before `recordSuccess`, with per-command breaker scope if shared-breaker blast radius is unacceptable.

### C. Total policies

Confirmed. Adding one union member creates one missing required property in each object literal, yielding TS2741 at the shifted declaration lines 570 and 616. No `as`, default lookup, fallback, or open index signature defeats exhaustiveness.

### D. Prebuild and races

`prebuild` is a real pnpm lifecycle hook and matches round 3 exactly. Current inventory confirms five build hooks—api-gateway, analytics, IAM, LPR, policy-audit—and two test hooks—api-gateway and LPR—writing shared library outputs. Both stated races are accurate. Documentation provenance is not; see LOW finding below.

### E. Eleven-row table

401 and owner-stated 408 correctly classify as `call-refused`: command failure, breaker false. The 408 proves tenancy answered; the real timeout is locally generated after no answer and correctly classifies `owner-fault`. 409 is correctly an expected domain refusal, matching 404 policy. Owner 500 and real timeout correctly count for both consumers. Malformed reply correctly counts as a command failure, but its breaker classification remains wrong for reasons above.

### F. Counts

904 → 918 arithmetic is exact: six new rows × two generated tests = 12, plus two standalone tests = 14. Source-level `it()` count rises 37 → 39 because table rows generate tests dynamically. Diff deletes no assertion and weakens none; deletions are comments and `reject` → `arrange` renames. Jest unavailable here, so 918 remains reported rather than independently rerun.

### G. Scope

Confirmed. `git show --stat 35a6fca3` contains exactly:

- `docs/.../contract-requests/l1-4.md`
- `services/api-gateway/package.json`
- `platform-tenants.service.spec.ts`
- `platform-tenants.service.ts`

Detached HEAD clean at `35a6fca355a32a0c52538fee374f1714fd8d8c86`.

### New finding

**LOW — contract request misstates provenance.** [`l1-4.md:6`](E:/vw/review-routes/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-4.md:6) says five *other* packages already use the workaround; only four others do. [`l1-4.md:56`](E:/vw/review-routes/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-4.md:56) says all five predate this lane, but api-gateway’s hooks were introduced by this lane in `4404d20c`. Correct statement: race pattern pre-existed in four services; this lane widened it to five.

### What 918 passing tests do not prove

- Actual 918 execution in this detached worktree; no `node_modules`.
- Malformed 502’s exact serialized body through `ProblemDetailsFilter`.
- Malformed telemetry on create and approve specifically; direct counter test covers list/get/operation.
- Real Nest TCP interoperability with the tenancy process.
- Breaker correctness under mixed transport failures and malformed replies.
- Alerting or load shedding for persistent malformed replies.
- Clean-worktree prebuild execution or safety of concurrent shared-`dist` writers.
- Committed mutation coverage for future `DownstreamFailureKind` additions.
- Live Mongo, real operator OIDC session, runtime rollout, or staging behavior.

