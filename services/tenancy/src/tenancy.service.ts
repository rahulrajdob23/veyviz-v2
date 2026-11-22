import {
  newRemovalClock,
  purgeRetentionRefusal,
  TENANT_RETENTION_ERROR_CODES,
} from './tenant-removal-retention';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  BASE_TOOL_CAPABILITIES,
  PLATFORM_TENANT_ID,
  type PlanCatalogue,
  type TenantCapabilitiesResult,
  type TenancyOperationAccepted,
  type TenancyOperationRecord,
  type TenancyOperationStepResult,
  type TenancyTenantCreateInput,
  type TenancyModuleAccessState,
  type TenancyTenantPlanFeatures,
  type TenancyTenantRecord,
  type TenantLifecycleState,
  type TenancyPurgeOwnerAuthorizationRequest,
  type TenancyPurgeOwnerAuthorizationResponse,
  type TenancyRecordingWriteAuthorizationRequest,
  type TenancyRecordingWriteAuthorizationResponse,
} from '@veyviz/contracts';
import type { Model } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { measurementWorkCanonical } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { MeasurementPlanControlAcceptedReceiptSchema, MeasurementPlanControlAckSchema, MeasurementPlanControlInstallSchema } from '@veyviz/contracts/dist/measurement-plan-control-v1';
import { EMPTY_PLAN_CATALOGUE, PLAN_CATALOGUE, findPlan } from './entitlements/plan-catalogue';
import { resolveForTenantRow } from './entitlements/resolve-for-tenant';
import {
  D15_MIGRATION_SOURCE_CATALOGUE_REVISION,
  D15_NAMED_MODULES,
  D15_TIER_MIGRATION_ORIGIN,
  PLAN_DEFAULT_ORIGIN,
  SELLABLE_MODULE_IDS,
  migratedModuleSetFor,
  unsellableModules,
  unsellableNamedModules,
} from './entitlements/tenant-modules';
import { TenantCreateRequestEntity } from './models/tenant-create-request.model';
import {
  TenantOperationEntity,
  TenantOperationStepResultEntity,
} from './models/tenant-operation.model';
import {
  TENANT_ADMIN_EMAIL_MAX_LENGTH,
  TENANT_ADMIN_EMAIL_PATTERN,
  TENANT_BUSINESS_ADDRESS_MAX_LENGTH,
  TENANT_CONTACT_PHONE_MAX_LENGTH,
  TENANT_CONTACT_PHONE_PATTERN,
  TENANT_DISPLAY_NAME_MAX_LENGTH,
  TENANT_SLUG_PATTERN,
  TenantEntity,
} from './models/tenant.model';
import { TENANT_APPROVAL_STATE, isLegalLifecycleTransition } from './tenant-lifecycle';
import { TENANCY_IDENTITY_PROVISIONER, type TenancyIdentityProvisioner } from './identity-provisioner';
import {
  BOOTSTRAP_IAM_ROLES_STEP,
  PROVISION_IDENTITY_STEP,
  ROLE_REPAIR_LIFECYCLE_STATES,
  TENANCY_DETAIL_CODES,
  TENANCY_OPERATION_STATES,
  TENANCY_OPERATION_TYPES,
  TENANCY_STEP_STATES,
  VERIFY_STEP,
  composedModulesRepairKey,
  openRoleRepair,
  resumeEnterStateFor,
  safeEvidenceRefs,
} from './tenant-operation.engine';

/** Stable error codes. Callers branch on these, never on the message text. */
export const TENANCY_ERROR_CODES = {
  ...TENANT_RETENTION_ERROR_CODES,
  tenantNotFound: 'tenancy_tenant_not_found',
  operationNotFound: 'tenancy_operation_not_found',
  platformScopeRequired: 'tenancy_platform_scope_required',
  /** Its exact inverse: a tenant-scoped command that named the platform literal. */
  tenantScopeRequired: 'tenancy_tenant_scope_required',
  operatorAssertionInvalid: 'tenancy_operator_assertion_invalid',
  /**
   * An entitlement read that no provisioning operation on this control plane asked for. See
   * `EntitlementResolutionService.assertReadIsCaused` for what it does and does not prove.
   */
  entitlementReadNotCaused: 'tenancy_entitlement_read_not_caused',
  /** The create names a plan this deployment's catalogue does not define. */
  planNotInCatalogue: 'tenancy_plan_not_in_catalogue',
  /**
   * This deployment has no plan catalogue at all, so it cannot record which version of a plan a
   * customer was sold. Distinct from `planNotInCatalogue` because the operator action is the
   * opposite one: deploy `TENANCY_PLAN_CATALOGUE`, do not correct the request.
   */
  planCatalogueNotConfigured: 'tenancy_plan_catalogue_not_configured',
  invalidRequest: 'tenancy_invalid_request',
  slugTaken: 'tenancy_slug_taken',
  idempotencyKeyConflict: 'tenancy_idempotency_key_conflict',
  approvalNotLegal: 'tenancy_approval_not_legal',
  /**
   * A lifecycle command the state machine refuses from where this tenant is — reactivating a tenant
   * that was never suspended, suspending one that is still provisioning.
   *
   * `409`, not `400`: the request is well formed and the operator is entitled to make it; the tenant
   * is simply not where it means anything. The body carries `lifecycleState`, because "not legal"
   * without the state that refused it is undiagnosable from a console.
   */
  lifecycleTransitionNotLegal: 'tenancy_lifecycle_transition_not_legal',
  /**
   * Another suspend or reactivate is already running for this tenant.
   *
   * Its own code rather than sharing the one above, because the operator action is different: that
   * one means "this cannot happen", this one means "wait, it is happening". Refused rather than
   * queued — two live operations over one tenant means two engine claims driving one aggregate's
   * lifecycle, which is the double-drive the claim/lease exists to prevent, one level up.
   */
  lifecycleOperationInFlight: 'tenancy_lifecycle_operation_in_flight',
  /**
   * This tenant has no operation to retry at all — nothing has ever been enqueued for it.
   *
   * `404`, and its own code rather than `tenantNotFound`: the tenant exists and the operator is
   * looking at it. Telling them "no such tenant" about a tenant on their own screen sends them
   * looking for a data problem that is not there.
   */
  operationForTenantNotFound: 'tenancy_operation_for_tenant_not_found',
  /**
   * The operation named by this retry is not in a state a retry means anything from.
   *
   * `409` with the operation `state` on the body, because "cannot retry" without it is undiagnosable
   * and the state is the whole answer: `RUNNING` means something is driving it right now, `PENDING`
   * means a retry already re-armed it (which is what a second press of the button looks like, and it
   * is the honest answer to one), a parked state means it is re-driving itself every 30 s and will
   * clear when the thing it waits on lands, and `SUCCEEDED` means there is nothing left to do.
   *
   * A retry is legal from `FAILED` and from nowhere else. That is narrower than "a FAILED or parked
   * operation" and deliberately so: re-arming a parked operation would spend the attempt budget a
   * park exists to refund, and re-arming a running one is the double-drive the claim/lease prevents.
   */
  operationNotRetryable: 'tenancy_operation_not_retryable',
  /**
   * Every step of the operation has already SUCCEEDED, so a re-drive would run nothing.
   *
   * Its own code rather than folding into `operationNotRetryable`, because the two need different
   * sentences: that one means "not from this state", this one means "there is no work left in it".
   * An operation can be `FAILED` and have every step succeeded — the final success write is what
   * failed — and answering that with "not retryable from FAILED" would be false.
   */
  operationHasNothingToResume: 'tenancy_operation_has_nothing_to_resume',
  /**
   * Deleting a customer who is still being served requires the caller to echo the tenant's own slug.
   *
   * `400`, not `409`: the request is refused for something the CALLER can add, which is the whole
   * difference between this and a state refusal. Its own code so a console can render the confirm
   * prompt rather than a dead end — and the message never guesses the slug back, because a
   * confirmation the server supplies is not a confirmation.
   */
  deletionConfirmationRequired: 'tenancy_deletion_confirmation_required',
  /**
   * A confirmation was supplied and it does not name this tenant.
   *
   * Refused whatever the lifecycle state, INCLUDING the states where no confirmation was required. A
   * confirmation that is ignored when it happens to be optional is not a confirmation — and the
   * likeliest cause of a wrong one is an operator with two customers open.
   */
  deletionConfirmationMismatch: 'tenancy_deletion_confirmation_mismatch',
  /**
   * A purge was requested by the same operator who requested the deletion.
   *
   * PACK 06's SECOND-PERSON APPROVAL, ENFORCED AT THE DOOR, and this is the only place it lives. It
   * is checked here rather than in a step because a step runs after the operation row exists — so a
   * refusal there would leave an audit row saying a purge was started, for a request that was never
   * authorised.
   *
   * `403`, not `409`: the tenant's state is fine and the request is well formed. What is missing is
   * authority, and the remedy is a different human — which is a sentence a console can render.
   */
  purgeSecondPersonRequired: 'tenancy_purge_second_person_required',
  /**
   * Nobody has requested this customer's deletion, so there is nothing to approve the purge OF.
   *
   * Its own code rather than a lifecycle refusal, because the two send an operator to different
   * places: `lifecycleTransitionNotLegal` means the tenant is in the wrong state, and this means the
   * state may be right while the RECORD of who asked for the deletion is absent. The second-person
   * rule is unenforceable without that record, so a purge with no delete operation behind it is
   * refused rather than waved through — the direction that fails safe, and the one that covers a row
   * moved to `DELETION_REQUESTED` by hand.
   */
  purgeDeletionNotRequested: 'tenancy_purge_deletion_not_requested',
  /**
   * This operation is not parked on a verification, so there is nothing for an operator to accept.
   *
   * `409` with the operation `state` and its `currentStep` on the body. Its own code rather than
   * `operationNotRetryable`, because the two answer opposite questions: that one refuses a re-drive
   * of something not FAILED, this one refuses an OVERRIDE of something that is not waiting on a
   * verification nobody could complete. Answering an accept with "not retryable from
   * WAITING_CONFIGURATION" would send an operator to press the other button, which is refused too.
   */
  verificationNotAcceptable: 'tenancy_verification_not_acceptable',
  /**
   * The composition names a module this deployment cannot sell (D15).
   *
   * `400` and it NAMES THE OFFENDERS, which is the whole reason it is its own code. D15 names five
   * modules and one of them — `operations-ledger` — has no capability pack, so composing it would
   * record a sale that grants the customer nothing. "Invalid module set" would leave an operator
   * guessing which of five ticks was refused; `unsellableModules` returns the offenders in order
   * precisely so this message can list them.
   */
  moduleNotSellable: 'tenancy_module_not_sellable',
  /**
   * The compose was written against a composition that has since moved.
   *
   * `409`, and it is the anti-clobber. Two operators with one customer open is ordinary on a shared
   * worklist, and a compose that took the array it was handed would discard whichever save landed
   * first while telling both operators it worked. The console re-reads on this code and shows the
   * operator what changed under them, so the losing save is a visible conflict rather than a silent
   * reversal.
   */
  moduleRevisionConflict: 'tenancy_module_revision_conflict',
  /**
   * A composition may not be written for a customer in the deletion chain.
   *
   * `409`. Not a permission problem and not a bad request: composing a customer who is on their way
   * out records a purchase against an aggregate that is being torn down. A SUSPENDED customer is
   * deliberately NOT refused — their composition is what they come back to, and BILL-001 has a
   * lapsed customer resolving to the degraded set regardless of what they hold, so editing it
   * changes nothing they can reach today.
   */
  moduleCompositionNotLegal: 'tenancy_module_composition_not_legal',
  /**
   * The customer's SETUP never finished, so nothing exists to apply a composition to.
   *
   * `409`, and it is a refusal rather than an acceptance for one measured reason: `composeModules`
   * would have taken the save, and `convergeModuleAccess` opens no repair when `bootstrap-iam-roles`
   * has never succeeded — correct while a create is still running, wrong once it is dead, because
   * nothing will ever re-drive it. The composition would then read `applying` for ever: a spinner
   * and a sentence promising the customer is being brought in line, indefinitely. Three tenants sit
   * in exactly this state on the cell today.
   *
   * The remedy is `tenancy.tenant.retry`, and the message names it, because the operator's next
   * action is to retry the customer's setup — not to keep pressing Save.
   */
  moduleCompositionSetupIncomplete: 'tenancy_module_composition_setup_incomplete',
} as const;

/**
 * The lifecycle states where a module composition may not be written.
 *
 * THE DELETION CHAIN ONLY. A customer on their way out cannot be sold anything, and a purchase
 * recorded against an aggregate being torn down is a purchase nobody can honour.
 *
 * `SUSPENDED` IS DELIBERATELY ABSENT, and it is the interesting half. A suspension is a commercial
 * state rather than a data state: BILL-001 has a lapsed customer resolving to the degraded, pay-only
 * set whatever they hold, so editing the composition changes nothing they can reach today and
 * everything they come back to. Refusing it would mean the one customer an operator most often needs
 * to re-price is the one they cannot.
 */
const MODULE_COMPOSITION_REFUSED_STATES = new Set<string>([
  'DELETION_REQUESTED',
  'FROZEN',
  'RETENTION_HOLD',
  'PURGE_APPROVED',
  'PURGING',
  'DELETED',
]);

/**
 * One verdict for both ways of losing a compose race, written once so the two cannot drift into
 * different sentences about the same event.
 */
function moduleRevisionConflict(moduleRevision: number): ConflictException {
  return new ConflictException({
    code: TENANCY_ERROR_CODES.moduleRevisionConflict,
    message: 'this customer’s module composition changed since it was read',
    moduleRevision,
  });
}

/**
 * Has this customer ever completed the named saga step?
 *
 * READ OFF THE STEP RECORDS, NOT OFF THE LIFECYCLE STATE, because the lifecycle answers a different
 * question — see `hasProvisionedIdentity`, whose header states the case in full and which is one of
 * this function's two callers. ANY operation, not the newest: a customer created, deleted and
 * re-created still has whatever the last successful run built.
 */
function hasSucceededStep(documents: readonly TenantOperationEntity[], step: string): boolean {
  return documents.some((document) =>
    (document.stepResults ?? []).some(
      (result) => result.step === step && result.state === TENANCY_STEP_STATES.succeeded,
    ),
  );
}

/**
 * WHETHER THE CUSTOMER'S REAL PERMISSIONS CARRY THE COMPOSITION THE CONSOLE IS ABOUT TO DRAW.
 *
 * Derived from the operation rows rather than stored on the aggregate, for the reason
 * `newestOperationIdByTenant` gives about its own derivation: a stored convergence flag is a cache
 * of a fact the operation row already holds, and it can be stale in the one direction that matters —
 * a worker that dies mid-converge leaves a pointer nothing corrects.
 *
 * THE QUESTION IS "DID THE WRITER OF *THIS* COMPOSITION OPEN A REPAIR, AND HOW DID IT GO" — NOT
 * "IS THE REVISION ZERO". An earlier version ended `moduleRevision === 0 ? 'converged' : 'failed'`,
 * and the same commit that added this function made revision 0 unreachable for a new customer:
 * `mintOrAdoptDraft` writes `moduleRevision: 1` at create and the D15 boot sweep writes
 * `moduleRevision: 1`. So every healthy customer on the cell rendered `failed` on day one, behind a
 * destructive red banner, and the one genuinely broken customer was indistinguishable from the
 * ninety-nine well ones. The remedy the banner offered — re-save the same set — cleared it only by
 * flipping `moduleSetOrigin` to `operator_composed`, destroying the provenance `plan_default` exists
 * to preserve. A status field that is wrong for everybody is worse than no status field.
 *
 * THE THREE WRITERS OF `moduleSet`, AND WHETHER EACH OPENS A REPAIR ROW — this is the whole table
 * the derivation now consults, because only the writer knows whether a row should exist:
 *  - `operator_composed` (`composeModules`)   -> YES, key `modules-{N+1}`. A missing row is a defect.
 *  - `d15_tier_migration` (the boot sweep)    -> NO, deliberately. The sweep's own role-repair pass
 *    converges these customers under its fingerprint key, not under a per-revision one.
 *  - `plan_default` (`mintOrAdoptDraft`)      -> NO. The create's own `bootstrap-iam-roles` derives
 *    the roles from this very composition, so there is nothing left to repair.
 *
 * THE CASES:
 *  - A repair row exists for THIS module revision -> its own state answers directly.
 *  - No row, and `bootstrap-iam-roles` has never succeeded -> the create has not derived this
 *    customer's roles yet and will, from the composition as it now stands. `applying`.
 *  - No row, revision 0 -> nothing was ever composed, so the create's own bootstrap IS the authority
 *    and it succeeded. `converged`.
 *  - No row, and the origin is a writer that opens none -> `converged`. Nothing is missing.
 *  - No row, and the origin is `operator_composed` (or absent, which no writer produces above
 *    revision 0) -> a composition was written and NOTHING was opened to apply it. That is the record
 *    standing ahead of reality, so it is reported `failed` rather than assumed fine. It is
 *    reachable: `composeModules` deliberately swallows a store fault while opening the repair,
 *    because failing the save after the composition is already durable would tell the operator the
 *    opposite of what happened.
 *
 * KNOWN AND DELIBERATE FALSE NEGATIVE: a compose whose own repair failed, followed by a deploy whose
 * grant fingerprint changed, converges the customer through the SWEEP's row — which carries a
 * different key, so this still reads `failed`. It over-reports trouble rather than under-reporting
 * it, which is the only safe direction for a screen that would otherwise claim a customer holds
 * something they cannot reach.
 *
 * UNPINNED RESIDUAL, RECORDED DELIBERATELY RATHER THAN BY OMISSION: the `?? ''` on the last line of
 * `deriveModuleAccessState` is NOT covered. Changing it to `?? 'plan_default'` leaves the whole
 * tenancy suite green, because no writer above revision 0 produces an absent origin, so the branch
 * is unreachable through the product. It is left as `?? ''` — the fail-SAFE direction, since an
 * unrecognised origin reads `failed` and over-reports trouble, while `'plan_default'` would make an
 * absent origin claim convergence. A synthetic test to pin it would have to construct a row no
 * writer can write, which is a fixture agreeing with itself rather than a control.
 */
const MODULE_SET_ORIGINS_THAT_OPEN_NO_REPAIR = new Set<string>([
  'd15_tier_migration',
  'plan_default',
]);

function deriveModuleAccessState(
  documents: readonly TenantOperationEntity[],
  moduleRevision: number,
  moduleSetOrigin: string | undefined,
): TenancyModuleAccessState {
  const key = composedModulesRepairKey(moduleRevision);
  const repair = documents.find(
    (document) =>
      document.operationType === TENANCY_OPERATION_TYPES.tenantRepairRoles &&
      // THE `idempotencyKey` COMPARISON IS WHAT MAKES THIS ANSWER ABOUT *THIS* COMPOSITION.
      // Without it the first `tenant.repair-roles` row of any age matches — and every live customer
      // carries the boot sweep's `role-grant-<fingerprint>` row, normally SUCCEEDED — so a compose
      // whose own repair FAILED would read `converged`. "Reports success, does nothing."
      document.idempotencyKey === key,
  );
  if (repair) {
    if (repair.state === TENANCY_OPERATION_STATES.succeeded) return 'converged';
    if (repair.state === TENANCY_OPERATION_STATES.failed) return 'failed';
    return 'applying';
  }
  if (!hasSucceededStep(documents, BOOTSTRAP_IAM_ROLES_STEP)) return 'applying';
  if (moduleRevision === 0) return 'converged';
  return MODULE_SET_ORIGINS_THAT_OPEN_NO_REPAIR.has(moduleSetOrigin ?? '') ? 'converged' : 'failed';
}

/** Mongo's duplicate-key error, by code, not by message text. */
function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: unknown })?.code === 11000;
}

/**
 * One key naming two different requests, in one sentence, from the three places that can see it.
 *
 * The verdict is reached at the create-request row, at the operation row and at an orphaned DRAFT,
 * depending on how far the first attempt got. Writing it once is what keeps a caller from getting
 * three different stories about the same mistake.
 */
function idempotencyKeyConflict(intent: NormalizedCreateIntent): ConflictException {
  return new ConflictException({
    code: TENANCY_ERROR_CODES.idempotencyKeyConflict,
    message: `idempotency key ${intent.idempotencyKey} was already used for a different tenant.create request`,
  });
}

/**
 * The refusal for an approval that cannot have an effect, carrying the state that refused it.
 *
 * A `409` rather than a `400`: the request is well formed and the caller is entitled to make it —
 * the tenant is simply not where an approval means anything. The state is on the body because
 * "approval is not legal" without it is undiagnosable, and it is a lifecycle state this service
 * already publishes on `tenancy.tenant.get`, not new information.
 */
function approvalNotLegal(tenant: Pick<TenantEntity, 'id' | 'lifecycleState'>): ConflictException {
  return new ConflictException({
    code: TENANCY_ERROR_CODES.approvalNotLegal,
    message: `tenant ${tenant.id} cannot be approved from ${tenant.lifecycleState}; approval is only legal in ${TENANT_APPROVAL_STATE}`,
    lifecycleState: tenant.lifecycleState,
  });
}

/**
 * The two lifecycle commands, and the ONE state each of them is trying to reach.
 *
 * The legality question is asked of `TENANT_LIFECYCLE_TRANSITIONS` rather than answered by a list of
 * permitted source states written out here. That is the difference between a check and a second copy
 * of the machine: a table that named `ACTIVE` as the only place a suspend is legal from would go
 * stale the moment the machine grew an edge, and it would go stale SILENTLY, in the direction of
 * refusing something the machine allows.
 *
 * `enterState` is the FIRST state of the operation's step table, restated here because the door has
 * to decide legality before an operation row exists. `tenancy.service.spec.ts` pins the two equal, so
 * they cannot drift.
 */
