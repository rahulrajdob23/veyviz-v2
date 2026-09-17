# `mtp/l2-invitations` round 2 — all four HIGHs and the MEDIUM closed

Tip **`383e3c73`** (was `52d9e5ca`), pushed, clean. Closes the `codex sol` `block` verdict at
`logs/2026-08-11-l2-invitations-round1-sol-verdict.md`.

**Counts, measured not derived:** IAM **232 -> 246 / 23 suites**; api-gateway **923/923 / 116
suites** (`--maxWorkers=2`), and this time BOTH api-gateway figures were measured rather than the
round-1 arithmetic. `contracts:guardrails` 91/0 · `check:tenant-isolation` passed ·
`check-internal-command-catalog` current at 299. **Twelve mutation proofs**, each broken, run and
restored, with the failure text recorded.

## What closed

- **HIGH 1 (unlimited password-reset links, including to a working administrator).**
  `assertNotAlreadySetUp` re-reads the live Keycloak account before any send that ADOPTS an existing
  one, refuses with `invitation_already_accepted` when `UPDATE_PASSWORD` is no longer outstanding,
  and **fails closed on a degraded read**. Plus a bound, `INVITATION_MAX_RESENDS = 3`.
- **HIGH 2 (a PUT retry mailing multiple links, or a link with no record).** Per-call
  `{ retry: false }`; measured, removing the opt-out produced **four identical
  `execute-actions-email` PUTs** from one caller intent. **And it reversed round 1's write order:**
  the row is written BEFORE the mail, because an unaccounted live link is strictly worse than an
  accounted phantom one. Round 1's "order is load-bearing" comment was **confidently wrong and
  shipped green — the tests encoded the wrong invariant, so the suite agreed with it.**
- **HIGH 3 (not linearizable).** A monotonic `rev` on the aggregate; every transition is a CAS on
  the `rev` the caller read and every caller checks whether it won. Same family as the placement
  lane's `provisioningEpoch` — deliberately not a third mechanism. All four of sol's interleavings
  are now tests.
- **HIGH 4 (durable privilege drift). Closed AT THE ROOT, which is better than the resend-path fix
  an audit later proposed:** `assignRealmRoles` now makes the account's product realm roles EXACTLY
  the requested set, removing extraneous ones, so it also covers a FIRST invite that adopts an
  account already holding roles.
- **MEDIUM 5.** `disableUser` echoes an allowlist, never the fetched object. `requiredActions` is on
  the list deliberately: the lifecycle reads it to tell pending from accepted, so a Keycloak
  treating an absent field as a clear would report a revoked invitation as accepted.

## Item 4 verified, and round 1's claim WITHDRAWN

`oidc.guard.ts:resolvePermissions` reads **only** a `permissions` claim; `realm_access.roles` lands
in `req.user.roles` and is never translated. `permissions.guard.ts` has one role shortcut, gated on
`IAM_ADMIN_PERMISSION_BYPASS === 'true'`, pinned `'false'` in both rendered bundles and the base
ConfigMap. **The invited administrator signs in successfully and is then refused on every protected
workspace route.** Recorded as a failure, not a footnote. The binding is L2's and is blocked on
`l2-2.md` (`ENTITLEMENT_SNAPSHOT_READER`), not on this lane.

## Ceilings, as what FAILS

- The invited administrator can authenticate and **cannot use the product**. Not degraded — empty.
- **"A resend invalidates the previous link" still FAILS** — a bound of <= 4 live links is a
  different property. **SUPERSEDED by round 3**: the audit found delete-and-recreate delivers the
  real outcome, so this ceiling should not survive.
- **Revoke's guarantee is CONDITIONAL** — it holds only while the account stays disabled.
  Re-enabling before token expiry makes an unconsumed link redeemable again. (Corrects round 1.)
- No cooldown: all four links can be minted in one second.
- A `pending` row now means a send was ATTEMPTED, not accepted — L1 must read delivery from the
  `invite` reply, never from a later `invitation.get`.
- A failed send leaves `auditPending: 'sent'`, and nothing sweeps un-flushed audit markers.
- `created` is derived from the create response status, so a proxy answering `200` instead of `201`
  on an adoption would skip the already-set-up guard. Narrow, unmitigated.
- No branded or Arabic email, no product-workspace landing, **no live proof of anything** — jest
  against a mocked `fetch` and an in-memory model.

## Ruling corrections it made against itself

Round 1 claimed mechanism 2 (a product-branded email) was impossible. **sol was right and round 1
was wrong**: Keycloak EMAIL THEMES can carry branded `en`/`ar`. Measured —
`keycloak-provisioner.service.ts:337` sets `loginTheme`, there is **no `emailTheme` anywhere in the
repo**, and no `internationalizationEnabled` / `supportedLocales`. It deliberately did NOT set the
realm fields, because a realm advertising locales whose theme the image does not ship is a config
pointing at an absent artifact — the exact trap this log has recorded twice.

## TWO REPO FACTS WORTH CARRYING

1. **A `@Prop()` on a `string | null` union FAILS AT SUITE LOAD** (`Cannot determine a type for the
   field`) unless given `{ type: String }`. It is not a compile error, so `build` passes and only
   jest sees it.
2. **The IAM suite threw a transient SUITE-LEVEL failure** — `Cannot find module
   './internal-core-module/internal-core-module'` — while reporting `243 passed, 0 failed`, and it
   vanished on re-run with the directory demonstrably present on disk. **Judging that run by its
   exit code would have recorded a red lane.** Same class as the already-recorded api-gateway
   worker-teardown non-zero exit over 849/849 passing: **read the `Tests:` line, never the exit
   code.**
