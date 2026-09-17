# `codex gpt-5.6-sol` verdict - `mtp/l2-invitations` round 3 (`65b1c1ef`)

Read-only, xhigh, from `E:/vw/review-l2-inv` detached and pinned at `65b1c1ef`.
Prompt: `E:/vw/.review-scratch/rereview-l2-invitations-round3.md` (11,878 chars).
Full run log: `E:/vw/.review-scratch/l2-invitations-round3-verdict.txt` (3,661,379 bytes).

**Orchestrator note, recorded before the verdict so nobody reads HIGH 1 as a lane defect:**
HIGH 1 is a scoping artifact of MY prompt, not a finding against this lane. I wrote the
credential prohibition as platform-wide ("any such path alone requires `block`"), and sol
correctly applied my own words to `keycloak-prod-bootstrap.yaml`, the deploy-time hook that
has created users with a `credentials` block since long before this programme. That hook is
already recorded in `context/CURRENT_TASK.md`, and pack-04 WI-6 exists specifically to stop
it applying to saga-provisioned tenants. It is real and it is tracked - it is not this
lane's, and it must not be closed by this lane. HIGH 2, 3 and 4 ARE this lane's, and all
three are genuine.

## Verdict

block

### Findings

- HIGH — The absolute credential rule is violated. The active Keycloak bootstrap creates accounts with a `credentials` password block, then calls `/reset-password` with the password. It runs as a post-install/post-upgrade hook. This is outside `TenantInvitationService`, but the stated rule was platform-wide: any such path alone requires `block`. [bootstrap hook:651](/E:/vw/review-l2-inv/deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml:651), [bootstrap hook:680](/E:/vw/review-l2-inv/deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml:680), [bootstrap hook:912](/E:/vw/review-l2-inv/deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml:912)

- HIGH — Recycling does not guarantee one live link. Concrete schedule: caller A claims rev R+1 and deletes UUID A; caller B creates UUID B and pauses before CAS; caller A’s recreate receives 409 and adopts B; A restamps R+1 without incrementing `rev` and mails link 1; B’s CAS still matches R+1, B skips recycling because its earlier create returned `created:true`, and mails link 2. Both links target B and remain valid. The real driver explicitly treats 409 as adoption; the test double assumes the post-delete caller creates the replacement itself. [invitation service:242](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:242), [invitation service:246](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:246), [Keycloak driver:475](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:475), [Keycloak driver:489](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:489), [test double:113](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.spec.ts:113)

- HIGH — A refused or losing resend can still rewrite a live administrator’s roles. `createUser()` converges roles before `assertNotAlreadySetUp` and before the invitation CAS. Thus a stale `pending` row can cause an already-working account’s roles to be stripped or changed, after which the call returns `invitation_already_accepted` and the aggregate retains its old role. Concurrent losers have the same pre-CAS side effect. [invitation service:189](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:189), [invitation service:199](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:199), [invitation service:217](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:217), [Keycloak driver:500](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:500), [exact role convergence:628](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:628)

- HIGH — The destructive TOCTOU is not merely narrower. It can delete an account immediately after the human completes setup. The claim that no UUID-keyed state can exist before sign-in is false: an authenticated administrator can POST a binding for any nonblank `principalId`; IAM checks the role but never verifies the principal or a prior sign-in. The Helm hook also writes bindings directly from newly created subjects. Recycling can therefore orphan real authorization state today. [declared TOCTOU:334](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:334), [binding route:410](/E:/vw/review-l2-inv/services/api-gateway/src/api/iam/iam.controller.ts:410), [binding validation:1580](/E:/vw/review-l2-inv/services/iam/src/domain/iam.service.ts:1580), [binding write:1681](/E:/vw/review-l2-inv/services/iam/src/domain/iam.service.ts:1681), [bootstrap binding writer:763](/E:/vw/review-l2-inv/deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml:763)

- MEDIUM — Crash recovery is falsely documented. If the fourth permitted send claims `resendCount:3`, deletes the account, and replacement creation fails, the next call computes 4 and returns `invitation_resend_limit` before attempting recovery. The tenant is stranded until expiry or out-of-band intervention. [resend bound:183](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:183), [row claim:202](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:202), [incorrect recovery claim:284](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:284)

