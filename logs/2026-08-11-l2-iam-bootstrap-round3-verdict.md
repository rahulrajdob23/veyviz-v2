# mtp/l2-iam-bootstrap - round-3 cross-engine re-review (codex sol, read-only, xhigh)

Run 2026-08-11 from E:/vw/l2-identity against tip 00b38ae5. Verdict: changes-required.
HIGH closed, caller-controlled fence closed, one MEDIUM not closed, two new MEDIUM.

## Verdict: `changes-required`

HIGH fence closed. Caller-controlled fence closed. Permanent-duplicate MEDIUM not closed on real session path. Two new MEDIUM defects found.

## Round-2 findings

| Finding | Status | Evidence |
|---|---|---|
| HIGH — revision fence skipped on `unchanged` | Genuinely closed | Revision participates in `plannedOutcome` at [tenant-role-bootstrap.service.ts:493](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:493); caller passes it at [tenant-role-bootstrap.service.ts:235](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:235). Atomic role filter remains at [iam.service.ts:1320](/E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:1320). |
| MEDIUM — caller-controlled fence | Genuinely closed | Fence read only from fifth argument at [iam.service.ts:1210](/E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:1210) and [iam.service.ts:1279](/E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:1279). Only bootstrap supplies it at [tenant-role-bootstrap.service.ts:247](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:247). |
| MEDIUM — permanent duplicate reported retryable | Not closed | New `BadRequestException` at [iam.service.ts:1335](/E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:1335) is erased by transaction wrapper at [live-reader-security-outbox.service.ts:168](/E:/vw/l2-identity/services/iam/src/domain/live-reader-security-outbox.service.ts:168), especially lines 185–187. Bootstrap then returns retryable `roleConvergeFailed` at [tenant-role-bootstrap.service.ts:269](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:269). |
| MEDIUM — duplicated aggregate-ID grammar | Report-only | Duplication remains at [tenant-role-bootstrap.service.ts:153](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:153). Request recorded at [l2-3.md:12](/E:/vw/l2-identity/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-3.md:12). |

## A–G

**A. HIGH closure:** Closed for named invariant. Once successor stamps both roles with revision 7, any lower writer—regardless of differing permissions—fails the atomic role write before permission deletion/insertion. Revision equality also forces repair of unchanged permissions and split stamps. Two roles remain separate transactions: death between writes leaves temporary split state, but no successor success; lease recovery re-runs and repairs it. This is convergence, not aggregate atomicity.

**B. E11000/session reasoning:** MongoDB confirms a server-side duplicate-key error can end a transaction before explicit abort, so sessionless read does not miss this transaction’s own committed writes—there are no writes before the failing role operation, and aborted writes are discarded. [MongoDB transaction semantics](https://www.mongodb.com/docs/manual/core/transactions/index.html). Installed driver also documents this at [sessions.ts:695](/E:/vw/l2-identity/node_modules/.pnpm/mongodb@6.20.0_socks@2.8.7/node_modules/mongodb/src/sessions.ts:695). But verdict propagation fails: `withSecurityTransaction` replaces both `BadRequestException` and `ConflictException` with `SecurityEnforcementIncompleteError`. Permanent collision remains retryable. Sessionless re-read is also TOCTOU: delete the conflicting role after E11000 but before line 1352; read returns null and code declares a now-resolvable collision terminal. Same race exists after transaction abort because locks are released.

**C. Fence movement:** Complete. Three production call paths found: controller [iam.controller.ts:307](/E:/vw/l2-identity/services/iam/src/iam.controller.ts:307), demo bootstrap [iam.service.ts:952](/E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:952), authoritative bootstrap [tenant-role-bootstrap.service.ts:247](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.ts:247). First two pass four arguments; only authoritative bootstrap passes fifth. Payload construction explicitly ignores `input.entitlementRevision`.

**D. Sequential-overlap test:** Sound for stale-after-success fence property. Pre-success versus post-success role snapshot does not affect CAS filter; both force a write because revision differs. Real timing is unnecessary for that invariant. Fake avoids alias trap: update builds and stores a new object at [tenant-role-bootstrap.service.spec.ts:152](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:152), while `listRoles` spreads snapshots. Test does not prove multi-role atomicity or live transaction error propagation.

**E. Fake second index:** Compound constraint model itself honest: same tenant plus same name plus different ID raises one E11000 and performs no mutation at [tenant-role-bootstrap.service.spec.ts:136](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:136). A simultaneous ID-and-name collision also yields one failure; index-selection order is irrelevant because implementation ignores error metadata. End-to-end harness remains dishonest for terminal classification because it constructs `IamService` without the transaction wrapper at [tenant-role-bootstrap.service.spec.ts:220](/E:/vw/l2-identity/services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:220).

**F. Test-count honesty:** Round-3 spec diff contains exactly 147 additions, zero deletions. Four new nontrivial tests match claims. No existing assertion removed or weakened. Static evidence supports 200→204. Actual 204/22 and tenancy 214 counts remain execution-unverified.

**G. Contract request:** Part 1 coherent and correctly routed to L0. Part 2 facts and files are real, but ownership is misstated: [l2-3.md:5](/E:/vw/l2-identity/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-3.md:5) assigns all `tools/**` to L10, while canonical matrix assigns only specific tool paths at [delivery/README.md:91](/E:/vw/l2-identity/docs/platform/multi-tenant-provisioning/delivery/README.md:91); `tools/architecture/**` is explicitly unresolved at [l7-1.md:124](/E:/vw/l2-identity/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l7-1.md:124). Scanner blind spot is existing HIGH class-3 governance work. Separate request/tracking entry warranted; current folding understates owner and severity.

## New round-3 findings

- **MEDIUM — sessionless E11000 re-read is racy.** [iam.service.ts:1352](/E:/vw/l2-identity/services/iam/src/domain/iam.service.ts:1352). Concurrent deletion/replacement between duplicate error and read can invert terminal/retryable verdict.
- **MEDIUM — contract request assigns an unresolved path owner and folds HIGH gate work into MEDIUM grammar work.** [l2-3.md:5](/E:/vw/l2-identity/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-3.md:5).

No new HIGH code finding.

## Execution gaps

Could not verify Jest counts, builds, tenancy count, mutation runs, or real Mongo replica-set interleavings. No tests run per instruction. Worktree remained clean; no files changed.