export type TenancyLifecycleCommand = 'suspend' | 'reactivate' | 'delete' | 'purge';

/**
 * A FUNCTION, NOT A MODULE-LEVEL CONSTANT, AND THAT IS NOT A STYLE CHOICE — IT IS A REQUIRE CYCLE.
 *
 * `tenant-operation.engine.ts` imports `catalog/tenant-catalog.service.ts`, which imports
 * `TENANCY_ERROR_CODES` from THIS file, which imports `TENANCY_OPERATION_TYPES` from the engine. So
 * when the engine is the entry point, this module is evaluated while the engine's exports are still
 * empty, and anything that reads `TENANCY_OPERATION_TYPES` at module scope gets `undefined`. It was
 * written as a `const` first and four unrelated spec FILES died on
 * `Cannot read properties of undefined (reading 'tenantSuspend')` — not the specs for this feature,
 * which is what makes it worth writing down: the failure lands nowhere near the cause.
 *
 * Every other use of that constant in this file is already inside a method body, which is why the
 * cycle has never bitten before. Reading it at call time is the whole fix.
 */
export function lifecycleCommandSpec(command: TenancyLifecycleCommand): {
  operationType: string;
  enterState: TenantLifecycleState;
  /**
   * The state the command's step table ENDS in, which is the effect a SUCCEEDED operation claims.
   *
   * Restated here for the same reason `enterState` is — the door has to reason about an operation
   * before one exists — and pinned against the last step of each table by `tenant-suspension.spec.ts`
   * so the two cannot drift. It is what makes "answering a replay with this operation is the same
   * as doing nothing" checkable: see `openLifecycleOperation` step 2.
   */
  settledState: TenantLifecycleState;
} {
  if (command === 'suspend') {
    return {
      operationType: TENANCY_OPERATION_TYPES.tenantSuspend,
      enterState: 'SUSPENDING',
      settledState: 'SUSPENDED',
    };
  }
  if (command === 'reactivate') {
    return {
      operationType: TENANCY_OPERATION_TYPES.tenantReactivate,
      enterState: 'REACTIVATING',
      settledState: 'ACTIVE',
    };
  }
  if (command === 'purge') {
    return {
      operationType: TENANCY_OPERATION_TYPES.tenantPurge,
      // `FROZEN` is the state `TENANT_PURGE_STEPS`'s FIRST step enters, and `DELETED` is the state
      // its LAST step enters — the same rule `tenant-suspension.spec.ts` applies to every other
      // entry here, and the first one where the two are genuinely far apart. Between them sit
      // sixteen more steps; none of them is named in this pair, and none needs to be. This function
      // answers what the DOOR has to know before an operation exists: which edge to check for
      // legality, and which state means a stored SUCCEEDED operation's claim is still true.
      enterState: 'FROZEN',
      settledState: 'DELETED',
    };
  }
  return {
    operationType: TENANCY_OPERATION_TYPES.tenantDelete,
    // `enterState` AND `settledState` ARE THE SAME STATE, and that is a property of the one-step
    // table rather than an oversight. `TENANT_DELETE_STEPS` drives a single edge, so the state its
    // first step enters IS the state a SUCCEEDED operation claims. `tenant-suspension.spec.ts`'s
    // rule — the pair must equal the first and last `enterState` of the table — holds trivially here
    // because the first step is the last step, and the spec checks it rather than exempting it.
    enterState: 'DELETION_REQUESTED',
    settledState: 'DELETION_REQUESTED',
  };
}

/**
 * What identifies a LIFECYCLE request, as opposed to what merely accompanies it.
 *
 * `actorId` and `reason` are both in, and the asymmetry with `createRequestFingerprint` — which
 * deliberately leaves the operator and the reason OUT — is the point rather than an inconsistency.
 * A create's identity is the tenant being built, so two operators racing the same create with one
 * key are making the same request and must not be handed a conflict. A lifecycle command builds
 * nothing: WHO decided to stop a paying customer, and WHY, is the entire content of the request and
 * the entire content of the audit row it opens. A second operator reusing a key is not retrying the
 * first operator's decision.
 *
 * STABLE ACROSS A GENUINE RETRY BY CONSTRUCTION, which is why the tenant's lifecycle state is NOT
 * in here even though it looks like the natural time bound. The state moves WHILE the operation
 * runs — a retry sent after `suspend-access` lands reads `SUSPENDING` where the original read
 * `ACTIVE` — so digesting it would refuse the exact retry the replay-before-legality ordering
 * exists to answer. The time bound is the settled-state check in `openLifecycleOperation` instead,
 * which looks at the OPERATION's outcome rather than at a value that moves under it.
 *
 * `JSON.stringify` of an ARRAY for the same reason create's is: field order is pinned, so a
 * reordering cannot quietly change what the digest means. One-way, so it may sit in a cross-tenant
 * collection where an operator's own words may not.
 */
function lifecycleRequestFingerprint(actorId: string, reason: string): string {
  return createHash('sha256')
    .update(JSON.stringify([actorId, reason]))
    .digest('hex');
}

/** One key naming two different lifecycle decisions. */
function lifecycleIdempotencyKeyConflict(
  idempotencyKey: string,
  operationType: string,
  detail: string,
): ConflictException {
  return new ConflictException({
    code: TENANCY_ERROR_CODES.idempotencyKeyConflict,
    message: `idempotency key ${idempotencyKey} was already used for a different ${operationType} request: ${detail}`,
  });
}

/**
 * What a lifecycle command carries beyond the tenant id.
 *
 * `actorId` IS NOT A FIELD THE CALLER CHOOSES. The controller derives it from the verified operator
 * assertion and passes it here, exactly as `approveTenant` derives `approvedBy` — it is the only
 * durable record that a human ordered a customer's service stopped, and a value the caller invents
 * is not that record. It is a parameter of this type rather than of the wire type for that reason:
 * `TenancyTenantSuspendRequest` in `@veyviz/contracts` has no `actorId` at all.
 */
export type LifecycleCommandInput = {
  idempotencyKey: string;
  actorId: string;
  reason?: string;
};

/**
 * A deletion carries one field more than the other lifecycle commands: the confirmation.
 *
 * Its own type rather than an optional field on `LifecycleCommandInput`, so a suspend cannot be
 * written with a `confirmSlug` that nothing reads — an argument silently ignored is how a caller
 * comes to believe it confirmed something.
 */
export type DeleteCommandInput = LifecycleCommandInput & {
  /** The tenant's own slug, echoed back by the caller. See `requireDeletionConfirmation`. */
  confirmSlug?: string;
};

/**
 * A purge carries the confirmation UNCONDITIONALLY and a reason that is not optional.
 *
 * Its own type rather than `DeleteCommandInput` with the fields tightened, because TypeScript cannot
 * make an inherited optional field required in a way a caller notices — and the two fields are
 * exactly what separates the second half of a deletion from the first.
 */
export type PurgeCommandInput = LifecycleCommandInput & {
  /** The tenant's own slug, echoed back. Required for every purge, from every state. */
  confirmSlug: string;
  /** Required. Why this customer's data is being destroyed. */
  reason: string;
};

/**
 * A retry carries NO idempotency key, and the absence is the design.
 *
 * It opens no operation — it re-arms the one already on the row — so there is no second document for
 * a key to deduplicate. Its idempotency is the compare-and-set on `state: FAILED` in
 * `retryOperation`: the second of two concurrent retries finds the row `PENDING` and is answered
 * with it rather than re-arming it twice.
 */
export type RetryCommandInput = {
  actorId: string;
  /**
   * The operator's own words about why they re-drove this operation. See `retryOperation`, which
   * stores it as `retryReason` rather than overwriting the `reason` the operation was OPENED with.
   */
  reason?: string;
};

/**
 * What an acceptance of an unverifiable verification carries.
 *
 * `reason` IS REQUIRED HERE and optional on every other command on this service, and the asymmetry
 * is the decision. This is the one command that records a customer as good on a human's word instead
 * of on a machine check, so the record has to say why — "the operator pressed the button" is not an
 * audit trail for waving a safety check through. Bounded at the door like every other caller string.
 *
 * NO `idempotencyKey`, for the reason `RetryCommandInput` gives: it opens no operation. Its
 * idempotency is the compare-and-set on the parked state.
 */
export type AcceptVerificationCommandInput = {
  actorId: string;
  reason: string;
};

/**
 * The lifecycle states from which deleting a customer destroys something they are using, and which
 * therefore require the caller to echo the tenant's slug back.
 *
 * STATED AS THE DANGEROUS SET RATHER THAN THE SAFE ONE, which is the direction that fails safe: a
 * lifecycle state added later is not silently deletable-without-confirmation, because the machine
 * refuses a deletion from it until somebody declares the edge, and declaring the edge brings them
 * here to decide. The inverse list would have made every future state exempt by omission.
 *
 * IT IS NO LONGER THE WHOLE RULE, AND THE VERSION THAT WAS READ MEASURED FALSE ON THE CELL. This set
 * used to be the only test, with `VERIFYING` and `PROVISIONING_FAILED` deliberately outside it on the
 * stated grounds that they are "customers who never became servable, so nothing is lost". That is
 * false as written: at `VERIFYING` a tenant has a realm, clients and roles in Keycloak, an invitation
 * that was dispatched, and — measured on `veyviz-staging` for the tenant `manga` — an administrator
 * who accepted it and set a password. A great deal exists.
 *
 * And it is exactly the state every customer on that cell was actually in, because `verify` parked
 * for all of them. So the typed confirmation was required only in states nothing could reach, and on
 * the worklist an operator really sees, Remove was ONE UNCONFIRMED CLICK on every row, with
 * `DELETION_REQUESTED -> FROZEN` the only edge out and nothing driving it.
 *
 * `requireDeletionConfirmation` therefore ORs this set with a second test that reads what the
 * customer HAS rather than where the machine got to: `PROVISION_IDENTITY_STEP` recorded SUCCEEDED,
 * which is the honest answer to "this customer has an identity realm". A lifecycle state is a
 * position in a machine; a realm with a human's password in it is a thing that can be destroyed.
 *
 * `DELETION_REQUESTED` stays exempt from the state half and is NOT exempt from the identity half —
 * which is the right way round. Re-requesting a deletion already requested asks twice for one
 * decision, but the tenant still has the realm, so the token is still required and the caller
 * already has it from the first request.
 */
const DANGEROUS_DELETION_STATES: ReadonlySet<TenantLifecycleState> = new Set<TenantLifecycleState>([
  'ACTIVE',
  'SUSPENDED',
]);

/**
 * The operation states that are OVER. Everything else is an operation something is still going to do.
 *
 * Stated as the terminal set rather than as the live set on purpose: `TENANCY_OPERATION_STATES` will
 * keep growing as the saga's failure matrix is built out — it has grown twice already — and a new
 * state is far more likely to be another kind of waiting than another kind of finished. Enumerating
 * the LIVE states would silently treat every future addition as settled, which is the direction that
 * lets a second operation start over a tenant one is still driving.
 */
function isTerminalOperationState(state: string): boolean {
  // Read at call time, never at module scope — see `lifecycleCommandSpec` for the require cycle.
  return state === TENANCY_OPERATION_STATES.succeeded || state === TENANCY_OPERATION_STATES.failed;
}

/**
 * The refusal for an acceptance of something that is not a parked verification.
 *
 * BOTH FACTS ON THE BODY. "Not acceptable" without the state and the step is undiagnosable from a
 * console: `RUNNING` means the engine is driving it right now, `FAILED` means the operator wants the
 * retry button, `WAITING_CONFIGURATION` at another step means the deploy that clears it is a different
 * deploy, and `SUCCEEDED` means there is nothing left to accept.
 */
function verificationNotAcceptable(
  operation: Pick<TenantOperationEntity, 'operationId' | 'state' | 'currentStep'>,
): ConflictException {
  return new ConflictException({
    code: TENANCY_ERROR_CODES.verificationNotAcceptable,
    message: `operation ${operation.operationId} is ${operation.state} at ${operation.currentStep ?? 'no step'}; an acceptance is only legal for an operation parked on its verification`,
    state: operation.state,
    currentStep: operation.currentStep,
  });
}

/** The refusal for a lifecycle command the machine will not allow from where the tenant is. */
function lifecycleTransitionNotLegal(
  tenant: Pick<TenantEntity, 'id' | 'lifecycleState'>,
  to: TenantLifecycleState,
): ConflictException {
  return new ConflictException({
    code: TENANCY_ERROR_CODES.lifecycleTransitionNotLegal,
    message: `tenant ${tenant.id} cannot move ${tenant.lifecycleState} -> ${to}`,
    lifecycleState: tenant.lifecycleState,
  });
}

@Injectable()
export class TenancyService implements OnModuleInit {
  constructor(
    @InjectModel(TenantEntity.name)
    private readonly tenantModel: Model<TenantEntity>,
    @InjectModel(TenantOperationEntity.name)
    private readonly operationModel: Model<TenantOperationEntity>,
    @InjectModel(TenantCreateRequestEntity.name)
    private readonly createRequestModel: Model<TenantCreateRequestEntity>,
    @Optional()
    @Inject(PLAN_CATALOGUE)
    private readonly catalogue: PlanCatalogue = EMPTY_PLAN_CATALOGUE,
    @Optional()
    @Inject(TENANCY_IDENTITY_PROVISIONER)
    private readonly identity?: TenancyIdentityProvisioner,
  ) {}

  /**
   * The global-uniqueness index is the whole guard, so the pod must not accept traffic until it
   * PROVABLY exists — not merely declared with `unique: true`, which starts a BACKGROUND build
   * mongoose then discards the result of (see `config/mongo.module.ts`). A pod that went ready
   * before that build finished, or whose build failed, would let two creates with different slugs
   * both claim one idempotency key and mint two tenants — the exact race `tenant_create_requests`
   * exists to stop.
   *
   * So this builds the index SYNCHRONOUSLY here (foreground, awaited — `autoIndex` is off in
   * production, where indexes are applied by the mongodb-index-migrations Helm hook before the pod
   * rolls), then reads the collection's own indexes back and refuses to finish booting unless the
   * `{ idempotencyKey: 1 }` unique index is present. A throw from `onModuleInit` aborts Nest
   * bootstrap, so the pod never becomes ready — fail-closed, not a degraded pass.
   */
  async onModuleInit(): Promise<void> {
    await this.createRequestModel.createIndexes();
    const indexes = (await this.createRequestModel.listIndexes()) as ReadonlyArray<{
      key?: Record<string, unknown>;
      unique?: boolean;
    }>;
    const present = indexes.some(
      (index) =>
        index?.unique === true &&
        !!index.key &&
        Object.keys(index.key).length === 1 &&
        index.key.idempotencyKey === 1,
    );
    if (!present) {
      throw new Error(
        "tenancy refuses to start: the { idempotencyKey: 1 } unique index on 'tenant_create_requests' " +
          'is not present. It is the only guard against two different slugs sharing one idempotency ' +
          'key and minting two tenants; without it the create path is unsafe. Ensure the ' +
          'mongodb-index-migrations hook has applied it.',
      );
    }
    await this.migrateTierFeaturesToModuleSets();
  }