- MEDIUM — Revoke does not revoke the token; it only disables the account. The repository contains a normal post-upgrade writer that sets seeded accounts back to `enabled:true` and clears required actions. Re-enabling before token expiry restores redeemability, so the user-visible meaning of “revoked invitation” is not maintained. [revoke:433](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:433), [disable call:445](/E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:445), [bootstrap re-enable:633](/E:/vw/review-l2-inv/deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml:633)

- LOW — The `as const` correction was applied only to `deleteUser`. Identical bare-success returns remain in `logoutOwnSessions` and `performMutation`, despite the file’s own warning that this prevents discriminated-union narrowing. [Keycloak driver:348](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:348), [Keycloak driver:368](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:368), [Keycloak driver:728](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:728), [warning:990](/E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:990)

### Declared ceilings

| Ceiling | Ruling |
|---|---|
| Setup-vs-delete TOCTOU | **BLOCKING** — destructive and can orphan current bindings. |
| Crash between DELETE and create | **BLOCKING** — not always re-drivable because the resend bound is checked first. |
| Lost restamp race/inert account | **BLOCKING** — the non-incrementing restamp permits the duplicate-link schedule and can leave aggregate/Keycloak ownership divergent. |
| Future invite-time principal binding | **BLOCKING** — arbitrary pre-sign-in bindings are already writable today. |
| Revoke’s conditional guarantee | **BLOCKING** — “revoked” does not mean the link is dead. |
| No cooldown | **ACCEPTABLE** — documented, operator-only, capped at four sends. |
| Commands/routes have no caller | **ACCEPTABLE** for this lane; honestly documented at [l2-5.md:6](/E:/vw/review-l2-inv/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-5.md:6). |
| Realm role grants no product permission | **ACCEPTABLE** for this lane; honestly documented at [l2-5.md:211](/E:/vw/review-l2-inv/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-5.md:211). |

### Verification

The Keycloak premise itself is sound: the action token uses the user UUID, validation checks the user before handling the token, and account creation does not reuse a supplied representation ID. [UserResource.java](https://github.com/keycloak/keycloak/blob/24.0.4/services/src/main/java/org/keycloak/services/resources/admin/UserResource.java), [LoginActionsService.java](https://github.com/keycloak/keycloak/blob/24.0.4/services/src/main/java/org/keycloak/services/resources/LoginActionsService.java), [UsersResource.java](https://github.com/keycloak/keycloak/blob/24.0.4/services/src/main/java/org/keycloak/services/resources/admin/UsersResource.java). The defect is orchestration around that primitive.

The probe script was reachable, but Docker API access was denied, so I could not rerun it. Its executable body checks the control, old-link-before-delete, old-link-after-delete, replacement UUID, and old-link-after-recreate cases. Despite its header, it does not issue or redeem a fresh post-recreation link. [probe:110](/E:/vw/.review-scratch/l2inv-r3/keycloak-recycle-probe.mjs:110), [probe:129](/E:/vw/.review-scratch/l2inv-r3/keycloak-recycle-probe.mjs:129)

My suite reruns could not start because this detached tree has no `node_modules`: IAM produced no `Test Suites:`/`Tests:` lines because `jest` was missing; gateway failed in pretest because `tsc` was missing; `tsc --noEmit` likewise could not run. Existing complete artifacts show:

- Round 3 IAM: `Test Suites: 23 passed, 23 total`; `Tests: 250 passed, 250 total`. [iam-final.log:119](/E:/vw/.review-scratch/l2inv-r3/iam-final.log:119)
- Round 3 gateway: `Test Suites: 116 passed, 116 total`; `Tests: 923 passed, 923 total`. [agw-after.log:468](/E:/vw/.review-scratch/l2inv-r3/agw-after.log:468)
- Round 2 IAM final: `23 passed, 23 total`; `246 passed, 246 total`. [round-2 IAM:102](/E:/vw/.review-scratch/l2inv-r2-iam-final.log:102)
- Round 2 gateway final: `116 passed, 116 total`; `923 passed, 923 total`. [round-2 gateway:386](/E:/vw/.review-scratch/l2inv-r2-gw-after.log:386)

The current tree contains exactly 23 IAM and 116 gateway spec files, so those artifacts are full-suite counts. The module-load mechanism is real—Jest can fail a suite before registering any test—but it does not invalidate the archived round-2 final runs.
