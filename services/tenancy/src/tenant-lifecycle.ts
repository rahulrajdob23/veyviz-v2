import { ConflictException } from '@nestjs/common';
import { TENANT_LIFECYCLE_STATES, type TenantLifecycleState } from '@veyviz/contracts';

/**
 * Pack 01 WI-2's lifecycle machine, "enforced in code (illegal transitions rejected with stable
 * error codes)".
 *
 * The happy path is pack 01 lines 81-83 verbatim
 * (`DRAFT -> VALIDATING -> PENDING_APPROVAL -> PROVISIONING -> VERIFYING -> ACTIVE`); the
 * deletion chain is the one `@veyviz/contracts` pins in its own comment
 * (`ACTIVE -> DELETION_REQUESTED -> FROZEN -> RETENTION_HOLD -> PURGE_APPROVED -> PURGING ->
 * DELETED`). Both are written out here rather than derived, because a derived machine cannot be
 * read against the pack.
 *
 * `PROVISIONING_FAILED` is TERMINAL-BUT-RETRYABLE, which is two edges and no more:
 * - back to `PROVISIONING`, because pack 03's failure matrix retries a failed step
 *   ("Identity ok, IAM fails -> retry IAM") and the tenant is still mid-provision;
 * - on to `DELETION_REQUESTED`, because pack 03 line 78 sweeps an abandoned failed tenant
 *   "only via an explicit operator action, never automatically".
 *
 * It deliberately does NOT reach `ACTIVE` directly. A failed provision that could jump straight
 * to ACTIVE would let a half-built tenant be handed to a customer without re-running the steps
 * that failed.
 *
 * MIGRATION IS THE ONLY UNDRIVEN PART OF THIS MACHINE. `MIGRATING`'s edges are declared because the
 * machine is one object and a half-declared machine reads as "these transitions are illegal" rather
 * than "these are not implemented yet"; nothing in this service drives them.
 *
 * CORRECTED, AND THIS IS THE SECOND CORRECTION TO THE SAME PARAGRAPH. It first read "only the create
 * path's edges are exercised by this increment ... nothing in this service drives [suspend, reactivate,
 * deletion or migration]; pack 06 owns that", which the suspend and delete commands falsified. It was
 * then amended to "the first deletion edge is now driven ... the rest of the chain (`FROZEN` onward) is
 * still declared and driven by nothing, which is why the paragraph above stays" — and that is false too:
 * `TENANT_PURGE_STEPS` drives ALL FIVE remaining edges of the deletion chain, `DELETION_REQUESTED ->
 * FROZEN -> RETENTION_HOLD -> PURGE_APPROVED -> PURGING -> DELETED`, from `tenancy.tenant.purge`. Both
 * wordings survived because each one described the tree at the moment it was written and nothing rereads
 * a header when a command lands. Named as a class rather than quietly rewritten: a comment that counts
 * what is unbuilt goes stale on exactly the commit that builds it.
 *
 * `VERIFYING -> DELETION_REQUESTED` IS NEW, AND THE `verify` STEP ASKED FOR IT IN WRITING.
 *
 * That step carries no `failState`, deliberately, so a tenant whose verification fails until its
 * attempt budget is spent stays at `VERIFYING` with a terminal `FAILED` operation rather than moving
 * to `PROVISIONING_FAILED`. Its header states that cost and names the fix: "when it is built it can
 * accept `VERIFYING` or the machine can gain the edge in the same commit, in front of a caller."
 * This is that commit and this is that caller — without the edge, wiring the verifier manufactures a
 * class of dead customer the new delete command cannot touch, which is worse than the defect wiring
 * the verifier closes.
 *
 * It is the DELETION edge ONLY, and no edge back INTO `VERIFYING` was added.
 * `PROVISIONING_FAILED -> VERIFYING` is the one that step's header rejects by name, because the
 * 30-second recheck would flip a parked tenant between two states for ever and mint a global catalog
 * revision twice a minute. A deliberate operator action that moves a tenant forward once is not that
 * treadmill, and `DELETION_REQUESTED` has no edge back.
 */
export const TENANT_LIFECYCLE_TRANSITIONS: Readonly<
  Record<TenantLifecycleState, readonly TenantLifecycleState[]>
> = {
  DRAFT: ['VALIDATING'],
  VALIDATING: ['PENDING_APPROVAL', 'PROVISIONING_FAILED'],
  PENDING_APPROVAL: ['PROVISIONING', 'PROVISIONING_FAILED'],
  PROVISIONING: ['VERIFYING', 'PROVISIONING_FAILED'],
  VERIFYING: ['ACTIVE', 'PROVISIONING_FAILED', 'DELETION_REQUESTED'],
  ACTIVE: ['SUSPENDING', 'MIGRATING', 'DELETION_REQUESTED'],
  PROVISIONING_FAILED: ['PROVISIONING', 'DELETION_REQUESTED'],
  SUSPENDING: ['SUSPENDED'],
  SUSPENDED: ['REACTIVATING', 'DELETION_REQUESTED'],
  REACTIVATING: ['ACTIVE', 'SUSPENDED'],
  DELETION_REQUESTED: ['FROZEN'],
  FROZEN: ['RETENTION_HOLD'],
  RETENTION_HOLD: ['PURGE_APPROVED'],
  PURGE_APPROVED: ['PURGING'],
  PURGING: ['DELETED'],
  DELETED: [],
  MIGRATING: ['ACTIVE', 'PROVISIONING_FAILED'],
};

/**
 * The one state in which approving a tenant means anything.
 *
 * The saga's `await-approval` step enters `PENDING_APPROVAL` and parks there until `approvedBy` is
 * set, so this is where an operator's approval has an effect and the only state from which it is
 * legal.
 *
 * NOTE WHAT IS NOT HERE: approval adds NO edge to the table above. It writes a field on the
 * aggregate; the state move it unblocks — `PENDING_APPROVAL -> PROVISIONING` — is the engine's
 * next step, is already declared, and stays the engine's to make. Giving approval an edge of its
 * own would put one transition in two places and let an operator move a tenant the saga is not
 * driving. `tenant-lifecycle.spec.ts` pins that the onward edge exists, so this constant cannot
 * outlive the transition it depends on.
 */
export const TENANT_APPROVAL_STATE: TenantLifecycleState = 'PENDING_APPROVAL';

export const TENANT_LIFECYCLE_ERROR_CODE = 'tenancy_illegal_lifecycle_transition';

export function isLegalLifecycleTransition(
  from: TenantLifecycleState,
  to: TenantLifecycleState,
): boolean {
  return (TENANT_LIFECYCLE_TRANSITIONS[from] ?? []).includes(to);
}

/**
 * Throws rather than returning false.
 *
 * A boolean return is a value a caller can forget to read, and the caller that forgets it is the
 * one that writes an illegal state to Mongo. The exception carries the stable code the pack asks
 * for, and both states, because "illegal transition" without the pair is undiagnosable.
 */
export function assertLegalLifecycleTransition(
  from: TenantLifecycleState,
  to: TenantLifecycleState,
): void {
  if (!isLegalLifecycleTransition(from, to)) {
    throw new ConflictException({
      code: TENANT_LIFECYCLE_ERROR_CODE,
      message: `tenant lifecycle transition ${from} -> ${to} is not legal`,
      from,
      to,
    });
  }
}

/** Every declared state is a key of the machine, so a contract addition cannot go unhandled. */
export function lifecycleMachineCoversContract(): boolean {
  return TENANT_LIFECYCLE_STATES.every((state) =>
    Object.prototype.hasOwnProperty.call(TENANT_LIFECYCLE_TRANSITIONS, state),
  );
}
