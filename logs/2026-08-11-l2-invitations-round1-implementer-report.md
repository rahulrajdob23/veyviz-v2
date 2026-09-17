# `mtp/l2-invitations` round 1 — implementer report (Claude, opus)

Branch `mtp/l2-invitations`, tip **`52d9e5ca`**, pushed, worktree clean. Base `acfde3a4`.
14 files, +1524/-11. Four commits: feature `d6ded08e`, catalog regeneration `009e7247`, contract
request `l2-5.md` plus one correction to it.

Cross-engine review: `codex sol` at `xhigh`, read-only, from a detached worktree pinned at
`52d9e5ca` (`E:/vw/review-l2-inv`). Prompt at
`E:/vw/.review-scratch/rereview-l2-invitations-round1.md` (verdict pending at the time of writing).

## What it does

Creates the first administrator's account in the tenant's own Keycloak realm with
`requiredActions: ['UPDATE_PASSWORD']` and **no credential of any kind**, then has Keycloak email a
one-time action link. The human sets their own password on Keycloak's own screen. The platform
never generates, stores or mails a password.

Uses pack 04's **mechanism 1** (Keycloak's own `execute-actions-email`), not the "RECOMMENDED"
mechanism 2 — see disproof 2 below.

Adds: `createUser` + action-email issuer on `KeycloakAdminService`; `TenantInvitationService` with a
`pending|accepted|expired|revoked` aggregate; `iam_invitation` model; four string-literal
`@MessagePattern` commands; four internal gateway routes behind `InternalServiceGuard` on the
existing `InternalIamBootstrapController`.

## Gates

| gate                                             | result                                                  |
| ------------------------------------------------ | ------------------------------------------------------- |
| `pnpm --filter @veyviz/iam build`                | pass                                                    |
| `pnpm --filter @veyviz/iam test` (unfiltered)    | **232/232, 23 suites** (trunk baseline 211/22)          |
| `pnpm run contracts:guardrails`                  | red first (catalog stale, expected), **91/0** after     |
| `pnpm run check:tenant-isolation`                | pass                                                    |
| `pnpm run contracts:catalog`                     | 295 -> **299**, committed separately as `009e7247`      |
| `services/api-gateway` full jest `--maxWorkers=2`| **923/923, 116 suites**                                 |
| `eslint --max-warnings=0` on changed files       | clean                                                   |
| `check:i18n`                                     | NOT RUN — not in the lane bundle, no UI strings added   |

**Count caveat the implementer flagged rather than hid:** the api-gateway "before" figure of 921 is
ARITHMETIC (923 measured after, minus the 2 tests added to a 3-test file now at 5), not an
independently measured baseline.

## Six mutation proofs, each broken then restored, tree clean after each

| # | production line broken                                  | test that reddened                                                               | failure text                                                    |
| - | -------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 1 | added a `credentials` block to the create body           | creates the first administrator with no credential and an outstanding password action | `Received + "credentials": [{ temporary: false, type: "password", value: "mutation" }]` |
| 2 | deleted `url.searchParams.set('lifespan', …)`            | sends the action email with the lifespan it was given and no product redirect     | `Expected substring: "lifespan=86400"`                          |
| 3 | `Math.min(…, MAX)` -> `Math.floor(configured)`           | holds the link TTL at or under the 72 hour ceiling whatever the environment asks for | `Expected: 259200 / Received: 2592000`                          |
| 4 | removed `if (!sent.success) return sent;`                | records nothing when Keycloak could not send the mail                             | `- "success": false / + "success": true`                        |
| 5 | let the degraded-read branch persist `expired`           | does not decide anything from a Keycloak read it could not make                   | `- "status": "pending" / + "status": "expired"`                 |
| 6 | added `email: row.email` to the audit context            | audits every transition it makes                                                  | `Expected substring: not "first.admin@acme.example"`            |

By-product worth keeping: the OBVIOUS form of mutation 4 (`if (false as boolean) return sent;`)
**does not compile** — the discriminated union (`success: false as const` on `degradedMutation`)
means a caller cannot skip the failure guard and still return the declared type. The compiler is
part of that guard.

## DECLARED CEILINGS — stated as what fails, not as caveats

