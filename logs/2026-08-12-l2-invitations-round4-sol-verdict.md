# `codex gpt-5.6-sol` verdict - `mtp/l2-invitations` round 4 (`cd8e3312`)

Read-only, xhigh, from `E:/vw/review-l2-inv` detached and pinned at `cd8e3312`.
Prompt: `E:/vw/.review-scratch/rereview-l2-invitations-round4.md` (9,589 chars).
Full run log: `E:/vw/.review-scratch/l2-invitations-round4-verdict.txt` (1,472,855 bytes).

**Execution limits, stated by sol:** no `node_modules`, so jest/tsc/eslint/prettier were not
run. Docker could not be re-run - the daemon pipe was permission-denied. No round-4 archive
directory existed. **The commit body says "Seven mutation proofs" while the round-4 report
claimed eight, and no reds were archived - so the mutation executions are unverified.**
Static declarations moved 28 -> 34 tests, consistent with 250 -> 256, but no archived
256-test run exists.

## Verdict

block

## Findings

### HIGH

1. First invitations can delete accounts this service does not own. `createUser` adopts any same-email account after a 409 and reports `created:false`; `invite` then recycles every `created:false` account without requiring an existing invitation row. Thus an account created by `iam.users.create` or another service with `UPDATE_PASSWORD` outstanding can be deleted and assigned a new UUID. Binding checks do not establish ownership or cover other references. Deletion is correct only for a proven invitation-owned shell; that proof is absent. [keycloak-admin.service.ts:506](E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:506), [tenant-invitation.service.ts:206](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:206), [tenant-invitation.service.ts:271](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:271), [iam.controller.ts:407](E:/vw/review-l2-inv/services/iam/src/iam.controller.ts:407)

2. The authorization guard is a check-then-delete race. After `countDocuments` returns zero, a concurrent `upsertBinding` can commit before either Keycloak deletion. The account is then deleted with a live binding pointing at its old UUID. Read failures fail closed, but concurrent writes do not. [tenant-invitation.service.ts:388](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:388), [tenant-invitation.service.ts:369](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:369), [tenant-invitation.service.ts:582](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:582), [iam.service.ts:1681](E:/vw/review-l2-inv/services/iam/src/domain/iam.service.ts:1681)

3. Revoke exposes `revoked` before enforcement has succeeded. The row transitions first and the account is deleted afterward. A crash or failed delete leaves the link potentially live, while `status` short-circuits on the stored non-pending state and reports `revoked` without rechecking enforcement. Explicitly repeating revoke re-drives deletion, but there is no `revoking` state or reconciler. This is a false security state, not merely a transient failure. [tenant-invitation.service.ts:567](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:567), [tenant-invitation.service.ts:570](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:570), [tenant-invitation.service.ts:468](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:468)

4. Exact-role convergence still fails for the empty requested set. The internal route permits omitted or empty `roles`; IAM converts omission to `[]`; `assignRealmRoles` immediately returns for an empty array and never removes existing product roles. Therefore `iam.users.create` can answer success while retaining privileges outside the requested set. Non-empty convergence is byte-identical and does remove extras. [iam-bootstrap.controller.ts:71](E:/vw/review-l2-inv/services/api-gateway/src/api/internal/iam-bootstrap.controller.ts:71), [iam.controller.ts:414](E:/vw/review-l2-inv/services/iam/src/iam.controller.ts:414), [iam.controller.ts:635](E:/vw/review-l2-inv/services/iam/src/iam.controller.ts:635), [keycloak-admin.service.ts:659](E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:659)

5. The seeded-address collision is reachable and HIGH. A pending invitation created before a later hook run—or before a seed username is changed to that address—is found through the email fallback, overwritten with `requiredActions:[]`, and then classified as accepted solely because that action disappeared. If the seeded account already predates the invitation, the invite instead refuses as already accepted; that does not eliminate the later-hook schedule. [keycloak-prod-bootstrap.yaml:640](E:/vw/review-l2-inv/deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml:640), [keycloak-prod-bootstrap.yaml:644](E:/vw/review-l2-inv/deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml:644), [keycloak-prod-bootstrap.yaml:667](E:/vw/review-l2-inv/deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml:667), [tenant-invitation.service.ts:486](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:486)

   The only configured target preserves existing passwords, so its collision does not apply the shared password; false acceptance still occurs. The chart default permits the password-reset half. [veyviz-staging-premium-shared-cost.yaml:1017](E:/vw/review-l2-inv/deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml:1017), [values.yaml:903](E:/vw/review-l2-inv/deploy/helm/veyviz-hub/values.yaml:903)

   “L2 cannot defend” is too absolute. L2 cannot prevent the hook mutation without deploy data, but it can fail closed for this exact shape: invitation creation writes `emailVerified:false`, while the hook writes `emailVerified:true` plus profile fields. IAM could read and retain that ownership state—or another invitation marker—instead of treating action absence alone as acceptance. [keycloak-admin.service.ts:482](E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:482), [keycloak-prod-bootstrap.yaml:637](E:/vw/review-l2-inv/deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml:637)

### MEDIUM

