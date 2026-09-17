# `codex gpt-5.6-sol` verdict - `mtp/l2-invitations` round 5 (`7d867f36`)

Read-only, xhigh, from `E:/vw/review-l2-inv` detached and pinned at `7d867f36`.
Prompt: `E:/vw/.review-scratch/rereview-l2-invitations-round5.md` (9,977 chars).
Full run log: `E:/vw/.review-scratch/l2-invitations-round5-verdict.txt` (1,009,715 bytes).

**It verified the mutation evidence rather than taking it: all 15 logs are non-empty actual
Jest failures, each with a failed-suite summary and a completed Jest invocation, and the
driver captures both streams and restores cleanly.** It could not run Jest, TypeScript or
builds (no `node_modules` anywhere) and could not re-run the Docker probe (daemon pipe access
denied).

**One claim it caught that the lane got wrong:** the archived `agw-tsc.log` is **red** at
`test/app.e2e-spec.ts:19`. Only the IAM typecheck is clean. The round-5 report said
"api-gateway `tsc --noEmit` clean".

## Verdict

block

- HIGH — Ownership still unproven. `recyclingUserId` records old UUID, but the gate accepts any current account whenever that field is truthy. Interleaving: service deletes old account; another writer creates same email; process retries; foreign account gets adopted and deleted. Model explicitly admits this window. This violates “prove ownership before destruction.” [tenant-invitation.service.ts:940](</E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:940>) [iam-invitation.model.ts:101](</E:/vw/review-l2-inv/services/iam/src/models/iam-invitation.model.ts:101>)

- HIGH — Post-delete recount cannot guarantee reporting. A binding transaction can start while account exists, remain uncommitted through both counts, then commit after recount. MongoDB hides transaction writes until commit; orphan then lands silently. UUID non-reuse makes residue fail-closed for privilege, but not reported or excluded as claimed. `[count, delete]` is not sole window. [tenant-invitation.service.ts:447](</E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:447>) [tenant-invitation.service.ts:503](</E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:503>) [iam.service.ts:1658](</E:/vw/review-l2-inv/services/iam/src/domain/iam.service.ts:1658>) [MongoDB transaction visibility](https://www.mongodb.com/docs/manual/core/transactions/)

- MEDIUM — Ambiguous first-create outcome strands onboarding. If Keycloak creates the user but POST response is lost—or process stops before row insertion—the call returns failure with no ownership row. Retry gets `created:false`, then `notOwned`; no automatic recovery remains. Distinct from deliberate `iam.users.create` → `iam.users.invite`. [keycloak-admin.service.ts:490](</E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:490>) [keycloak-admin.service.ts:527](</E:/vw/review-l2-inv/services/iam/src/clients/keycloak-admin.service.ts:527>) [tenant-invitation.service.ts:233](</E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:233>) [tenant-invitation.service.ts:944](</E:/vw/review-l2-inv/services/iam/src/domain/tenant-invitation.service.ts:944>)

- MEDIUM — API-gateway suite remains red from real dependency defect. Two specs runtime-import `express`; package declares only platform adapter, Swagger peer, and types. `express` must be a direct dev/runtime dependency for those imports. Owner: API-gateway package, apparently pre-existing—not L2 logic. Honest result: 114 suites passed, 2 failed to load, 920 tests passed; not a green 116-suite run. [main.spec.ts:1](</E:/vw/review-l2-inv/services/api-gateway/src/main.spec.ts:1>) [mobile-recording-export-proxy.service.spec.ts:1](</E:/vw/review-l2-inv/services/api-gateway/src/api/mobile/mobile-recording-export-proxy.service.spec.ts:1>) [package.json:26](</E:/vw/review-l2-inv/services/api-gateway/package.json:26>)

Marker ruling: probe proves an unmanaged marker is dropped under default profile. It does not prove markers impossible. Keycloak 24 supports realm-managed, admin-only profile attributes; its Admin API exposes `/users/profile`. Keycloak 24.0.4 update source also preserves existing attributes when PUT omits `attributes`. Probe’s Q2 starts with `marker:null`, so it cannot test whether hook PUT erases a stored managed marker. [Keycloak user-profile documentation](https://www.keycloak.org/docs/latest/server_admin/#understanding-managed-and-unmanaged-attributes), [Keycloak 24.0.4 UsersResource](https://github.com/keycloak/keycloak/blob/24.0.4/services/src/main/java/org/keycloak/services/resources/admin/UsersResource.java), [Keycloak 24.0.4 UserResource](https://github.com/keycloak/keycloak/blob/24.0.4/services/src/main/java/org/keycloak/services/resources/admin/UserResource.java)

`emailVerified` ruling: claim confirmed. Full form submission leaves `emailVerified:true` and a password credential; hook PUT also leaves `emailVerified:true` without credential. Credential discriminator closes HIGH 5 for current staging configuration.

Ceiling rulings:

- `recyclingUserId` foreign-writer adoption — BLOCKING.
- No `revoking` sweeper — ACCEPTABLE; failure remains visible and retryable.
- Lost send response bypasses throttle once — ACCEPTABLE.
- Degraded recount over-report — ACCEPTABLE alone.
- Orphan bindings unrepaired — BLOCKING as implemented because detection is not guaranteed.
- `preserveExistingPasswords:false` — ACCEPTABLE outside L2 for staging, which sets true; BLOCKING for any target using false.
- `iam.users.create` then `invite` refusal — ACCEPTABLE as explicit contract choice; ambiguous own-create failure above remains.
- Existing resend TOCTOU, no cooldown, legal-acceptance orphaning — ACCEPTABLE carried ceilings for this round.

Evidence: all 15 mutation logs are non-empty actual Jest failures, each with a failed-suite summary and completed Jest invocation. Driver captures both streams and restores cleanly. IAM archive: 23/23 suites, 272/272 tests. No credential generation/reset/mail/log leak found in invitation additions.

Could not run Jest, TypeScript, or builds: no `node_modules` at root, IAM, or API-gateway. Could not rerun Docker probe: Docker 29.3.1 client present; daemon pipe access denied. Archived `agw-tsc.log` is also red at `test/app.e2e-spec.ts:19`; only archived IAM typecheck is clean.