- **"A resend invalidates the previous link" FAILS.** Keycloak's admin API cannot enumerate, revoke
  or invalidate an already-issued action token, and issuing a second does not retire the first.
  After a resend the human holds **two working links**, each valid for its own lifespan. Pack 04's
  negative test for this would fail today. `resendCount` records that it happened; it does not close
  the window.
- **"Revoke kills the link" is met by OUTCOME, not by artifact.** Revoke disables the account so the
  link cannot be redeemed into a usable session; the token still exists. Re-inviting a revoked
  address is refused rather than silently re-enabling. **This is the ceiling the sol review was told
  to attack hardest** — whether a disabled account can still have a password set by a live token.
- **The link lands on Keycloak's account console, not the product workspace.** Measured, not lazy:
  `hub-web`'s only registered redirect is the exact NextAuth callback, so naming any other product
  URL makes Keycloak refuse the request and send **nothing**.
- **A 5xx retry on `execute-actions-email` can mail two invitations** — `request()` retries PUT by
  method and Keycloak may already have queued the first.
- **`expiresAt` is not re-read.** It is the lifespan passed, so it is what Keycloak was TOLD to use;
  a Keycloak that ignored the parameter would go undetected.
- **Audit is best-effort** — after the durable state change, failure logged not propagated, so an
  audit outage cannot re-drive a step that already mailed a human.
- **No role binding is written.** The invited admin gets the Keycloak REALM role (which
  `oidc.guard.ts` reads from `realm_access.roles`, so they can sign in), but no
  `iam_principal_bindings` row. `iam.tenant.bootstrap-roles` is still INERT, so any binding now
  would name a role the entitlement never decided.
- **No live proof of anything.** Every number is jest against a mocked `fetch` and an in-memory
  model. No Keycloak, no SMTP relay, no email delivered, no password set, no pod.

## notImplemented

- **The saga does not call any of this.** Four commands and four internal routes, ZERO callers.
- **`IdentityProvisionRequest` has no email field, so there is nothing to invite. BLOCKING, and it
  is L1's** — contract request `l2-5.md`.
- No product-branded or Arabic invitation email (pack 04 WI-4); Keycloak's own template sends.
- WI-1 (staging sender identity, SMTP preflight), WI-5 (phone sign-in for a fresh tenant), WI-6
  (`preserveExistingPasswords`) untouched — all outside the column.
- No re-invite path for a revoked address; refused deliberately, an operator decision.
- The status read reports `invitation_account_missing` rather than reconciling a deleted account.

## THREE PREMISES IN THE BRIEF THAT MEASUREMENT DISPROVED

1. **"Two standing tests will go red when you add `createUser`" — FALSE. Neither did.**
   `keycloak-provisioner.service.spec.ts:1137,1140` sweeps the calls the **provisioner** issues
   under its own drive, and `createUser` lives on `KeycloakAdminService`, which the provisioner
   still does not use for users. `tenant-role-bootstrap.service.spec.ts:951` reads only
   `tenant-role-bootstrap.service.ts`, which was never opened. Both green in the 232/232 run.
   **The lane therefore did NOT narrow either gate** — narrowing a gate that did not need it is
   vacating it for nothing. `git diff --name-only acfde3a4..HEAD` confirms neither file is in the
   lane.
2. **Pack 04's "RECOMMENDED" mechanism 2 is not implementable through Keycloak's admin API at all.**
   It assumes an endpoint that mints an action token WITHOUT sending it. No such endpoint exists —
   the only issuers (`execute-actions-email`, `send-verify-email`) mail it themselves. So the
   `DELIVERY_SOURCE_DOMAINS` contract change previously costed out would **not** unblock mechanism 2:
   it needs a Keycloak SPI, or the product minting its own token and setting the password itself,
   which is worse than what `pack-04:3-6` forbids. Written up as request 3 in `l2-5.md`.
   **The sol review was asked to test this claim specifically.**
3. **`artifacts/architecture/latest/*` are TRACKED files that also match a gitignore rule.**
   `CURRENT_TASK.md` records from the routes lane that "`artifacts/` is gitignored, so the
   architecture inventory could not be committed alongside it". It was committed here (`009e7247`),
   and re-running `contracts:catalog` afterwards leaves the tree clean, so the committed content is
   exactly the generator's output. **The ignore rule blocks `git add` naming the path; it does not
   block committing an already-tracked change** — use `git add -f`.