  /**
   * THE D15 MIGRATION. Owner decision D15, 2026-08-19: "existing tenants' implicit tier-features
   * convert to an explicit module set — recorded, reviewable, per-tenant, never silent."
   *
   * WHY IT RUNS AT BOOT AND NOT ANYWHERE ELSE, measured rather than assumed. The obvious home is
   * `EntitlementResolutionService.resolve`, which already reads the row — but that read is
   * authorized by a one-shot capability minted while a provisioning operation sits at
   * `bootstrap-iam-roles` (`assertReadIsCaused`), so it runs during PROVISIONING and never again.
   * An existing ACTIVE customer — which is every customer this migration exists for — would never
   * reach it. The alternative, a script under `tools/`, is a thing somebody has to REMEMBER, and
   * this repository has already written down what that costs.
   *
   * IT NEVER THROWS. A failed migration must not take the control plane down: an unmigrated tenant
   * still resolves to base tools plus its tier attributes, which is a working product missing the
   * modules it bought, while a tenancy that refuses to boot is every customer's provisioning
   * stopped. The failure is logged and the next pod start retries it — the query below is the
   * retry.
   *
   * IDEMPOTENT AND RACE-SAFE WITHOUT A LOCK. Two pods rolling at once both select the rows that
   * have no `moduleSet`, both compute the SAME value (the table is a frozen constant keyed on
   * `planId`), and both write conditionally on the field still being absent. The second write
   * matches nothing. No lock, no leader election, no leftover state if a pod dies mid-sweep.
   *
   * IT ONLY EVER SEES TENANTS THAT PREDATE D15 SO LONG AS ONE CONDITION HOLDS, AND THE CONDITION IS
   * NAMED HERE RATHER THAN CLAIMED AS STRUCTURE. This paragraph used to say the bound was
   * structural. It is not. `mintOrAdoptDraft` writes the composition on both its paths — the mint
   * and the adopt — so a customer made after this ships carries a `moduleSet` from its DRAFT row
   * onward and this query cannot select it. That closes the window for every plan the migration
   * table NAMES, and only for those.
   *
   * THE CONDITION: `D15_MIGRATION_MODULE_SETS` must not gain a plan. The day a plan is ADDED to
   * that table, every existing tenant already on that plan — created after D15, deliberately left
   * uncomposed because their plan was negotiated — becomes selectable by this query and is composed
   * with a `d15_tier_migration` origin they never inherited and a
   * `moduleSetMigratedFromCatalogueRevision` they were never created at. Both fields would then be
   * false statements on a row an operator reads to decide what a customer bought.
   *
   * Without the create-time write at all, the sweep silently composed FUTURE customers — stamping
   * `d15_tier_migration` on a row that never had implicit tier features, hours after IAM had
   * already derived that tenant's roles from a snapshot missing those modules, with no repair
   * behind it.
   *
   * IT OPENS NO ROLE REPAIR, and that is a measured decision rather than an omission. A repair is
   * needed when a tenant's RESOLVED capability set changes; this migration is built so it does not.
   * Base tools ∪ new tier attributes ∪ migrated module set is byte-for-byte the customer's old
   * capability list (asserted per plan in `tools/deploy/tenancy-plan-catalogue.test.mjs`), so the
   * roles IAM already wrote are already correct and `roleRepairIdempotencyKey()` — which digests the
   * pack catalogue, untouched by this lane — correctly reports nothing to re-derive. If a future
   * edit to `D15_MIGRATION_MODULE_SETS` or to the seeded catalogue breaks that equality, that gate
   * goes red and this paragraph is the thing to re-read.
   *
   * THE LIFECYCLE FILTER IS `ROLE_REPAIR_LIFECYCLE_STATES`, borrowed deliberately from the role
   * repair sweep because the reasoning is identical and stated there in full: the deletion chain is
   * the harmful case ("writing a grant into a realm somebody has asked us to erase is work in the
   * wrong direction"), `DELETED` is a tombstone, and the pre-realm states have a create still
   * running. There is a second reason here: composing a tenant mid-`PROVISIONING` is a RACE — the
   * same customer would get different Keycloak roles depending on whether a pod happened to restart
   * before or after `bootstrap-iam-roles` ran.
   *
   * WHAT THAT EXCLUDES, named rather than hidden. A DRAFT or PROVISIONING row that predates this
   * deploy is never migrated here. Both halves are now covered from the other side instead, and by
   * TWO write sites rather than one, because they sit on different paths:
   *  - `composeAdoptedDraft`, on the slug-duplicate adopt branch — a DRAFT with NO operation row
   *    behind it, which is the narrow case;
   *  - `TenantOperationEngine.composeUncomposedCreate`, at the top of every drive of a
   *    `tenantCreate` — the ordinary interrupted create, which has an operation row and therefore
   *    replays at `createTenant`'s fast path without ever reaching `mintOrAdoptDraft`.
   *
   * THE RECORD THE CONSOLE LANE LEFT HERE, kept because it is why the two write sites above exist.
   * A row that is neither ACTIVE nor SUSPENDED when
   * this pod boots is never migrated, so it resolves to base tools and tier attributes only — and
   * under this lane the tier attribute lists are EMPTY, so that is base tools alone. Measured
   * against the seeded catalogue: `starter` resolves 7 capabilities without a `moduleSet` and 9
   * with one migrated.
   *
   * TWO CORRECTIONS TO WHAT THIS PARAGRAPH USED TO SAY, both against itself, because it understated
   * a defect a reviewer then reproduced:
   *
   *   - It called the window "one deploy, no in-flight creates". THE LIVE PATH IS AN OPERATOR
   *     PRESSING RETRY on a parked `PROVISIONING_FAILED` tenant — the exact action the console lane
   *     exists to enable, on the exact rows sitting on the cell — which is not a deploy window at
   *     all. A create in flight across the deploy is the second path, minted by the previous
   *     revision and carrying no `moduleSet`.
   *   - It called the result "not a silent wrong answer". IT IS EXACTLY A SILENT WRONG ANSWER: the
   *     customer comes up ACTIVE missing screens while the Plan & Features screen reads
   *     `converged`, every module box unchecked, origin "nothing was recorded" — each statement
   *     literally true, so nothing flags it. It self-heals only at the next tenancy pod start.
   *
   * NEITHER OF THE OTHER TWO WRITERS COVERS IT: `mintOrAdoptDraft` stamps the field on a NEW draft
   * and its adopt branch backfills nothing, and `composeModules` needs an operator. The close is
   * `moduleSetNotComposedYet`, which refuses the role derivation until the composition exists. It
   * was a HARD MERGE-ORDER CONSTRAINT on the console lane rather than a suggestion — asserted by
   * `tools/deploy/tenancy-plan-catalogue.test.mjs`, so the constraint failed a gate instead of
   * relying on anyone reading this. Both lanes are merged now and that gate is green.
   *
   * HOW LONG AN IN-FLIGHT CREATE ACTUALLY SURVIVES A ROLL, and this figure has now been wrong in
   * both directions, so it is stated as what it measures. `MAX_ATTEMPTS` is 8 and `failOperation`
   * re-arms with `min(60_000, 250 * 2 ** (attemptCount - 1))` ms. `claim` increments `attemptCount`
   * with `{ new: true }`, so the count it reads is POST-increment — attempt n fails carrying n, and
   * `attemptCount >= MAX_ATTEMPTS` makes attempt 8 terminal. That leaves SEVEN waits — 250, 500,
   * 1000, 2000, 4000, 8000, 16000 ms — totalling **31.75 seconds**, and the 60 s cap never binds
   * because the largest single wait is 16 s.
   *
   * THAT 31.75 s IS THE BACKOFF SUM, NOT THE ELAPSED WINDOW. It counts only the waiting BETWEEN
   * attempts and excludes each attempt's own duration, which is the larger term whenever the
   * dependency is unreachable rather than answering: `TENANCY_IAM_RPC_TIMEOUT_MS` defaults to
   * 30_000 ms (`iam-identity-provisioner.ts`), so eight attempts that each time out add ~240 s. The
   * real budget therefore runs from ~32 s, when every attempt is refused instantly, to ~4.5 minutes
   * when every attempt hangs to its timeout.
   *
   * AND THE DIRECTION THAT IMPLIES IS THE OPPOSITE OF THE ONE THIS PARAGRAPH USED TO ARGUE.
   * Exhaustion is not the guaranteed outcome of a roll — a create may simply be re-claimed after
   * the pods converge, SUCCEED, and reach ACTIVE. That is the WORSE case for this migration, not
   * the safer one: an exhausted operation is visibly failed and an operator is looking at it, while
   * a create that succeeded uncomposed goes ACTIVE silently with short Keycloak roles. It is why
   * the composition belongs inside the operation rather than in a recovery somebody has to press.
   *
   * `tenancy.tenant.retry` IS STILL THE RECOVERY FOR AN EXHAUSTED CREATE — `claim`'s `$or` never
   * selects a FAILED row again, so nothing re-drives one on its own — but it composes NOTHING by
   * itself, and this paragraph used to say it did. Measured: `retryOperation` re-arms the OPERATION
   * row (`state: pending`, `attemptCount: 0`) and never calls `mintOrAdoptDraft`; after an accepted
   * retry the tenant row still read `moduleSet: undefined`. What composes is the engine's next
   * drive of that re-armed row.
   *
   * ponytail: an unindexed scan of tenants missing `moduleSet`, unbatched, and it reads whole
   * documents. It USED to carry a `{ id: 1, slug: 1, planId: 1 }` projection; that is deleted
   * deliberately. `services/tenancy/src/testing/fake-mongo.ts` cannot honour a projection, so
   * dropping `planId` from it left every tenancy test GREEN while `migratedModuleSetFor(undefined)`
   * would have returned `undefined` for every row against a real Mongo — the whole migration a
   * no-op, every existing customer silently losing the modules they bought, and the pod logging
   * "0 tenant(s) converted" and booting green. Three fields off single-digit rows buys nothing
   * worth a silent-failure mode no test can reach. The fake now REFUSES a projection rather than
   * ignoring one, so this cannot come back quietly.
   *
   * Steady state after the first successful run is one query returning nothing, and this cell holds
   * single-digit tenants. Batch it with a cursor if a cell ever holds thousands.
   */
  private async migrateTierFeaturesToModuleSets(): Promise<void> {
    const logger = new Logger(TenancyService.name);
    try {
      const unmigrated = (await this.tenantModel
        .find({
          moduleSet: { $exists: false },
          // A `$or` of equalities rather than `$in`, for the reason `sweepRoleRepairs` gives: the
          // filter then reads the same to Mongo and to the in-memory store the specs drive.
          $or: ROLE_REPAIR_LIFECYCLE_STATES.map((lifecycleState) => ({ lifecycleState })),
        })
        .lean()
        .exec()) as ReadonlyArray<{ id: string; slug: string; planId: string }>;
      if (unmigrated.length === 0) return;

      let migrated = 0;
      const skipped: string[] = [];
      const failed: string[] = [];
      for (const tenant of unmigrated) {
        // PER TENANT, not around the loop. One unreadable row used to abandon every remaining
        // customer until the next pod start — an all-or-nothing sweep whose failure mode is
        // "everybody after the bad row stays unmigrated", which is worse than the bad row itself.
        try {
          const moduleSet = migratedModuleSetFor(tenant.planId);
          if (!moduleSet) {
            // A plan the table has never heard of — a negotiated plan, or one seeded after D15. The
            // row is left ABSENT rather than written as `[]`: absent means nobody has composed this
            // customer, and `[]` would record a decision to sell them nothing.
            skipped.push(`${tenant.slug}:${tenant.planId}`);
            continue;
          }
          // TYPED AT THE WRITE. `updateOne` runs no Mongoose validators, so a bare wrong
          // `moduleSetOrigin` spelled inline here persists a value the schema enum forbids and
          // nothing says so — and annotating `D15_TIER_MIGRATION_ORIGIN` does not stop that, because
          // it gates the ARRAY rather than this write.
          const composition: Pick<
            TenantEntity,
            | 'moduleSet'
            | 'moduleRevision'
            | 'moduleSetOrigin'
            | 'moduleSetMigratedFromCatalogueRevision'
          > = {
            moduleSet: [...moduleSet],
            moduleRevision: 1,
            moduleSetOrigin: D15_TIER_MIGRATION_ORIGIN,
            moduleSetMigratedFromCatalogueRevision: D15_MIGRATION_SOURCE_CATALOGUE_REVISION,
          };
          const result = await this.tenantModel
            .updateOne(
              // `moduleSet: { $exists: false }` REPEATED FROM THE FIND, and it is the whole of the
              // "race-safe without a lock" claim rather than a belt on a brace: between this
              // sweep's read and its write another pod — or an operator on the console — may have
              // composed this customer, and without the predicate this write would overwrite that
              // composition with an inherited default and stamp it `d15_tier_migration`.
              { id: tenant.id, moduleSet: { $exists: false } },
              { $set: composition },
            )
            .exec();
          if (result.modifiedCount > 0) migrated += 1;
        } catch {
          // The slug, never the error text: a driver error quotes the request that caused it, and
          // this line is written by a service that handles other tenants' data.
          failed.push(tenant.slug);
        }
      }
      // Counted, named and logged, because "never silent" is the owner's word for it. The durable
      // record is `moduleSetOrigin` on each row; this line is how an operator watching a rollout
      // learns it happened and which customers it declined to touch.
      logger.log(
        `D15 module migration: ${migrated} tenant(s) converted from implicit tier features to an explicit module set` +
          (skipped.length > 0
            ? `; ${skipped.length} left uncomposed because no migration is recorded for their plan (${skipped.join(', ')})`
            : '') +
          (failed.length > 0
            ? `; ${failed.length} could not be written and stay uncomposed until the next pod start (${failed.join(', ')})`
            : ''),
      );
    } catch (error) {
      logger.error(
        `D15 module migration did not complete; tenants without a recorded module set resolve to base tools and tier attributes until it does: ${
          error instanceof Error ? error.message : 'unknown failure'
        }`,
      );
    }
  }

  /**
   * Every tenant the control plane knows about.
   *
   * There is deliberately no try/catch here. An empty database is a legitimate empty list —
   * before the WI-2 import runs, nobody has been created yet. A Mongo failure is NOT: if the
   * query throws, this method throws, and the caller sees an error instead of a confident
   * "you have no tenants". Swallowing the rejection into `[]` is RCA class 2 (a failure that
   * renders as an ordinary empty state) and is exactly what the spec beside this file forbids.
   */
  async listTenants(): Promise<TenancyTenantRecord[]> {
    const documents = await this.tenantModel.find().sort({ slug: 1 }).lean().exec();
    const newest = await this.newestOperationIdByTenant();
    return documents.map((document) => toTenantRecord(document, newest.get(document.id as string)));
  }

  /**
   * ONE customer, and the only read besides `approveTenant` that carries their contact details.
   *
   * `toTenantDetailRecord`, not `toTenantRecord` — see that function for why the two exist. This is
   * a read about a customer an operator has already opened; `listTenants` is a cross-tenant sweep
   * and stays on the narrower projection.
   */
  async getTenant(id: string): Promise<TenancyTenantRecord> {
    const tenant = await this.requireTenant(id);
    return toTenantDetailRecord(tenant, (await this.newestOperationIdByTenant(id)).get(id));
  }

  async readCurrentCapabilities(realm: string): Promise<TenantCapabilitiesResult> {
    const tenant = await this.tenantModel.findOne({ slug: realm }).lean().exec();
    if (!tenant) throw new ServiceUnavailableException('Tenant capabilities are unavailable');
    const result = resolveForTenantRow(tenant, this.catalogue);
    if (result.status !== 'resolved') {
      throw new ServiceUnavailableException('Tenant capabilities could not be resolved');
    }
    return {
      realm,
      moduleRevision: tenant.moduleRevision ?? 0,
      capabilities: [...result.snapshot.entitlements.capabilities],
    };
  }

  /**
   * THE PLAN & FEATURES READ (owner decision D15) — what this customer is on, what they hold, what
   * this deployment can sell them, and WHY every capability they have resolved.
   *
   * THE PROVENANCE IS THE RESOLVER'S, NEVER RECOMPUTED. `capabilitySources` comes straight out of
   * `resolveForTenantRow` — the same function `tenancy.entitlements.resolve` answers IAM with — so
   * the console explains the resolution the product enforces rather than a second opinion about it.
   * A browser-side derivation from the module set would agree with it right up until the day a
   * compliance hold removed something, which is the day an operator most needs the truth.
   *
   * AN UNRESOLVED RESOLUTION EMITS NO CAPABILITY LIST AT ALL. `capabilities` and `capabilitySources`
   * are absent together, with `unresolvedReason` in their place. Emitting `[]` would render as "this
   * customer can reach nothing", which is a different and false statement from "this deployment
   * could not work out what they can reach" — and the two have opposite remedies.
   *
   * THE OFFER LIST IS EVERY SELLABLE MODULE, not only the priced ones. A module with no price line
   * is still composable — every existing customer holds modules through the recorded D15 migration
   * and no seeded plan carries a rate card at all — so hiding the unpriced ones would hide the
   * modules every customer actually has. The price is absent on those rows and the console says so.
   */
  async readPlanFeatures(id: string): Promise<TenancyTenantPlanFeatures> {
    const tenant = await this.requireTenant(id);
    const plan = findPlan(this.catalogue, tenant.planId);
    const held = new Set(tenant.moduleSet ?? []);
    // The rate card's module rows, by module id. `usageBilling` is optional and `modules` inside it
    // is optional again, so a plan with neither yields an empty map and every offer is unpriced —
    // which is the true state of every seeded plan today.
    const priced = new Map<string, number>(
      (plan?.usageBilling?.modules ?? []).map((rate) => [
        // The catalogue key is a BRANDED `EntitlementKey` and the pack ids here are plain strings.
        // Widened at the one place the two meet, rather than branding the pack catalogue — the brand
        // is a parse-time proof about catalogue data and re-asserting it over a derived list would
        // be a cast pretending to be a parse.
        rate.module as string,
        rate.unitPriceMinor,
      ]),
    );
    const resolution = resolveForTenantRow(tenant, this.catalogue);
    const moduleRevision = tenant.moduleRevision ?? 0;
    // The operator-facing spelling, by pack id, so the console never renders `lnpr` at a human. The
    // decision table is the authority and it lives here; the console is handed the answer.
    const spelling = new Map(
      D15_NAMED_MODULES.map((named) => [named.module, named.decisionSpelling]),
    );

    return {
      tenantId: tenant.id,
      planId: tenant.planId,
      planRevision: tenant.planRevision,
      planDisplayName: plan?.displayName ?? null,
      lifecycleState: tenant.lifecycleState as TenantLifecycleState,
      moduleSet: [...held].sort(),
      moduleRevision,
      ...(tenant.moduleSetOrigin ? { moduleSetOrigin: tenant.moduleSetOrigin } : {}),
      moduleAccessState: deriveModuleAccessState(
        await this.operationsOf(id),
        moduleRevision,
        tenant.moduleSetOrigin,
      ),
      baseTools: [...BASE_TOOL_CAPABILITIES],
      offers: SELLABLE_MODULE_IDS.map((module) => {
        const unitPriceMinor = priced.get(module);
        const decisionSpelling = spelling.get(module);
        return {
          module,
          ...(decisionSpelling ? { decisionSpelling } : {}),
          held: held.has(module),
          // BOTH OR NEITHER. A price with no currency is not a price, and a currency with no price
          // invites a renderer to print the symbol beside nothing. `unitPriceMinor` is refused at
          // zero by the schema, so `undefined` is the only absence there is.
          ...(unitPriceMinor === undefined
            ? {}
            : { unitPriceMinor, currency: plan?.commercialTerms.currency }),
        };
      }),
      unsellable: unsellableNamedModules(),
      ...(resolution.status === 'resolved'
        ? {
            capabilities: [...resolution.snapshot.entitlements.capabilities],
            // `?? []` because the field is OPTIONAL on the wire schema (a rolling deploy must be
            // able to parse a reply from a pod that predates it). It cannot be absent HERE: this is
            // the in-process resolver's own return value, not a parsed reply, and
            // `resolveEntitlementSnapshot` always emits it. An empty list renders an empty
            // provenance section — never a granted capability, so the fallback cannot over-report.
            capabilitySources: resolution.snapshot.capabilitySources ?? [],
          }
        : {
            // The first failure's source, which is a machine token out of the resolver's own union
            // — never the prose reason, which names deployment internals and crosses to a browser.
            unresolvedReason: resolution.failures[0]?.source ?? 'resolver_input',
          }),
    };
  }

