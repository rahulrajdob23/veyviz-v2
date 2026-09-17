# l2-invitations round 6 — codex gpt-5.6-sol verdict (read-only, xhigh)

Lane tip reviewed: 4eb4bbc1 · worktree E:/vw/review-l2-inv (detached, pinned) · 2026-08-12
Raw run: E:/vw/.review-scratch/l2-invitations-round6-verdict.txt (2,378,921 bytes)
Completed on the third attempt; two prior foreground runs were killed at the launcher timeout.

## Verdict

block

### Findings

- **HIGH — Failed-delete cleanup can erase the only orphan evidence.** `deleteUser()` maps a lost/failed response to failure, but that does not prove the deletion did not land. The caller then unconditionally removes the candidate. A late binding can therefore commit against a deleted UUID with nothing left for `status` to inspect. The unfenced `$addToSet`/`$pull` pair is also not concurrency-safe: an older failed generation can pull the same UUID recorded by a newer successful generation. [keycloak-admin.service.ts:500](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:500), [tenant-invitation.service.ts:489](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:489), [tenant-invitation.service.ts:535](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:535), [tenant-invitation.service.ts:544](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:544)

- **HIGH — Detection remains non-guaranteed.** The first later `status` immediately retires every zero-count candidate. If the binding transaction is still open, it can commit after that removal and remain invisible forever. The 60-second default does not close this because candidates carry no timestamp or grace period. This remains the round-5 blocking property, not guaranteed eventual detection. [tenant-invitation.service.ts:565](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:565), [tenant-invitation.service.ts:587](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:587), [tenant-invitation.service.ts:591](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:591), [tenant-invitation.service.ts:743](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:743)

- **MEDIUM — `orphanCandidateUserIds` is unbounded stored work.** Every recycle records another UUID, the destructive-path sweep deliberately retains settled candidates, and only a later `status` prunes them. That status performs one serial `countDocuments` per entry. [iam-invitation.model.ts:107](/E:/vw/review-l2-inv/services/iam/src/models/iam-invitation.model.ts:107), [tenant-invitation.service.ts:498](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:498), [tenant-invitation.service.ts:586](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:586)

- **LOW — The loud-driver archive claim is not fully self-contained.** The diagnostic exists in the driver, but `greencheck.txt` contains only the successful Jest output; no archived malformed-target transcript exists. [greencheck.mjs:64](/E:/vw/.review-scratch/l2inv-r6/greencheck.mjs:64), [greencheck.txt:59](/E:/vw/.review-scratch/l2inv-r6/greencheck.txt:59)

### Rulings

- Marker forgeable by realm admin: **ACCEPTABLE** trust ceiling.
- Unconverged realm refusing fail-closed: **ACCEPTABLE** operational ceiling.
- Eventual/no-read orphan detection: **BLOCKING**.
- One problem reported per read: **ACCEPTABLE**.
- Unbounded candidate list: **BLOCKING**.
- Unfenced candidate add/pull: **BLOCKING**.
- `recyclingUserId` foreign-account adoption: **closed**.
- Lost-create-response recovery: **closed**.
- Orphan bindings unrepaired: **still BLOCKING** because detection remains lossy.

The marker is otherwise sound: it is create-only, 409 cannot stamp an adopted account, positive parsing is now tested, and profile convergence preserves other declarations while replacing only its own. [keycloak-admin.service.ts:557](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:557), [keycloak-provisioner.service.ts:450](/E:/vw/review-l2-inv/services/iam/src/domain/keycloak-provisioner.service.ts:450), [keycloak-provisioner.service.ts:463](/E:/vw/review-l2-inv/services/iam/src/domain/keycloak-provisioner.service.ts:463)

The credential boundary remains intact: no human credential body, reset-password call, password generation/storage/logging/mailing, or token/link/email value in log calls was found.

I verified all 22 mutation logs contain real Jest failures and stack traces; the count correction is also right: 272 → 278 → 279. I could not rerun Jest, TypeScript, or builds because this checkout has no `node_modules`. No files were changed.
