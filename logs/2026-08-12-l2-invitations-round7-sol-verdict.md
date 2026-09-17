# l2-invitations round 7 — codex gpt-5.6-sol verdict (read-only, xhigh)

Lane tip reviewed: b6acd6b4 · E:/vw/review-l2-inv (detached, pinned) · 2026-08-12 · verdict: block
Raw run: E:/vw/.review-scratch/l2-invitations-round7-verdict.txt (989,787 bytes)

## Verdict

block

## Findings

- **[HIGH] HIGH 1 remains open: read-back separates outcomes only at one instant.** `readUserAccount()` and `$pull` remain separate operations. Schedule: failed delete → read finds account → account deleted elsewhere → candidate pulled → late binding commits. No evidence survives. Confirmation narrowed lost-response handling but did not make deletion evidence safe. [tenant-invitation.service.ts:1155](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:1155)

- **[HIGH] HIGH 1b remains open: `(userId, recordedAt)` is not an identity.** Tests deliberately prove two attempts can receive the same pair, while `$pull` removes every matching element. Two same-millisecond callers can both push `(u,t)`; failed caller reads account present and pulls `(u,t)`, removing successful caller’s entry too; successful caller then deletes; late binding becomes untraceable. `$push` preserves duplicates but cannot make them independently addressable. Add unique attempt ID. [tenant-invitation.service.ts:629](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:629), [tenant-invitation.service.ts:1157](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:1157), [tenant-invitation.service.spec.ts:885](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.spec.ts:885)

- **[HIGH] Sweep cross-product is exact only over its stale snapshot, not current row.** `$in(userIds) × $in(stamps)` can match an unobserved concurrent entry. Example: two attempts generate identical `(u,t)`; one push lands; second push is delayed past grace and lands between sweep read and pull. Pull removes second entry despite never counting it. Clock skew or rollback creates same class. Claim “entry written after read has stamp in neither list” is not guaranteed. [tenant-invitation.service.ts:735](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:735)

- **[HIGH] HIGH 2 remains open: five-minute grace narrows one race but is not proof.** MongoDB’s limit is configurable and expiration uses periodic cleanup, while IAM reads neither configured value nor transaction expiry. [MongoDB server-parameter documentation](https://www.mongodb.com/docs/manual/reference/parameters/#mongodb-parameter-param.transactionLifetimeLimitSeconds). More fundamentally, `upsertBinding` accepts any nonblank principal ID and has no destroyed-principal fence; a new binding can start after retirement. No finite wait proves that no future orphan write can occur. [tenant-invitation.service.ts:117](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:117), [iam.service.ts:1608](E:/vw/review-l2-inv/services/iam/src/domain/iam.service.ts:1608), [iam.service.ts:1658](E:/vw/review-l2-inv/services/iam/src/domain/iam.service.ts:1658)

- **[HIGH] No-reader refusal does not clear round-6 blocker.** Only `status()` sweeps candidates. Untouched rows receive no detection, notification, or repair. Existing adaptive-poller pattern makes one reconciler covering candidates, audit debt, and `revoking` rows a sensible implementation shape; shared scope is not reason to omit all three. A focused reconciler would not falsely close other gaps if those remain documented. [tenant-invitation.service.ts:890](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:890), [live-reader-security-outbox.dispatcher.ts:48](E:/vw/review-l2-inv/services/iam/src/domain/live-reader-security-outbox.dispatcher.ts:48)

- **[MEDIUM] Bound is fail-closed sequentially but not atomic.** Code reads count, checks `< 8`, then performs unconditional `$push`. Concurrent callers can all observe seven and push past eight. At the cap, only this invitation/address is stuck: recycle and revoke refuse. Unbound entries recover after grace plus another read; count failures recover after dependency recovery; real orphan bindings require an authorized operator to delete/recreate them. First-admin invitation can therefore block tenant onboarding. [tenant-invitation.service.ts:615](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:615), [tenant-invitation.service.ts:626](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:626), [tenant-invitation.service.ts:638](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:638)

- **[LOW] Mutation archive overstates two proofs.** M7 leaves the sweep intact and only suppresses returned orphan reporting; its red result does not prove “status does not sweep.” M13 proves refusal propagation through `recycleAccount` only, not `killAccount`. M9/M10/M11 each redden their individual mutation but never compose duplicate stamps with exact-pair pull—the blocking schedule above. [proofs.mjs:134](E:/vw/.review-scratch/l2inv-r7/proofs.mjs:134), [proofs.mjs:199](E:/vw/.review-scratch/l2inv-r7/proofs.mjs:199)

Round-6 disposition:

- Failed-delete evidence loss: **not closed; narrowed**.
- Unfenced add/pull: **not closed**.
- Lossy detection / unrepaired orphan bindings: **not closed; still blocking**.
- Unbounded candidate list: **sequential case closed; concurrent bound not closed**.
- Loud-driver self-check: **closed**. Both malformed-target and green-mutation modes archived.
- Credential boundary: **closed and intact**. No credential body, password creation/storage/mail, `/reset-password`, exposed token/link, or recipient address in logger calls. C1 and C2 redden their inserted violations. [keycloak-admin.service.ts:545](E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:545), [keycloak-admin.service.ts:617](E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:617), [tenant-invitation.service.ts:1242](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:1242)

Mutation ruling:

- **Yes:** M1–M6, M8–M12, M14, R1–R7, C1, C2.
- **No as labelled:** M7.
- **Partial:** M13—recycle caller only.
- All 23 logs are genuinely red; failures are targeted assertions, not missing-module noise.

Verification/process:

- Checkout clean and pinned at `b6acd6b4`.
- No root or IAM `node_modules`; no tests run here.
- Archive supports IAM 23/23 suites, 290/290 tests, and empty-success `tsc`.
- API Gateway failures are unchanged by this lane. Two Jest suites fail because `express` is undeclared. TS2349 is also pre-existing, but not caused by missing `express`; it comes from calling namespace-imported `supertest`. [app.e2e-spec.ts:3](E:/vw/review-l2-inv/services/api-gateway/test/app.e2e-spec.ts:3), [app.e2e-spec.ts:19](E:/vw/review-l2-inv/services/api-gateway/test/app.e2e-spec.ts:19)
- Hook handling acceptable here. Final-tree lint/format checks were reportedly run manually; commit subjects remain conventional and under 100 characters; `git diff --check` is clean. No redo required solely for `--no-verify`.