  /**
   * THE COMPOSE (owner decision D15): "the operator composes; the code never enumerates."
   *
   * FIVE REFUSALS, IN THIS ORDER, AND THE ORDER IS THE CONTRACT.
   *
   * 1. The tenant must exist. Nothing else can be said about a customer who does not.
   * 2. The composition must be sellable — refused BY NAME, listing every offender, because "invalid
   *    module set" leaves an operator guessing which tick was rejected.
   * 3. The customer must not be in the deletion chain. A purchase recorded against an aggregate
   *    being torn down is a purchase nobody can honour.
   * 3b. The customer's SETUP must have got as far as deriving their roles. A composition saved
   *    against a create that died before `bootstrap-iam-roles` has nothing to attach to and nothing
   *    that will ever re-drive it, so it would read `applying` for ever. Refused with the remedy
   *    named — retry the setup — rather than accepted into a permanent spinner.
   * 4. The revision must be current. This is the anti-clobber, and it is LAST because it is the
   *    only one whose answer changes between two reads — the four above are properties of the
   *    request and of a state the operator can see, and telling them "somebody else saved first"
   *    when their own request was malformed would send them to re-read for no reason.
   *
   * THE WRITE IS A COMPARE-AND-SET, NOT A READ-THEN-WRITE. The `moduleRevision` in the filter is
   * what makes check 4 true at the moment of writing rather than at the moment of reading: two
   * operators who both read revision 4 both pass the check, and exactly one `updateOne` matches.
   * The loser gets the same conflict it would have got from the check, which is the point — a
   * conflict detected by a read is advisory, a conflict detected by the write is a guarantee.
   *
   * D15b IS ENFORCED BY CONSTRUCTION, NOT BY A CHECK HERE. A base tool is not in
   * `SELLABLE_MODULE_IDS`, so naming one is refused by check 2 as unsellable — and the resolver
   * unions the base tools in unconditionally, so no composition can subtract one. There is
   * deliberately no branch that could be edited to make a base tool withholdable.
   */
  async composeModules(
    id: string,
    input: { moduleSet: string[]; expectedModuleRevision: number; actorId: string },
  ): Promise<TenancyTenantPlanFeatures> {
    const tenant = await this.requireTenant(id);

    // De-duplicated and sorted before anything looks at it, so `['lnpr','lnpr']` cannot be stored as
    // two purchases of one module and the stored order is not the operator's click order.
    const desired = [...new Set(input.moduleSet)].sort();

    // REFUSED BY NAME, AND THE SHAPE IS THE SAME FOR BOTH KINDS OF UNSELLABLE — stated because the
    // difference is easy to over-claim. `operations-ledger` (no capability pack at all) and
    // `integrations` (a pack with no product surface, D15d) come back through this one exception
    // with the same code and the same `modules` array; only the offending ids differ. The
    // `no_capability_pack` / `no_product_surface` distinction exists on the READ payload
    // (`unsellableNamedModules`), which is where an operator needs it — it tells them who to go to.
    // On the WRITE it would be a distinction with one remedy: do not compose it.
    const offenders = unsellableModules(desired);
    if (offenders.length > 0) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.moduleNotSellable,
        message: `this deployment cannot sell: ${offenders.join(', ')}`,
        modules: offenders,
      });
    }

    if (MODULE_COMPOSITION_REFUSED_STATES.has(tenant.lifecycleState)) {
      throw new ConflictException({
        code: TENANCY_ERROR_CODES.moduleCompositionNotLegal,
        message: `a customer at ${tenant.lifecycleState} cannot be composed`,
        lifecycleState: tenant.lifecycleState,
      });
    }

    // REFUSAL 3b — A DEAD CREATE, AND IT IS A SEPARATE CHECK RATHER THAN A SIXTH ENTRY IN
    // `MODULE_COMPOSITION_REFUSED_STATES` BECAUSE IT IS A DIFFERENT FACT WITH A DIFFERENT REMEDY.
    // That set is the deletion chain: a customer on their way out, whose remedy is nothing. This is
    // a customer whose setup never finished, whose remedy is Retry — and a shared refusal would have
    // had to pick one of the two sentences and say it to both.
    //
    // BOTH CONDITIONS ARE REQUIRED, and the second is the one that matters. A create that failed
    // AFTER `bootstrap-iam-roles` succeeded is fine to compose: `convergeModuleAccess` opens the
    // repair, and the screen tells the truth about how it went. Only a create that never derived the
    // roles leaves the compose with nothing to attach to — and refusing on lifecycle state alone
    // would block a composition that would have worked.
    if (
      tenant.lifecycleState === 'PROVISIONING_FAILED' &&
      !hasSucceededStep(await this.operationsOf(id), BOOTSTRAP_IAM_ROLES_STEP)
    ) {
      throw new ConflictException({
        code: TENANCY_ERROR_CODES.moduleCompositionSetupIncomplete,
        message:
          'this customer’s setup did not finish, so a composition cannot be applied to them; retry the setup first',
        lifecycleState: tenant.lifecycleState,
      });
    }

    const current = tenant.moduleRevision ?? 0;
    // CHECKED BEFORE THE WRITE, not alongside it. A stale expectation must cause NO write at all —
    // folding it into the post-update verdict would have written the operator's composition and then
    // reported a conflict, which is the silent overwrite this whole field exists to prevent.
    if (input.expectedModuleRevision !== current) {
      throw moduleRevisionConflict(current);
    }

    const result = await this.tenantModel
      .updateOne(
        { id, moduleRevision: current === 0 ? { $in: [0, null] } : current },
        {
          $set: {
            moduleSet: desired,
            moduleRevision: current + 1,
            moduleSetOrigin: 'operator_composed',
            moduleSetComposedBy: input.actorId,
            moduleSetComposedAt: new Date().toISOString(),
          },
          // The migration provenance is a statement about an INHERITED composition. Once an operator
          // has composed the customer it is no longer true, and a stale catalogue revision beside an
          // operator-composed set would read as "this is what the tier gave them".
          $unset: { moduleSetMigratedFromCatalogueRevision: '' },
        },
      )
      .exec();

    if (result.matchedCount === 0) {
      // THE SAME ANSWER AS THE STALE EXPECTATION ABOVE, and deliberately the same: another write
      // landed between the read at the top of this method and this update. To an operator both mean
      // one thing — re-read, look at what changed, decide again — and splitting them would offer a
      // distinction nobody can act on.
      //
      // This is the check that MATTERS. The expectation above is compared against a value read
      // before the update, so two operators who both read revision 4 both pass it; exactly one
      // `updateOne` matches. That one is advisory, this one is the guarantee.
      throw moduleRevisionConflict(current);
    }

    await this.convergeModuleAccess(id, current + 1);
    return this.readPlanFeatures(id);
  }

  /**
   * MAKE THE CUSTOMER'S REAL PERMISSIONS CATCH UP WITH WHAT WAS JUST COMPOSED.
   *
   * THE DEFECT THIS CLOSES, measured by call graph before it was written. `composeModules` above
   * writes `moduleSet` and the four fields beside it and nothing else: no `entitlementRevision` bump,
   * no catalog republish, no call to IAM. The ONLY path from a module set to a permission a customer
   * can use is IAM's `deriveRoleSpecs`, reached solely through `iam.tenant.bootstrap-roles`, whose
   * only triggers were the provisioning saga and the boot-time role-repair sweep — and nothing
   * re-drives either for a customer who is already live. So an operator ticked Forensics, was told
   * "saved", read a provenance row saying "from a module they hold", and the customer could not open
   * the screen.
   *
   * IT REUSES THE REPAIR, IT DOES NOT INVENT A SECOND MECHANISM. `tenant.repair-roles` already exists
   * to make roles match entitlements: one step, `runBootstrapIamRoles`, shared VERBATIM with the
   * create table so a repair and a create cannot derive differently; provenance-stamped roles only,
   * with an unstamped role reported `foreign` and left alone by IAM's `plannedOutcome`; idempotent on
   * a unique `{tenantId, operationType, idempotencyKey}`; and a compare-and-set re-arm of a row that
   * spent its attempts. A compose enters that same path with its own key — see
   * `composedModulesRepairKey`.
   *
   * WHAT HAPPENS TO A HAND-CUSTOMISED ROLE: nothing, and that is IAM's fence rather than this one's.
   * A repair passes `allowAdoptingExistingRoles: true`, and `plannedOutcome` refuses to rewrite any
   * role carrying no `entitlementRevision` stamp — every legacy and Helm-bootstrapped role — reporting
   * it `foreign`. So a compose converges the two roles this machinery wrote and walks past anything a
   * human authored. A customer whose `prod.admin` was hand-edited therefore does NOT gain the module.
   *
   * AND THE CONSOLE DOES NOT SAY SO — STATED AS THE GAP IT IS, because an earlier version of this
   * comment claimed the opposite ("the console reports the convergence as it really went rather than
   * as it was meant to") and that claim was false in the code it sat on. The chain, traced: a repair
   * passes `acceptForeignRoles = true` (`tenant-operation.engine.ts`), so IAM does not reject; the
   * step returns `{ detailSafe, evidenceRefs }` and DISCARDS the per-role `results` array; the
   * operation therefore goes SUCCEEDED; and `deriveModuleAccessState` reads `document.state` alone.
   * A `foreign` decline is invisible on the screen and the customer reads `converged`.
   *
   * RESIDUAL, NAMED, NOT CLOSED HERE: surfacing it needs the per-role outcomes carried through the
   * step result and onto the wire, and `TenancyModuleAccessState` is a three-value union with no
   * room for "converged, partially" — a fourth value is a contract change with a renderer and two
   * locales behind it. NOT reachable for a new customer: a create passes `acceptForeignRoles = false`
   * and fails instead. Reachable for a legacy tenant (IAM measures `kgf-studio`'s unstamped
   * `prod.admin` at 171 keys) and for a slug reused after an incomplete purge.
   *
   * NOT OPENED WHEN THE CREATE HAS NOT DERIVED THE ROLES YET, which is the same rule
   * `ROLE_REPAIR_LIFECYCLE_STATES` states for the sweep, only measured rather than approximated by
   * lifecycle state: if `bootstrap-iam-roles` has never succeeded, the create is still going to run
   * it and will derive from the composition exactly as this method just wrote it. A repair racing
   * that would converge the same roles twice for no gain. `readPlanFeatures` reports that customer
   * `applying`, which is true.
   *
   * A STORE FAULT HERE IS SWALLOWED, DELIBERATELY, AND IT IS NOT SILENT. The composition is already
   * durable by the time this runs; throwing would tell the operator their save failed when it did
   * not, and they would re-send it into a revision fence that now refuses them. Instead the read
   * finds no repair row for this revision and reports `failed` — the record standing ahead of
   * reality, said out loud on the screen, which is the whole point of that field.
   */
  private async convergeModuleAccess(tenantId: string, moduleRevision: number): Promise<void> {
    try {
      if (!hasSucceededStep(await this.operationsOf(tenantId), BOOTSTRAP_IAM_ROLES_STEP)) return;
      await openRoleRepair(
        this.operationModel,
        tenantId,
        composedModulesRepairKey(moduleRevision),
        new Date(),
      );
    } catch (error) {
      // The name, never the message: a driver error quotes the request that caused it, and this one
      // carries a customer id. Same rule `sweepRoleRepairsOnce` states for its own catch.
      new Logger(TenancyService.name).warn(
        `module composition ${tenantId}@${moduleRevision} was saved but its role convergence could ` +
          `not be opened (${error instanceof Error ? error.name : 'a non-error throw'}); the Plan ` +
          `& Features screen reports it as not applied`,
      );
    }
  }

  /**
   * Each tenant's NEWEST operation id, which is what `currentOperationId` on the wire is — the
   * closure of register item l3-2, marked BLOCKING for T2-1.
   *
   * WHAT WAS BROKEN. `park()` does not move the tenant: it leaves `lifecycleState` at `PROVISIONING`
   * and writes the blocker onto the running step, so the only record that knows a customer is stuck
   * is the OPERATION — and nothing led from a tenant id to an operation id. The console therefore
   * followed an operation only when its own create had just handed it the id, so a customer parked
   * on a deployment setting and a customer provisioning normally rendered identically after a
   * reload, for a second operator, or for anyone the next day.
   *
   * DERIVED, NOT STORED, and this is a deliberate departure from l3-2's own Option A ("set when an
   * operation claims a tenant, cleared when it settles"). A stored field is a third durable write
   * seam onto the tenant aggregate — the engine has exactly two, both named fields, both guarded —
   * and it can be stale in the one direction that matters: a worker that dies between claiming and
   * clearing leaves a pointer nothing corrects. Derived, it is a fact about the store rather than a
   * cache of one, and it cannot disagree with it.
   *
   * NEWEST WHATEVER ITS STATE, not newest-still-running. l3-2 permits a stale id explicitly, and the
   * settled case is the one that matters: a FAILED suspend is terminal, so a pointer that cleared on
   * settle would show the console nothing at the exact moment an operator needs to see why.
   *
   * NEWEST OF THE CUSTOMER'S OWN LIFECYCLE, THOUGH — `tenant.repair-roles` is excluded, and it is the
   * only exclusion. That operation is platform maintenance the engine opens for itself
   * (`sweepRoleRepairs`): it names no operator, moves no lifecycle state, and after the first sweep
   * it is the newest row on EVERY active and suspended customer. Left in, it took over all three
   * readers at once — the console detail rendered a perfectly healthy customer as FAILED because a
   * grant repair had failed; `retryOperation` re-armed the repair instead of the customer's own
   * stalled create; and `acceptVerification` looked for a `verify` step on a row that has none. The
   * skip is in the FOLD rather than in the query so the filter reads the same to Mongo and to the
   * in-memory store the specs drive, which is the rule `sweepRoleRepairs` states for its own `$or`.
   *
   * `createdAt` is compared HERE rather than left to a `.sort()`, so the answer does not depend on
   * the store's ordering. Every row has one (`timestamps: true` on the schema); a row without one
   * sorts as oldest and can therefore never mask a real operation.
   *
   * ponytail: reads every operation of the tenants being listed and folds in memory. The control
   * plane's whole population is measured in tens and the collection is append-only per tenant, so
   * the scan is bounded by history rather than by tenants — swap it for a `$sort`+`$group` `$first`
   * aggregation if a tenant ever accumulates enough operations for the read to show up.
   */
  private async newestOperationIdByTenant(forTenantId?: string): Promise<Map<string, string>> {
    const filter = forTenantId ? { tenantId: forTenantId } : {};
    const documents = (await this.operationModel
      .find(filter)
      .lean()
      .exec()) as unknown as (TenantOperationEntity & { createdAt?: Date })[];

    const newest = new Map<string, { operationId: string; at: number }>();
    for (const document of documents) {
      if (document.operationType === TENANCY_OPERATION_TYPES.tenantRepairRoles) continue;
      const at = document.createdAt ? new Date(document.createdAt).getTime() : 0;
      const seen = newest.get(document.tenantId);
      if (!seen || at > seen.at)
        newest.set(document.tenantId, { operationId: document.operationId, at });
    }
    return new Map([...newest].map(([tenantId, entry]) => [tenantId, entry.operationId]));
  }

  /**
   * The stored aggregate, or the one `404` every read path agrees on.
   *
   * Deliberately NOT wrapped in a try/catch: a Mongo failure has to reach the caller as a failure,
   * never as "no such tenant".
   */
  private async requireTenant(id: string): Promise<TenantEntity> {
    const document = (await this.tenantModel.findOne({ id }).lean().exec()) as TenantEntity | null;
    if (!document) {
      throw new NotFoundException({
        code: TENANCY_ERROR_CODES.tenantNotFound,
        message: `no tenant with id ${id}`,
      });
    }
    return document;
  }

  /**
   * Pack 03 step 2's missing half: the operator write that `await-approval` has always read and
   * that nothing in this repo could produce, so every tenant sat in WAITING_APPROVAL forever.
   *
   * IT DOES NOT MOVE THE LIFECYCLE STATE, and that is deliberate. Approval is a field on the
   * aggregate; the transition it unblocks (`PENDING_APPROVAL -> PROVISIONING`) belongs to the
   * engine's next step and is already legal in `TENANT_LIFECYCLE_TRANSITIONS`. Nothing here widens
   * that table. An operator who could move the state directly would be driving a tenant the saga
   * is not, and the two would disagree about which step had run.
   *
   * THE ORDER OF THE THREE CHECKS IS LOAD-BEARING:
   *
   * 1. Absent tenant is `404`, not a silent success.
   * 2. Already approved returns the SAME record and writes nothing — idempotent, and checked
   *    BEFORE the state rule on purpose. The engine picks an approval up within 30 s and moves the
   *    tenant to PROVISIONING, so by the time an operator's retry (or a second operator) arrives,
   *    the state rule would refuse a request that has already had its effect.
   * 3. Anything else is refused with `tenancy_approval_not_legal` and the state that refused it.
   *    NOT a no-op returning the tenant unchanged: a caller told "approved" about a tenant that is
   *    still DRAFT would wait forever for a provision nobody authorised.
   *
   * The write is a compare-and-set on the state AND on `approvedBy` being absent, so two operators
   * approving at once cannot overwrite each other's name — approval is a write-once fact about who
   * authorised the provision. A missed CAS is re-read rather than assumed: a concurrent approval is
   * answered with its result, and a tenant that moved elsewhere is refused.
   */
  async approveTenant(id: string, actorId: string): Promise<TenancyTenantRecord> {
    const tenant = await this.requireTenant(id);
    // `toTenantDetailRecord` on all three exits. Approval is the moment the console tells an
    // operator an invitation is on its way, and it can only name the address if the reply carries
    // it — so the answer to "who did you just invite" is in the same reply as "it is approved".
    if (tenant.approvedBy?.trim()) return toTenantDetailRecord(tenant);
    if (tenant.lifecycleState !== TENANT_APPROVAL_STATE) throw approvalNotLegal(tenant);

    const result = await this.tenantModel
      .updateOne(
        { id, lifecycleState: TENANT_APPROVAL_STATE, approvedBy: { $exists: false } },
        { $set: { approvedBy: actorId } },
      )
      .exec();
    if ((result?.matchedCount ?? 0) === 1)
      return toTenantDetailRecord({ ...tenant, approvedBy: actorId });

    const current = await this.requireTenant(id);
    if (current.approvedBy?.trim()) return toTenantDetailRecord(current);
    throw approvalNotLegal(current);
  }

  /**
   * Pack 06 WI-3's suspend and reactivate, which did not exist as commands at all: the operator
   * console has been read-only end to end, and a customer who stopped paying could be stopped only
   * by a hand-written database mutation. Register item T2-2.
   *
   * IT ENQUEUES; IT DOES NOT SUSPEND. Same `202` contract as create, and for the same reason — the
   * lifecycle move, the catalog republish that actually cuts the customer off, and the read-back
   * that proves it are the engine's, driven under a claim/lease so two replicas cannot both walk one
   * tenant's states. A method that moved the state inline would be a second writer of the same
   * field, racing the engine, with no lease between them.
   *
   * THE FOUR THINGS THE BRIEF ASKS FOR, AND WHERE EACH ONE ACTUALLY IS:
   *
   * - **Idempotency.** Step 1 below, backed by the `{tenantId, operationType, idempotencyKey}` unique
   *   index as the concurrent-race backstop. A repeated command with the same key returns the SAME
   *   operation and starts nothing.
   * - **An append-only audit record naming the human.** The `tenant_operations` row: `actorId` is the
   *   subject out of the verified operator assertion (the controller derives it; this method never
   *   sees a caller-supplied name), and rows are inserted and stepped, never replaced.
   * - **A state machine that refuses illegal transitions.** Step 3, asked of
   *   `TENANT_LIFECYCLE_TRANSITIONS` itself rather than of a list restated here.
   * - **Tenant-scoped authorisation, fail-closed.** Two layers, both one hop out and both refusing
   *   before this method is reached: `PlatformCommandGuard` pins the envelope to the platform scope
   *   so a customer tenant cannot name itself, and `requireOperatorAssertion` binds a short-lived
   *   signed ticket to THIS command, THIS permission and THIS tenant id. A cell with no assertion
   *   secret cannot suspend anything at all, which is the correct direction to fail in.
   *
   * IT DOES CARRY A REQUEST FINGERPRINT, and the argument that it did not need one was wrong in a
   * way worth keeping. It said: the tenant and the operation type are both already part of the
   * lookup, so a key can only ever resolve to an operation for this tenant and this command. True,
   * and beside the point — that pair RECURS across the customer's lifetime. Suspend, get paid,
   * reactivate, and the same `{tenant, suspend, key}` triple names a decision taken months apart by
   * a different person for a different reason. `lifecycleRequestFingerprint` and the settled-state
   * check in `openLifecycleOperation` are the two halves of the time bound the scope has not got.
   */
  async suspendTenant(id: string, input: LifecycleCommandInput): Promise<TenancyOperationAccepted> {
    return this.openLifecycleOperation(id, 'suspend', input);
  }

  async reactivateTenant(
    id: string,
    input: LifecycleCommandInput,
  ): Promise<TenancyOperationAccepted> {
    return this.openLifecycleOperation(id, 'reactivate', input);
  }

  /**
   * Request a customer's deletion — the second half of the recovery pair, and the one that needs a
   * confirmation.
   *
   * IT REQUESTS AND DOES NOT PURGE. `TENANT_DELETE_STEPS` drives one edge, to `DELETION_REQUESTED`,
   * which is what drops the customer out of the published `ACTIVE`-only allowlist and stops their
   * people. Their DATA is untouched by THIS command: destroying it is `purgeTenant` below, a separate
   * command needing a second operator. `tenancy` is a `TENANT_PURGE_SURVIVORS` member either way, so
   * the aggregate stays as the tombstone that records the customer existed and was removed.
   *
   * CORRECTED AT THE r3 INTEGRATION: this said "the fourteen `TENANT_PURGE_COMMANDS` have no handler
   * in any service", which the same lane that added `purgeTenant` made false by shipping
   * `iam.tenant.purge`. Now it names the command that does the work instead of counting handlers,
   * because a count is what went stale.
   *
   * IT REUSES `openLifecycleOperation` WHOLE, which is why this method is four lines. Every property
   * that makes a suspension safe is the same property a deletion needs, and none of them is
   * re-implemented: the `{tenant, type, key}` idempotency scope and its unique index, the request
   * fingerprint that stops one key naming two decisions, the settled-state time bound, the machine
   * asked for legality rather than a restated list of source states, the in-flight guard, and the
   * append-only row naming the human out of a verified assertion.
   *
   * THE CONFIRMATION IS CHECKED FIRST, ABOVE THE REPLAY LOOKUP, and that ordering is the one place
   * this method deliberately departs from `openLifecycleOperation`'s documented order.
   *
   * Everything else in that method is ordered to make a RETRY honest — the replay lookup runs before
   * legality so a caller is never told its accepted request failed. A confirmation is not that kind
   * of check. It is the caller proving it means THIS customer, and a caller that proved it once and
   * then retried without the token is a caller whose second request nobody confirmed. Since a
   * console resends the same body, requiring it on every attempt costs nothing and fails in the safe
   * direction. Nothing is written above it either way, so no refusal here consumes an idempotency
   * key.
   */
  async deleteTenant(id: string, input: DeleteCommandInput): Promise<TenancyOperationAccepted> {
    await this.requireDeletionConfirmation(id, input.confirmSlug);
    return this.openLifecycleOperation(id, 'delete', input);
  }

  /**
   * THE DEEP PURGE — the second half of a deletion, and the half that destroys data.
   *
   * `deleteTenant` stops a customer and marks them for deletion; this one walks
   * `TENANT_PURGE_COMMANDS` and lands the tenant in `DELETED`. It is a SEPARATE COMMAND rather than
   * a later step of the first for one reason, and it is the reason pack 06 gives: the purge requires
   * a second-person approval, and one command cannot carry two people's decisions.
   *
   * THE TWO CHECKS BELOW RUN ABOVE THE REPLAY LOOKUP, exactly as `deleteTenant`'s confirmation does
   * and for the same reason. `openLifecycleOperation`'s documented order puts the idempotency lookup
   * first so a retry is never told its accepted request failed — but neither of these is that kind of
   * check. Both are the caller proving it is entitled to make THIS request about THIS customer, and a
   * caller that proved it once and then retried without proving it again is a caller whose second
   * request nobody authorised. A console resends the same body, so requiring them every time costs
   * nothing and fails in the safe direction. Nothing is written above them either way, so no refusal
   * here consumes an idempotency key.
   *
   * WHY THE SECOND PERSON IS READ OFF THE DELETE OPERATION AND NOT OFF A FIELD ON THE TENANT.
   *
   * A `deletionRequestedBy` field would have been the tidier shape and it is the wrong one here, for
   * a measured reason: customers are ALREADY sitting in `DELETION_REQUESTED` on the cell, and a field
   * added now is unset on every one of them. That leaves two options and both are bad — fail closed
   * and the machinery cannot touch the exact rows it was built for, or fail open and the
   * second-person rule is off for precisely the customers most likely to be purged first. The delete
   * OPERATION already records the requester in `actorId`, durably and for every existing row, so the
   * check works on the customers that exist today with no migration and no backfill.
   *
   * EVERY DELETE ROW IS READ, NOT ONE OF THEM, AND THE `findOne` THIS REPLACES WAS A HOLE.
   *
   * A tenant can carry more than one delete operation. `openLifecycleOperation` treats a command whose
   * `enterState` the tenant already occupies as a RESUME, so a tenant already in `DELETION_REQUESTED`
   * accepts a SECOND `tenancy.tenant.delete` from a different operator under a fresh idempotency key —
   * and `DANGEROUS_DELETION_STATES` is `ACTIVE` and `SUSPENDED`, so that second request needs no typed
   * confirmation either. Operator A requests the deletion, operator B requests it again, and an
   * unsorted `findOne` hands back A's row in natural order: B — whose request is the one in force —
   * compares against somebody else's actor id, passes, and purges. One human holds both decisions,
   * which is exactly what pack 06's second-person rule forbids.
   *
   * So the refusal is on ANY delete row naming the caller. That is strictly safer than any ordering
   * rule and needs none, and it cannot be defeated by adding rows: every further request by the caller
   * adds another row that refuses them. Sorting would have implied the newest requester is the
   * meaningful one, which is a rule nobody has stated — and the newest is still the wrong pick, because
   * an older requester is no less a person who asked for this customer's deletion.
   */
  async purgeTenant(id: string, input: PurgeCommandInput): Promise<TenancyOperationAccepted> {
    const tenant = await this.requireTenant(id);
    if (input.confirmSlug.trim() !== tenant.slug) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.deletionConfirmationMismatch,
        // The slug is NOT echoed back, for the reason `requireDeletionConfirmation` gives: a
        // confirmation the server supplies is not a confirmation.
        message: `the purge confirmation does not name tenant ${id}`,
      });
    }
    const requests = await this.requirePurgeSecondPerson(id, input.actorId);
    const approvedAt = new Date();
    const refusal = purgeRetentionRefusal(tenant.retentionPolicy, requests, approvedAt);
    if (refusal) {
      throw new ConflictException({
        code: refusal,
        message: 'Purge requires a verified removal deadline and at least 30 days of retention.',
      });
    }
    return this.openLifecycleOperation(id, 'purge', input, {
      purgeApprovedAt: approvedAt,
      purgeApprovalRealm: process.env.PLATFORM_OPERATOR_REALM?.trim(),
      purgeApprovalPermission: 'platform.tenants.purge',
      purgeApprovalPrincipalType: 'user',
      purgeConfirmedSlugHash: createHash('sha256').update(input.confirmSlug.trim()).digest('hex'),
    });
  }

  /** An internal mesh credential is transport authentication, never approval to destroy data. */
  async authorizeOwnerPurge(input: TenancyPurgeOwnerAuthorizationRequest): Promise<TenancyPurgeOwnerAuthorizationResponse> {
    const deny = (): TenancyPurgeOwnerAuthorizationResponse => ({ allowed: false, reasonCode: 'PURGE_NOT_AUTHORIZED' });
    const operatorRealm = process.env.PLATFORM_OPERATOR_REALM?.trim();
    if (!operatorRealm || !this.identity?.resolvePurgeOperatorPermission) {
      throw new ServiceUnavailableException({ code: 'tenancy_purge_authorization_unavailable' });
    }
    if (!['recordings', 'alerts', 'forensics'].includes(input.owner) || input.tenantId !== PLATFORM_TENANT_ID) return deny();
    const ownerPhase = input.owner === 'recordings' ? 'purge-recordings' : input.owner === 'alerts' ? 'purge-alerts' : 'purge-forensics';
    const readProof = async () => {
      const operation = await this.operationModel.findOne({ operationId: input.purgeId, operationType: TENANCY_OPERATION_TYPES.tenantPurge }).lean().exec();
      if (!operation || operation.state !== TENANCY_OPERATION_STATES.running ||
          operation.currentStep !== ownerPhase || !operation.claimOwner?.trim() ||
          !operation.claimExpiresAt || new Date(operation.claimExpiresAt).getTime() <= Date.now()) return undefined;
      const expires = new Date(operation.claimExpiresAt).getTime();
      if (!Number.isSafeInteger(expires)) return undefined;
      const ownerStep = (operation.stepResults ?? []).filter(step => step.step === ownerPhase);
      const approved = (operation.stepResults ?? []).filter(step => step.step === 'record-purge-approval' && step.state === TENANCY_STEP_STATES.succeeded);
      if (ownerStep.length !== 1 || ownerStep[0].state !== TENANCY_STEP_STATES.running || ownerStep[0].completedAt || approved.length !== 1) return undefined;
      const ownerStarted = new Date(ownerStep[0].startedAt).getTime();
      const approvedAt = approved[0].completedAt ? new Date(approved[0].completedAt).getTime() : Number.NaN;
      if (!Number.isSafeInteger(ownerStarted) || !Number.isSafeInteger(approvedAt) || approvedAt > ownerStarted || ownerStarted > Date.now()) return undefined;
      if (!operation.actorId?.trim() || !operation.reason?.trim() || operation.reason.trim().length > 1000 ||
          operation.purgeApprovalRealm !== operatorRealm || operation.purgeApprovalPermission !== 'platform.tenants.purge' ||
          operation.purgeApprovalPrincipalType !== 'user') return undefined;
      const tenant = await this.tenantModel.findOne({ id: operation.tenantId, slug: input.targetTenantId }).lean().exec();
      if (!tenant || tenant.lifecycleState !== 'PURGING' ||
          operation.purgeConfirmedSlugHash !== createHash('sha256').update(tenant.slug).digest('hex')) return undefined;
      try {
        const requests = await this.requirePurgeSecondPerson(tenant.id, operation.actorId);
        if (purgeRetentionRefusal(tenant.retentionPolicy, requests, new Date(), operation.purgeApprovedAt ?? new Date(NaN))) return undefined;
      } catch (error) {
        if (error instanceof ForbiddenException || error instanceof ConflictException) return undefined;
        throw error;
      }
      return { operation, expires };
    };
    const before = await readProof();
    if (!before) return deny();
    let granted: boolean;
    try { granted = await this.identity.resolvePurgeOperatorPermission(operatorRealm, before.operation.actorId); }
    catch { throw new ServiceUnavailableException({ code: 'tenancy_purge_authorization_unavailable' }); }
    if (!granted) return deny();
    // IAM can take longer than a step lease. Re-read the persisted phase after it answers.
    const after = await readProof();
    if (!after || after.operation.actorId !== before.operation.actorId ||
        after.operation.claimOwner !== before.operation.claimOwner ||
        after.operation.reason !== before.operation.reason ||
        after.operation.purgeConfirmedSlugHash !== before.operation.purgeConfirmedSlugHash) return deny();
    const authorizedUntil = Math.min(Date.now() + 30_000, after.expires);
    if (authorizedUntil <= Date.now()) return deny();
    return { allowed: true, authorizedUntil };
  }

  /** Lifecycle eligibility only; Recordings still enforces actor permission and its local write fence. */
  async authorizeRecordingWrite(input: TenancyRecordingWriteAuthorizationRequest): Promise<TenancyRecordingWriteAuthorizationResponse> {
    if (input.tenantId !== PLATFORM_TENANT_ID || !TENANT_SLUG_PATTERN.test(input.targetTenantId)) return { allowed: false };
    const tenant = await this.tenantModel.findOne({ slug: input.targetTenantId }).lean().exec();
    if (!tenant || tenant.lifecycleState !== 'ACTIVE') return { allowed: false };
    return { allowed: true, state: 'ACTIVE', authorizedUntil: Date.now() + 30_000 };
  }

  /**
   * Refuse a purge authorised by the operator who requested the deletion.
   *
   * The comparison is on `actorId`, which `lifecycleCommand` derives from a VERIFIED operator
   * assertion on both commands — never from a caller-supplied field. A caller that could name its
   * own actor could name somebody else's and defeat this in one line.
   *
   * `trim()` on both sides and nothing else. No case folding: an operator id is an identity claim
   * from a signed assertion, not a display string, and folding case here would let two ids that the
   * identity system treats as different people compare equal — the exact trapdoor
   * `PlatformRealmGuard`'s own comment records for realm names.
   */
  private async requirePurgeSecondPerson(id: string, actorId: string): Promise<TenantOperationEntity[]> {
    const requested = (await this.operationModel
      .find({ tenantId: id, operationType: TENANCY_OPERATION_TYPES.tenantDelete })
      .lean()
      .exec()) as TenantOperationEntity[];
    if (requested.length === 0) {
      throw new ConflictException({
        code: TENANCY_ERROR_CODES.purgeDeletionNotRequested,
        message: `tenant ${id} has no deletion request, so there is no purge to approve`,
      });
    }
    const purger = actorId.trim();
    if (requested.some((operation) => (operation.actorId ?? '').trim() === purger)) {
      throw new ForbiddenException({
        code: TENANCY_ERROR_CODES.purgeSecondPersonRequired,
        // It says that a different operator is needed. It does NOT name the one who requested the
        // deletion: that is another operator's identity, and this refusal is the one path a caller
        // can drive repeatedly to read it back.
        message: `purging tenant ${id} requires an operator other than the one who requested its deletion`,
      });
    }
    if (!purger || requested.some((operation) => !operation.actorId?.trim())) {
      throw new ConflictException({
        code: TENANCY_ERROR_CODES.purgeDeletionNotRequested,
        message: 'Purge requires a recorded deletion requester.',
      });
    }
    return requested;
  }

  /**
   * Two acts wearing one verb, separated here and nowhere else.
   *
   * Deleting a customer whose provisioning never finished loses nothing: no realm anybody signs in
   * to, no camera streaming, no recording. Deleting a customer who is being served right now stops
   * their cameras being watchable, and this command has no undo — `DELETION_REQUESTED` has one edge
   * out and it goes further into the deletion chain.
   *
   * So the second act demands the tenant's own slug, echoed back. That is the "type the name to
   * confirm" shape, and the reason it is the slug rather than a boolean or a generated nonce is that
   * a boolean can be set by any script and a nonce needs a round trip to issue: the slug is the one
   * value that is specific to THIS customer, that the operator is already looking at, and that a
   * mis-click on the wrong row cannot produce.
   *
   * `DANGEROUS_DELETION_STATES` IS STATED AS THE DANGEROUS SET, NOT AS THE SAFE ONE, and that is the
   * direction that fails safe. Enumerating the states that need no confirmation would mean every
   * lifecycle state added later is silently dangerous-by-omission — deletable without a token. Here a
   * new state is refused by the legality check in `openLifecycleOperation` until somebody declares an
   * edge to `DELETION_REQUESTED` for it, and when they do, this list is where they have to decide.
   *
   * A WRONG CONFIRMATION IS REFUSED FROM EVERY STATE, including the states that require none. That is
   * not tidiness: the likeliest way to produce a wrong slug is to have two customers open, and
   * silently accepting it for a `PROVISIONING_FAILED` tenant would be deleting the tenant the
   * operator did not name.
   *
   * `requireTenant` is a second read of a row `openLifecycleOperation` reads again a moment later.
   * Left as two reads deliberately: threading the tenant through would put the confirmation rule
   * inside the shared lifecycle path where suspend and reactivate would have to opt out of it, and
   * this is a control plane whose whole population is measured in tens.
   */
  private async requireDeletionConfirmation(id: string, confirmSlug?: string): Promise<void> {
    const tenant = await this.requireTenant(id);
    const confirmed = confirmSlug?.trim() ?? '';
    if (confirmed && confirmed !== tenant.slug) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.deletionConfirmationMismatch,
        // The tenant's own slug is NOT echoed back. The caller supplied a name; telling it the right
        // one turns the confirmation into a lookup.
        message: `the deletion confirmation does not name tenant ${id}`,
      });
    }
    if (confirmed) return;
    // TWO INDEPENDENT REASONS THE TOKEN IS REQUIRED, and the second is the one that covers every
    // customer on the cell. Ordered state-first only because it needs no second read.
    const because = DANGEROUS_DELETION_STATES.has(tenant.lifecycleState)
      ? `in ${tenant.lifecycleState}`
      : (await this.hasProvisionedIdentity(id))
        ? 'whose identity realm exists'
        : undefined;
    if (because) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.deletionConfirmationRequired,
        message: `deleting a tenant ${because} requires confirmSlug to echo the tenant's own slug`,
        // Still on the body whichever test refused: a console cannot render the prompt without
        // knowing where the tenant is, and the state is what it shows beside the confirm box.
        lifecycleState: tenant.lifecycleState,
      });
    }
  }

  /**
   * Does this customer have an identity realm — the thing a deletion actually destroys?
   *
   * READ OFF THE STEP RECORD, NOT OFF THE LIFECYCLE STATE, because the lifecycle state answers a
   * different question. `PROVISION_IDENTITY_STEP` succeeding is the moment a realm, its clients and
   * its roles exist in Keycloak; everything after it — the invitation, the administrator's password,
   * the published catalog entry — is built on top. There is no realm field on the aggregate to read
   * instead, and inventing one would be a second copy of a fact the operation row already holds.
   *
   * ANY operation, not the newest, and the step name rather than the operation type. Only the create
   * table has this step, so naming the type would add a condition that cannot change the answer; and
   * a customer who was created, deleted and re-created still has whichever realm the last successful
   * provision made. The name is imported from the engine, which is the table's own authority, so a
   * rename cannot silently stop this from finding anything.
   *
   * FAILING CLOSED IS NOT AVAILABLE HERE and that is worth stating: a store error propagates rather
   * than being read as "no realm", because answering false on an error would drop the confirmation
   * requirement exactly when the service is least able to know.
   */
  private async hasProvisionedIdentity(tenantId: string): Promise<boolean> {
    return hasSucceededStep(await this.operationsOf(tenantId), PROVISION_IDENTITY_STEP);
  }

  /** Every operation row this customer has ever had. One read, several questions asked of it. */
  private async operationsOf(tenantId: string): Promise<TenantOperationEntity[]> {
    return (await this.operationModel
      .find({ tenantId })
      .lean()
      .exec()) as unknown as TenantOperationEntity[];
  }

  /**
   * Re-drive the tenant's newest operation — the recovery that did not exist, and whose absence made
   * a failed provision permanent.
   *
   * WHAT WAS BROKEN, measured rather than inferred. `claim`'s `$or` selects `PENDING`,
   * `WAITING_APPROVAL`, `WAITING_CONFIGURATION` and a `RUNNING` row with an expired lease. It never
   * selects `FAILED`. So an operation that spent its eight attempts was terminal in the strongest
   * sense: no poll would ever look at it again, no deploy moved it, and there was no command in this
   * repository that could. On `veyviz-staging` three tenants sat at `PROVISIONING_FAILED` /
   * `tenancy_attempts_exhausted`, and the only recovery was a hand-written database mutation — the
   * exact thing the operator console exists to abolish.
   *
   * THE NEWEST OPERATION, NOT ONE THE CALLER NAMES. See `TenancyTenantRetryRequest` for why: an older
   * terminal row re-armed while a newer one is live would put two operations on one tenant's
   * lifecycle. `newestOperationIdByTenant` is the same derivation `currentOperationId` publishes, so
   * the operation retried is the one the console is showing.
   *
   * FIVE CHECKS, IN THIS ORDER, AND NOTHING IS WRITTEN UNTIL THE LAST:
   *
   * 1. The tenant exists, or `404`. Never a silent success.
   * 2. It has an operation at all, or `404` with its own code — "no operation for this tenant" is a
   *    different sentence from "no such tenant" and needs a different remedy.
   * 3. The operation is `FAILED`. Anything else is refused WITH THE STATE, which is what makes the
   *    refusal readable: a second press of the button finds `PENDING` and is told so, rather than
   *    re-arming a row that is already armed.
   * 4. There is a step left to resume, or `409`. An operation whose every step succeeded has nothing
   *    to re-drive, and `resumeEnterStateFor` returning `undefined` must not be read as permission.
   * 5. THE RESUME IS LEGAL FOR THE MACHINE. This is the check whose absence would have made the
   *    button a trap. `drive` applies the resumed step's `enterState` through
   *    `assertLegalLifecycleTransition`, whose throw is not an authored `TenancyStepError` and so
   *    fails the operation TERMINALLY with `tenancy_illegal_lifecycle_transition` — a second death,
   *    naming the machine instead of the cause, with the operator's recovery spent. Asked of
   *    `isLegalLifecycleTransition` rather than of a list of permitted states written out here, for
   *    the reason `lifecycleCommandSpec`'s header gives: a restated list goes stale silently and in
   *    the direction of refusing what the machine allows.
   *
   * ALREADY IN THE RIGHT STATE IS LEGAL, and it is the common case rather than an edge one. A step
   * that fails leaves the tenant in the state that step already entered — a `verify` that exhausts
   * its budget leaves `VERIFYING`, a `suspend-access` leaves `SUSPENDING` — and no machine has an
   * edge from a state to itself. That is the same `resuming` allowance `openLifecycleOperation`
   * carries, and without it retry would refuse almost every operation it exists to fix.
   *
   * THE RE-ARM IS A COMPARE-AND-SET ON `state: FAILED`, which is the whole of its idempotency. Two
   * operators pressing retry together: exactly one matches, the other re-reads and is refused with
   * `PENDING` on the body. No second operation is opened, because a retry opens none — it re-arms the
   * row that is already there, which is also why this method needs no idempotency key.
   *
   * `attemptCount: 0` RATHER THAN A DECREMENT. The budget counts attempts at work and the operator is
   * deliberately buying a fresh one; a decrement would give a tenant that exhausted eight attempts
   * exactly one more, so the operator would press the button eight times to get one real retry.
   *
   * WORK ALREADY DONE IS NOT REPEATED, and that is `drive`'s existing rule rather than anything this
   * method does: `stepResults` is left exactly as it stands, and a step recorded `SUCCEEDED` is
   * skipped. A step recorded `RUNNING` — a worker that died inside it — IS re-run, because every step
   * is a converge. So a retry resumes at the step that failed and re-runs no realm, no role and no
   * invitation that already landed.
   *
   * `failureCode` AND `failureDetailSafe` ARE UNSET. An operation being retried that still carried
   * its last failure would read as broken rather than as queued — the same reasoning, and the same
   * `$unset`, as the success path and `park`.
   */
  async retryOperation(id: string, input: RetryCommandInput): Promise<TenancyOperationAccepted> {
    const actorId = input.actorId.trim();
    const reason = input.reason?.trim() ?? '';
    if (!actorId) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: 'tenancy.tenant.retry requires an operator',
      });
    }
    const tenant = await this.requireTenant(id);

    const newestId = (await this.newestOperationIdByTenant(id)).get(id);
    if (!newestId) {
      throw new NotFoundException({
        code: TENANCY_ERROR_CODES.operationForTenantNotFound,
        message: `tenant ${id} has no operation to retry`,
      });
    }
    const operation = (await this.operationModel
      .findOne({ operationId: newestId })
      .lean()
      .exec()) as TenantOperationEntity | null;
    // Read back rather than trusted: the derivation returns an id, and the row it names could have
    // been removed between the two reads. Refusing is the only honest answer; inventing an empty
    // operation would be RCA class 2.
    if (!operation) {
      throw new NotFoundException({
        code: TENANCY_ERROR_CODES.operationForTenantNotFound,
        message: `tenant ${id} has no operation to retry`,
      });
    }

    if (operation.state !== TENANCY_OPERATION_STATES.failed) {
      throw new ConflictException({
        code: TENANCY_ERROR_CODES.operationNotRetryable,
        message: `operation ${operation.operationId} cannot be retried from ${operation.state}; a retry is only legal for a failed operation`,
        state: operation.state,
      });
    }

    const enterState = resumeEnterStateFor(operation.operationType, operation.stepResults);
    if (!enterState) {
      throw new ConflictException({
        code: TENANCY_ERROR_CODES.operationHasNothingToResume,
        message: `operation ${operation.operationId} has no step left to resume`,
        state: operation.state,
      });
    }
    if (
      tenant.lifecycleState !== enterState &&
      !isLegalLifecycleTransition(tenant.lifecycleState, enterState)
    ) {
      throw lifecycleTransitionNotLegal(tenant, enterState);
    }

    const now = new Date();
    const result = await this.operationModel
      .updateOne(
        { operationId: operation.operationId, state: TENANCY_OPERATION_STATES.failed },
        {
          $set: {
            state: TENANCY_OPERATION_STATES.pending,
            // Due immediately: the claim query matches `nextAttemptAt: { $lte: now }`, so a re-armed
            // row that left this at its old value — or unset it — would never be claimed and the
            // button would report success over an operation nothing picks up.
            nextAttemptAt: now,
            attemptCount: 0,
            retriedBy: actorId,
            retriedAt: now,
            // ITS OWN FIELD RATHER THAN `reason`, and this is the whole of the fix for a finding that
            // read: the retry `reason` was validated at three layers — the gateway schema, the wire
            // type, the controller's length bound — and then dropped on the floor, with a comment two
            // lines above the drop asserting it "reaches the record". It reached nothing.
            //
            // It cannot be `reason`. That field holds the words of the human who OPENED this
            // operation, and a retry writing over it would answer "why was this customer created" with
            // "because somebody re-drove it", destroying the record it was meant to add to. Same
            // reasoning, same shape, as `retriedBy` sitting beside `actorId`.
            //
            // Only the LAST reason is kept, exactly as only the last retrier is: the per-attempt
            // history is `stepResults`. What was missing was one sentence, not a ledger.
            ...(reason ? { retryReason: reason } : {}),
          },
          $inc: { retryCount: 1 },
          $unset: {
            failureCode: 1,
            failureDetailSafe: 1,
            // A retry with no reason must not inherit the previous retry's. `retriedBy` and
            // `retriedAt` are always written, so leaving a stale reason behind would attribute one
            // operator's words to another operator's decision.
            ...(reason ? {} : { retryReason: 1 }),
            // A terminal failure released its claim already, so these are normally absent. Unset
            // anyway: a stale owner and lease on a row the engine is about to claim is the one pair
            // that could make `claim`'s expired-lease branch and its PENDING branch disagree about
            // who owns it.
            claimOwner: 1,
            claimExpiresAt: 1,
          },
        },
      )
      .exec();
    if ((result?.matchedCount ?? 0) !== 1) {
      // Somebody else re-armed it between the read and the write. Re-read and answer with what is
      // actually there, exactly as `approveTenant` does on a missed compare-and-set — never with a
      // 500, because the operator's request has in effect already happened.
      const current = await this.getOperation(operation.operationId);
      if (current.state === TENANCY_OPERATION_STATES.pending) {
        return {
          tenantId: id,
          operationId: current.operationId,
          state: current.state,
        };
      }
      throw new ConflictException({
        code: TENANCY_ERROR_CODES.operationNotRetryable,
        message: `operation ${operation.operationId} cannot be retried from ${current.state}; a retry is only legal for a failed operation`,
        state: current.state,
      });
    }

    return {
      tenantId: id,
      operationId: operation.operationId,
      state: TENANCY_OPERATION_STATES.pending,
    };
  }

  /**
   * A NAMED HUMAN ACCEPTS A CUSTOMER WHOSE VERIFICATION COULD NOT BE COMPLETED — the terminal
   * disposition a park did not have.
   *
   * WHY IT EXISTS AT ALL, and the argument this lane lost first time round. `verify`'s
   * `could-not-check` verdict parks: it costs no attempt, re-drives every 30 s, and clears the moment
   * the thing it waits on lands. That is the right disposition for a fault that gets fixed. It is NOT
   * a disposition for a fault that does not, and the difference is invisible from inside the park —
   * on `veyviz-staging` every customer ever created sat at `WAITING_CONFIGURATION` / `verify`
   * indefinitely, and "it parks visibly" was offered as though visible and actionable were the same
   * word. A state a customer cannot leave is not actionable however loudly it is displayed.
   *
   * SO THERE ARE NOW EXACTLY TWO DOORS OUT, and both of them move. The verifier can be made to
   * answer — this lane opened the NetworkPolicy that was silently dropping its probes, which is the
   * fix for the measured cause — or a person with `platform.tenants.verify` accepts the tenant on the
   * record. Neither is a timeout, and nothing here ever expires into an acceptance: no clock in this
   * service may decide that an unverified customer is good.
   *
   * WHAT IT DOES AND DOES NOT SKIP. It flips ONE step's result to SUCCEEDED and re-arms the operation.
   * The engine then resumes at the next unfinished step, which is `activate` — and `activate` still
   * runs in full, so the customer still does not go live unless a live invitation for their
   * administrator exists. An operator can accept the canary; they cannot accept the product.
   *
   * FOUR CHECKS, IN THIS ORDER, AND NOTHING IS WRITTEN UNTIL THE LAST:
   *
   * 1. A reason. Required here and optional everywhere else on this service — see
   *    `AcceptVerificationCommandInput`. A safety check waved through on a human's word needs the
   *    word.
   * 2. The tenant exists, or `404`.
   * 3. It has an operation, or `404` with `operationForTenantNotFound` — the same code and the same
   *    sentence the retry door uses, because it is the same absence.
   * 4. THE OPERATION IS PARKED ON THE VERIFICATION, and that is `WAITING_CONFIGURATION` at
   *    `VERIFY_STEP`. Refused with the state AND the step on the body otherwise, so a console can say
   *    which of the two it is.
   *
   *    THOSE TWO FACTS ARE SUFFICIENT, and it is worth writing down why rather than also matching on
   *    the detail token. `verify` throws exactly two codes: `verificationFailed`, which is retryable
   *    and therefore takes the ordinary failure path, and `verificationCouldNotCheck`, which is the
   *    only one in `CONFIGURATION_BLOCKED_CODES`. So a `verify` step that has PARKED can only have
   *    could-not-checked — a probe that answered wrongly never lands here, and must not, because
   *    accepting a realm that was checked and refused is a different and much worse act than accepting
   *    one nobody could reach. `tenant-recovery.spec.ts` proves that through the real engine with a
   *    verifier that returns `failed`, rather than restating the argument.
   *
   * THE FLIP IS A COMPARE-AND-SET ON THE PARKED STATE, which is the whole of its idempotency — the
   * same design as the retry's, for the same reason: it opens no operation, so there is no second row
   * for a key to deduplicate. Two operators accepting together: one matches, the other re-reads and is
   * answered with what is actually there.
   *
   * BOTH FACTS ARE ENFORCED TWICE, and the duplication is deliberate rather than redundant. The read
   * above refuses with a readable body naming the state and the step; the CAS filter below refuses
   * silently and is what holds when the row moves between the read and the write. A mutation sweep
   * measured that each half alone is sufficient — removing either one leaves the suite green, and
   * removing BOTH reddens `an acceptance is refused for a park at a step that is not the
   * verification`. So the two single mutations are equivalent mutants, which is recorded here rather
   * than reported as a covered mutation: a test cannot distinguish two enforcements of one rule, and
   * pretending otherwise is how a green sweep gets quoted as coverage it does not have.
   *
   * `attemptCount` IS LEFT ALONE. The operator is not buying a fresh budget for work that failed; the
   * step they accepted is not going to run again, and the steps after it have spent nothing.
   */
  async acceptVerification(
    id: string,
    input: AcceptVerificationCommandInput,
  ): Promise<TenancyOperationAccepted> {
    const actorId = input.actorId.trim();
    const reason = input.reason.trim();
    if (!actorId || !reason) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: 'tenancy.tenant.accept-verification requires an operator and a reason',
      });
    }
    await this.requireTenant(id);

    const newestId = (await this.newestOperationIdByTenant(id)).get(id);
    if (!newestId) {
      throw new NotFoundException({
        code: TENANCY_ERROR_CODES.operationForTenantNotFound,
        message: `tenant ${id} has no operation to accept`,
      });
    }
    const operation = (await this.operationModel
      .findOne({ operationId: newestId })
      .lean()
      .exec()) as TenantOperationEntity | null;
    if (!operation) {
      throw new NotFoundException({
        code: TENANCY_ERROR_CODES.operationForTenantNotFound,
        message: `tenant ${id} has no operation to accept`,
      });
    }
    if (
      operation.state !== TENANCY_OPERATION_STATES.waitingConfiguration ||
      operation.currentStep !== VERIFY_STEP
    ) {
      throw verificationNotAcceptable(operation);
    }

    const now = new Date();
    // The step's own record, rewritten rather than appended to: `stepResults` is one entry per step
    // and `upsertStepResult` in the engine has the same shape. `startedAt` is PRESERVED — the step did
    // start, and rewriting it would erase how long the customer waited.
    const results = (operation.stepResults ?? []).map((result) =>
      result.step === VERIFY_STEP
        ? {
            ...result,
            state: TENANCY_STEP_STATES.succeeded,
            completedAt: now,
            detailSafe: TENANCY_DETAIL_CODES.verificationAcceptedByOperator,
            // NO `realm:` EVIDENCE REF, which the passing path does add. An evidence ref is a pointer
            // to the thing that answered, and nothing answered.
          }
        : result,
    );

    const result = await this.operationModel
      .updateOne(
        {
          operationId: operation.operationId,
          state: TENANCY_OPERATION_STATES.waitingConfiguration,
          currentStep: VERIFY_STEP,
        },
        {
          $set: {
            state: TENANCY_OPERATION_STATES.pending,
            // Due immediately, for the reason the retry door gives: the claim query matches
            // `nextAttemptAt: { $lte: now }`, and a row left at the park's recheck time would sit
            // there while this call reported success.
            nextAttemptAt: now,
            stepResults: results,
            verificationAcceptedBy: actorId,
            verificationAcceptedAt: now,
            verificationAcceptedReason: reason,
          },
          $unset: { claimOwner: 1, claimExpiresAt: 1, failureCode: 1, failureDetailSafe: 1 },
        },
      )
      .exec();
    if ((result?.matchedCount ?? 0) !== 1) {
      // Somebody else accepted it, or the engine moved it, between the read and the write. Answer
      // with what is actually there — a 500 would be reporting a fault for a request that in effect
      // already happened.
      const current = await this.getOperation(operation.operationId);
      if (current.state === TENANCY_OPERATION_STATES.pending) {
        return { tenantId: id, operationId: current.operationId, state: current.state };
      }
      throw verificationNotAcceptable({
        operationId: current.operationId,
        state: current.state,
        currentStep: current.currentStep,
      });
    }

    return {
      tenantId: id,
      operationId: operation.operationId,
      state: TENANCY_OPERATION_STATES.pending,
    };
  }

  /**
   * THE ORDER OF THE FIVE STEPS IS THE CONTRACT, and each one is placed where it is for a reason.
   *
   * 1. The idempotency lookup runs FIRST, before legality. A retry of a key this service already
   *    accepted must be answered with its own operation whatever the tenant's state is now — the
   *    suspension it asked for may well have completed in between, and refusing the retry with
   *    "already suspended" would tell a caller its request failed when it succeeded. Same ordering,
   *    same reason, as `approveTenant`'s already-approved check.
   * 2. THE TWO CHECKS THAT MAKE A REPLAY HONEST, and they were both missing. An idempotency key here
   *    is scoped `{tenant, command, key}` and NOTHING TIME-BOUNDS IT — a customer is suspended,
   *    pays, is reactivated, and months later the same key is used again for a genuinely new
   *    decision. Measured, before this: the API answered `202 SUCCEEDED` with the OLD operation, so
   *    the console followed that id, read SUCCEEDED and told the operator the customer was stopped
   *    while the tenant was `ACTIVE` and nothing had been enqueued — and the audit row attributed
   *    the new decision to the old operator and the old reason.
   *
   *    (a) FINGERPRINT. Same key + a different operator or a different reason is not a retry, it is
   *        a different decision wearing the same name, and it is refused with
   *        `tenancy_idempotency_key_conflict` — the same verdict, code and remedy (mint a new key)
   *        that a create already gives.
   *    (b) SETTLED STATE. Even a byte-identical repeat is only answerable with the stored operation
   *        while that operation's effect is still in force. A SUCCEEDED suspend claims the tenant is
   *        `SUSPENDED`; if the tenant has since left that state, answering the replay would report a
   *        stop that is no longer true. An operation still running, or a FAILED one, is answered
   *        unconditionally — the first IS the request in flight, and the second is honestly what
   *        became of this key.
   * 3. An unknown tenant is a `404`, never a silent success.
   * 4. Legality, from the machine — WITH A RESUME. See the `resuming` note below.
   * 5. The in-flight guard, which is what stops a SECOND key opening a second operation over a
   *    tenant one is already driving. Step 1 stops the same key twice; only this stops two keys.
   * 6. Insert, with the unique index catching the concurrent pair that both passed step 1.
   *
   * Nothing is written before step 6, so every refusal above leaves the store untouched.
   */
  private async openLifecycleOperation(
    id: string,
    command: TenancyLifecycleCommand,
    input: LifecycleCommandInput,
    purgeApproval?: Pick<TenantOperationEntity, 'purgeApprovalRealm' | 'purgeApprovalPermission' | 'purgeApprovalPrincipalType' | 'purgeConfirmedSlugHash' | 'purgeApprovedAt'>,
  ): Promise<TenancyOperationAccepted> {
    const { operationType, enterState, settledState } = lifecycleCommandSpec(command);
    const idempotencyKey = input.idempotencyKey.trim();
    const actorId = input.actorId.trim();
    if (!idempotencyKey || !actorId) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: `tenancy.tenant.${command} requires an idempotency key and an operator`,
      });
    }
    const reason = input.reason?.trim() ?? '';
    const fingerprint = lifecycleRequestFingerprint(actorId, reason);

    const replay = await this.findLifecycleOperation(id, operationType, idempotencyKey);
    if (replay) {
      // STRICT ON AN ABSENT FINGERPRINT, deliberately, and it costs nothing: neither lifecycle
      // command exists on any deployed cell, so there is no stored row without one to be kind to.
      // The create path's own header records what "be kind to legacy rows" costs when there ARE
      // legacy rows; the answer is not to acquire the problem in the first place.
      if (replay.requestFingerprint !== fingerprint) {
        throw lifecycleIdempotencyKeyConflict(
          idempotencyKey,
          operationType,
          'a different operator or reason',
        );
      }
      const settled = (await this.requireTenant(id)).lifecycleState === settledState;
      if (replay.state !== TENANCY_OPERATION_STATES.succeeded || settled) {
        // A verified, typed reconfirmation can refresh legacy proof. Background work cannot.
        if (command === 'purge' && purgeApproval) {
          const { purgeApprovedAt: _approvedAt, ...refreshedProof } = purgeApproval;
          await this.operationModel.updateOne(
            { operationId: replay.operationId, tenantId: id, operationType, actorId, requestFingerprint: fingerprint },
            { $set: refreshedProof },
          ).exec();
        }
        return acceptedFrom(replay);
      }
      throw lifecycleIdempotencyKeyConflict(
        idempotencyKey,
        operationType,
        `the operation it names has already settled and the tenant is no longer ${settledState}`,
      );
    }

    const tenant = await this.requireTenant(id);
    // A RESUME IS LEGAL; A JUMP IS NOT. A step table that exhausts its attempt budget leaves the
    // tenant in the state its FIRST step entered — `SUSPENDING` for a suspend — and the machine's
    // only edge out of there is `SUSPENDING -> SUSPENDED`, which nothing drives any more because the
    // operation is terminal and the claim query never selects a terminal row. Measured before this
    // line existed: `state=FAILED failureCode=tenancy_attempts_exhausted`, tenant `SUSPENDING`, and
    // then BOTH `suspend` and `reactivate` refused with `tenancy_lifecycle_transition_not_legal` —
    // a customer neither running nor stopped, recoverable only by the hand-written database mutation
    // this whole feature exists to abolish.
    //
    // Re-entering the state the command already occupies is the narrowest thing that fixes it, and
    // it is narrow in the direction that matters: it opens NO cross-command path (a suspend still
    // cannot start from `REACTIVATING`, because `SUSPENDING !== REACTIVATING` and the machine has no
    // edge either), and step 5 below still refuses while anything is actually driving the tenant, so
    // a resume is only ever reachable once the previous operation is settled. The engine needs no
    // change: `drive` applies `enterState` only when the tenant is not already in it.
    //
    // Preferred over parking `catalogReadbackDisagreed` in `CONFIGURATION_BLOCKED_CODES`, which was
    // the other candidate: that fixes ONE cause of a stranded tenant, and a park is rendered by the
    // console as an in-flight tenant (see the note in `CONFIGURATION_BLOCKED_CODES`), so it would
    // trade a visibly failed operation for an invisible permanent one.
    const resuming = tenant.lifecycleState === enterState;
    if (!resuming && !isLegalLifecycleTransition(tenant.lifecycleState, enterState)) {
      throw lifecycleTransitionNotLegal(tenant, enterState);
    }

    const live = await this.liveLifecycleOperation(id, command);
    if (live) {
      throw new ConflictException({
        code: TENANCY_ERROR_CODES.lifecycleOperationInFlight,
        message: `tenant ${id} already has a ${live.operationType} operation in flight`,
        lifecycleState: tenant.lifecycleState,
      });
    }

    try {
      const created = await this.operationModel.create({
        operationId: randomUUID(),
        tenantId: id,
        idempotencyKey,
        requestFingerprint: fingerprint,
        operationType,
        state: TENANCY_OPERATION_STATES.pending,
        // Due immediately, exactly as create's is: the claim query matches
        // `nextAttemptAt: { $lte: now }`, and a row that left it unset would never be claimed.
        nextAttemptAt: new Date(),
        actorId,
        ...(command === 'delete' ? newRemovalClock(tenant.retentionPolicy, new Date()) : {}),
        ...(command === 'purge' ? purgeApproval : {}),
        ...(reason ? { reason } : {}),
      });
      return acceptedFrom(created as unknown as TenantOperationEntity);
    } catch (error) {
      // Two callers passed step 1 together and the unique index settled it. The loser is answered
      // with the winner's operation IF it is the same request — never with a 500, because an index
      // that turns a legitimate retry into an error is worse than no index: the caller retries
      // harder. The fingerprint is re-checked here for the same reason `acceptedIfSameRequest`
      // exists on the create path: the racing pair may be two different decisions.
      if (!isDuplicateKey(error)) throw error;
      const raced = await this.findLifecycleOperation(id, operationType, idempotencyKey);
      if (!raced) throw error;
      if (raced.requestFingerprint !== fingerprint) {
        throw lifecycleIdempotencyKeyConflict(
          idempotencyKey,
          operationType,
          'a different operator or reason',
        );
      }
      return acceptedFrom(raced);
    }
  }

  /** Owner-only AI hold operations keep the tenant lifecycle unchanged. */
  async openMeasurementPlanOperation(id:string,input:{idempotencyKey:string;actorId:string;expectedHold?:{withdrawOperationId:string;disabledGeneration:number}}):Promise<TenancyOperationAccepted>{
    const tenant=await this.requireTenant(id);
    const operationType=input.expectedHold?TENANCY_OPERATION_TYPES.tenantMeasurementPlanReleaseHold:TENANCY_OPERATION_TYPES.tenantMeasurementPlanWithdraw;
    const fingerprint=createHash('sha256').update(JSON.stringify({actorId:input.actorId,expectedHold:input.expectedHold??null})).digest('hex');
    const existing=await this.findLifecycleOperation(id,operationType,input.idempotencyKey);
    if(existing){if(existing.requestFingerprint!==fingerprint)throw lifecycleIdempotencyKeyConflict(input.idempotencyKey,operationType,'a different operator or hold');return acceptedFrom(existing);}
    try{
      const created=await this.operationModel.create({operationId:randomUUID(),tenantId:tenant.id,idempotencyKey:input.idempotencyKey,requestFingerprint:fingerprint,operationType,
        state:TENANCY_OPERATION_STATES.pending,nextAttemptAt:new Date(),actorId:input.actorId,...(input.expectedHold?{measurementExpectedHold:input.expectedHold}:{})});
      return acceptedFrom(created as unknown as TenantOperationEntity);
    }catch(error){
      if(!isDuplicateKey(error))throw error;
      const raced=await this.findLifecycleOperation(id,operationType,input.idempotencyKey);
      if(!raced)throw error;
      if(raced.requestFingerprint!==fingerprint)throw lifecycleIdempotencyKeyConflict(input.idempotencyKey,operationType,'a different operator or hold');
      return acceptedFrom(raced);
    }
  }

  /** The idempotency scope for a lifecycle command: this tenant, this command, this key. */
  private async findLifecycleOperation(
    tenantId: string,
    operationType: string,
    idempotencyKey: string,
  ): Promise<TenantOperationEntity | null> {
    return (await this.operationModel
      .findOne({ tenantId, operationType, idempotencyKey })
      .lean()
      .exec()) as TenantOperationEntity | null;
  }

  /**
   * A suspend, reactivate or delete over this tenant that is not finished.
   *
   * BLIND TO `tenant.create` FOR SUSPEND AND REACTIVATE, AND NOT BLIND TO IT FOR DELETE. One set with
   * a conditional member, because the two directions genuinely need different answers and the suite
   * proves both.
   *
   * WHY SUSPEND AND REACTIVATE STAY BLIND. `activate` is the create's LAST step, so a create whose
   * final success write threw leaves the operation `RUNNING` with an expired claim over a tenant that
   * is already `ACTIVE`. Counting that as in flight refuses every suspension of that customer
   * permanently, over a row nothing is driving — pinned by `tenant-suspension.spec.ts`'s "an ACTIVE
   * customer whose create operation is still RUNNING can still be suspended", which went red when this
   * was first written as an unconditional set.
   *
   * WHY DELETE CANNOT BE. This lane's new `VERIFYING -> DELETION_REQUESTED` edge made a create in
   * flight reachable by a delete for the first time. A create parked at `verify` sits at
   * `WAITING_CONFIGURATION`, which is not terminal and which `claim`'s `$or` selects, so a delete was
   * accepted alongside it and two claimable operations existed over one aggregate. If the delete
   * settled first, the create's next 30-second re-drive applied `verify`'s `enterState: VERIFYING`
   * from `DELETION_REQUESTED`, `assertLegalLifecycleTransition` threw, and the throw is not an
   * authored `TenancyStepError` — so the create died TERMINALLY as
   * `tenancy_illegal_lifecycle_transition`: a second death naming the machine instead of the cause,
   * which is exactly what `retryOperation`'s resume-legality check exists to prevent, arriving through
   * the delete door. On this cell that is not an edge case — a parked create is what EVERY customer
   * had.
   *
   * THE ASYMMETRY IS SAFE IN THE DIRECTION IT IS ASYMMETRIC. A suspend or reactivate leaves the tenant
   * inside the states a create's own steps re-enter, so a re-drive after one of them is legal and
   * nothing dies. Only the deletion chain has no way back.
   *
   * WHAT THE DELETE SIDE COSTS, stated rather than smoothed over: a customer whose create is genuinely
   * live — including the stale-RUNNING shape above — cannot be REMOVED until that create settles. They
   * can still be suspended, which is the half that stops service. For the park this lane cares about
   * there is a forward door (`acceptVerification`), and a create that has spent its budget is `FAILED`
   * and therefore settled, so the three dead tenants on the cell are deletable as they stand.
   *
   * `tenantDelete` IS IN THE SET, and leaving it out would have been the bug. The set is what stops a
   * SECOND key opening a second operation over a tenant one is already driving, and a deletion is
   * exactly the operation you least want racing a reactivation: the two would walk one aggregate's
   * lifecycle in opposite directions with no lease between them. Both directions matter — a delete in
   * flight blocks a suspend, and a suspend in flight blocks a delete.
   *
   * `TENANCY_OPERATION_TYPES` is read at call time and the membership is a `Set` rather than a chain
   * of `||`, so a fourth lifecycle type is one line here instead of a condition somebody extends
   * halfway. The require cycle in `lifecycleCommandSpec`'s header is why it is built inside the
   * method rather than at module scope.
   *
   * The state filter is applied in memory rather than as a `$nin`, which keeps this readable against
   * the same fake store every other query in this service is proven against. The candidate set is
   * one tenant's operations.
   */
  private async liveLifecycleOperation(
    tenantId: string,
    command: TenancyLifecycleCommand,
  ): Promise<TenantOperationEntity | null> {
    const lifecycleTypes = new Set<string>([
      TENANCY_OPERATION_TYPES.tenantSuspend,
      TENANCY_OPERATION_TYPES.tenantReactivate,
      TENANCY_OPERATION_TYPES.tenantDelete,
      ...(command === 'delete' ? [TENANCY_OPERATION_TYPES.tenantCreate] : []),
    ]);
    const documents = (await this.operationModel
      .find({ tenantId })
      .lean()
      .exec()) as unknown as TenantOperationEntity[];
    return (
      documents.find(
        (document) =>
          lifecycleTypes.has(document.operationType) && !isTerminalOperationState(document.state),
      ) ?? null
    );
  }

  /**
   * Refuses on an unknown id (RCA class 2: a failure must never render as an empty success).
   * A store error propagates as-is — never coerced into a not-found.
   */
  async getOperation(operationId: string): Promise<TenancyOperationRecord> {
    const document = (await this.operationModel
      .findOne({ operationId })
      .lean()
      .exec()) as TenantOperationEntity | null;
    if (!document) {
      throw new NotFoundException({
        code: TENANCY_ERROR_CODES.operationNotFound,
        message: `no operation with id ${operationId}`,
      });
    }
    return toOperationRecord(document);
  }

  /**
   * `forTenantId` narrows the timeline to one customer tenant; absent, returns the platform-wide
   * timeline. An empty array is only ever the result of a successful query — a store failure
   * throws rather than resolving to `[]` (RCA class 2).
   */
  async listOperations(forTenantId?: string): Promise<TenancyOperationRecord[]> {
    const filter = forTenantId ? { tenantId: forTenantId } : {};
    const documents = await this.operationModel.find(filter).sort({ createdAt: -1 }).lean().exec();
    return documents.map((document) => toOperationRecord(document));
  }

  /**
   * Pack 01 WI-3: mint the aggregate, enqueue the operation, return `202` immediately.
   *
   * This method NEVER runs a step. The 202 contract ("never block on execution", pack 01 line 102)
   * is not a latency preference — a create that ran its steps inline would hold the RPC socket
   * open across a Keycloak round trip and lose the whole operation if the caller hung up. The
   * engine picks the row up on its next poll.
   *
   * Idempotency is layered, and every layer does real work. The KEY is the authority, and it is
   * settled BEFORE the slug — a create that reached the slug first could pass slug uniqueness with
   * a different slug and mint a second tenant under a key that already had one.
   *
   * 1. A read on `{ operationType, idempotencyKey }`, ratified by a request fingerprint. This is
   *    the ordinary duplicate — the same caller retrying after a timeout — and it returns the SAME
   *    operation, never a second one. The fingerprint is what stops the SAME key describing a
   *    DIFFERENT request from being answered with this one; that is a conflict, not a retry.
   * 2. `tenant_create_requests`, a globally unique row on the raw key, claimed before anything is
   *    minted. This is what the read cannot do: two concurrent creates that both miss it. The
   *    winner keeps the key; the loser is answered from the winner's fingerprint — same request,
   *    resolve to the winner's operation; different request, `409`. Nothing is provisioned twice.
   * 3. The remaining unique indexes as the backstop one row later. `slug` is unique on `tenants`,
   *    so exactly one mints; the loser catches the duplicate key and adopts or is refused.
   *    `{tenantId, operationType, idempotencyKey}` is unique on `tenant_operations`.
   *
   * Duplicate key is CAUGHT and resolved, never surfaced: an index that turns a legitimate retry
   * into a 500 is worse than no index, because the caller then retries harder.
   */
  async createTenant(input: TenancyTenantCreateInput): Promise<TenancyOperationAccepted> {
    const intent = normalizeCreateInput(input);
    const fingerprint = createRequestFingerprint(intent);

    const existing = await this.findCreateOperation(intent.idempotencyKey);
    if (existing) return this.acceptedIfSameRequest(existing, fingerprint, intent);

    // AFTER THE REPLAY LOOKUP, BEFORE THE FIRST WRITE, and both halves of that placement are load-
    // bearing.
    //
    // It used to run first, which refused a caller RETRYING a create this service had already
    // accepted, if the plan had left the catalogue in between — a deploy that drops or renames an
    // entry turns every in-flight caller's idempotent retry into a 400 over an operation that is
    // already provisioning. The honest answer to "did you take my create" is the operation, and it
    // does not depend on what the catalogue says now.
    //
    // It stays ABOVE `claimIdempotencyKey` because that is the first WRITE a create makes: a refusal
    // below it durably poisons the caller's key for a request that produced nothing. Everything
    // between here and there is a read, so the "nothing is written before a refusal" property this
    // bound exists for is unchanged — and `planRevision` is not needed until `mintOrAdoptDraft`.
    const planRevision = this.requireCataloguedPlan(intent.planId);

    await this.claimIdempotencyKey(intent, fingerprint);

    let tenant: TenantEntity;
    try {
      tenant = await this.mintOrAdoptDraft(intent, fingerprint, planRevision);
    } catch (error) {
      // The slug is held by someone else. If that someone else is THIS create — a concurrent
      // caller with the same idempotency key that won the unique index a moment ago — the honest
      // answer is their operation, not a conflict the caller cannot act on.
      const raced = await this.findCreateOperation(intent.idempotencyKey);
      if (raced) return this.acceptedIfSameRequest(raced, fingerprint, intent);
      throw error;
    }

    try {
      const created = await this.operationModel.create({
        operationId: randomUUID(),
        tenantId: tenant.id,
        idempotencyKey: intent.idempotencyKey,
        requestFingerprint: fingerprint,
        operationType: TENANCY_OPERATION_TYPES.tenantCreate,
        state: TENANCY_OPERATION_STATES.pending,
        // Due immediately. The claim query matches `nextAttemptAt: { $lte: now }`, so an operation
        // that left this unset would sit in the collection forever without ever being claimed.
        nextAttemptAt: new Date(),
        actorId: intent.actorId,
        ...(intent.reason ? { reason: intent.reason } : {}),
      });
      return acceptedFrom(created as unknown as TenantOperationEntity);
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const raced = await this.findCreateOperation(intent.idempotencyKey);
      if (!raced) throw error;
      return this.acceptedIfSameRequest(raced, fingerprint, intent);
    }
  }

  /**
   * The one place a found operation is handed back to a caller, and the one place the caller's
   * idempotency promise is checked.
   *
   * A key that names a DIFFERENT request is not a retry. Answering it with this operation is how
   * "same key, different slug" minted a second tenant and reported the first one's id: the caller
   * was told its create had been accepted, and what had been accepted was somebody else's. A
   * conflict is the only answer that is true, and it is actionable — the caller mints a new key.
   */
  private acceptedIfSameRequest(
    operation: TenantOperationEntity,
    fingerprint: string,
    intent: NormalizedCreateIntent,
  ): TenancyOperationAccepted {
    if (operation.requestFingerprint !== fingerprint) throw idempotencyKeyConflict(intent);
    return acceptedFrom(operation);
  }

  /**
   * Claims the idempotency key globally, before a slug, a tenant or an operation exists.
   *
   * This is the FIRST write a create makes, and it is the whole answer to two creates for
   * different slugs sharing one key. Both miss the read above; both then arrive here; exactly one
   * inserts. The loser does not get to mint anything, so there is no second realm to clean up and
   * no second tenant to explain — the damage is prevented rather than bounded.
   *
   * The fingerprint on the winning row decides which answer the loser gets, and it is read from
   * the STORE rather than assumed: same request, fall through and let slug uniqueness and
   * `tenant_operations` resolve both callers onto one operation; different request, `409`, which
   * is the same verdict `acceptedIfSameRequest` reaches one step later for the sequential case.
   *
   * `tenant_create_requests` is not tenant data and is not tenant-scoped — see the header on its
   * model for why a globally unique index is right there and wrong on `tenant_operations`.
   */
  private async claimIdempotencyKey(
    intent: NormalizedCreateIntent,
    fingerprint: string,
  ): Promise<void> {
    try {
      await this.createRequestModel.create({
        idempotencyKey: intent.idempotencyKey,
        requestFingerprint: fingerprint,
      });
      return;
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }

    const claimed = (await this.createRequestModel
      .findOne({ idempotencyKey: intent.idempotencyKey })
      .lean()
      .exec()) as TenantCreateRequestEntity | null;
    // Gone between the failed insert and this read: nobody holds the key, so this create may
    // proceed and will re-claim it on its next attempt rather than being refused for a row that
    // does not exist.
    if (!claimed) return;
    if (claimed.requestFingerprint !== fingerprint) throw idempotencyKeyConflict(intent);
  }

  /**
   * The idempotency scope, stated once so read and write cannot use two of them.
   *
   * The lookup is by `{ operationType, idempotencyKey }` and NOT by tenant, because a create has
   * no tenant id until it mints one — a tenant-scoped read could only run after the mint, which is
   * after the damage. The unique INDEX on `tenant_operations` stays
   * `{ tenantId, operationType, idempotencyKey }` (a globally unique key on tenant data is a
   * channel by which one tenant's caller can collide with another's), so this read is the wider
   * guard and the index is the per-tenant race backstop underneath it. The fingerprint check is
   * what makes the wider scope safe rather than merely broad.
   *
   * The race this read cannot see — two creates that both miss it — is closed by
   * `claimIdempotencyKey`, on a collection that holds no tenant data and may therefore key on the
   * raw key alone.
   */
  private async findCreateOperation(idempotencyKey: string): Promise<TenantOperationEntity | null> {
    return (await this.operationModel
      .findOne({
        operationType: TENANCY_OPERATION_TYPES.tenantCreate,
        idempotencyKey,
      })
      .lean()
      .exec()) as TenantOperationEntity | null;
  }

  /**
   * Mint the DRAFT aggregate, or adopt one an interrupted create already left behind.
   *
   * Adoption is not a convenience. A worker that died between the tenant insert and the operation
   * insert leaves a DRAFT row holding the slug; without adoption every retry of that same create
   * would fail `slug_taken` forever, and the only way out would be a human deleting a row. A DRAFT
   * tenant has no realm, no catalog entry and no users, so adopting it is what "idempotent create"
   * means rather than a shortcut.
   *
   * The guard is the minted key, not the absence of an operation. "No create operation exists yet"
   * is equally true of a DRAFT another create minted microseconds ago and has not finished writing
   * its operation for, so that test handed a live create's tenant to a DIFFERENT create with a
   * different key. Matching `createIdempotencyKey` means only the same request may resume its own
   * interrupted mint; every other caller gets the conflict the unique slug index already decided.
   *
   * And the key is not enough on its own, because the crash it recovers from happens BEFORE the
   * operation — the row that carries the fingerprint — exists. A retry quoting the same key with a
   * changed display name, plan, region or tier would otherwise adopt a DRAFT built from the OLD
   * values and then record the NEW fingerprint on its operation, provisioning one thing while
   * claiming another. So the stored aggregate is re-fingerprinted and must match: the tenant
   * carries all five identity-bearing fields, so this needs no new column and no migration, only
   * the same function that fingerprints the request.
   */
  private async mintOrAdoptDraft(
    intent: NormalizedCreateIntent,
    fingerprint: string,
    planRevision: number,
  ): Promise<TenantEntity> {
    const defaultModuleSet = migratedModuleSetFor(intent.planId);
    // Bound to a TYPED name rather than spelled inline in the document below, and that is the whole
    // repair for a hole the header on `TENANT_MODULE_SET_ORIGINS` describes: the conditional spread
    // widens a literal to `string` before anything compares it against the union, so a bare wrong
    // `moduleSetOrigin` compiled cleanly here. Annotating `PLAN_DEFAULT_ORIGIN` gates the ARRAY;
    // this gates the WRITE.
    const composition: Pick<
      TenantEntity,
      'moduleSet' | 'moduleRevision' | 'moduleSetOrigin'
    > | null = defaultModuleSet
      ? {
          moduleSet: [...defaultModuleSet],
          moduleRevision: 1,
          moduleSetOrigin: PLAN_DEFAULT_ORIGIN,
        }
      : null;
    try {
      const created = await this.tenantModel.create({
        id: randomUUID(),
        slug: intent.slug,
        displayName: intent.displayName,
        lifecycleState: 'DRAFT',
        planId: intent.planId,
        adminEmail: intent.adminEmail,
        // Absent stays absent: an unsupplied phone or address is a document without the key, not a
        // document with an empty string in it. `toTenantDetailRecord` reads the difference back out
        // and the detail screen renders "none recorded" rather than a blank line pretending to be a
        // number.
        ...(intent.contactPhone ? { contactPhone: intent.contactPhone } : {}),
        ...(intent.businessAddress ? { businessAddress: intent.businessAddress } : {}),
        // WHICH VERSION OF THE PLAN THIS CUSTOMER WAS SOLD, recorded once at the door. Without it
        // `planId` alone selects the catalogue entry forever, so editing that entry in place
        // re-prices and re-entitles every existing tenant on the plan with nothing recording that it
        // happened. `EntitlementResolutionService` refuses to answer for a tenant whose stamp
        // disagrees with the catalogue the answering pod holds.
        planRevision,
        // THE COMPOSITION, AT THE DOOR (D15). A customer created after D15 has never had implicit
        // tier features to migrate, so nothing else would ever give them a `moduleSet` — and the
        // consequence is not "they get modules later": the create's own `bootstrap-iam-roles` step
        // resolves the snapshot moments from here, so a `business` customer without this line had
        // `prod.admin` and `prod.viewer` derived from 9 capabilities instead of 12 (no Analytics,
        // no Number-plate, no Watchlist), and the customer runs on short roles until something
        // rewrites them.
        //
        // CORRECTED, AND IN THE CUSTOMER'S FAVOUR: this used to say PERMANENT DIVERGENCE — "no
        // repair ever opens and Keycloak keeps the short roles for good". That is wrong, and the
        // difference between "no path repairs it" and "the next deploy repairs it" is exactly the
        // kind of fact a future lane would act on. `roleRepairIdempotencyKey()` digesting an
        // unchanged pack catalogue does NOT mean no repair opens: the unique key is
        // `{tenantId, operationType, idempotencyKey}`, and a tenant that reached ACTIVE after the
        // last sweep HAS NO ROW AT ALL. The next pod start sweeps, finds it ACTIVE with no repair
        // row, and inserts one — pinned by the passing test `the sweep opens a repair only for a
        // live customer, never for one being deleted`, which opens repairs from a fresh store. That
        // repair re-runs this same step against the by-then-composed row, and `plannedOutcome`
        // answers `converged` on an equal-revision permission-set difference, so the short role is
        // rewritten full with nobody pressing anything.
        //
        // WHICH IS A SELF-HEAL AT THE NEXT POD RESTART, NOT AN EXCUSE FOR OMITTING THIS LINE. The
        // customer runs on 9 capabilities until then — a deploy away, which can be days — and
        // `bootstrap-iam-roles` now refuses to derive from an owed-but-unwritten composition at all
        // (`moduleSetNotComposedYet`), so the honest description of the omission is "wrong screens
        // until the next restart", not "wrong screens forever".
        //
        // The SAME frozen table the migration uses, so the two paths cannot compose one plan two
        // ways. `plan_default` rather than `d15_tier_migration`, because this customer inherited
        // nothing — the platform picked the plan's default because no operator has composed them.
        // A plan the table does not name is left ABSENT, exactly as the migration leaves it: a
        // negotiated plan's composition is a commercial fact nobody has recorded, and `[]` would
        // record a decision to sell them nothing.
        ...(composition ?? {}),
        dataRegion: intent.dataRegion,
        isolationTier: intent.isolationTier,
        supportAccessPolicy: 'approval-required',
        retentionPolicy: 'standard-30d',
        createdBy: intent.actorId,
        createIdempotencyKey: intent.idempotencyKey,
      });
      return created as unknown as TenantEntity;
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;

      const held = (await this.tenantModel
        .findOne({ slug: intent.slug })
        .lean()
        .exec()) as TenantEntity | null;
      if (held?.lifecycleState === 'DRAFT' && held.createIdempotencyKey === intent.idempotencyKey) {
        if (createRequestFingerprint(held) === fingerprint) {
          return this.composeAdoptedDraft(held, defaultModuleSet);
        }
        // Same key, same slug, different intent: a different request wearing the same name. The
        // key conflict is the true statement, not `slug_taken` — the slug is not the disagreement.
        throw idempotencyKeyConflict(intent);
      }
      throw new ConflictException({
        code: TENANCY_ERROR_CODES.slugTaken,
        message: `slug ${intent.slug} is already in use`,
      });
    }
  }

  /**
   * COMPOSE A DRAFT THIS CREATE IS ADOPTING, AND WITHOUT IT THE CREATE-TIME COMPOSITION HAS A SIDE
   * DOOR THAT IS WORSE THAN THE HOLE IT CLOSED.
   *
   * `tenantModel.create` is the only write that carried the composition, so a DRAFT minted before
   * this release and resumed after it — an interrupted create, which is the whole reason adoption
   * exists — reached `bootstrap-iam-roles` with no `moduleSet` at all. Measured through the real
   * service: the adopted row read `moduleSet: undefined` and `moduleSetOrigin: undefined`, IAM
   * derived the tenant's roles from 7 capabilities instead of 10, the tenant reached ACTIVE, and
   * the NEXT pod's boot sweep then wrote `['analytics','watchlist','lnpr']` onto the row stamped
   * `d15_tier_migration`. The row therefore ends up LOOKING composed while Keycloak keeps the short
   * roles — strictly worse than staying uncomposed, because an uncomposed row is visibly uncomposed
   * and this one is not.
   *
   * CORRECTED, AND IN THE CUSTOMER'S FAVOUR: this used to end "so no repair ever opened ... for
   * good", reasoning from `roleRepairIdempotencyKey()` digesting an unchanged pack catalogue. The
   * digest is not what decides it. The unique key is `{tenantId, operationType, idempotencyKey}`,
   * and a tenant that reached ACTIVE after the last sweep has NO ROW for that key — so the next pod
   * start inserts one, that repair re-runs `bootstrap-iam-roles` against the by-then-composed row,
   * and `plannedOutcome` answers `converged` on an equal-revision permission-set difference. The
   * short role is rewritten full with no operator action. It self-heals at the next restart or
   * deploy; it does not heal before one, which is why this method still exists.
   *
   * AND THAT SAME SWEEP IS THE ONE THAT COULD DERIVE FROM AN EMPTY SET, which is why
   * `runBootstrapIamRoles` now refuses when a composition is owed and unwritten
   * (`moduleSetNotComposedYet`, retryable). The refusal delays the repair by one backoff; it must
   * never consume it, or the heal described above would be the thing the fix broke.
   *
   * THE SAME CONDITIONAL WRITE THE MIGRATION SWEEP USES, and the `$exists: false` predicate does
   * the same job here rather than being a belt on a brace: between the `findOne` that produced
   * `held` and this update, the sweep or another worker may have composed this customer, and an
   * unconditional `$set` would overwrite that composition with an inherited default.
   *
   * `plan_default`, never `d15_tier_migration`: this customer inherited nothing. The platform
   * picked the plan's default because no operator has composed them.
   *
   * THE SWEEP IS DELIBERATELY NOT WIDENED TO DRAFT/PROVISIONING INSTEAD. Composing a row while a
   * create is running is the race `ROLE_REPAIR_LIFECYCLE_STATES` exists to avoid — the same
   * customer would get different Keycloak roles depending on whether a pod happened to restart
   * before or after `bootstrap-iam-roles`. This write is inside the create that owns the row, so it
   * races nothing.
   *
   * IT CLAIMS ONLY WHAT IT WROTE. A racing composer means the update matched nothing, and `held` is
   * returned as read — stale by at most that one composition, never carrying a value this method
   * invented. A plan the migration table does not name leaves the row ABSENT, exactly as the create
   * and the sweep both leave it.
   *
   * A `held.moduleSet !== undefined` PRE-CHECK USED TO SIT ON THE GUARD BELOW AND IS DELETED. It was
   * a third guard over a claim two guards already carry — the filter protects the DATABASE, the
   * `modifiedCount` check protects the RETURN, and the pre-check protected neither uniquely: a
   * composed `held` fails `$exists: false`, so the update matches nothing and `held` is returned
   * exactly as it was. Measured, and that is why it goes: it made the compare-and-set UNREACHABLE
   * from the only test that seeded a composed row, so the filter predicate and the `modifiedCount`
   * check could each be deleted with the whole suite green. Both are now pinned individually by
   * `tenancy-create.spec.ts`'s interleave fixture. The cost of dropping it is one no-op `updateOne`
   * on an adopt that races a composer, which is the rarest path this service has.
   *
   * The engine's `composeUncomposedCreate` KEEPS its equivalent pre-check, and the difference is not
   * inconsistency: that one runs on every drive of every create, so the check it skips is a write
   * per poll rather than a write per interrupted create.
   */
  private async composeAdoptedDraft(
    held: TenantEntity,
    defaultModuleSet: readonly string[] | undefined,
  ): Promise<TenantEntity> {
    if (!defaultModuleSet) return held;
    // Typed at the WRITE, not only where `PLAN_DEFAULT_ORIGIN` is declared: annotating the constant
    // makes the compiler refuse a narrowed union, and it does NOT refuse a bare wrong literal
    // written here. `updateOne` runs no Mongoose validators, so such a literal persists a
    // `moduleSetOrigin` the schema enum forbids and an operator reads a provenance the enum rejects.
    const composition: Pick<TenantEntity, 'moduleSet' | 'moduleRevision' | 'moduleSetOrigin'> = {
      moduleSet: [...defaultModuleSet],
      moduleRevision: 1,
      moduleSetOrigin: PLAN_DEFAULT_ORIGIN,
    };
    const composed = await this.tenantModel
      .updateOne({ id: held.id, moduleSet: { $exists: false } }, { $set: composition })
      .exec();
    if (composed.modifiedCount === 0) return held;
    return { ...held, ...composition };
  }

  /**
   * REFUSE A PLAN NOBODY SELLS, AT THE DOOR, WHERE A HUMAN IS STILL LOOKING AT THE REQUEST.
   *
   * A mistyped plan id used to be accepted here and only discovered five steps later, inside
   * `iam.tenant.bootstrap-roles`, as a resolver refusal IAM reports as terminal — and a `FAILED`
   * operation is one the claim query never selects again, so correcting the plan afterwards moved
   * nothing. The slug and the idempotency key were already consumed by then, so the operator could
   * not even re-issue the corrected request under the same name. One typo, one permanently bricked
   * customer.
   *
   * The bound belongs BEFORE `claimIdempotencyKey` for the same reason the display-name bound does
   * (see `normalizeCreateInput`): the first write of a create claims the caller's key globally, and
   * a refusal after that point durably poisons it.
   *
   * AN EMPTY CATALOGUE IS A REFUSAL TOO, AND THE ROUND-2 EXEMPTION THAT SAID OTHERWISE IS DELETED.
   *
   * That exemption returned `0` on an unconfigured cell so the create path would "keep the
   * behaviour it has today". Its own recorded ceiling is what disproves it: a tenant created while
   * the catalogue was empty stamps `planRevision: 0`, `catalogueRevision` is a positive integer, so
   * that tenant can never match an entry afterwards no matter what is deployed later. Its operation
   * parks for ever, the slug and the idempotency key are consumed, and there is no plan-change or
   * delete command in this repository to move it. "Recreate it" is not a recovery — the name is
   * gone. So the exemption did not keep the create path up; it kept the create path SILENTLY
   * PRODUCING PERMANENTLY BRICKED CUSTOMERS, which is exactly the defect the paragraph above
   * describes for a typo.
   *
   * Refused at the door instead, before `claimIdempotencyKey`, so nothing is written and the SAME
   * request succeeds unchanged once the catalogue is deployed. That is what recoverable means here.
   *
   * Its own code rather than `planNotInCatalogue`, because the two need opposite operator actions:
   * one says "you typed the plan wrong", this one says "this deployment has no plan catalogue".
   * Sending a mistyped-plan message to an operator whose cell is simply unconfigured sends them
   * looking at their own request.
   */
  private requireCataloguedPlan(planId: string): number {
    if (this.catalogue.length === 0) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.planCatalogueNotConfigured,
        message:
          'this deployment has no plan catalogue configured, so no tenant can be created on it',
      });
    }
    const entry = findPlan(this.catalogue, planId);
    if (entry) return entry.catalogueRevision;
    // The requested id is echoed because the caller sent it; the catalogue's own contents are NOT
    // listed back — an entry carries prices and commercial terms, and this message crosses the
    // internal seam to a cross-tenant operator surface.
    throw new BadRequestException({
      code: TENANCY_ERROR_CODES.planNotInCatalogue,
      message: `plan '${planId}' is not defined in this deployment's plan catalogue`,
    });
  }
}

