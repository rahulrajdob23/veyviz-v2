# 2026-08-05 L2 Phase-0: C7 IAM swallow-catch fix — review trail

Branch `mtp/l2-identity`, commits `b1f06d49`, `e2c1d59`, `25f01f8`, `c09dcd5`.
Scope: `services/iam/**` only (reviewer-confirmed each round).

## The defect (00-current-state C7)

`upsertRole` wrapped delete-then-insert of role permissions in a blanket
`catch {}` — any insert failure after the delete left the role with fewer
permissions and reported success; inside the security transaction it COMMITTED
that loss. The saga's IAM bootstrap step rides this exact function.

## What shipped (all red-first TDD, spec `iam.role-permissions.spec.ts`, 13 tests)

- Permission ids deduped at the door (the only legitimate self-duplicate source).
- `isDuplicateKeyError`: writeErrors-array-first (driver copies the FIRST write
  error's code to the top level — a mixed [11000, 121] bulk previously read as
  duplicate); `entry.err.code` shapes; write-concern failures top-level AND
  nested under `error.result.getWriteConcernError()`; non-duplicate Error
  entries in mongoose's `error.results` (simultaneous validation failure).
- Session-aware catch: inside a transaction ANY write error rethrows (the
  server has already aborted it; swallowing committed the delete without the
  insert). Outside one, only a pure duplicate-key collision is benign.
- `throwOnValidationError: true` on every insertMany (default silently OMITS
  invalid documents under ordered:false).
- `migrateLegacyRolePermissions` carried the identical blanket catch twice
  (mappings + permission catalog) — both narrowed, 3 specs.
- Stateful transactional harness models the documented withTransaction
  contract AND transaction enlistment: only session-carrying writes stage;
  dropping `{ session }` from a production call turns the rollback tests red
  (proven by hand-mutation, restored).

## Review rounds (Codex sol xhigh, read-only)

1. changes-required: mixed-bulk top-level-code swallow; mock-behavior rollback
   proof; in-session duplicate swallow unsound; validation omissions.
2. changes-required: write-concern channel; harness enlistment blindness.
3. changes-required: nested `result.getWriteConcernError()`; the two
   migration-path blanket catches.
4. changes-required: validation failure in `error.results` beside duplicates.
5. **APPROVE** — "no remaining lost or non-durable write error channel is
   classified benign" against installed mongoose 8.19.1 / mongodb 6.20.0.

Claude adversarial (session, xhigh) each round: scope confinement, class-2
three-states, gate rules (tenant-isolation source green with the change),
no heavy clients, no config decoys.

## Verified

IAM build clean; suite 19/19, **89 tests** (baseline 76 — count only went up).
Tenant-isolation source gate passed. Umbrella bundle
(contracts/architecture/deploy-config/i18n) exit 0 on the branch tip.

## notImplemented / accepted limits

- Real-replica-set rollback proof rides the C8 staging item (unit harness
  models the documented withTransaction contract; enlistment mutation-proven).
- C8 `rs.status()` verification itself: blocked until staging Mongo exists.
- No-outbox (sessionless) deployments still cannot roll back the delete —
  the failure now SURFACES (500 + no audit) instead of reporting success;
  durable fix is transactions everywhere, i.e. C8.