1. Crash recovery still strands the final allowed resend. Recovery bypasses the bound only when `createUser` reports `created:true`. If a resend creates the replacement and crashes after creation but before restamp/mail, the next call adopts that replacement as `created:false`; its incremented count exceeds the bound and it refuses. The same defect exists after restamp but before mail. Ordinary resends remain bounded, but “the next invitation repairs the inert account” is false at the cap. [tenant-invitation.service.ts:223](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:223), [tenant-invitation.service.ts:224](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:224), [tenant-invitation.service.ts:295](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:295), [tenant-invitation.service.ts:371](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:371)

### LOW

1. The test commentary still records a false “kind test double” incident. Round 3’s stateful fake already made B’s create set the shared account live and made A’s subsequent create adopt it. The missing ingredient was the schedule test, not a new double. The current comments claim the opposite. [tenant-invitation.service.spec.ts:99](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.spec.ts:99), [tenant-invitation.service.spec.ts:419](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.spec.ts:419)

2. The model documentation still says every resend adds another redeemable link and that `resendCount` bounds simultaneous links, contradicting the implemented recycle mechanism and service documentation. [iam-invitation.model.ts:44](E:/vw/review-l2-inv/services/iam/src/models/iam-invitation.model.ts:44), [iam-invitation.model.ts:46](E:/vw/review-l2-inv/services/iam/src/models/iam-invitation.model.ts:46)

## Round-4 claims

- Original A/B schedule: fixed. The recycle restamp advances `rev`, updates `record.rev`, and only one caller can mail. Three callers reduce to the same single CAS winner. [tenant-invitation.service.ts:284](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:284), [tenant-invitation.service.ts:295](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:295)
- Role ordering: fixed for invitations. Creation carries no roles; convergence occurs after claim and recycle. [tenant-invitation.service.ts:206](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:206), [tenant-invitation.service.ts:301](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:301)
- Required binding injection: verified. It is required and registered. [tenant-invitation.service.ts:164](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:164), [iam.module.ts:50](E:/vw/review-l2-inv/services/iam/src/iam.module.ts:50)
- Store sweep: no additional undeclared UUID-keyed pre-sign-in authority store found. Legal acceptance is declared; mobile stores require an authenticated principal; audit/outbox records are historical rather than live authority.
- No-credential rule: passed for the invitation path. It sends only `UPDATE_PASSWORD`; no human credential payload, password generation/storage/mail, reset-password call, or token/link/email logging was found. [keycloak-admin.service.ts:484](E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:484), [tenant-invitation.service.ts:307](E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:307)
- Bare-success LOW: fixed. No remaining bare `success:true` occurs in the three named returns.

The round-3-double correction holds explicitly: this was not another kind-double incident.

## Declared ceilings

| Ceiling | Ruling |
|---|---|
| Failed revoke leaves `revoked` while link may work | **BLOCKING** — externally visible state claims enforcement that did not occur. |
| Human accepts during resend’s narrow re-read/delete window | **ACCEPTABLE** — revoke/resend wins the concurrent generation; recovery is immediate through the fresh link, though disruptive. |
| Binding requires manual removal before resend/revoke | **BLOCKING as implemented** — the refusal policy is acceptable, but the guard races binding insertion. |
| Legal acceptance remains against the retired UUID | **ACCEPTABLE** — historical acceptance should not be migrated to a new identity; ownership boundary is documented. |
| Lost-race inert account repaired by next invite | **BLOCKING** — false at the resend cap. |
| No cooldown; four mails can leave in one second | **ACCEPTABLE** — finite window cap and internal authentication make this an explicit operational tradeoff. |
| Zero callers and protected-route refusal | **ACCEPTABLE / honestly documented** — not used in the verdict. [l2-5.md:8](E:/vw/review-l2-inv/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-5.md:8), [l2-5.md:282](E:/vw/review-l2-inv/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l2-5.md:282) |

## Evidence and execution limits

- Probe bodies are now honest. The recycle probe issues and redeems the fresh rebuilt-account link. The revoke probe explicitly re-enables before redeeming. [keycloak-recycle-probe.mjs:141](E:/vw/.review-scratch/l2inv-r3/keycloak-recycle-probe.mjs:141), [keycloak-recycle-probe.mjs:144](E:/vw/.review-scratch/l2inv-r3/keycloak-recycle-probe.mjs:144), [revoke-probe.mjs:50](E:/vw/.review-scratch/l2inv-r3/revoke-probe.mjs:50), [revoke-probe.mjs:51](E:/vw/.review-scratch/l2inv-r3/revoke-probe.mjs:51)
- Docker could not be rerun: the daemon pipe was permission-denied.
- No round-4 archive directory was present.
- Archived evidence verifies IAM round 3 at 23 suites / 250 tests and gateway at 116 suites / 923 tests. [iam-final.log:119](E:/vw/.review-scratch/l2inv-r3/iam-final.log:119), [agw-after.log:468](E:/vw/.review-scratch/l2inv-r3/agw-after.log:468)
- Static declarations changed from 28 to 34 tests, consistent with 250→256, but no archived 256-test run exists.
- Eight new test bodies and two replacements are present. Recorded mutation failures were not archived; the commit itself says “Seven mutation proofs,” so the claimed eight recorded reds are unverified.
- Per instruction, I did not attempt Jest, `tsc`, ESLint, or Prettier without `node_modules`. `git diff --check` was clean.
- Detached tree remained clean; no files were edited.