type NormalizedCreateIntent = {
  slug: string;
  displayName: string;
  planId: string;
  adminEmail: string;
  /**
   * ABSENT, never present-and-empty. A blank box on the create form arrives as `''`, and `''` is
   * not an answer — carrying it through would store an empty string that reads on the detail screen
   * as "a phone number was recorded" when none was.
   */
  contactPhone?: string;
  businessAddress?: string;
  dataRegion: string;
  isolationTier: string;
  idempotencyKey: string;
  actorId: string;
  reason?: string;
};

/**
 * The identity-bearing fields of a create, hashed — what an idempotency key is claiming is the
 * same.
 *
 * `actorId` and `reason` are deliberately OUT of it: who retried, and what they typed in the
 * reason box, do not change what gets built, and including them would turn a second operator
 * retrying the same create into a conflict. `slug`, `displayName`, `planId`, `dataRegion` and
 * `isolationTier` all do change it — the slug becomes a realm name, the region and tier decide
 * where the tenant lands — so a key reused across any of them is a different request wearing the
 * same name.
 *
 * `contactPhone` and `businessAddress` are OUT for the `actorId` reason and not for the
 * `adminEmail` reason, and the difference is worth stating because the three arrived together. No
 * step reads them, nothing is sent to them, and no realm, cell or invitation depends on them — so
 * two creates differing only in a phone number are the same request, and a key reused across a
 * corrected typo has to stay a retry. Folding them in would also re-digest every stored aggregate,
 * which the `adminEmail` note below records as costing a stranded DRAFT nothing can resume.
 *
 * `JSON.stringify` of an ARRAY, not of an object: an array pins the field order, so this cannot
 * quietly change meaning if somebody reorders the type above. The digest is one-way, which is why
 * a fingerprint may sit in a cross-tenant collection where the fields themselves may not.
 *
 * Typed on the five fields rather than on `NormalizedCreateIntent`, so a STORED aggregate can be
 * re-fingerprinted by the same function that fingerprinted the request. Two implementations of one
 * digest would eventually disagree, and the disagreement would read as "this is a different
 * request" on a retry that is not.
 */
type CreateIdentity = Pick<
  NormalizedCreateIntent,
  'slug' | 'displayName' | 'planId' | 'dataRegion' | 'isolationTier'
> & {
  /**
   * OPTIONAL here and required on the intent, because this type also fingerprints a STORED
   * aggregate, and a row that predates `adminEmail` genuinely does not have one. `?? null` below
   * is what makes those two cases digest to the same value as each other and to nothing else.
   */
  adminEmail?: string;
};

function createRequestFingerprint(intent: CreateIdentity): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        intent.slug,
        intent.displayName,
        intent.planId,
        intent.dataRegion,
        intent.isolationTier,
        // IN the fingerprint, and it belongs there for exactly the reason the header states: WHO
        // the tenant is being created for changes what gets built — a different human is mailed a
        // credential-equivalent link. Left out, one idempotency key reused with a second address
        // would be answered with the first operation, and the caller would be told its create had
        // been accepted while somebody else was invited.
        //
        // THE COST, STATED, AND IT IS WORSE THAN "MINT A NEW KEY" — corrected after review.
        //
        // This changes the digest of EVERY create, including ones already stored. A create that
        // minted a DRAFT before this field existed and is retried after the deploy has NO working
        // retry at all: the SAME key is refused by `claimIdempotencyKey` because the stored claim
        // carries the pre-change digest, and a NEW key cannot adopt the DRAFT because
        // `mintOrAdoptDraft` requires `createIdempotencyKey` to match, so it loses to slug
        // uniqueness instead. The slug stays held by a DRAFT nothing can resume.
        //
        // MEASURED BEFORE ANY MIGRATION WAS DESIGNED, because a migration for a row that cannot
        // exist is dead code that reads as load-bearing. On 2026-08-12, against `veyviz-staging` —
        // the only environment, and the only one running this service, since `values.yaml` ships
        // `tenancy.enabled: false` and only the staging values override it: database
        // `veyviz_tenancy` holds `tenants` 0, `tenant_operations` 0, `tenant_create_requests` 0.
        // The only writer is `POST /api/platform/tenants`, which `PlatformRealmGuard` refuses with
        // "platform operator realm is not configured" while `PLATFORM_OPERATOR_REALM` is empty —
        // and it is empty on the running api-gateway, as is `TENANCY_HOST`. The web BFF exposes GET
        // only. So there is no stranded DRAFT anywhere and no route by which one can be minted
        // before this ships.
        //
        // THE RECOVERY, IF ONE EVER IS: delete the `tenants` row holding the slug and the
        // `tenant_create_requests` row holding the key. Both are DRAFT-only bookkeeping — a DRAFT
        // has no realm, no catalog entry and no users — and the create then runs from the start.
        // `tenancy-create.spec.ts` executes exactly that sequence, so the cleanup path is proved
        // rather than asserted, and it also pins that the two refusals above stay LOUD (409 with a
        // code) rather than becoming a silent adoption of a DRAFT built for a different request.
        intent.adminEmail ?? null,
      ]),
    )
    .digest('hex');
}

/**
 * Explicit validation, not Zod.
 *
 * `services/tenancy` does not depend on zod and this is six required strings; adding a runtime
 * schema library to a service for six `typeof` checks is a dependency bought with nothing. The
 * shapes that actually need a schema (the catalog projection) are `libs/shared`'s and already
 * have one.
 *
 * `tenantId` is NOT checked here — `PlatformCommandGuard` has already refused anything that is
 * not the platform literal, before this method exists. Re-checking it would put the same rule in
 * two places and invite them to disagree.
 */
export function normalizeCreateInput(input: TenancyTenantCreateInput): NormalizedCreateIntent {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const slug = text(input?.slug).toLowerCase();
  const displayName = text(input?.displayName);
  const planId = text(input?.planId);
  const adminEmail = text(input?.adminEmail).toLowerCase();
  // TRIMMED AND NOT OTHERWISE TOUCHED. A phone number is not lower-cased (it has no case) and an
  // address is not re-spaced: an operator's line breaks are how the customer's own post is
  // addressed, and re-flowing them here would be this service editing a customer's address.
  const contactPhone = text(input?.contactPhone);
  const businessAddress = text(input?.businessAddress);
  const idempotencyKey = text(input?.idempotencyKey);
  const actorId = text(input?.actorId);
  const reason = text(input?.reason);

  const invalid = (message: string) => {
    throw new BadRequestException({ code: TENANCY_ERROR_CODES.invalidRequest, message });
  };

  // Slug is checked at the door AND again in the validate-intent step. Here it is a bad request
  // the caller can fix; there it is a provisioning failure on a stored aggregate. Same rule, two
  // audiences, and a slug that reached the store unchecked is a realm name nobody can rename.
  if (!TENANT_SLUG_PATTERN.test(slug)) invalid('slug must be a DNS label: [a-z0-9] and inner -');
  // `platform` satisfies the DNS-label grammar and every normalisation rule, and is reserved
  // everywhere else: the shared contract pins it as the platform scope literal, the tenant-scoped
  // guard refuses it, AI integration refuses it, and IAM's realm provisioner refuses it BEFORE
  // writing a realm. Without this line the create is ACCEPTED, a DRAFT aggregate and an operation
  // are persisted, and the saga then dies unrecoverably several steps later with the slug — a
  // unique index — permanently occupied by a tenant that can never be provisioned. Refused on the
  // NORMALISED value, so `Platform` and `  platform  ` cannot walk past a raw-equality check.
  if (slug === PLATFORM_TENANT_ID) {
    invalid(`slug '${PLATFORM_TENANT_ID}' is reserved for the platform scope`);
  }
  if (!displayName) invalid('displayName is required');
  // BEFORE the idempotency key is claimed, which is the whole reason this bound is duplicated here
  // rather than left to `maxlength` on the schema. `createTenant` claims the key globally on its
  // first write; a name the SCHEMA rejects one write later leaves that claim behind with no tenant
  // and no operation, no cleanup writer exists for it, and the corrected retry fingerprints
  // differently — so the caller's key is durably poisoned and it must invent a new one to proceed.
  if (displayName.length > TENANT_DISPLAY_NAME_MAX_LENGTH) {
    invalid(`displayName must be at most ${TENANT_DISPLAY_NAME_MAX_LENGTH} characters`);
  }
  if (!planId) invalid('planId is required');
  // BEFORE the idempotency key is claimed, for the same reason the display-name bound is: the key
  // is claimed globally on the first write, and a value the SCHEMA would reject one write later
  // leaves that claim behind holding nothing. Both bounds are checked here, in this order, so an
  // over-long address is refused as itself rather than as a pattern miss.
  //
  // Refused on the NORMALISED value. `  Admin@Example.COM ` and `admin@example.com` are one
  // address, and IAM lowercases before it keys an invitation on it, so accepting a raw spelling
  // here would let two creates name one human and the second one read as a resend nobody asked for.
  if (!adminEmail) invalid('adminEmail is required');
  if (adminEmail.length > TENANT_ADMIN_EMAIL_MAX_LENGTH) {
    invalid(`adminEmail must be at most ${TENANT_ADMIN_EMAIL_MAX_LENGTH} characters`);
  }
  // The message does NOT echo the value: this string is a customer's administrator's address and
  // the exception body is rendered wherever the create was called from.
  if (!TENANT_ADMIN_EMAIL_PATTERN.test(adminEmail)) invalid('adminEmail must be an email address');
  // OPTIONAL, so an absent one is skipped rather than refused — every customer already on a cell
  // was created without either. A value that IS supplied is bounded and shape-checked here, before
  // `claimIdempotencyKey`, for the reason the two bounds above give: a rejection one write later
  // leaves the caller's key claimed by a request that produced nothing.
  //
  // NEITHER MESSAGE ECHOES THE VALUE. A phone number and a postal address are personal data and
  // this exception body is rendered wherever the create was called from — the same rule the
  // adminEmail pattern refusal above follows.
  if (contactPhone) {
    if (contactPhone.length > TENANT_CONTACT_PHONE_MAX_LENGTH) {
      invalid(`contactPhone must be at most ${TENANT_CONTACT_PHONE_MAX_LENGTH} characters`);
    }
    if (!TENANT_CONTACT_PHONE_PATTERN.test(contactPhone)) {
      invalid('contactPhone must be a phone number');
    }
  }
  if (businessAddress.length > TENANT_BUSINESS_ADDRESS_MAX_LENGTH) {
    invalid(`businessAddress must be at most ${TENANT_BUSINESS_ADDRESS_MAX_LENGTH} characters`);
  }
  if (!idempotencyKey) invalid('idempotencyKey is required');
  if (!actorId) invalid('actorId is required');

  return {
    slug,
    displayName,
    planId,
    adminEmail,
    ...(contactPhone ? { contactPhone } : {}),
    ...(businessAddress ? { businessAddress } : {}),
    // Defaults, not guesses: pack 01 WI-2 requires both fields on the aggregate, and the shared
    // cell in `asia-south1` is the only cell that exists (AGENTS.md GKE production profile).
    dataRegion: text(input?.dataRegion) || 'asia-south1',
    isolationTier: text(input?.isolationTier) || 'shared-cell',
    idempotencyKey,
    actorId,
    ...(reason ? { reason } : {}),
  };
}

/** The pack 01 WI-3 `202` body, and nothing else: `{ tenantId, operationId, state }`. */
export function acceptedFrom(operation: TenantOperationEntity): TenancyOperationAccepted {
  return {
    tenantId: operation.tenantId,
    operationId: operation.operationId,
    state: operation.state,
  };
}

/**
 * Field-by-field, not a spread of the document.
 *
 * A spread would put `_id`, `schemaVersion` and the mongoose timestamps on the wire, and would
 * silently publish every column a later work item adds to the collection. The contract type is
 * the wire shape; anything not listed here does not leave this service.
 */
export function toTenantRecord(
  document: Partial<TenantEntity>,
  /**
   * Derived by `newestOperationIdByTenant`, never read off the aggregate — there is no such column
   * and deliberately so. Optional so the callers that have no operation context (`approveTenant`'s
   * echo of the record it just wrote) stay one line, and so a tenant with no operation at all is
   * ABSENT on the wire rather than present-and-empty: absent means "there is nothing to read",
   * which is a different sentence from "the read came back blank".
   */
  currentOperationId?: string,
): TenancyTenantRecord {
  return {
    id: document.id as string,
    slug: document.slug as string,
    displayName: document.displayName as string,
    lifecycleState: document.lifecycleState as TenancyTenantRecord['lifecycleState'],
    planId: document.planId as string,
    planRevision: document.planRevision as number,
    entitlementRevision: document.entitlementRevision as number,
    dataRegion: document.dataRegion as string,
    isolationTier: document.isolationTier as string,
    ...(document.cellId === undefined ? {} : { cellId: document.cellId }),
    desiredConfigurationRevision: document.desiredConfigurationRevision as number,
    observedConfigurationRevision: document.observedConfigurationRevision as number,
    supportAccessPolicy: document.supportAccessPolicy as string,
    retentionPolicy: document.retentionPolicy as string,
    createdBy: document.createdBy as string,
    ...(document.approvedBy === undefined ? {} : { approvedBy: document.approvedBy }),
    ...(currentOperationId === undefined ? {} : { currentOperationId }),
  };
}

/**
 * The INVENTORY row plus the three contact fields — the projection for a read about ONE customer.
 *
 * TWO PROJECTIONS AND NOT ONE, AND THE SECOND ONE IS THE PRIVACY BOUNDARY. `adminEmail`,
 * `contactPhone` and `businessAddress` are personal data about a named human at a customer.
 * `tenancy.tenant.list` returns every customer on the cell at once and an inventory grid draws a
 * row without any of them, so the list keeps `toTenantRecord` and this is used by the two reads an
 * operator makes about a customer they have already opened: `tenancy.tenant.get`, and the record
 * `approveTenant` answers with — which is what lets the console name the address the invitation
 * went to instead of saying "the address recorded when this customer was created".
 *
 * Pointing `listTenants` at this function is the mutation the spec beside it exists to catch.
 *
 * SPREADS `toTenantRecord`'S RESULT, WHICH IS NOT THE SPREAD ITS HEADER FORBIDS. That rule is about
 * spreading the mongoose DOCUMENT, which would put `_id`, `schemaVersion` and the timestamps on the
 * wire and would publish every column a later work item adds. What is spread here has already been
 * through that filter field by field; the three additions below are then listed one by one for the
 * same reason.
 */
export function toTenantDetailRecord(
  document: Partial<TenantEntity>,
  currentOperationId?: string,
): TenancyTenantRecord {
  const raw=document.measurementAIHold;
  let measurementPlanHold:{withdrawOperationId:string;disabledGeneration:number|null;status:'held'|'release_pending'}|undefined;
  if(raw&&typeof raw==='object'&&!Array.isArray(raw)){
    const hold=raw as Record<string,unknown>,keys=Object.keys(hold);
    const validId=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&value.length<=200&&value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value);
    if(validId(hold.withdrawOperationId)&&
      (hold.state==='held'&&keys.length===2||hold.state==='release_pending'&&keys.length===3&&validId(hold.releaseOperationId))){
      let disabledGeneration:number|null=null;
      const current=document.measurementPlanControl as Record<string,unknown>|undefined;
      if(current&&typeof current==='object'&&!Array.isArray(current)&&Object.keys(current).every(key=>['desired','completedAck','acceptedReceipt'].includes(key))){
        const desired=MeasurementPlanControlInstallSchema.safeParse(current.desired),ack=MeasurementPlanControlAckSchema.safeParse(current.completedAck);
        const receipt=current.acceptedReceipt===undefined?undefined:MeasurementPlanControlAcceptedReceiptSchema.safeParse(current.acceptedReceipt);
        if(desired.success&&ack.success&&desired.data.fence.state==='disabled'&&desired.data.fence.tenantId===document.slug&&desired.data.fence.sourceOperationId===hold.withdrawOperationId&&(!receipt||receipt.success&&measurementWorkCanonical(receipt.data.install)===measurementWorkCanonical(desired.data))){
          const {expectedGeneration:_generation,payloadHash,...payload}=desired.data;
          const hash=createHash('sha256').update(measurementWorkCanonical({...payload,expectedGeneration:_generation})).digest('hex');
          const {expectedGeneration:_expected,...expectedAck}=desired.data;
          if(hash===payloadHash&&measurementWorkCanonical(ack.data.data)===measurementWorkCanonical(expectedAck))disabledGeneration=desired.data.fence.planGeneration;
        }
      }
      measurementPlanHold={withdrawOperationId:hold.withdrawOperationId,disabledGeneration,status:hold.state as 'held'|'release_pending'};
    }
  }
  return {
    ...toTenantRecord(document, currentOperationId),
    ...(measurementPlanHold?{measurementPlanHold}:{}),
    // Absent, never present-and-empty. A customer created before these fields existed has no phone
    // and no address, and "nobody recorded one" is a different sentence from "it is blank".
    ...(document.adminEmail === undefined ? {} : { adminEmail: document.adminEmail }),
    ...(document.contactPhone === undefined ? {} : { contactPhone: document.contactPhone }),
    ...(document.businessAddress === undefined
      ? {}
      : { businessAddress: document.businessAddress }),
  };
}

/**
 * Field-by-field, not a spread — same discipline as `toTenantRecord`, and load-bearing here for
 * an extra reason: `strict: 'throw'` on `TenantOperationEntity` means a spread would put `_id`,
 * `schemaVersion`, `tenantId`, `requestFingerprint`, `claimOwner` and `claimExpiresAt` (the
 * internal claim/lease pair — never a wire concept) on `TenancyOperationRecord`, which declares
 * none of them. `createdAt`/`updatedAt` are `timestamps: true` runtime fields, not declared props,
 * and are excluded the same way `tenant.model.spec.ts` requires for `TenantEntity`.
 */
export function toOperationStepResultRecord(
  step: TenantOperationStepResultEntity,
): TenancyOperationStepResult {
  const evidenceRefs = safeEvidenceRefs(step.evidenceRefs);
  return {
    step: step.step,
    startedAt: new Date(step.startedAt).toISOString(),
    state: step.state,
    ...(step.completedAt === undefined
      ? {}
      : { completedAt: new Date(step.completedAt).toISOString() }),
    ...(step.detailSafe === undefined ? {} : { detailSafe: step.detailSafe }),
    ...(evidenceRefs === undefined ? {} : { evidenceRefs }),
  };
}

export function toOperationRecord(
  document: Partial<TenantOperationEntity>,
): TenancyOperationRecord {
  const evidenceRefs = safeEvidenceRefs(document.evidenceRefs);
  return {
    operationId: document.operationId as string,
    idempotencyKey: document.idempotencyKey as string,
    operationType: document.operationType as string,
    desiredRevision: document.desiredRevision as number,
    state: document.state as string,
    ...(document.currentStep === undefined ? {} : { currentStep: document.currentStep }),
    stepResults: (document.stepResults ?? []).map((step) => toOperationStepResultRecord(step)),
    attemptCount: document.attemptCount as number,
    ...(document.nextAttemptAt === undefined
      ? {}
      : { nextAttemptAt: new Date(document.nextAttemptAt).toISOString() }),
    ...(document.failureCode === undefined ? {} : { failureCode: document.failureCode }),
    ...(document.failureDetailSafe === undefined
      ? {}
      : { failureDetailSafe: document.failureDetailSafe }),
    ...(document.compensationState === undefined
      ? {}
      : { compensationState: document.compensationState }),
    actorId: document.actorId as string,
    // ABSENT STAYS ABSENT, and none of the three is defaulted. An operation nobody has retried has no
    // retry history, which is a different sentence from "retried zero times by nobody at no time" —
    // and a console that cannot tell them apart would render a retry row for every operation. Same
    // rule as `currentOperationId` on `toTenantRecord`.
    ...(document.retryCount === undefined ? {} : { retryCount: document.retryCount }),
    ...(document.retriedBy === undefined ? {} : { retriedBy: document.retriedBy }),
    ...(document.retriedAt === undefined
      ? {}
      : { retriedAt: new Date(document.retriedAt).toISOString() }),
    ...(document.retryReason === undefined ? {} : { retryReason: document.retryReason }),
    // PUBLISHED, not merely stored. A field written to the row and withheld from the record is the
    // same defect as one accepted and dropped, one layer further in: the console would show an
    // operation that reached `activate` with nothing on screen to say a human had waved its
    // verification through.
    ...(document.verificationAcceptedBy === undefined
      ? {}
      : { verificationAcceptedBy: document.verificationAcceptedBy }),
    ...(document.verificationAcceptedAt === undefined
      ? {}
      : { verificationAcceptedAt: new Date(document.verificationAcceptedAt).toISOString() }),
    ...(document.verificationAcceptedReason === undefined
      ? {}
      : { verificationAcceptedReason: document.verificationAcceptedReason }),
    ...(document.reason === undefined ? {} : { reason: document.reason }),
    ...(document.traceId === undefined ? {} : { traceId: document.traceId }),
    ...(evidenceRefs === undefined ? {} : { evidenceRefs }),
  };
}
