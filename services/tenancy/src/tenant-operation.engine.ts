import { purgeRetentionRefusal, TENANT_RETENTION_ERROR_CODES } from './tenant-removal-retention';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {MeasurementPlanIntentService} from './entitlements/measurement-plan-intent.service';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules. Same reason and same import line as
// `services/iam/src/domain/live-reader-security-outbox.dispatcher.ts:6-9`.
import {
  startAdaptivePoller,
  type AdaptivePoller,
} from '@veyviz/shared/dist/domain/adaptive-poller';
import { capabilityGrantFingerprint } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import {
  TENANT_PURGE_COMMANDS,
  TENANT_PURGE_DELEGATED_MARKER,
  TENANT_PURGE_SURVIVORS,
  TENANT_PURGE_UNCONFIGURED_MARKER,
  cellIdSchema,
  tenantPurgeCommandOwner,
  type TenantLifecycleState,
} from '@veyviz/contracts';
import type { Model } from 'mongoose';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  ENTITLEMENT_READ_CAPABILITY_BYTES,
  hashEntitlementReadCapability,
} from './entitlements/entitlement-read-capability';
import { PLAN_DEFAULT_ORIGIN, migratedModuleSetFor } from './entitlements/tenant-modules';
import {
  TenantOperationEntity,
  type TenantOperationStepResultEntity,
} from './models/tenant-operation.model';
import { TENANT_SLUG_PATTERN, TenantEntity } from './models/tenant.model';
import {
  TENANT_LIFECYCLE_ERROR_CODE,
  assertLegalLifecycleTransition,
  isLegalLifecycleTransition,
} from './tenant-lifecycle';
import {
  TENANCY_IDENTITY_PROVISIONER,
  TENANT_ADMIN_ROLE,
  type IdentityProvisionRequest,
  type TenancyIdentityProvisioner,
} from './identity-provisioner';
import { TenantCatalogService } from './catalog/tenant-catalog.service';
import {
  TENANT_VERIFICATION_PORT,
  TENANT_VERIFICATION_REASONS,
  TENANT_VERIFICATION_VERDICTS,
  buildTenantVerificationPlan,
  runTenantVerification,
  type TenantVerificationPort,
  type TenantVerificationReason,
} from './verification/tenant-verification';
// The pure seam only. `purge/rpc-purge.port.ts` is deliberately NOT imported here: it pulls in
// `@nestjs/microservices` and a TLS/file read at module load, and the engine is the module every
// spec in this service constructs directly. Same separation, same reason, as `identity-provisioner`
// against `iam-identity-provisioner`.
import {
  TENANT_PURGE_PORT,
  TenantPurgeSendError,
  TenantPurgeTargetUnconfiguredError,
  type TenantPurgePort,
} from './purge/tenant-purge';

/**
 * Operation-state taxonomy, owned by this service.
 *
 * `TenancyOperationRecord.state` is a plain `string` in `@veyviz/contracts` on purpose ("L1 owns
 * the operation-state taxonomy and will grow it as the saga's failure matrix is built out"), so
 * this is the authority for it and it is intentionally NOT in the contract package.
 *
 * `PENDING` covers both "never started" and "released for retry": the claim query below treats
 * them identically, which is what makes a retry indistinguishable from a first run and therefore
 * impossible to get wrong.
 *
 * `WAITING_APPROVAL` is NOT one of those. An operation parked on a human is durably parked: it is
 * neither running nor failed, and it must not be swept, retried into an attempt budget, or
 * reported to an operator as a broken provision. It exists because the alternative — recording
 * "no approval yet" as a terminal `FAILED` — made human approval a permanent kill: the claim
 * query never selects `FAILED`, so setting `approvedBy` afterwards moved nothing, ever.
 *
 * `WAITING_CONFIGURATION` IS NEW, and it is that same lesson applied to the second thing an
 * operation can be blocked on that no retry can fix: this deployment's own configuration. A
 * placement that cannot name a cell — the key unset, the value not a legal cell id, or the
 * aggregate already in a different cell — was recorded terminal `FAILED`, and the claim query
 * never selects `FAILED`. So an operator who FIXED the configuration and retried got the same
 * failed operation back for the same idempotency key, and a slug-uniqueness conflict for a new
 * one: recovery took a hand-written database mutation. Since nothing in `deploy/` supplies
 * `TENANCY_CELL_ID` yet, that was going to be the FIRST thing every create hit.
 *
 * Parked, it is durable, cheap, visible and self-healing: the recheck picks it up on the deploy
 * that fixes it, with no operator action, no new idempotency key and no attempt spent.
 *
 * A NEW STATE, SAID LOUDLY. `TenancyOperationRecord.state` is a plain `string` in
 * `@veyviz/contracts` on purpose, so this is additive rather than a contract change and no
 * consumer's union has to grow — but anything that BRANCHES on operation state must cope with it.
 * Checked at the time of writing: `tenancy.service.ts` has no exhaustive switch on state (it reads
 * `PENDING` when minting and otherwise passes the stored string through `acceptedFrom`), and no
 * other package in the workspace reads `TENANCY_OPERATION_STATES` at all.
 */
export const TENANCY_OPERATION_STATES = {
  pending: 'PENDING',
  running: 'RUNNING',
  waitingApproval: 'WAITING_APPROVAL',
  waitingConfiguration: 'WAITING_CONFIGURATION',
  succeeded: 'SUCCEEDED',
  failed: 'FAILED',
} as const;

export const TENANCY_STEP_STATES = {
  running: 'RUNNING',
  succeeded: 'SUCCEEDED',
  failed: 'FAILED',
} as const;

/**
 * The operation types this build drives. Pack 06 WI-3's suspend/reactivate join pack 01's create.
 *
 * THEY ARE OPERATIONS RATHER THAN DIRECT WRITES, and that is the whole of the design decision. A
 * suspend implemented as an `updateOne` on `lifecycleState` would need its own idempotency, its own
 * audit row, its own transition check and its own catalog republish — four mechanisms rebuilt beside
 * four that already exist and are already proven here. As operations they inherit every one of them:
 * the claim/lease so two replicas cannot both drive it, the `{tenantId, operationType,
 * idempotencyKey}` unique index so a repeated command has no second effect, the append-only
 * `tenant_operations` row naming the human in `actorId`, the lifecycle machine through `enterState`,
 * and `drive`'s republish on every lifecycle move — which is what actually cuts a customer off,
 * because the published catalog's `keycloakAllowedTenants` is `ACTIVE`-only.
 *
 * DELETION IS HERE NOW, AND THE SENTENCE THAT USED TO FORBID IT IS ANSWERED RATHER THAN DELETED.
 * It read: "DELETION IS NOT HERE AND MUST NOT BE ADDED HERE. `DELETION_REQUESTED` and everything
 * past it is pack 06 WI-4's chain with its own second-person approval; suspension is reversible and
 * deletes nothing." Every clause of that is still true, and `tenantDelete` does not contradict any
 * of it, because it drives ONE edge — to `DELETION_REQUESTED` — and nothing past it:
 *
 * - the SECOND-PERSON APPROVAL guards `RETENTION_HOLD -> PURGE_APPROVED`, four states further on,
 *   which `TENANT_DELETE_STEPS` does not reach — `TENANT_PURGE_STEPS` below does, behind a check at
 *   `TenancyService.purgeTenant`'s door;
 * - the PURGE is `TENANT_PURGE_COMMANDS`, and `TENANT_PURGE_STEPS` is what fans out to them;
 * - and `TENANT_DELETE_STEPS` deletes no data at all. It moves the aggregate and republishes the
 *   catalog, exactly as suspension does — which is what actually stops the customer, because the
 *   published allowlist is `ACTIVE`-only.
 *
 * WHY IT EXISTS AT ALL: `PROVISIONING_FAILED -> DELETION_REQUESTED` has been a declared legal edge
 * since WI-2 and was driven by nothing, so a customer whose provisioning failed could never be
 * removed. Measured on `veyviz-staging`: three such tenants, accumulating with no route out.
 *
 * THE PURGE IS HERE NOW, AND THE PARAGRAPH ABOVE IS WHAT IT HAD TO ANSWER RATHER THAN DELETE. All
 * three of its clauses stood on the build they were written for and two of them still stand:
 *
 * - the SECOND-PERSON APPROVAL is real and is enforced, at the door rather than in a step. A purge is
 *   refused when the tenant's own `tenant.delete` operation names the same actor, so no operation row
 *   is opened for an operator approving their own purge. It is a separate COMMAND from delete for
 *   exactly that reason: one command cannot carry two people's decisions.
 * - the PURGE COMMANDS are still almost entirely unhandled, and that is why `TENANT_PURGE_STEPS`
 *   treats an unserved command as a TERMINAL failure of its own step. The fan-out that would have
 *   been "calling nothing and then reporting success" is instead a fan-out that stops at the first
 *   owner which cannot prove it deleted anything.
 * - `TENANT_DELETE_STEPS` still deletes no data at all. Unchanged, and its header still says so.
 */
export const TENANCY_OPERATION_TYPES = {
  tenantCreate: 'tenant.create',
  tenantSuspend: 'tenant.suspend',
  tenantReactivate: 'tenant.reactivate',
  tenantDelete: 'tenant.delete',
  tenantPurge: 'tenant.purge',
  /**
   * Re-derive an EXISTING tenant's `prod.admin`/`prod.viewer` from its current entitlement, without
   * touching its lifecycle. See `TENANT_REPAIR_ROLES_STEPS`.
   *
   * Deliberately NOT a lifecycle command and not reachable through `openLifecycleOperation`: its one
   * step declares no `enterState`, so there is no transition for that method's legality check to
   * apply, and it names no operator. `sweepRoleRepairs` is the only thing that opens it.
   */
  tenantRepairRoles: 'tenant.repair-roles',
  tenantMeasurementPlanWithdraw: 'tenant.measurement-plan-withdraw',
  tenantMeasurementPlanReleaseHold: 'tenant.measurement-plan-release-hold',
} as const;

export const TENANCY_OPERATION_ERROR_CODES = {
  ...TENANT_RETENTION_ERROR_CODES,
  unknownOperationType: 'tenancy_unknown_operation_type',
  tenantMissing: 'tenancy_operation_tenant_missing',
  stepNotImplemented: 'tenancy_step_not_implemented',
  approvalRequired: 'tenancy_approval_required',
  invalidIntent: 'tenancy_invalid_intent',
  identityProvisionerUnavailable: 'tenancy_identity_provisioner_unavailable',
  unexpectedStepError: 'tenancy_unexpected_step_error',
  attemptsExhausted: 'tenancy_attempts_exhausted',
  claimLost: 'tenancy_claim_lost',
  tenantStateDiverged: 'tenancy_tenant_state_diverged',
  upstreamUnavailable: 'tenancy_upstream_unavailable',
  /**
   * The upstream ANSWERED and refused. Distinct from `upstreamUnavailable` because the two have
   * opposite dispositions: unreachable is retryable and refused is not — a request IAM read and
   * rejected will be rejected identically on every retry, and burning the attempt budget on it
   * only delays the operator who has to fix the request.
   */
  upstreamRejected: 'tenancy_upstream_rejected',
  /**
   * The owner service does not serve the command at all — no handler is registered for it.
   *
   * Its own code because it is neither an outage nor a bad request: it is a command this build
   * calls and the other side has not shipped. Nothing changes until a deploy, so it is terminal,
   * and it must never be readable as either of the two above.
   */
  identityCommandUnserved: 'tenancy_identity_command_unserved',
  /**
   * IAM reached Keycloak, started converging and did not finish. Retryable: every command on this
   * seam is a converge by contract, so re-running is the designed recovery rather than a gamble.
   *
   * Also covers a reply this adapter cannot recognise as a completed converge — see
   * `iam_converge_malformed` / `iam_converge_realm_mismatch`. Same code because the disposition is
   * the same and for the same reason: nothing was PROVEN to converge, so re-drive it.
   */
  identityConvergeFailed: 'tenancy_identity_converge_failed',
  /**
   * This pod cannot read its own IAM service token, so nothing was sent.
   *
   * Its own code rather than `upstreamUnavailable`, because the two send an operator to different
   * places: this one is a broken secret mount on THIS side, and reporting it as an IAM outage sends
   * the on-call to inspect a service that is perfectly healthy. Retryable — a remounted secret fixes
   * it without a redeploy — but never quiet: the detail code survives onto the exhausted record.
   */
  identityTokenUnavailable: 'tenancy_identity_token_unavailable',
  /**
   * IAM ANSWERED, and its answer is that the ENTITLEMENT AUTHORITY is not configured on this
   * deployment — no snapshot reader is wired into IAM, or this cell carries no catalogue entry for
   * the tenant's plan.
   *
   * Its own code, and it parks (below), because the previous handling was the exact defect
   * `WAITING_CONFIGURATION` exists to prevent, one seam further out. `IamIdentityProvisioner`
   * turned EVERY non-converged reply into a retryable `identityConvergeFailed`, so a cell that had
   * simply never been given `TENANCY_SERVICE_HOST` spent all eight attempts on it and then recorded
   * `tenancy_attempts_exhausted` — `FAILED`, which the claim query never selects, so the deploy that
   * supplied the key moved nothing and recovery needed a hand-written database mutation. Exactly the
   * story `placementCellUnconfigured` already tells about a ConfigMap key one step earlier.
   *
   * Terminal for the ATTEMPT and fixed only by a deploy, so it costs no attempt and re-drives itself
   * every 30 s until the configuration lands.
   */
  identityEntitlementUnconfigured: 'tenancy_identity_entitlement_unconfigured',
  /**
   * This deployment does not say which cell it is, so placement has nothing to reserve.
   *
   * Its own code rather than `invalidIntent`: the tenant's intent is fine and no operator can fix it
   * by editing the request. A missing deployment value arrives with a deploy, never with a retry, so
   * it is terminal — and it must not read as `stepNotImplemented`, which would send a reader looking
   * for unwritten code instead of an unset ConfigMap key.
   */
  placementCellUnconfigured: 'tenancy_placement_cell_unconfigured',
  /**
   * The key IS set, and what it says is not a cell id.
   *
   * Its own code rather than sharing `placementCellUnconfigured`, and this is not a nicety: the two
   * send an operator to opposite places. "Unconfigured" means go and find the wiring that never
   * emitted the key; "invalid" means the wiring is there and the VALUE is wrong. A 201-character
   * string reported as a missing ConfigMap key is an operator searching a chart for something that
   * is already in it — RCA class 2, absent read as present's opposite.
   */
  placementCellInvalid: 'tenancy_placement_cell_invalid',
  /**
   * The aggregate already names a DIFFERENT cell than this deployment does.
   *
   * Split out of `tenantStateDiverged`, which now means only what its detail always said: two
   * writers raced on the lifecycle state. A cell conflict is a configuration disagreement — this
   * pod believes it is a cell the tenant does not live in — and it is the one divergence a deploy
   * can put right, which is why it parks below and a lifecycle race does not.
   */
  placementCellDiverged: 'tenancy_placement_cell_diverged',
  /**
   * The catalog publisher is not wired into this build. Terminal — it arrives with a deploy, not
   * with a retry. Same disposition and same reason as `identityProvisionerUnavailable`.
   */
  catalogPublisherUnavailable: 'tenancy_catalog_publisher_unavailable',
  /**
   * The tenant set does not make a coherent catalog — the projection's own cross-surface rule
   * refused it. Terminal: the same rows produce the same refusal on every attempt, and only an
   * operator fixing a tenant row changes the answer.
   */
  catalogProjectionInvalid: 'tenancy_catalog_projection_invalid',
  /**
   * A required consumer has not acknowledged the published revision yet. RETRYABLE, so the
   * engine's existing backoff does the waiting; there is deliberately no timer inside the step.
   */
  catalogAcksIncomplete: 'tenancy_catalog_acks_incomplete',
  /** A required consumer reported FAILED at or after this revision. Terminal — it answered. */
  catalogComponentFailed: 'tenancy_catalog_component_failed',
  /** Another publisher kept winning the catalog compare-and-set. RETRYABLE. */
  catalogPublishContended: 'tenancy_catalog_publish_contended',
  /**
   * The invitation was not dispatched and nothing durable says it cannot be. RETRYABLE — the mail
   * failed, IAM's own state moved under it, or it answered something this build cannot read.
   *
   * Its own code rather than `upstreamUnavailable`, which means "the call did not reach IAM". This
   * one is the opposite: IAM answered, in its own vocabulary, that the send did not happen. An
   * operator told "IAM is unreachable" about a healthy IAM that refused to mail goes looking in the
   * wrong place.
   */
  invitationDispatchIncomplete: 'tenancy_invitation_dispatch_incomplete',
  /**
   * This realm cannot send mail at all, so no invitation may be dispatched from it.
   *
   * In `CONFIGURATION_BLOCKED_CODES`, so it PARKS rather than fails: the SMTP block is composed
   * from the platform's own environment by `iam.keycloak.ensure-realm`, which means it arrives with
   * a deploy and never with a retry — the same shape as an unset cell id. Parking is what makes the
   * deploy that fixes it sufficient; failing terminally would leave the tenant unreachable to the
   * claim query and need a database mutation to recover.
   *
   * Refusing here rather than mailing and finding out is `l2-5.md`'s own instruction, and the
   * reason is the difference between "the link is on its way" and a tenant whose administrator will
   * never receive anything.
   */
  invitationSmtpUnconfigured: 'tenancy_invitation_smtp_unconfigured',
  /**
   * The canary ANSWERED and the answer was wrong — the tenant's own realm was refused, or the
   * negative control was served (which disproves the positive rather than merely failing beside it).
   *
   * RETRYABLE, and that is pack 03's own disposition for it ("Verification fails -> `VERIFYING_FAILED`
   * naming the exact probe; retryable"). A realm that 404s seconds after `provision-identity`
   * converged it is most often propagation, and the engine's backoff is the right place to wait; an
   * exhausted budget still lands the tenant in `PROVISIONING_FAILED` with this reason on the record.
   */
  verificationFailed: 'tenancy_verification_failed',
  /**
   * NOTHING WAS PROVED AND NOTHING WAS DISPROVED, and this code exists so that fact cannot be
   * rendered as either of the other two.
   *
   * In `CONFIGURATION_BLOCKED_CODES`, so it PARKS. Both halves of that matter. Recording it as
   * SUCCEEDED would activate a tenant nobody checked — the empty-result-as-success this service's
   * rules forbid, on the one step whose entire job is to check. Recording it as FAILED would spend
   * eight attempts on an outage and then leave the operation terminal, which the claim query never
   * selects, so the recovery that fixes it would move nothing.
   */
  verificationCouldNotCheck: 'tenancy_verification_could_not_check',
  /**
   * A lifecycle step moved the aggregate and the published catalog did not agree afterwards.
   *
   * RETRYABLE: `republishCatalog` runs on every lifecycle move and `publish` is content-idempotent,
   * so the next attempt re-reads the aggregate and re-publishes. Its own code rather than
   * `catalogPublishContended`, because that one means another publisher won a compare-and-set and
   * this one means the publish appeared to succeed and the read-back disagreed — opposite diagnoses.
   */
  catalogReadbackDisagreed: 'tenancy_catalog_readback_disagreed',
  /**
   * THE OWNER SERVICE DOES NOT SERVE ITS PURGE COMMAND AT ALL, and this is the code the whole purge
   * lane turns on.
   *
   * Thirteen of the fourteen `TENANT_PURGE_COMMANDS` are in exactly this position today. It is
   * TERMINAL, and it must never be readable as either of the two things it resembles:
   *
   * - as `purgeOwnerUnreachable` it would be retried eight times and land on
   *   `tenancy_attempts_exhausted`, sending an operator to inspect a service that is perfectly
   *   healthy and answering every other command;
   * - as a SUCCESS it would let a purge walk to `DELETED` over a service that deleted nothing —
   *   this repository's most expensive recurring defect, here with a customer's data as the subject.
   *
   * Its own code rather than `identityCommandUnserved`, which says the same thing about IAM's
   * PROVISIONING seam: sharing one code would make "IAM has not shipped bootstrap-roles" and "the
   * recordings service has no purge handler" the same line in an operator's timeline.
   */
  purgeOwnerUnserved: 'tenancy_purge_owner_unserved',
  /** The call did not reach the owner service. RETRYABLE — a rollout restart is the ordinary case. */
  purgeOwnerUnreachable: 'tenancy_purge_owner_unreachable',
  /**
   * The owner ANSWERED and refused, or answered something this driver cannot read as a purge result.
   *
   * Terminal by default and retryable only when the OWNER said so (`retryable: true` on its own
   * reply). The default direction is deliberate: a terminal failure parks the purge in front of an
   * operator, which is safe, where a wrongly retryable one burns the budget and then parks anyway.
   */
  purgeOwnerRefused: 'tenancy_purge_owner_refused',
  /**
   * No purge transport is wired into this build. Terminal — it arrives with a deploy, not with a
   * retry. Same disposition and same reason as `identityProvisionerUnavailable`.
   */
  purgePortUnavailable: 'tenancy_purge_port_unavailable',
  /**
   * This cell has not been told where an owner service lives — its `*_SERVICE_HOST` or
   * `*_SERVICE_PORT` is unset. In `CONFIGURATION_BLOCKED_CODES`, so it PARKS: no retry supplies a
   * ConfigMap key, and a terminal failure here would need a hand-written database mutation to
   * recover from a chart that simply had not wired the target yet.
   */
  purgeTargetUnconfigured: 'tenancy_purge_target_unconfigured',
  /**
   * A DELEGATED owner reported a deploy-shaped fault — a credential or store its cell was never
   * given. In `CONFIGURATION_BLOCKED_CODES`, so it PARKS, for the reason `purgeTargetUnconfigured`
   * gives about itself: no retry mounts a secret.
   *
   * IT NEEDS ITS OWN CODE BECAUSE THE UNDELEGATED ONE CANNOT SEE IT. `purgeTargetUnconfigured` is
   * raised by the transport, BEFORE a send, when this cell has no address for an owner. A delegate's
   * missing credential is invisible from here: the send succeeds, the owner answers, and the answer
   * says it could not act. Without this code that answer is an ordinary refusal, retryable, and
   * spends all eight attempts — leaving the tenant terminal in `PURGING` with every earlier owner's
   * data already destroyed and no console action that re-drives it.
   */
  purgeDelegateUnconfigured: 'tenancy_purge_delegate_unconfigured',
  /**
   * THE D15 MIGRATION OWES THIS ROW A COMPOSITION AND HAS NOT WRITTEN IT YET, so nothing may derive
   * this customer's permissions from the empty set that stands in for one.
   *
   * RETRYABLE, AND DELIBERATELY NOT IN `CONFIGURATION_BLOCKED_CODES`. Both halves are load-bearing
   * and for opposite reasons. Retryable, because the fix is INSIDE this process and lands in
   * milliseconds — `TenancyService.onModuleInit` is running `migrateTierFeaturesToModuleSets` right
   * now — so one backoff is the whole remedy, and a terminal failure would leave the customer on
   * short roles until a human noticed. NOT a configuration park, because nothing un-parks a
   * `WAITING_CONFIGURATION` row on a write this same pod is already performing; a park with no
   * external fix is the exact failure mode that set's own header warns about.
   *
   * THE RACE IT CLOSES, link by link. Nest runs provider `onModuleInit` hooks with
   * `await Promise.all(...)`, so `TenancyService`'s migration and this engine's poller start in the
   * same tick; `startAdaptivePoller` schedules the first tick 0–249 ms out; that tick sweeps a
   * repair for every ACTIVE/SUSPENDED tenant with no row for the current grant fingerprint and
   * drives it immediately. A repair that wins that race reads `tenant.moduleSet ?? []`, derives
   * `prod.admin` from 9 capabilities instead of 12, and IAM's `plannedOutcome` returns `converged`
   * on an equal-revision permission-set difference — so the role is rewritten SHORTER. The repair
   * then goes SUCCEEDED under a unique `{tenantId, operationType, idempotencyKey}`, and
   * `newestOperationIdByTenant` excludes repair operations, so no operator Retry can reach it:
   * permanent until the pack catalogue changes.
   *
   * IT ALSO CLOSES THE CREATE-SIDE HALF OF THE SAME HOLE, which is why the guard sits in the shared
   * step body rather than on the repair table alone. `composeUncomposedCreate` returns the row AS
   * READ when its compare-and-set loses, so a create whose row a racing composer had already
   * composed still handed this step an uncomposed tenant.
   *
   * THE FIX THAT WAS REJECTED: widening the `tenantCreate` guard on `composeUncomposedCreate` so it
   * composes any operation's tenant. That stamps `plan_default` over a row the migration owns as
   * `d15_tier_migration` with its catalogue revision — destroying provenance to fix a race.
   *
   * AND IF THE COMPOSITION NEVER LANDS — the migration's per-tenant `catch` recorded this row under
   * `failed` — the repair spends its eight attempts and goes FAILED. That is the safe direction and
   * it is not a strand: nothing was written, so the customer keeps the role they already had rather
   * than a shortened one, and `rearmFailedRepair` revives the row on the next pod start. A shortened
   * role, by contrast, would be permanent.
   */
  moduleSetNotComposedYet: 'tenancy_module_set_not_composed',
} as const;

/**
 * The failures that mean "this deployment's configuration will not let this tenant be placed".
 *
 * All three are terminal for the ATTEMPT and all three are fixed by a deploy, never by a retry, so
 * they park (`WAITING_CONFIGURATION`) instead of failing. Membership is what makes an operation
 * recoverable without a database mutation, so adding a code here is a deliberate decision and not a
 * convenience: a code that parks and CANNOT be fixed by configuration parks forever.
 *
 * `tenantStateDiverged` is deliberately NOT here. Two writers racing on the lifecycle state is not
 * a configuration fault, nothing a deploy does resolves it, and parking it would spin a genuine
 * conflict quietly every 30 s.
 */
const CONFIGURATION_BLOCKED_CODES: ReadonlySet<string> = new Set<string>([
  TENANCY_OPERATION_ERROR_CODES.placementCellUnconfigured,
  TENANCY_OPERATION_ERROR_CODES.placementCellInvalid,
  TENANCY_OPERATION_ERROR_CODES.placementCellDiverged,
  // Added deliberately, against the rule stated above: a realm with no SMTP block IS fixed by a
  // deploy — `iam.keycloak.ensure-realm` composes the block from the platform's SMTP environment
  // and reports `smtpConfigured` — and is fixed by nothing else. It qualifies on exactly the test
  // this set applies: no retry changes the answer, a deploy does.
  TENANCY_OPERATION_ERROR_CODES.invitationSmtpUnconfigured,
  // The fourth, and it belongs to the same sentence as the first three: IAM told us the entitlement
  // authority is not configured on this deployment. No retry supplies a ConfigMap key.
  TENANCY_OPERATION_ERROR_CODES.identityEntitlementUnconfigured,
  // THE FIFTH, AND IT WIDENS THIS SET'S STATED RULE. Written out rather than slipped in, because the
  // header above says membership is decided on "no retry changes the answer, a deploy does" and one
  // of the two things this code covers is not a deploy.
  //
  // It covers both "no verifier is wired into this cell" (a deploy, exactly like the four above) and
  // "the verifier did not answer" (a cluster recovering, which no deploy is needed for). The test
  // this set actually applies is the one that matters for both: is the fix OUTSIDE this process, and
  // is spending the retry budget waiting for it wrong? Yes to both. A park re-drives itself every
  // 30 s at no attempt cost and clears the moment either fix lands; a terminal failure would need a
  // hand-written database mutation to recover from a blip.
  //
  // What it must never become is a park with NO fix — the failure mode the header warns about.
  //
  // THE JUSTIFICATION THAT USED TO SIT HERE WAS AHEAD OF THE BUILD, and it is corrected rather than
  // deleted. It said the operator console renders a parked tenant as "Waiting (needs operator
  // attention)", which is true of the OPERATION (`operator-portal.ts` `WAITING_CONFIGURATION`) and
  // is not reachable from a tenant row: `platformTenantSummarySchema` is a plain `z.object`, so
  // zod's default strip removes `currentOperationId` from every inventory row before the browser
  // sees it, and nothing else leads from a tenant to its operation. On this build a tenant parked
  // here is rendered by the tenant badge alone, which puts `VERIFYING` in `IN_FLIGHT_STATES` — so it
  // looks like a customer provisioning normally. The park is still the right disposition (a terminal
  // failure needs a database mutation to recover; a park costs no attempt and clears on the deploy),
  // and the visibility half is the web lane's one-line schema addition, named in the route contract.
  TENANCY_OPERATION_ERROR_CODES.verificationCouldNotCheck,
  // THE SIXTH, and it is the cleanest member of the set: an unset `*_SERVICE_HOST` for an owner
  // service is a ConfigMap key and nothing else. No retry supplies one, a deploy does, and recording
  // it terminally would strand a half-purged customer behind the mutation this whole feature exists
  // to abolish. Exactly the sentence the first three carry.
  TENANCY_OPERATION_ERROR_CODES.purgeTargetUnconfigured,
  // THE SEVENTH, and it is the sixth one step further out. The sixth covers an owner THIS cell has no
  // address for, raised before the send. This covers an owner that answered to say a service it
  // purges on behalf of has no credential or store here — a fault the transport cannot see, because
  // the send succeeded. Same sentence, same remedy: no retry mounts a secret, a deploy does. Without
  // it the answer is an ordinary refusal that spends all eight attempts and then parks anyway, having
  // destroyed every earlier owner's data on the way.
  TENANCY_OPERATION_ERROR_CODES.purgeDelegateUnconfigured,
]);

/**
 * Every `detailSafe` this service is allowed to persist, and the ONLY source of them.
 *
 * Steps reference these constants rather than writing string literals, so the set cannot drift
 * from what the step table actually emits: adding a detail means adding it here first, which is
 * where the review happens.
 */
export const TENANCY_DETAIL_CODES = {
  intentValid: 'intent_valid',
  slugNotDnsSafe: 'slug_not_dns_safe',
  displayNameEmpty: 'display_name_empty',
  planIdNotAToken: 'plan_id_not_a_token',
  approved: 'approved',
  operatorApprovalRequired: 'operator_approval_required',
  /** The cell was reserved onto the aggregate — or was already reserved, in the same cell. */
  placementReserved: 'placement_reserved',
  /** No cell id is configured on this deployment, so nothing was reserved. */
  placementCellNotConfigured: 'placement_cell_not_configured',
  /** A cell id IS configured, and it is not one — the wiring is there and the value is wrong. */
  placementCellNotValid: 'placement_cell_not_valid',
  /** The aggregate already names a DIFFERENT cell than this deployment does. */
  placementCellDiverged: 'placement_cell_diverged',
  realmClientsRolesConverged: 'realm_clients_roles_converged',
  iamRolesBootstrapped: 'iam_roles_bootstrapped',
  /**
   * TWO SUCCESS CODES, NOT ONE, and that is the point.
   *
   * `unobserved` means the catalog was built, schema-validated, stored, and the tenant's desired
   * revision was stamped from it — and nothing confirmed it, because no consumer is required to.
   * `observed` means every required consumer reported it applied. They are different facts about
   * the same step and an operator must be able to tell them apart on the timeline; collapsing them
   * would make an unread publish indistinguishable from a converged one.
   */
  catalogPublishedUnobserved: 'catalog_published_unobserved',
  catalogPublishedObserved: 'catalog_published_observed',
  catalogAcksIncomplete: 'catalog_acks_incomplete',
  catalogComponentReportedFailure: 'catalog_component_reported_failure',
  catalogProjectionIncoherent: 'catalog_projection_incoherent',
  catalogPublisherNotWired: 'catalog_publisher_not_wired',
  catalogPublishContended: 'catalog_publish_contended',
  /**
   * The `verify` step's six, and they are six rather than two because the tri-state is only useful
   * if an operator can see WHICH of the three it is and why.
   *
   * `verification_passed` is the only one that means the tenant was checked and answered. The two
   * failures name which half of the plan disagreed; the three "could not check" codes name why
   * nobody could tell — and none of them may ever read as the first one.
   */
  verificationPassed: 'verification_passed',
  /** The tenant's own realm was refused by the surface that must serve it. */
  verificationProbeRefused: 'verification_probe_refused',
  /**
   * The negative control was SERVED. A realm that cannot exist answered, so the surface answers
   * anything and the positive probe beside it proves nothing at all.
   */
  verificationControlServed: 'verification_control_served',
  /** A probe did not answer. Not a verdict, in either direction. */
  verificationUnreachable: 'verification_surface_unreachable',
  /** This deployment has no verifier wired into it, so no probe was attempted. */
  verificationNotConfigured: 'verification_not_configured',
  /** A plan with no probes. Vacuous, and recorded as unchecked rather than as passed. */
  verificationNoProbes: 'verification_no_probes',
  /**
   * THE SEVENTH, AND IT IS THE ONLY ONE NO STEP EMITS. A named human accepted a tenant whose
   * verification could not be completed, through `TenancyService.acceptVerification`.
   *
   * IT IS NOT `verification_passed`, and that separation is the whole reason it exists rather than
   * the accept path reusing the success code. Nothing checked this tenant's realm. A timeline reading
   * `verification_passed` for a customer nobody could probe would be this repository's own capital
   * offence — a failure rendered as a success — arriving through the recovery door. The operator's
   * name, the instant and their written reason are on the operation row beside it
   * (`verificationAcceptedBy` / `At` / `Reason`), so the record answers "who decided" as well as
   * "what was decided".
   */
  verificationAcceptedByOperator: 'verification_accepted_by_operator',
  activated: 'activated',
  /**
   * The four pack 06 WI-3 lifecycle details, plus the read-back's one refusal.
   *
   * THEY NAME THE CATALOG REPUBLISH, NOT A SIGN-IN CUT, AND THAT WORDING WAS THE FINDING. The
   * first two used to read `suspension_access_cut` and `reactivation_access_restored`, which
   * claimed the customer's door had been shut and opened. On the build that shipped them it had
   * not: the published document had NO runtime consumer, and every sign-in decision read
   * `process.env.KEYCLOAK_ALLOWED_TENANTS`, which Helm renders once per DEPLOY from the static
   * `.Values.tenantCatalog.tenants`. A ConfigMap value does not change because this saga published
   * a document.
   *
   * THE CONSUMER NOW EXISTS, AND THIS COMMENT IS THE ONE THAT SAID IT WOULD HAVE TO COME BACK HERE.
   * `api-gateway/src/auth/tenant-state.ts` reads this document over `tenancy.catalog.get` and
   * refuses a stopped customer at every door that accepts a Keycloak bearer, from `lifecycle[slug]`
   * rather than from the allowlist: the gateway's own guard, its raw `/ws/alerts` upgrade, the
   * mobile credential broker, and — through the gateway, because it has no internal-RPC client of
   * its own — the public `/signaling` backend. Not instantly: each pod re-reads on a window, and a
   * pod whose read fails keeps serving what it last saw.
   *
   * THE TOKENS STAY AS THEY ARE, and that is deliberate rather than an oversight. They name what
   * THIS STEP did — republished the catalog and proved the read-back — and that is still exactly
   * what it did. The cut is the gateway's act, one hop away and one cache window later; a token
   * here that claimed it would be reporting somebody else's outcome as this step's own.
   * `tenant-suspension.spec.ts` pins them.
   *
   * `signaling/src/keycloak-tenant-verifier.ts` STILL READS THE ENVIRONMENT for WHICH REALMS EXIST,
   * and that is now only half of its decision. An earlier version of this paragraph claimed
   * signalling was unreachable without first passing the gateway; that was FALSE and a review
   * disproved it from the edge routing — `prefix_match = "/signaling"` is its own public backend and
   * the gateway is not in that path. Signalling now asks the gateway about the caller's own bearer
   * and refuses a `tenant_suspended` answer. Written out because the wrong version was load-bearing.
   *
   * WHAT IS STILL NOT STOPPED, AND MUST NOT BE DESCRIBED AS STOPPED: the browser sign-in itself.
   * `/api/auth` reaches the web app and `/keycloak` reaches Keycloak, neither behind the gateway,
   * and BILL-001 rules that a stopped customer keeps the path they pay us through. Suspension stops
   * the PRODUCT, not the login page.
   */
  suspensionCatalogRepublished: 'suspension_catalog_republished',
  suspensionConfirmed: 'suspension_confirmed',
  reactivationCatalogRepublished: 'reactivation_catalog_republished',
  reactivationConfirmed: 'reactivation_confirmed',
  /**
   * The deletion REQUEST landed and the catalog agrees the customer is no longer served.
   *
   * IT SAYS `requested`, NOT `deleted`, AND THAT IS THE WHOLE VOCABULARY DECISION. This step purges
   * no byte of customer data — `DELETION_REQUESTED -> FROZEN` onward belongs to `TENANT_PURGE_STEPS`,
   * a different operation behind a second operator's approval, and it emits `purgeCompleted` when it
   * gets there. A token reading `deleted` on a timeline every platform operator can see would be this
   * step claiming another operation's outcome as its own — the exact defect
   * `suspensionCatalogRepublished` was renamed to avoid, arriving on the one step where the overclaim
   * would be irreversible-sounding.
   *
   * CORRECTED AT THE r3 INTEGRATION: this reasoned from "the fourteen `TENANT_PURGE_COMMANDS` have no
   * handler in any service, and `DELETION_REQUESTED -> FROZEN` onward is driven by nothing". The lane
   * that added `TENANT_PURGE_STEPS` to this same file falsified both clauses. The NAME is unchanged
   * and still right; only the argument for it needed repair, and it now rests on which operation owns
   * the edge rather than on nobody owning it.
   */
  deletionRequested: 'deletion_requested',
  /** The aggregate moved and the published catalog does not agree. Retryable. */
  catalogReadbackDisagreed: 'catalog_readback_disagreed',

  /**
   * The nine `dispatch-invitation` and `activate` details. Pack 04 WI-2/WI-3, contract `l2-5.md`.
   *
   * NONE of them is or contains an email address, and that is a rule rather than an oversight:
   * `tenant_operations` is a cross-tenant collection, so the human this tenant belongs to is
   * business data that must not appear on a timeline every platform operator can read.
   */
  /** IAM accepted the send. The link is on its way; nothing here proves it was delivered. */
  invitationDispatched: 'invitation_dispatched',
  /**
   * The administrator has already set a password, so there is nothing to invite them to. A SUCCESS
   * for the saga (`l2-5.md`): the account exists and works, and re-sending would be a credential
   * reset rather than an invitation.
   */
  invitationAlreadyAccepted: 'invitation_already_accepted',
  /** The send did not complete. Retryable: the mail failed, or IAM's state moved under the call. */
  invitationSendIncomplete: 'invitation_send_incomplete',
  /**
   * As many links as may be live at once already are. Retryable but SLOW — it clears when the
   * outstanding links expire, which is hours, not seconds. Its own code so the timeline says why
   * an operation that exhausted its attempts did.
   */
  invitationResendLimit: 'invitation_resend_limit',
  /** IAM answered something this build cannot read as an invitation reply. Retryable. */
  invitationReplyMalformed: 'invitation_reply_malformed',
  /** IAM refused a request THIS service built. Terminal, and the defect is on this side. */
  invitationRequestInvalid: 'invitation_request_invalid',
  /**
   * IAM read a real request and refused it over the state of the Keycloak account — it is not ours,
   * it was tampered with, it already carries authorization, its bindings are orphaned, it is
   * disabled, or the invitation was revoked. An operator decides; the exact reason is in the IAM
   * adapter's log line, because relaying IAM's own string would extend this vocabulary at runtime.
   */
  invitationRefused: 'invitation_refused',
  /** This realm has no SMTP block, so nothing could be mailed from it. Parks on configuration. */
  invitationSmtpNotConfigured: 'invitation_smtp_not_configured',
  /**
   * The tenant row carries no administrator address, so there is nobody to invite.
   *
   * Reachable only for a row that predates the field or was imported without one — every create
   * from now on is refused at the door without it. Terminal: no retry invents an address.
   */
  adminEmailAbsent: 'admin_email_absent',
  /** Keycloak could not be read, so the invitation's status is unknown. Retryable, never a verdict. */
  invitationReadDegraded: 'invitation_read_degraded',
  /** The invitation exists and is neither pending nor accepted — expired, revoked, or absent. */
  invitationNotConfirmed: 'invitation_not_confirmed',
  identityProvisionerNotWired: 'identity_provisioner_not_wired',
  /**
   * The engine reached `bootstrap-iam-roles` with no entitlement-read capability in its context.
   * A build defect, not a runtime condition, and terminal for that reason.
   */
  entitlementReadCapabilityMissing: 'entitlement_read_capability_missing',
  /**
   * The tenant row carries no `moduleSet` and the D15 migration table names one for its plan, so a
   * composition is owed and has not landed. See `moduleSetNotComposedYet` for the race.
   */
  moduleSetMigrationPending: 'module_set_migration_pending',
  /** The seven the IAM adapter emits. Named here because this constant is the only vocabulary. */
  iamUnreachable: 'iam_unreachable',
  iamRejectedRequest: 'iam_rejected_request',
  iamCommandNotServed: 'iam_command_not_served',
  /** IAM reported a converge it started and could not finish, naming the resource it died on. */
  iamConvergeIncomplete: 'iam_converge_incomplete',
  /**
   * IAM answered something this adapter cannot read as a completed converge — no record, no
   * `success: true`, or a `results` array whose entries are not resource/outcome pairs.
   *
   * Distinct from `iam_converge_incomplete` because they mean opposite things about IAM: incomplete
   * is IAM telling the truth about a partial run, malformed is an answer nobody can interpret — a
   * version skew, a proxy in the path, or a different service on the port. Collapsing the two would
   * hide a wiring fault inside a routine retry.
   */
  iamConvergeMalformed: 'iam_converge_malformed',
  /** The converge succeeded, for a realm that is not the one this tenant asked for. */
  iamConvergeRealmMismatch: 'iam_converge_realm_mismatch',
  /**
   * IAM declined to write a role because one already exists there that IAM did not author — no
   * `entitlementRevision` stamp — and it declines rather than clobbering (`plannedOutcome`).
   *
   * THAT DECLINE IS RIGHT FOR A REPAIR AND WRONG FOR A CREATE, which is why this code exists. On a
   * repair, `foreign` is the fence that keeps the sweep off a hand-customised or legacy 171-key
   * `prod.admin`; the operation completes having deliberately written nothing. On a CREATE it means
   * the realm this customer is being given already holds somebody's roles — a slug reused after an
   * incomplete purge, or a realm that predates the catalog — and completing the saga on it would
   * report a new customer ACTIVE while their administrator inherits a stranger's grant.
   *
   * Terminal, not retryable: the collision is a fact about the realm and re-running finds it again.
   * An operator resolves it by purging the old realm or by choosing another slug.
   */
  iamRoleForeign: 'iam_role_foreign',
  /** This pod could not read its own IAM service token, so the call was never sent. */
  iamTokenUnavailable: 'iam_token_unavailable',
  /**
   * IAM has no entitlement snapshot reader wired into it. A deploy supplies it; a retry never does.
   */
  iamEntitlementReaderNotConfigured: 'iam_entitlement_reader_not_configured',
  /**
   * The reader answered and the PLAN CATALOGUE on this deployment could not serve the tenant's plan
   * — unset, missing that entry, or holding a different catalogue revision than the tenant records.
   *
   * Split from the one above because they send an operator to two different values: one is
   * `TENANCY_SERVICE_HOST` on IAM, the other is `TENANCY_PLAN_CATALOGUE` on tenancy.
   */
  iamEntitlementPlanCatalogueNotConfigured: 'iam_entitlement_plan_catalogue_not_configured',
  unknownOperationType: 'unknown_operation_type',
  tenantRowAbsent: 'tenant_row_absent',
  lifecycleStateDiverged: 'lifecycle_state_diverged',
  /* ---------------------------------------------------------------------------------------------
   * The purge chain. Every one of these is emitted by a step in `TENANT_PURGE_STEPS`, and the STEP
   * NAME carries which owner service it is about (`purge-alerts`, `purge-iam`, ...) — so these codes
   * say what happened and never who it happened to. That split is what keeps the vocabulary closed:
   * a per-owner detail code would have to be generated from the command list, and a generated member
   * of a closed vocabulary is a grammar wearing an enumeration's clothes.
   * ------------------------------------------------------------------------------------------- */
  /** The customer is frozen: cut off, and on the way to deletion rather than to a reactivation. */
  tenantFrozen: 'tenant_frozen',
  /** The retention hold is entered. See `TENANT_PURGE_STEPS` for what this build does NOT do here. */
  retentionHoldEntered: 'retention_hold_entered',
  /** A second named operator authorised the destruction. Checked at the door, recorded here. */
  purgeApproved: 'purge_approved',
  purgeRetentionBlocked: 'purge_retention_blocked',
  /** The owner service purged, and it removed at least one document on this run. */
  ownerPurgedRowsRemoved: 'owner_purged_rows_removed',
  /**
   * The owner service purged, and there was nothing left to remove.
   *
   * A SUCCESS, NOT A FAULT, and the distinction from the code above is the whole reason there are
   * two. A re-driven purge finds the collections already empty, which is exactly what idempotency
   * means and is the normal reading of this code. What it must never become is a check that FAILS on
   * zero: that would break every resume, and it would fail the honest case of a customer who never
   * had any data in that service at all.
   */
  ownerPurgedNothingLeft: 'owner_purged_nothing_left',
  /** The owner service serves no handler for its purge command. Terminal. */
  ownerPurgeUnserved: 'owner_purge_unserved',
  /** The owner service answered and refused, or answered a reply this driver cannot read. */
  ownerPurgeRefused: 'owner_purge_refused',
  /** The call did not reach the owner service. */
  ownerPurgeUnreachable: 'owner_purge_unreachable',
  /** No purge transport is wired into this build, so nothing was asked of any owner. */
  purgePortNotWired: 'purge_port_not_wired',
  /** This cell does not say where that owner service lives. */
  purgeTargetNotConfigured: 'purge_target_not_configured',
  /**
   * The owner answered, and the half it FAILED ON belongs to a service it purges on behalf of.
   *
   * Two codes rather than one because they send an operator to different places. `ownerPurgeRefused`
   * on step `purge-topology` reads, correctly, as "we could not erase their cameras and sites"; when
   * the fault is really in the runtime-config store that topology empties for it, that sentence
   * points at the wrong subsystem and is the last one anybody would question.
   *
   * THE OWNER'S OWN WORDING IS NOT CARRIED HERE, DELIBERATELY. `detailSafe` is a closed vocabulary on
   * a cross-tenant collection — see `SAFE_DETAILS` and the credential it once persisted — so a free
   * -text reason relayed into it would be replaced by `detail_withheld_unsafe` anyway. The full
   * reason goes to this service's log, which is per-service and not a tenant-readable timeline.
   */
  ownerPurgeDelegateRefused: 'owner_purge_delegate_refused',
  /** A delegated owner has no credential or store on this cell. Parks; a deploy clears it. */
  purgeDelegateNotConfigured: 'purge_delegate_not_configured',
  /** Every owner answered and the tenant is a tombstone. */
  purgeCompleted: 'purge_completed',
  /** The marker itself is stored, so it is part of the vocabulary rather than an exception to it. */
  detailWithheldUnsafe: 'detail_withheld_unsafe',
} as const;

export type TenancyDetailCode = (typeof TENANCY_DETAIL_CODES)[keyof typeof TENANCY_DETAIL_CODES];

/**
 * `detailSafe`, `failureDetailSafe`, `failureCode` and `evidenceRefs` are a CLOSED VOCABULARY —
 * an enumeration, not a grammar.
 *
 * `tenant_operations` is a cross-tenant collection: every operator who can read one tenant's
 * timeline can read every tenant's. The pack's rule is that these fields "never carry a business
 * payload or credential", and a REGEX cannot hold that rule. The previous version of this file
 * believed it could and was wrong in the most direct way available: `hunter2` is a lowercase
 * alphanumeric token, so `safeDetail('hunter2')` returned `'hunter2'` and a credential persisted.
 * A slugified camera name, a realm id and a password are all made of exactly the characters a
 * code token is made of, so the only filter that works is a list of the tokens we ourselves wrote.
 *
 * So: a value that is not ON THE LIST is REPLACED, not trimmed. Diagnosis belongs in the service
 * log, which is per-service and not a tenant-readable timeline.
 */
const SAFE_DETAILS: ReadonlySet<string> = new Set(Object.values(TENANCY_DETAIL_CODES));

/**
 * Evidence refs are `prefix:value`, and the prefix set is the one the steps actually emit:
 * `slug:` (validate-intent) and `realm:` / `client:` / `role:` (the identity and IAM steps, whose
 * values come back over RPC from another service and are therefore the untrusted half).
 *
 * THE ONE PLACE THIS GRAMMAR IS WRITTEN. `iam-identity-provisioner.ts` filters IAM's reply with
 * this same pattern, so the two can never disagree about what a legitimate reference looks like.
 * It carried its own narrower copy once, and that copy silently dropped real evidence.
 *
 * The per-prefix shapes are IAM's actual output, not a guess:
 *
 * - `slug:` and `realm:` are lowercase — a slug is a DNS label (`TENANT_SLUG_PATTERN`) and IAM
 *   canonicalises the realm to it.
 * - `role:` admits capitals, because IAM's realm-role grammar does
 *   (`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`), and a role named `Admin` is legitimate evidence.
 * - `client:` admits the three sub-resources IAM writes and reports SEPARATELY from the client
 *   itself, precisely so a report can say the client landed and its mappers did not. They are
 *   enumerated rather than allowed as free-form path segments: a slash after a client id means one
 *   of exactly these three things, and nothing here needs to accept an arbitrary path.
 * - `catalog:` is `project-catalog`'s, and it is the reason this alternative had to be ADDED here
 *   rather than filtered locally: `safeEvidenceRefs` is all-or-nothing, so without it the single
 *   ref `catalog:revision-7` would replace the whole array with `evidence_withheld_unsafe` and
 *   erase the step's only proof of what it published. NOTE THE BLAST RADIUS, because the constant
 *   is shared: `iam-identity-provisioner.ts:190-192` filters IAM's replies with it, so widening the
 *   grammar widens what IAM may return too. `catalog:` is a prefix IAM never emits, and the
 *   header's own rule — THE ONE PLACE THIS GRAMMAR IS WRITTEN — is why the alternative goes here
 *   instead of into a local copy that would silently disagree.
 *
 * Still no whitespace, no control characters, no `:` inside the value, and a bounded length — this
 * string is rendered in a tenant-readable operation timeline.
 */
export const TENANCY_EVIDENCE_REF_PATTERN = new RegExp(
  [
    '^(?:',
    '(?:slug|realm):[a-z0-9][a-z0-9._-]{0,96}',
    '|role:[A-Za-z0-9][A-Za-z0-9._-]{0,96}',
    '|client:[A-Za-z0-9][A-Za-z0-9._-]{0,96}',
    '(?:/(?:protocol-mappers|default-client-scopes|optional-client-scopes))?',
    '|catalog:[a-z0-9][a-z0-9._-]{0,96}',
    ')$',
  ].join(''),
);

/** Hyphens allowed, unlike a detail token: real plan ids look like `premium-shared`. */
const PLAN_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
export const WITHHELD_DETAIL: TenancyDetailCode = TENANCY_DETAIL_CODES.detailWithheldUnsafe;
export const WITHHELD_EVIDENCE = 'evidence_withheld_unsafe';

export function safeDetail(candidate: unknown): string | undefined {
  if (candidate === undefined || candidate === null) return undefined;
  return typeof candidate === 'string' && SAFE_DETAILS.has(candidate) ? candidate : WITHHELD_DETAIL;
}

/**
 * The declared failure codes, and nothing else, reach `failureCode`.
 *
 * The 409 branch in `toStepFailure` reads a `code` off somebody else's exception body. That body
 * is a value this service did not author, so it gets the same treatment as a detail: recognised
 * or replaced. An unrecognised code is not a new taxonomy entry appearing at runtime — it is an
 * unexpected step error, which is exactly what it is called.
 */
const SAFE_FAILURE_CODES: ReadonlySet<string> = new Set<string>([
  ...Object.values(TENANCY_OPERATION_ERROR_CODES),
  TENANT_LIFECYCLE_ERROR_CODE,
]);

export function safeFailureCode(candidate: unknown): string {
  return typeof candidate === 'string' && SAFE_FAILURE_CODES.has(candidate)
    ? candidate
    : TENANCY_OPERATION_ERROR_CODES.unexpectedStepError;
}

/**
 * All-or-nothing, never a filter.
 *
 * Dropping the unsafe entries and keeping the rest would leave a shorter list that reads as
 * complete evidence, and nothing would say a reference had been removed. One loud marker instead.
 */
export function safeEvidenceRefs(candidate: unknown): string[] | undefined {
  if (candidate === undefined || candidate === null) return undefined;
  if (!Array.isArray(candidate)) return [WITHHELD_EVIDENCE];
  if (candidate.length === 0) return undefined;
  const allSafe = candidate.every(
    (ref) => typeof ref === 'string' && TENANCY_EVIDENCE_REF_PATTERN.test(ref),
  );
  return allSafe ? [...(candidate as string[])] : [WITHHELD_EVIDENCE];
}

/**
 * The error a step throws when it knows what went wrong.
 *
 * `retryable` is the difference between "come back in a moment" and "nothing will change until a
 * human does something". A not-implemented step that retried forever would burn a claim slot and
 * an attempt counter every few hundred milliseconds while reporting healthy.
 */
export class TenancyStepError extends Error {
  constructor(
    readonly code: string,
    readonly detailSafe: string | undefined,
    readonly retryable: boolean,
  ) {
    super(code);
    this.name = 'TenancyStepError';
  }
}

export type TenancyStepContext = {
  tenant: TenantEntity;
  operation: TenantOperationEntity;
  provisioner?: TenancyIdentityProvisioner;
  catalog?: TenantCatalogService;
  /**
   * The verification canary's transport, absent on a deployment that has none.
   *
   * `@Optional()` on the engine and optional here for the same reason `provisioner` and `catalog`
   * are — a spec constructs the engine without one — but with a DIFFERENT consequence, and the
   * difference is deliberate. An unwired provisioner or catalog fails its step TERMINALLY, because
   * the thing it would have done did not happen. An unwired verifier fails nothing: the tenant may
   * be perfectly healthy and simply unchecked. So it resolves to `could-not-check` and parks, which
   * is neither a pass nor a failure. See `runTenantVerification`.
   */
  verifier?: TenantVerificationPort;
  /**
   * The purge fan-out's transport, absent on a deployment that has none.
   *
   * `@Optional()` on the engine and optional here like the three above, and it fails its step
   * TERMINALLY when absent — the `provisioner` disposition, not the `verifier` one. An unwired
   * verifier means a tenant was not CHECKED, which may be fine; an unwired purge port means the
   * owner services were never ASKED to delete anything, and a purge that advances on that is the
   * defect this whole table exists to make impossible.
   */
  purge?: TenantPurgePort;
  /**
   * The plaintext entitlement-read capability for THIS step, or absent for every step that is not
   * `bootstrap-iam-roles`. Handed down the context rather than read from the operation row on
   * purpose: the row holds only the hash, so a step body cannot recover the secret from storage and
   * a later step cannot reuse an earlier one's.
   */
  entitlementReadCapability?: string;
  /**
   * The SECOND write seam onto the tenant aggregate, and deliberately as narrow as the first.
   *
   * It takes a field NAME from a two-member union and a number — not a `Partial<TenantEntity>`.
   * That was the first shape and it was wrong for the reason `reserveCellId` below states in full:
   * a general patch lets any step now or later rewrite `lifecycleState` behind the state machine,
   * or `slug` behind the unique index, with no review point. The union is the review point.
   *
   * Handed to the step rather than reached for globally, so a step body stays a function of its
   * context and a spec can drive it without a running engine.
   */
  stampConfigurationRevision?: (
    field: 'desiredConfigurationRevision' | 'observedConfigurationRevision',
    revision: number,
  ) => Promise<void>;
};

export type TenancyStepOutcome = {
  detailSafe?: string;
  evidenceRefs?: string[];
  /**
   * One of exactly TWO fields a step may cause to be written onto the tenant aggregate — this one
   * and the configuration revisions of `stampConfigurationRevision` above. Both are named fields
   * rather than a `Partial<TenantEntity>` patch, and that is the rule: a general patch would let
   * any step now or later rewrite `lifecycleState` behind the state machine, or `slug` behind the
   * unique index, with no review point — and a step table is exactly the place such an escape hatch
   * would be used once and then everywhere. Widening either seam is a review, not a convenience.
   *
   * The step NAMES a cell; the ENGINE performs the write (`reserveCell`), so the compare-and-set
   * that makes it idempotent and refuses to move a placed tenant exists in one place rather than in
   * every step that ever wants to persist something.
   */
  reserveCellId?: string;
};

export type TenancyOperationStep = {
  name: string;
  /** Applied before the step body runs, through the lifecycle machine. Idempotent on resume. */
  enterState?: TenantLifecycleState;
  /** Where the tenant lands if this step fails. Absent = the tenant stays where it is. */
  failState?: TenantLifecycleState;
  /**
   * Whether `approvalRequired` from THIS step means "parked on a human" rather than "failed".
   *
   * Declared per step rather than inferred from the failure code, because the code is not ours to
   * trust: `toStepFailure` lifts a `code` off a 409 body another service wrote, so any downstream
   * service answering a provisioning RPC with `tenancy_approval_required` could put an arbitrary
   * step into the park branch — which decrements the attempt counter it just spent and re-runs on
   * the next recheck, forever, spending nothing and reporting a tenant merely queued. The park is
   * a property of the step table, so it is written in the step table.
   */
  parksForApproval?: boolean;
  /**
   * Whether THIS step is the one that reserves the cell — i.e. the one whose own compare-and-set
   * (`reserveCell`) already compares the aggregate's cell against this deployment's.
   *
   * It has exactly one reader: `drive` uses it to ask whether THIS step is already recorded
   * SUCCEEDED, which is the one condition under which `reserveCell` will not run in a drive and
   * therefore nothing compares the cell. That is what arms `assertConfiguredCell`.
   *
   * So the guard and this compare-and-set are never both live in the same drive, which is
   * deliberate: an assertion that fired ahead of `reserveCell` would SHADOW it, every refusal this
   * lane proved through `reserveCell` would still park for a different reason, and the tests
   * pinning that guard would pass with the guard deleted.
   *
   * Declared in the step table for the same reason `parksForApproval` is: it is a property of the
   * step, and inferring it from the outcome is impossible — the outcome only exists once the body
   * has run, which is one step too late to stop a step running in the wrong cell.
   */
  reservesPlacement?: boolean;
  run(context: TenancyStepContext): Promise<TenancyStepOutcome>;
};

function identityRequest(
  tenant: TenantEntity,
  entitlementReadCapability?: string,
): IdentityProvisionRequest {
  return {
    tenantId: tenant.id,
    slug: tenant.slug,
    displayName: tenant.displayName,
    planId: tenant.planId,
    entitlementRevision: tenant.entitlementRevision,
    ...(entitlementReadCapability ? { entitlementReadCapability } : {}),
  };
}

/**
 * The stored administrator address, or a terminal refusal.
 *
 * `normalizeCreateInput` refuses a create without one, so every tenant minted from this change
 * onward has it. What can still arrive here is a row that PREDATES the field, or a pack 01 WI-2
 * import that did not carry one — and for those the honest answer is that there is nobody to
 * invite. Terminal, because no retry invents an address; the operator supplies one or re-creates.
 *
 * NEVER echoed into the failure. The code says the field is absent; it does not say what was there.
 */
function requireAdminEmail(tenant: TenantEntity): string {
  const email = tenant.adminEmail?.trim();
  if (!email) {
    throw new TenancyStepError(
      TENANCY_OPERATION_ERROR_CODES.invalidIntent,
      TENANCY_DETAIL_CODES.adminEmailAbsent,
      false,
    );
  }
  return email;
}

function requireProvisioner(context: TenancyStepContext): TenancyIdentityProvisioner {
  if (!context.provisioner) {
    // Terminal on purpose. The provisioner arrives with a deploy, not with a retry.
    throw new TenancyStepError(
      TENANCY_OPERATION_ERROR_CODES.identityProvisionerUnavailable,
      TENANCY_DETAIL_CODES.identityProvisionerNotWired,
      false,
    );
  }
  return context.provisioner;
}

/**
 * The environment key that tells this control plane which cell it is.
 *
 * `TENANCY_*` to match every other key this service reads (`TENANCY_HOST`, `TENANCY_MONGO_DB`,
 * `TENANCY_SERVICE_PORT`, `TENANCY_IAM_RPC_TIMEOUT_MS`). Exported so the spec deletes and sets the
 * same string the step reads, instead of a second copy that can drift silently.
 *
 * NOT WIRED YET: no chart supplies it — see
 * `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-4.md`. Until L0 lands it,
 * `reserve-placement` refuses every create and the operation PARKS on `WAITING_CONFIGURATION` —
 * loudly, and recoverably by the deploy alone. It used to be recorded terminally, which is what
 * made the fix unreachable: the claim query never selects `FAILED`.
 */
export const TENANCY_CELL_ID_ENV_KEY = 'TENANCY_CELL_ID';

/**
 * The cell this deployment IS, read from configuration — not a cell CHOSEN from an inventory.
 *
 * There is no cell registry and no capacity model anywhere in this repository: no `cells`
 * collection, no `tenant_resource_mappings`, no tenant cap, no headroom, no camera budget. So there
 * is nothing to choose between and nothing to check capacity against, and a capacity check written
 * against inputs that do not exist would be a check that cannot fail — which is worse than no check,
 * because it reads as a guarantee. `tenancy.service.ts:498-509` already states the same reality from
 * the other end: `shared-cell` in `asia-south1` is the only cell there is.
 *
 * So this does the one honest thing available today, and a real placement policy replaces this
 * function's body when a registry exists — without touching the step, the aggregate field or the
 * engine's write.
 *
 * Read per run rather than at module scope: `TENANT_CREATE_STEPS` is a module-level constant, so an
 * import-time read would be frozen into the table before any test or any pod could observe it. One
 * `process.env` lookup per provisioning step is not a cost worth engineering around.
 */
function configuredCellId(): string {
  const configured = process.env[TENANCY_CELL_ID_ENV_KEY]?.trim();
  // ABSENT AND MALFORMED ARE ANSWERED SEPARATELY, and the order here is what separates them. Both
  // used to collapse into `placementCellUnconfigured` / `placement_cell_not_configured`, so a
  // deployment that set the key to a 201-character string told its operator the key was missing —
  // and sent them to search a chart for a value that was already in it. RCA class 2: absent and
  // present-but-refused are opposite diagnoses and must not share a code.
  //
  // Blank counts as ABSENT, not malformed. `TENANCY_CELL_ID: ""` in a ConfigMap is a key that was
  // templated and rendered empty, which is the same operator problem as one that was never emitted.
  if (!configured) {
    // Terminal, exactly like `requireProvisioner` below and for the identical reason: the value
    // arrives with a deploy, never with a retry, so retrying only spends the attempt budget and
    // delays the operator who has to set it. It is not FAILED either — see
    // `CONFIGURATION_BLOCKED_CODES`, which parks it so the deploy that fixes it is enough.
    //
    // NOT a default. Falling back to a literal would record every tenant in a cell nobody chose,
    // and a tenant silently placed in the wrong cell is worse than a tenant that failed to
    // provision: nobody can see a default, and everybody can see a refusal.
    throw new TenancyStepError(
      TENANCY_OPERATION_ERROR_CODES.placementCellUnconfigured,
      TENANCY_DETAIL_CODES.placementCellNotConfigured,
      false,
    );
  }
  // `cellIdSchema` from `@veyviz/contracts`, not a second validator: it is already what the rest of
  // the platform means by a cell id, and two grammars for one field is how a value that one service
  // accepts becomes a value another refuses.
  const parsed = cellIdSchema.safeParse(configured);
  if (!parsed.success || !parsed.data) {
    // The rejected VALUE is deliberately not carried onto the record. `detailSafe` is a closed
    // vocabulary on a cross-tenant collection, and an operator who needs to see the bad string can
    // read the ConfigMap they set it in.
    throw new TenancyStepError(
      TENANCY_OPERATION_ERROR_CODES.placementCellInvalid,
      TENANCY_DETAIL_CODES.placementCellNotValid,
      false,
    );
  }
  return parsed.data;
}

/**
 * Re-prove, before a step runs, that the cell on the aggregate is the cell this deployment IS.
 * Called only when the reserving step is being SKIPPED, which is exactly when nothing else checks.
 *
 * ROUND-6 FINDING (HIGH), and it is the sixth interleaving that disproved a bound this lane wrote
 * down. `reserveCell` was the ONLY place the aggregate's cell was ever compared against
 * configuration — and a step recorded SUCCEEDED is skipped on resume, so on the path that matters
 * most it never ran:
 *
 *   W0, on a deployment configured for cell A, reserves A and records `reserve-placement`
 *   SUCCEEDED. It pauses; its lease expires. The deployment is changed to cell B. W1 claims the
 *   operation, sees the recorded success, SKIPS the step — `reserveCell` and its divergence guard
 *   with it — and runs every remaining step against B's Keycloak, B's databases, B's media, while
 *   the aggregate names A. Nothing refuses it, and the operation can reach SUCCEEDED.
 *
 * That is strictly worse than the residue `reserveCell`'s header declares, which at least PARKS
 * visibly: this one reports a tenant provisioned, in a cell its identity and data are not in.
 *
 * It is checked before the step body and before the lifecycle move, because "no post-placement step
 * runs" is the property, not "the damage is noticed afterwards". The throw is an authored
 * `TenancyStepError` carrying a `CONFIGURATION_BLOCKED_CODES` member, so it takes the park path
 * already proven for `reserveCell`'s own divergence: no attempt spent, tenant to
 * `PROVISIONING_FAILED`, and it resumes by itself if the configured cell is put back. The step
 * result names the step that was BLOCKED rather than the placement that was skipped — the operator
 * question is which step could not run.
 *
 * `!tenant.cellId` is not "no opinion" and is not waved through. This runs only where the reserving
 * step ALREADY reported success, so a row with no cell on it is a row that lost what that step
 * wrote — two writers, not a configuration disagreement. It takes `tenantStateDiverged` and stays
 * terminal: the same split, for the same reason, as `reserveCell`'s own miss branch. No deploy
 * fixes it, and parking a live conflict on a deploy parks it forever.
 */
function assertConfiguredCell(tenant: TenantEntity): void {
  // Deliberately FIRST, so an unconfigured or malformed key is reported as itself rather than as a
  // divergence from a value this deployment does not have.
  const configured = configuredCellId();
  if (tenant.cellId === configured) return;
  const cellConflict = Boolean(tenant.cellId);
  throw new TenancyStepError(
    cellConflict
      ? TENANCY_OPERATION_ERROR_CODES.placementCellDiverged
      : TENANCY_OPERATION_ERROR_CODES.tenantStateDiverged,
    cellConflict
      ? TENANCY_DETAIL_CODES.placementCellDiverged
      : TENANCY_DETAIL_CODES.lifecycleStateDiverged,
    false,
  );
}

function requireCatalog(context: TenancyStepContext): TenantCatalogService {
  if (!context.catalog) {
    // Terminal, exactly as `requireProvisioner` is. The publisher arrives with a deploy, not with
    // a retry, and a step that could not publish must never report a tenant configured.
    throw new TenancyStepError(
      TENANCY_OPERATION_ERROR_CODES.catalogPublisherUnavailable,
      TENANCY_DETAIL_CODES.catalogPublisherNotWired,
      false,
    );
  }
  return context.catalog;
}

/**
 * The verification library's reason, named in the engine's own closed vocabulary.
 *
 * TOTAL BY TYPE, and that is why the mapping lives here as a `Record` rather than as a `switch` with
 * a default. `TENANT_VERIFICATION_REASONS` gaining a member without a detail token for it is a
 * COMPILE error; a `default` branch would have quietly given the new reason somebody else's name.
 *
 * The library deliberately does not emit these tokens itself: `TENANCY_DETAIL_CODES` is the only
 * vocabulary a cross-tenant timeline may carry and this file is its only author, so a second module
 * writing detail literals is a second place the allowlist can drift from what is actually emitted.
 */
const VERIFICATION_DETAIL_BY_REASON: Record<TenantVerificationReason, TenancyDetailCode> = {
  [TENANT_VERIFICATION_REASONS.passed]: TENANCY_DETAIL_CODES.verificationPassed,
  [TENANT_VERIFICATION_REASONS.probeRefused]: TENANCY_DETAIL_CODES.verificationProbeRefused,
  [TENANT_VERIFICATION_REASONS.controlServed]: TENANCY_DETAIL_CODES.verificationControlServed,
  [TENANT_VERIFICATION_REASONS.unreachable]: TENANCY_DETAIL_CODES.verificationUnreachable,
  [TENANT_VERIFICATION_REASONS.notConfigured]: TENANCY_DETAIL_CODES.verificationNotConfigured,
  [TENANT_VERIFICATION_REASONS.noProbes]: TENANCY_DETAIL_CODES.verificationNoProbes,
};

/**
 * Read the published catalog back and prove it says what the aggregate now says.
 *
 * THE READ-BACK IS THE STEP, not decoration on it. `drive` republishes the catalog after every
 * lifecycle move, and the published document is what actually stops a suspended customer signing in
 * — `api-gateway/src/auth/tenant-state.ts` decides both sign-in doors from `lifecycle[slug]` in
 * exactly this document, and `buildTenantCatalogProjection` filters
 * `allowlists.keycloakAllowedTenants` to `ACTIVE` only. So
 * a suspend step whose body did nothing would be a step that reports a customer cut off on the
 * strength of a write to a different collection, which is the "green over a dead component" shape
 * this programme keeps paying for.
 *
 * BOTH HALVES ARE ASSERTED, and they answer different questions. `lifecycle[slug]` is what the
 * aggregate says; the allowlist is what a consumer ACTS on. A projection bug that stopped filtering
 * the allowlist would leave the first true and the second false, and only checking the second
 * catches it.
 *
 * A MISSING CATALOG IS A DISAGREEMENT, NOT A PASS. `current()` answers `null` when this cell has
 * never published, and `undefined` lookups on an absent document must not fold into "well, the
 * tenant is not allowlisted, so the suspension worked" — that reasoning would report every
 * suspension successful on a cell with no catalog at all.
 */
async function assertCatalogAgrees(
  context: TenancyStepContext,
  expected: TenantLifecycleState,
  signedIn: boolean,
): Promise<void> {
  const catalog = requireCatalog(context);
  const published = await catalog.current();
  const slug = context.tenant.slug;
  // BOTH SIDES GUARDED, and the allowlist one was not. A stored document missing `allowlists` threw
  // a TypeError, which is not an authored `TenancyStepError`, so `toStepFailure` classified it as
  // `unexpectedStepError` and failed the operation TERMINALLY — the one disposition that strands a
  // tenant mid-suspension — instead of taking the retryable read-back path this very condition is
  // meant to take.
  //
  // `Array.isArray` RATHER THAN `?? false`, and the difference is the whole point of the paragraph
  // above about `null`. A missing list folded to `false` would AGREE with every suspend assertion
  // (`signedIn` is `false` there), so a document with no allowlist surface at all would report every
  // customer cut off — the same dangerous short reading, one level down. An absent surface is a
  // disagreement in BOTH directions, which is what requiring the array to exist says.
  const allowlisted = published?.allowlists?.keycloakAllowedTenants;
  const agrees =
    published !== null &&
    published.lifecycle?.[slug] === expected &&
    Array.isArray(allowlisted) &&
    allowlisted.includes(slug) === signedIn;
  if (!agrees) {
    // Retryable: `publish` is content-idempotent and `drive` republishes on every lifecycle move, so
    // the next attempt re-reads the aggregate and re-publishes rather than repeating a lost write.
    throw new TenancyStepError(
      TENANCY_OPERATION_ERROR_CODES.catalogReadbackDisagreed,
      TENANCY_DETAIL_CODES.catalogReadbackDisagreed,
      true,
    );
  }
}

/**
 * Pack 03's Tier S step order (lines 57-66), plus pack 04's dispatch. Nine, in order.
 *
 * REAL: `validate-intent`, `await-approval`, `reserve-placement`, `provision-identity`,
 * `bootstrap-iam-roles`, `dispatch-invitation`, `project-catalog` (the middle five are real engine
 * code — a configured cell, the L2 RPC seam, the invitation, and the catalog publisher),
 * `activate`.
 * STUB — declared, ordered, and decisively FAILING: `verify`, and it is still the only one. It is
 * present rather than omitted so the order is the pack's order and a later lane fills a body
 * instead of re-deriving the sequence; it throws rather than passes so no operation can ever
 * report a tenant provisioned by a step that did nothing.
 *
 * `dispatch-invitation` IS NOT IN PACK 03's LIST, and its position is chosen rather than inherited.
 * Pack 04 puts the invitation "after the identity steps succeed" and does not say where in pack
 * 03's sequence; putting it here — immediately after `bootstrap-iam-roles`, immediately before
 * `project-catalog` — is what makes it run at all, because `verify` two steps later is still a stub
 * and nothing reaches `activate` on this tree.
 */
/**
 * The one step during which this service asks IAM to derive a tenant's roles from its entitlement
 * — and therefore the only step during which IAM legitimately calls BACK for that entitlement.
 *
 * Exported because `EntitlementResolutionService` authorizes a read against it. Named here rather
 * than duplicated there: the step table below is the authority for what the step is called, and two
 * copies of a saga step name is how a rename silently opens or closes a security check.
 */
export const BOOTSTRAP_IAM_ROLES_STEP = 'bootstrap-iam-roles';

/**
 * The step that creates the customer's identity realm, and therefore the honest answer to "does
 * deleting this customer destroy anything?"
 *
 * Exported because `TenancyService.requireDeletionConfirmation` keys the typed-confirmation rule on
 * it rather than on a lifecycle state. A tenant that got this far has a realm in Keycloak, and on
 * this cell it may also have an administrator who accepted an invitation and set a password —
 * measured: `manga` sat at `VERIFYING` with exactly that. Named here rather than restated there for
 * the reason `BOOTSTRAP_IAM_ROLES_STEP` gives one line up: two copies of a saga step name is how a
 * rename silently opens or closes a check.
 */
export const PROVISION_IDENTITY_STEP = 'provision-identity';

/**
 * The step whose verdict an operator may accept when it cannot be reached, and the ONE detail this
 * service records for that act.
 *
 * Exported for `TenancyService.acceptVerification`, which flips this step's own result to SUCCEEDED.
 */
export const VERIFY_STEP = 'verify';

/**
 * The body of `bootstrap-iam-roles`, shared verbatim by the CREATE table and the REPAIR table.
 *
 * ONE FUNCTION, TWO STEP DECLARATIONS, and the duplication that is avoided is the dangerous kind: a
 * repair that derived roles by a slightly different call than the create would be a second grant
 * path, and the two would drift the first time either was edited. The step declarations differ in
 * exactly the two fields that must differ — the lifecycle ones — and in nothing else.
 */
async function runBootstrapIamRoles(context: TenancyStepContext): Promise<TenancyStepOutcome> {
  const provisioner = requireProvisioner(context);
  // The capability is REQUIRED, not optional, and the refusal is terminal rather than
  // retryable. Its absence means this build claimed the step without minting one, which no
  // retry supplies; sending the request without it would reach a resolver that refuses every
  // read, so the honest failure is here where the reason is legible.
  if (!context.entitlementReadCapability) {
    throw new TenancyStepError(
      TENANCY_OPERATION_ERROR_CODES.identityProvisionerUnavailable,
      TENANCY_DETAIL_CODES.entitlementReadCapabilityMissing,
      false,
    );
  }
  // DO NOT DERIVE A CUSTOMER'S PERMISSIONS FROM A COMPOSITION THE MIGRATION STILL OWES THEM.
  //
  // The resolver reads `tenant.moduleSet ?? []`, and that default is correct for a plan nobody has
  // a composition for — a negotiated plan the table does not name still gets base tools and its
  // tier attributes rather than a failed provisioning. It is NOT correct while a composition is
  // owed and in flight: the same read then derives a SHORTER role and IAM converges it, which is
  // why this asks both questions. Absent `moduleSet` alone would refuse the negotiated customer
  // forever; the table naming their plan is what makes the absence temporary.
  //
  // Retryable, and one backoff (250 ms on the first attempt) is longer than the migration takes.
  // See `TENANCY_OPERATION_ERROR_CODES.moduleSetNotComposedYet` for the interleave and for why this
  // is not a configuration park.
  if (
    context.tenant.moduleSet === undefined &&
    migratedModuleSetFor(context.tenant.planId) !== undefined
  ) {
    throw new TenancyStepError(
      TENANCY_OPERATION_ERROR_CODES.moduleSetNotComposedYet,
      TENANCY_DETAIL_CODES.moduleSetMigrationPending,
      true,
    );
  }
  const result = await provisioner.bootstrapTenantRoles(
    identityRequest(context.tenant, context.entitlementReadCapability),
    // WHO IS ALLOWED TO FIND SOMEBODY ELSE'S ROLES ALREADY SITTING IN THE REALM. A repair is: IAM's
    // `foreign` decline is the fence that stops the sweep clobbering a legacy or hand-edited role,
    // and a repair that writes nothing because of it has done the right thing. A CREATE is not: the
    // realm is minted two steps earlier in the same saga, so a role in it belongs to a previous
    // occupant of this slug, and walking on would hand a brand-new customer's administrator a
    // stranger's grant. Read off the operation row rather than passed down a new step field — the
    // step body is shared verbatim by both tables and the row is what says which one is running.
    context.operation.operationType === TENANCY_OPERATION_TYPES.tenantRepairRoles,
  );
  return {
    detailSafe: TENANCY_DETAIL_CODES.iamRolesBootstrapped,
    evidenceRefs: result.evidenceRefs,
  };
}

export const TENANT_CREATE_STEPS: readonly TenancyOperationStep[] = [
  {
    name: 'validate-intent',
    enterState: 'VALIDATING',
    failState: 'PROVISIONING_FAILED',
    async run({ tenant }) {
      // Slug is re-checked here, not only at mint time: the aggregate can be imported (WI-2) or
      // edited by a later work item, and step 3 turns this string into a realm name.
      if (!TENANT_SLUG_PATTERN.test(tenant.slug)) {
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.invalidIntent,
          TENANCY_DETAIL_CODES.slugNotDnsSafe,
          false,
        );
      }
      if (!tenant.displayName.trim()) {
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.invalidIntent,
          TENANCY_DETAIL_CODES.displayNameEmpty,
          false,
        );
      }
      // Plan VALIDITY, not plan EXISTENCE. `plan_definitions` is WI-5 and is not seeded yet, so
      // checking membership would fail every create against a table that does not exist. What is
      // checkable today is that the id is a token safe to carry into a catalog projection.
      if (!PLAN_ID_PATTERN.test(tenant.planId)) {
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.invalidIntent,
          TENANCY_DETAIL_CODES.planIdNotAToken,
          false,
        );
      }
      return {
        detailSafe: TENANCY_DETAIL_CODES.intentValid,
        evidenceRefs: [`slug:${tenant.slug}`],
      };
    },
  },
  {
    name: 'await-approval',
    enterState: 'PENDING_APPROVAL',
    // No `failState`. A tenant waiting on a human has not failed to provision, and moving it to
    // PROVISIONING_FAILED would make an operator sweep look like the right response to a queue.
    //
    // `retryable: false` is right for the ATTEMPT — nothing this worker does will change the
    // answer — and `parksForApproval` is what lets the engine read `approvalRequired` from HERE
    // as WAITING_APPROVAL instead of a failure, so a later `approvedBy` is picked up on a poll.
    parksForApproval: true,
    async run({ tenant }) {
      if (!tenant.approvedBy?.trim()) {
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.approvalRequired,
          TENANCY_DETAIL_CODES.operatorApprovalRequired,
          false,
        );
      }
      return { detailSafe: TENANCY_DETAIL_CODES.approved };
    },
  },
  {
    name: 'reserve-placement',
    enterState: 'PROVISIONING',
    failState: 'PROVISIONING_FAILED',
    // THE step whose own compare-and-set compares the aggregate's cell against this deployment's.
    // `assertConfiguredCell` exists because a SUCCEEDED record of this step is skipped on resume
    // and takes that comparison with it; see its header.
    reservesPlacement: true,
    /**
     * Pack 03 step 3, at the honest minimum: reserve the cell this deployment IS.
     *
     * No evidence ref. Evidence points at a resource that lives in ANOTHER system and would
     * otherwise be invisible on the record — a Keycloak realm, a client, a role. The reserved cell
     * lands on the tenant aggregate itself, which is the durable statement of where this tenant
     * lives, so a `cell:` reference would be a second copy of a fact the row already holds, in a
     * field an operator cannot query.
     */
    async run() {
      return {
        detailSafe: TENANCY_DETAIL_CODES.placementReserved,
        reserveCellId: configuredCellId(),
      };
    },
  },
  {
    name: PROVISION_IDENTITY_STEP,
    enterState: 'PROVISIONING',
    failState: 'PROVISIONING_FAILED',
    async run(context) {
      const provisioner = requireProvisioner(context);
      const request = identityRequest(context.tenant);
      const realm = await provisioner.ensureRealm(request);
      const clients = await provisioner.ensureClients(request);
      const roles = await provisioner.ensureRealmRoles(request);
      return {
        detailSafe: TENANCY_DETAIL_CODES.realmClientsRolesConverged,
        evidenceRefs: [
          ...(realm.evidenceRefs ?? []),
          ...(clients.evidenceRefs ?? []),
          ...(roles.evidenceRefs ?? []),
        ],
      };
    },
  },
  {
    name: BOOTSTRAP_IAM_ROLES_STEP,
    enterState: 'PROVISIONING',
    failState: 'PROVISIONING_FAILED',
    run: runBootstrapIamRoles,
  },
  {
    name: 'dispatch-invitation',
    enterState: 'PROVISIONING',
    failState: 'PROVISIONING_FAILED',
    /**
     * Pack 04 WI-2/WI-3: mail the first administrator their one-time set-password link.
     *
     * PLACED AFTER `bootstrap-iam-roles` AND BEFORE `project-catalog`, AND THE ORDER IS THE POINT.
     * `verify` (two steps further on) is still `notImplementedStep`, so NO create reaches
     * `activate` on this tree — a dispatch placed after `verify` would be code that has never run
     * and cannot run, which is precisely the "green over a dead thing" this programme keeps paying
     * for. Placed here it runs on every create today, on the tree as it stands, the moment the
     * identity steps succeed. The realm, the clients and the realm roles all exist by now, which is
     * the earliest point at which Keycloak has an account to create and a role to give it.
     *
     * A CONVERGE, like every identity step, and here that is IAM's documented behaviour rather than
     * a hope: calling `iam.users.invite` again while the invitation is `pending` is the RESEND, and
     * the resend rebuilds the account so the previous link stops working — at most one link is
     * redeemable at any moment (`l2-5.md` request 4). That is what makes this step safe in the
     * lease-handover window where this worker's call and a successor's can both be in flight, which
     * `identity-provisioner.ts`'s header names as the reason every method on that seam must
     * converge.
     *
     * IT REPORTS SUCCESS ONLY ON THE `invite` REPLY. IAM writes the invitation row BEFORE it asks
     * Keycloak to mail (deliberately — a lost response would otherwise leave a live link with no
     * row to revoke it by), so a stored `pending` proves a send was ATTEMPTED and nothing more.
     * `l2-5.md` says to take delivery from the reply's `success` and never from a later
     * `invitation.get` alone, and this step and `activate` are split along exactly that line.
     */
    async run(context) {
      const provisioner = requireProvisioner(context);
      const request = identityRequest(context.tenant);
      const email = requireAdminEmail(context.tenant);

      // The SMTP answer is read HERE and not inherited from `provision-identity`, and the extra
      // converge is what it costs. Three reasons it is worth one round trip: the two steps can be
      // minutes and a worker apart, so an inherited value is a claim about the past; carrying it
      // forward would need a new field on the tenant aggregate, which is a second durable write
      // seam for a boolean that IAM will re-answer on request; and `ensureRealm` is a converge by
      // contract, so calling it again is the designed operation rather than a side effect.
      const realm = await provisioner.ensureRealm(request);
      // `!== true`, so an IAM that stopped reporting the field reads as "cannot mail" rather than
      // as "can". `false` is the strong statement in IAM's own words — Keycloak definitely cannot
      // send an action email from this realm — and `undefined` is not weaker evidence than `false`,
      // it is none.
      if (realm.smtpConfigured !== true) {
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.invitationSmtpUnconfigured,
          TENANCY_DETAIL_CODES.invitationSmtpNotConfigured,
          false,
        );
      }

      const dispatch = await provisioner.inviteAdministrator(request, {
        email,
        role: TENANT_ADMIN_ROLE,
        operationId: context.operation.operationId,
        // The operator who asked for this tenant, for IAM's audit row. Taken from the OPERATION,
        // which is where the verified operator's subject was recorded at create time — never from
        // anything a step could choose.
        ...(context.operation.actorId ? { actorId: context.operation.actorId } : {}),
      });

      // NO EVIDENCE REF, and the absence is deliberate rather than an omission. The only reference
      // this step could give is the address it mailed, and `evidenceRefs` land in a cross-tenant
      // operation timeline — the one place a customer's administrator's email must not be. The
      // realm is already recorded by `provision-identity` and `project-catalog`, so a `realm:` ref
      // here would be a third copy of a fact the record holds twice.
      //
      // TWO SUCCESS CODES, for the same reason `project-catalog` has two: "a link was mailed" and
      // "the administrator had already set a password, so nothing was mailed" are different facts
      // about the same step, and an operator chasing an email nobody received has to be able to
      // tell them apart on the timeline.
      return {
        detailSafe: dispatch.alreadyAccepted
          ? TENANCY_DETAIL_CODES.invitationAlreadyAccepted
          : TENANCY_DETAIL_CODES.invitationDispatched,
      };
    },
  },
  {
    name: 'project-catalog',
    enterState: 'PROVISIONING',
    failState: 'PROVISIONING_FAILED',
    /**
     * Pack 03 WI-4. Build the runtime tenant catalog from the aggregate, publish it under a
     * monotonic global revision, stamp that revision as THIS tenant's desired configuration
     * revision, and exit on the acknowledgements it is actually owed.
     *
     * WHAT THIS DOES NOT DO, because a reader will otherwise assume it: it does not make the
     * tenant usable. No product surface reads the catalog yet — all six would-be consumers still
     * read their own environment variables — so publishing it is inert by design until pack 02
     * migrates the first one. Creating a tenant still does not replace a deploy.
     */
    async run(context) {
      const catalog = requireCatalog(context);
      const published = await catalog.publish(new Date());
      if (!published.ok) {
        throw published.reason === 'invalid'
          ? new TenancyStepError(
              TENANCY_OPERATION_ERROR_CODES.catalogProjectionInvalid,
              TENANCY_DETAIL_CODES.catalogProjectionIncoherent,
              false,
            )
          : new TenancyStepError(
              TENANCY_OPERATION_ERROR_CODES.catalogPublishContended,
              TENANCY_DETAIL_CODES.catalogPublishContended,
              true,
            );
      }
      const revision = published.revision;

      // Stamped on THIS tenant and on no other. `desiredConfigurationRevision` has been persisted,
      // on the wire and rendered since it was added, and nothing has ever written it — this step is
      // the writer it was built for. Writing the global counter across the whole collection would
      // be an unscoped write and an unscoped change to what the operator console shows: another
      // tenant's configuration did not change because a stranger was created.
      //
      // The write is monotonic in its own filter (`stampConfigurationRevision`), so a worker that
      // stalled here past its lease cannot walk this number backwards under its successor.
      await context.stampConfigurationRevision?.('desiredConfigurationRevision', revision);

      const acks = await catalog.acksFor(context.tenant.slug, revision);
      if (acks.failed.length > 0) {
        // A consumer ANSWERED and refused. Terminal for the same reason `upstreamRejected` is:
        // it will refuse identically on every retry, and burning the budget only delays the
        // operator who has to fix it.
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.catalogComponentFailed,
          TENANCY_DETAIL_CODES.catalogComponentReportedFailure,
          false,
        );
      }

      const evidenceRefs = [
        `realm:${context.tenant.slug}`,
        `catalog:revision-${revision}`,
        // Both are unconditionally true for every tenant this saga mints today, and they say so on
        // the timeline rather than in a log an operator cannot reach. `entitlements-unavailable`:
        // nothing can read what a customer's plan bought, so the operations-ledger module ships
        // OFF (contract request l1-10). `report-identity-absent`: the create request carries no
        // site name or prepared-for, so the report catalog entry is present and empty and
        // scheduled reports fall back to a derived name (contract request l1-7). When either
        // source exists, the ref goes with the default it describes.
        'catalog:entitlements-unavailable',
        'catalog:report-identity-absent',
      ];

      if (acks.required.length === 0) {
        // NOT a bypass, and NOT "converged". The document was built, schema-validated, stored and
        // stamped; nothing confirmed it because nothing is required to. `min()` over an empty set
        // is not convergence, so `observedConfigurationRevision` is deliberately left alone —
        // rendering a vacuous truth as converged is the empty-result-as-success this service's
        // rules forbid.
        //
        // THE CONSEQUENCE, STATED EXACTLY, because it used to say "self-clearing" and that is
        // false: every tenant this saga creates leaves this step with observed 0 and desired >= 1,
        // and stays that way. Until round 5 the operator console rendered exactly that as
        // "configuration behind" — a permanent warning on every customer. `isConfigurationBehind`
        // now requires `observed > 0` and the zero case renders as its own neutral marker
        // (`apps/web/lib/platform/operator-portal.ts`, contract request l1-14). What does NOT
        // change is the zero itself: it does not clear when a consumer acknowledges, because
        // nothing can acknowledge. `observedConfigurationRevision` has exactly one writer, the
        // branch below,
        // which only runs when `acks.required.length > 0`, and `CATALOG_REQUIRED_COMPONENTS` is `[]`
        // with no `CATALOG_REQUIRED_COMPONENTS_TOKEN` provider in `tenancy.module.ts`. It clears
        // only when a consumer is migrated off its environment variables AND its name is added to
        // that constant — a source change, in the same commit, by design.
        //
        // ROUND 4, sol MEDIUM 2: what the wire says is nevertheless unambiguous — but round 4 said
        // what it is too strongly, and ROUND 5's MEDIUM 1 disproved that wording with a running
        // counterexample. The claim was `observed === 0` <=> "nothing has ever acknowledged this
        // tenant". It is FALSE: `recordComponentStatus` stores an APPLIED row on its own, and the
        // branch below is the only thing that folds a stored row into the aggregate. It runs only
        // while the operation is live, so a report that lands after the retry budget is spent — or
        // for a component made required after the tenant was already ACTIVE, which nothing
        // republishes for — leaves a stored acknowledgement sitting behind a permanent zero.
        //
        // The sound form is narrower, is a statement about THE TENANT AGGREGATE rather than about
        // the world, and is what the console must be told. "The record" is the wrong word for it
        // and was used here until round 7: a stored APPLIED row in `component_status` is a record
        // too, and the whole finding is that such a row can exist while the aggregate reads 0.
        //
        //   observedConfigurationRevision === 0  <=>  NO ACKNOWLEDGEMENT HAS EVER BEEN FOLDED INTO
        //                                             THIS TENANT'S AGGREGATE.
        //
        // That holds by construction: catalog revisions start at 1 (`publish` mints `revision: 1`),
        // the report handler refuses `observedRevision < 1`, and `acksFor` only returns rows at or
        // above the revision it was asked for — so the branch below can only ever stamp a value
        // >= 1, the field's default is 0, and nothing else writes it. Three states, told apart with
        // no new field and no migration:
        //
        //   observed === 0 && desired > 0   nothing has been confirmed here — NOT a lag, and NOT a
        //                                   claim that nothing is watching
        //   0 < observed < desired          a real lag: it converged once and has fallen behind
        //   observed >= desired             converged
        //
        // The honest fix is a RENDERING change in `isConfigurationBehind`, made in the same commit
        // under this lane's ownership ruling and recorded in contract request l1-14. This comment
        // is the server-side half: the invariant is pinned by `tenant-catalog.step.spec.ts`, whose
        // second test IS the counterexample above, so a later round cannot quietly restore the
        // stronger reading.
        //
        // WHAT WAS DELIBERATELY NOT DONE, because both are worse than the defect: stamping an
        // observed revision here would report convergence nobody observed, and NOT stamping the
        // desired revision would leave every tenant created today reading `0 === 0` — converged —
        // on the day components become required, which is the same lie one release later.
        return { detailSafe: TENANCY_DETAIL_CODES.catalogPublishedUnobserved, evidenceRefs };
      }

      if (acks.applied.length < acks.required.length) {
        // Retryable, so the engine's existing backoff does the waiting: 250 x 2^(n-1) ms capped at
        // 60 s over MAX_ATTEMPTS. When the budget runs out `failureCode` becomes
        // `tenancy_attempts_exhausted` while `failureDetailSafe` keeps this code, so the reason
        // survives onto the terminal record and the tenant lands in PROVISIONING_FAILED. There is
        // no silent-pass branch and no timer inside the step.
        //
        // Not a park: `parksForApproval` renders as "waiting on a human", and nobody is being
        // waited on.
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.catalogAcksIncomplete,
          TENANCY_DETAIL_CODES.catalogAcksIncomplete,
          true,
        );
      }

      // Only forward, and MIN not MAX. A component may report a revision higher than this one, so
      // the minimum across the required set is what the whole tenant has actually converged to —
      // `Math.max` would report a tenant converged on the strength of the component furthest ahead
      // while another is still behind.
      //
      // `context.tenant` is bound at step start and can be stale, so it is NOT the fence: the `$lt`
      // filter inside `stampConfigurationRevision` is. This comparison only avoids a write that
      // would match nothing.
      const observed = Math.min(...acks.applied.map((ack) => ack.observedRevision));
      if (observed > context.tenant.observedConfigurationRevision) {
        await context.stampConfigurationRevision?.('observedConfigurationRevision', observed);
      }
      return { detailSafe: TENANCY_DETAIL_CODES.catalogPublishedObserved, evidenceRefs };
    },
  },
  {
    name: VERIFY_STEP,
    enterState: 'VERIFYING',
    /**
     * NO `failState`, AND IT IS THE ONE DECISION ON THIS STEP THAT WAS MEASURED RATHER THAN CHOSEN.
     *
     * `PROVISIONING_FAILED` was the obvious value — every other failable step on this table carries
     * it — and it makes the park UNRECOVERABLE, which is the exact defect a park exists to prevent.
     * The chain, in full, because it is not visible from any one line:
     *
     *   `abandonAttempt` moves the tenant to `failState` (VERIFYING -> PROVISIONING_FAILED is a legal
     *   edge, so it lands) -> 30 s later the recheck re-claims the operation -> `drive` reaches this
     *   step again and applies `enterState` -> `assertLegalLifecycleTransition('PROVISIONING_FAILED',
     *   'VERIFYING')` -> the machine has NO such edge, so it throws -> the throw is not an authored
     *   `TenancyStepError`, so it takes neither park branch -> `failOperation`, terminally, with
     *   `tenancy_illegal_lifecycle_transition`.
     *
     * So a tenant parked on an unconfigured verifier would die on its first recheck, naming a
     * lifecycle error that has nothing to do with the reason. Every OTHER parking step escapes this
     * only by accident of arithmetic: `reserve-placement`, `bootstrap-iam-roles` and
     * `dispatch-invitation` all enter `PROVISIONING`, and `PROVISIONING_FAILED -> PROVISIONING` is a
     * declared edge. `VERIFYING` is the first `enterState` that is not reachable from the failure
     * state, and it is first only because this step has never run.
     *
     * WHAT WAS CONSIDERED AND REJECTED: adding `PROVISIONING_FAILED -> VERIFYING` to the machine. It
     * works, and it buys a second revision treadmill — the tenant would flip
     * `VERIFYING <-> PROVISIONING_FAILED` every 30 s forever, and every flip changes
     * `lifecycle[slug]` in the published catalog, so a single parked tenant would mint a global
     * catalog revision twice a minute indefinitely and drag every other tenant's acknowledgement
     * target along with it. Leaving the tenant where it is costs nothing and moves nothing.
     *
     * WHAT IT COSTS, STATED RATHER THAN GLOSSED: a tenant whose verification fails until its attempt
     * budget is spent stays at `VERIFYING` instead of `PROVISIONING_FAILED`, so it does not reach
     * pack 03 line 78's operator sweep (`PROVISIONING_FAILED -> DELETION_REQUESTED`). That path is
     * unreachable today anyway — nothing in this repository implements the sweep — and when it is
     * built it can accept `VERIFYING` or the machine can gain the edge in the same commit, in front
     * of a caller. `VERIFYING` is meanwhile the honest state and a safe one: it is outside the
     * catalog's `ACTIVE`-only allowlist, so nobody can sign in to a tenant stuck here.
     *
     * Pack 03 WI-5's canary, and the last stub between a created customer and an active one.
     *
     * IT WAS `notImplementedStep`, WHICH FAILED EVERY CREATE DECISIVELY. That was the right stub —
     * it never reported success — but it meant no tenant this saga has ever minted reached
     * `activate`, so `dispatch-invitation` had to be placed four steps earlier to run at all (see
     * its header). With a body here, the sequence is finally the pack's sequence end to end.
     *
     * THE THREE ANSWERS ARE THREE, AND EACH GOES SOMEWHERE DIFFERENT. `runTenantVerification` owns
     * the rules and is unit-tested against a fake port; this method owns only the mapping from its
     * verdict to a disposition, which is the part the engine can act on:
     *
     * - `verified` — the tenant's realm answered AND a realm that cannot exist was refused. Success.
     * - `failed` — a probe answered and answered wrongly. Retryable, which is pack 03's own word for
     *   it: a realm that 404s seconds after `provision-identity` converged it is usually propagation.
     *   An exhausted budget lands the tenant in `PROVISIONING_FAILED` with the reason on the record.
     * - `could-not-check` — nothing answered, or nothing was configured to ask. NOT retryable and
     *   NOT a failure: it takes the PARK path (`CONFIGURATION_BLOCKED_CODES`), costs no attempt, is
     *   re-driven every 30 s, and shows on the operator console as "Waiting (needs operator
     *   attention)" rather than as a provisioning spinner that never ends.
     *
     * The evidence ref is the realm, and only on success. A `realm:` ref beside a failure would
     * record "here is the thing that works" next to the statement that it does not.
     */
    async run(context) {
      const report = await runTenantVerification(
        buildTenantVerificationPlan(context.tenant.slug),
        context.verifier,
      );
      const detailSafe = VERIFICATION_DETAIL_BY_REASON[report.reason];

      if (report.verdict === TENANT_VERIFICATION_VERDICTS.verified) {
        return { detailSafe, evidenceRefs: [`realm:${context.tenant.slug}`] };
      }
      throw new TenancyStepError(
        report.verdict === TENANT_VERIFICATION_VERDICTS.failed
          ? TENANCY_OPERATION_ERROR_CODES.verificationFailed
          : TENANCY_OPERATION_ERROR_CODES.verificationCouldNotCheck,
        detailSafe,
        report.verdict === TENANT_VERIFICATION_VERDICTS.failed,
      );
    },
  },
  {
    name: 'activate',
    enterState: 'ACTIVE',
    failState: 'PROVISIONING_FAILED',
    async run(context) {
      // Pack 04 (`pack-04:80-85`, `l2-5.md` request 2): a tenant does not go ACTIVE unless an
      // invitation for its administrator actually exists.
      //
      // WHY THE READ IS HERE AND THE SEND IS FOUR STEPS BACK. The send's own reply is the only
      // evidence that Keycloak accepted a message — IAM writes the invitation row BEFORE it mails,
      // so a stored `pending` proves an attempt and nothing more. This read answers a different
      // question, and it is the one activation cares about: is there still a live invitation, or
      // has it expired or been revoked in the time the rest of the saga took?
      const provisioner = requireProvisioner(context);
      const state = await provisioner.readInvitation(
        identityRequest(context.tenant),
        requireAdminEmail(context.tenant),
      );

      // DEGRADED IS CHECKED FIRST, AND IT IS NOT A VERDICT. It means Keycloak could not be read and
      // the STORED status is being echoed back, so the `status` beside it is a value nobody
      // confirmed. Reading it as a verdict would let an IAM outage either activate a tenant whose
      // invitation is gone, or fail one whose invitation is fine — both from the same reply.
      // Retryable: the engine's backoff waits, and an exhausted budget records this detail.
      if (state.degraded) {
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.invitationDispatchIncomplete,
          TENANCY_DETAIL_CODES.invitationReadDegraded,
          true,
        );
      }
      // `pending` at minimum; `accepted` also passes, because an administrator who has already set
      // their password is the outcome the invitation exists to produce. `expired`, `revoked`,
      // `revoking` and an absent invitation all fail, and they fail TERMINALLY: no retry un-expires
      // a link or un-revokes a decision, and an operator re-invites.
      if (state.status !== 'pending' && state.status !== 'accepted') {
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.upstreamRejected,
          TENANCY_DETAIL_CODES.invitationNotConfirmed,
          false,
        );
      }

      // THE CEILING THIS COMMENT USED TO NAME HAS BEEN REACHED, AND THE UPGRADE IT ASKED FOR IS
      // DONE. It said the catalog was not republished here, so a tenant this saga activates stayed
      // in the published catalog as PROVISIONING and out of `allowlists.keycloakAllowedTenants` —
      // `enterState` is applied before the body, so `project-catalog` at step 6 read the tenant two
      // states earlier and the projection filters that allowlist to `lifecycleState === 'ACTIVE'`.
      // It was inert only while nothing read the catalog; `services/reports` reads it now. `drive`
      // republishes on every lifecycle move (see the `step.enterState` block), which covers this
      // step and every other one, so nothing about activation is left to a later lane to discover.
      return { detailSafe: TENANCY_DETAIL_CODES.activated };
    },
  },
];

/**
 * Pack 06 WI-3's suspension, as two steps because the machine has two edges and not because there
 * are two jobs.
 *
 * `TENANT_LIFECYCLE_TRANSITIONS` declares `ACTIVE -> SUSPENDING -> SUSPENDED` and no `ACTIVE ->
 * SUSPENDED` shortcut, and `enterState` moves one state per step. Collapsing these into one step
 * would mean either widening the machine — putting a transition in two places — or writing the state
 * behind it, which no step may do: the only two aggregate writes a step may cause are
 * `reserveCellId` and the configuration revisions, and both are named fields for exactly this
 * reason.
 *
 * NEITHER STEP TOUCHES A DEVICE, A CERTIFICATE OR A ROW OF CUSTOMER DATA, AND THAT IS A RULING
 * RATHER THAN A GAP. Suspension is not deletion: revoking a site's device certificates on a lapsed
 * subscription means an engineer visit to every camera to re-enrol the hardware before the customer
 * can be brought back. Only pack 06 WI-4's deletion chain deletes, and it is not in this table.
 *
 * WHAT THESE TWO STEPS DO, AND WHAT DOES THE STOPPING. They move the aggregate, republish the
 * catalog and prove the republish. They do not themselves refuse anybody — the refusal is
 * `api-gateway/src/auth/tenant-state.ts`, which reads this published document and stops the
 * customer's people at both sign-in doors, on the web session and on the phone.
 *
 * TWO CONSEQUENCES AN OPERATOR CONSOLE HAS TO CARRY, because a button whose success message is
 * untrue is worse than a button that is not there:
 *
 * - IT IS NOT INSTANT AND HAS NO GUARANTEED BOUND. Each gateway pod re-reads the catalog every 30 s
 *   on a healthy cell, so people usually stop within about a minute — but a pod whose read keeps
 *   failing serves its last-known-good copy indefinitely, and the time from the operator's press to
 *   this step running is itself unbounded. "Usually within a minute", never a countdown.
 * - IT STOPS THE PRODUCT, NOT THE LOGIN PAGE. The browser sign-in does not pass through the gateway
 *   at all, and BILL-001 rules a stopped customer keeps the path they pay us through.
 * - IT STOPS PEOPLE, NOT MACHINES. The mTLS device and service-client paths are untouched, for the
 *   reason in the paragraph above: revoking a lapsed site's hardware means an engineer visit.
 *
 * This header used to say the opposite — that the steps stopped nobody — and that was true and
 * measured on the build it was written for: the published `ACTIVE`-only `keycloakAllowedTenants`
 * had no runtime consumer at all, and every sign-in read a ConfigMap value Helm renders once per
 * deploy. Kept as the record of what changed, not deleted.
 *
 * It is provable rather than merely stated: NO step here reads `context.provisioner`, so a suspend
 * operation drives to completion on an engine constructed with no provisioner at all — which is what
 * the spec asserts, because a test that a call did not happen is otherwise unwritable.
 */
export const TENANT_SUSPEND_STEPS: readonly TenancyOperationStep[] = [
  {
    name: 'suspend-access',
    enterState: 'SUSPENDING',
    // NO `failState`. A suspension that could not complete leaves the tenant in `SUSPENDING`, which
    // is honest — it is mid-suspension — and `SUSPENDING -> SUSPENDED` is still legal, so a retry
    // resumes. `PROVISIONING_FAILED` would be a lie about a tenant that was provisioned months ago,
    // and it is not even reachable from here: the machine has no `SUSPENDING -> PROVISIONING_FAILED`
    // edge, so declaring one would throw `tenancy_illegal_lifecycle_transition` on the failure path.
    async run(context) {
      // `SUSPENDING` is already outside the `ACTIVE`-only allowlist, so the FIRST step is where the
      // published document stops naming this customer — which is why the read-back is here and not
      // only on the confirmation. What that document is worth today is the header's subject.
      await assertCatalogAgrees(context, 'SUSPENDING', false);
      return { detailSafe: TENANCY_DETAIL_CODES.suspensionCatalogRepublished };
    },
  },
  {
    name: 'confirm-suspension',
    enterState: 'SUSPENDED',
    async run(context) {
      await assertCatalogAgrees(context, 'SUSPENDED', false);
      return { detailSafe: TENANCY_DETAIL_CODES.suspensionConfirmed };
    },
  },
];

/**
 * The inverse, and the machine's own inverse: `SUSPENDED -> REACTIVATING -> ACTIVE`.
 *
 * The second step is the one that matters — `ACTIVE` is the only state that puts a tenant back into
 * the published `keycloakAllowedTenants`, and `api-gateway/src/auth/tenant-state.ts` decides both
 * sign-in doors from this same document, so until it lands the customer is genuinely still stopped.
 * The first step
 * proves the tenant is still IN the catalog at all before claiming to restore anything: a tenant
 * that had been dropped from the projection would otherwise be reactivated onto a document that
 * does not mention it, and the failure would surface as a customer who cannot sign in with an
 * operation that says they can.
 *
 * "REACTIVATION MARKS THEM ACTIVE WITHOUT RUNNING A CANARY" — RAISED IN REVIEW, ANSWERED HERE, AND
 * THE ANSWER IS THAT THE VERIFICATION RUNS AND IS NOW LOAD-BEARING RATHER THAN THAT IT IS NOT
 * NEEDED.
 *
 * `confirm-activation` asserts `published.lifecycle[slug] === 'ACTIVE'` AND presence in the
 * published allowlist. That is the exact field the gateway reads to open the door, so the step is
 * an end-to-end proof that the customer can sign in — not a label. What made the finding fair was
 * that on the previous build NOTHING read that document, so the assertion proved a write to a
 * collection nobody consulted. This lane is what changed that.
 *
 * A SEPARATE REALM PROBE — the `verify` step's `runTenantVerification` — was considered and NOT
 * added, and the reason is measured rather than preferred. Suspension touches no device, no
 * certificate and no row of customer data (see `TENANT_SUSPEND_STEPS`), so it changes exactly one
 * thing: this state. A probe of the realm would be probing something suspension never touched, and
 * it would cost real behaviour: `verify` enters `VERIFYING`, which is not reachable from
 * `REACTIVATING` on this machine, and its `could-not-check` verdict PARKS — so reactivation would
 * gain a `WAITING_CONFIGURATION` disposition that `operator-lifecycle-routes.md` §4 states these
 * two operations do not have, and an operator console would have to learn a state to render it.
 *
 * WHAT IS THEREFORE STILL UNPROVEN, STATED RATHER THAN GLOSSED: that the product BEHIND the door
 * works. Nothing here or in the create saga proves a camera streams. That is true of a freshly
 * provisioned customer as well, so it is not a reactivation defect; it is the absence of a
 * product-level canary anywhere, and it belongs to whichever lane builds one.
 */
export const TENANT_REACTIVATE_STEPS: readonly TenancyOperationStep[] = [
  {
    name: 'restore-access',
    enterState: 'REACTIVATING',
    // No `failState`, same reason as `suspend-access`: `REACTIVATING -> SUSPENDED` is the machine's
    // own way back and a stalled reactivation is not a failed provision. The engine leaves the
    // tenant where it is and the operation carries the reason.
    async run(context) {
      await assertCatalogAgrees(context, 'REACTIVATING', false);
      return { detailSafe: TENANCY_DETAIL_CODES.reactivationCatalogRepublished };
    },
  },
  {
    name: 'confirm-activation',
    enterState: 'ACTIVE',
    async run(context) {
      // `true`: the tenant must be back IN the allowlist. This is the assertion that distinguishes a
      // reactivation from a state label — it is the one that would catch a projection that stopped
      // allowlisting `ACTIVE` tenants, which would leave every reactivated customer locked out.
      await assertCatalogAgrees(context, 'ACTIVE', true);
      return { detailSafe: TENANCY_DETAIL_CODES.reactivationConfirmed };
    },
  },
];

/**
 * ONE STEP, AND THE FACT THAT IT IS ONE IS THE HONEST PART OF THIS TABLE.
 *
 * The machine declares `DELETION_REQUESTED -> FROZEN -> RETENTION_HOLD -> PURGE_APPROVED -> PURGING
 * -> DELETED`, six states, and this table drives the FIRST EDGE ONLY. A six-step table would read as
 * a deletion pipeline, and five of its six steps would have nothing to do:
 *
 * - the purge itself is `TENANT_PURGE_COMMANDS` in `@veyviz/contracts` — fourteen per-owner commands
 *   which, measured across `services/`, have NO handler anywhere. Not a stub, not a partial: zero.
 *   A step that fanned out to them would call nothing and then report success, which is this
 *   repository's most expensive recurring defect wearing a compliance costume.
 * - `RETENTION_HOLD -> PURGE_APPROVED` is pack 06's SECOND-PERSON approval, a different human from
 *   the one who requested the deletion. There is no command, no route and no field for it, and
 *   inventing one here would be one operator approving their own purge.
 *
 * WHAT THE ONE EDGE ACTUALLY ACHIEVES, so that "only one step" is not read as "nothing happened":
 * `DELETION_REQUESTED` is outside the published catalog's `ACTIVE`-only `keycloakAllowedTenants`, and
 * `api-gateway/src/auth/tenant-state.ts` reads that document on every authenticated request. So the
 * customer's people stop being served, on the same mechanism and with the same ~30 s cache window as
 * a suspension. The customer's DATA is untouched, and that is stated rather than glossed: this
 * command stops a customer and marks them for deletion; it does not delete them.
 *
 * TENANCY IS A `TENANT_PURGE_SURVIVORS` MEMBER, so the tombstone is deliberate. The aggregate stays
 * in `tenants` at `DELETION_REQUESTED` — id, slug and lifecycle history — because that record is
 * what proves the customer existed and was removed. Its slug therefore stays held against reuse,
 * which is the correct direction: a new customer minted on a deleted one's realm name would inherit
 * whatever is left in Keycloak under it.
 *
 * NO `failState`. The machine's only edge out of `DELETION_REQUESTED` is `-> FROZEN`, which nothing
 * drives, so every candidate fail state is illegal from here and declaring one would throw
 * `tenancy_illegal_lifecycle_transition` on the failure path instead of recording the failure. A
 * deletion request that could not finish leaves the tenant where it is, which is honest: `ACTIVE`
 * (or `PROVISIONING_FAILED`) if the move never landed, `DELETION_REQUESTED` if only the read-back
 * failed — and the retry command re-drives it either way.
 *
 * IT READS NO PROVISIONER, exactly as `TENANT_SUSPEND_STEPS` reads none, and for the same reason that
 * is worth stating: it makes "this deletes nothing" PROVABLE rather than asserted. A delete
 * operation drives to completion on an engine constructed with no provisioner and no IAM seam at
 * all, which is what the spec asserts — a test that a purge did not happen is otherwise unwritable.
 */
export const TENANT_DELETE_STEPS: readonly TenancyOperationStep[] = [
  {
    name: 'request-deletion',
    enterState: 'DELETION_REQUESTED',
    async run(context) {
      // `false`: the tenant must NOT be in the allowlist any more. Same read-back, same retryable
      // disposition, as the first step of a suspension — and the same thing it proves, which is that
      // the document the gateway reads has actually stopped naming this customer.
      await assertCatalogAgrees(context, 'DELETION_REQUESTED', false);
      return { detailSafe: TENANCY_DETAIL_CODES.deletionRequested };
    },
  },
];

/**
 * The survivor set, as a lookup, read from `@veyviz/contracts` rather than restated.
 *
 * `policy-audit` holds a per-tenant hash chain that has to stay verifiable AFTER the tenant is gone —
 * purging it would destroy the proof that the deletion itself was authorised — and `tenancy` keeps
 * the tombstone that records the customer existed and was removed. Neither may ever be sent a purge
 * command, and `assertNoSurvivorPurged` below is what makes that structural instead of remembered.
 */
const PURGE_SURVIVOR_SET: ReadonlySet<string> = new Set<string>(TENANT_PURGE_SURVIVORS);

/**
 * Refuse a purge command list that would delete a survivor's evidence.
 *
 * BELT AND BRACES, DELIBERATELY, AND NOT DEAD CODE. `tools/contracts/tenancy-contract-set.test.mjs`
 * already proves `TENANT_PURGE_COMMANDS` excludes both survivors — at CONTRACT time, by diffing the
 * declared list against the data-authority catalog. This is the same rule at BUILD time, against the
 * list this file is about to turn into steps, and the two catch different mistakes: the gate catches
 * an edit to the contract, and this catches any future path that builds a step table from a list the
 * gate never read (a filtered subset, a per-cell override, a test fixture that grew into production).
 *
 * IT THROWS RATHER THAN FILTERING. A filter would silently produce a purge that skipped a service,
 * report success, and move the tenant to `DELETED` — the failure mode is worse than the one it would
 * be preventing. A throw at module load stops the pod, which is the correct direction for "this build
 * would delete compliance evidence".
 *
 * A FUNCTION TAKING THE LIST, not a check of the constant, so a spec can drive it with a doctored
 * list. A version that read `TENANT_PURGE_COMMANDS` directly would be untestable except by editing
 * the contract, which is precisely the mutation that must go red.
 *
 * `toLowerCase()` ON THE DERIVED OWNER, AND IT CLOSES A CASE-FOLD TRAPDOOR IN THIS FUNCTION'S OWN
 * STATED PURPOSE. `PURGE_SURVIVOR_SET` is lowercase and `Set.has` is case-sensitive, while
 * `purgeTargetEnvKeys` upper-cases whatever it is given — so `'Tenancy.tenant.purge'` did NOT throw
 * here and the step it produced would have dialled `TENANCY_SERVICE_HOST` and purged the tombstone.
 * Unreachable through `TENANT_PURGE_COMMANDS`, whose entries are pinned lowercase by the contract
 * gate — but the paragraph above says this exists precisely for "a future path that builds a step
 * table from a list the gate never read", and that path is the one where the spelling is nobody's
 * contract. Folding at the comparison is the whole fix; the message still prints what was passed.
 */
export function assertNoSurvivorPurged(commands: readonly string[]): void {
  for (const command of commands) {
    const owner = tenantPurgeCommandOwner(command).toLowerCase();
    if (PURGE_SURVIVOR_SET.has(owner)) {
      throw new Error(
        `${command} names ${owner}, which is a TENANT_PURGE_SURVIVORS member and must never be purged`,
      );
    }
  }
}

/**
 * One step per owner service, derived from the command list rather than enumerated.
 *
 * DERIVED IS THE WHOLE POINT. A hand-written table of fourteen steps is a second declaration of
 * `TENANT_PURGE_COMMANDS`, and the way it fails is that a service added to the contract is never
 * added here — so a customer's data stays in a database while the operation reports `DELETED`.
 * The contract gate already diffs that list against `SERVICE_DATABASE_AUTHORITIES`, so deriving from
 * it means "every data authority is purged" is enforced end to end by two checks that read one list.
 *
 * EVERY STEP DECLARES `enterState: 'PURGING'` AND ONLY THE FIRST ONE MOVES ANYTHING. `drive` applies
 * a transition only when `tenant.lifecycleState !== step.enterState`, so the second and subsequent
 * steps perform no compare-and-set and mint no catalog revision. Declaring it on all of them rather
 * than on the first is what makes the table order-independent: reordering the command list, or
 * skipping the first owner on a resume, cannot leave the tenant outside `PURGING` while purge
 * commands are being sent.
 *
 * NO `failState` ANYWHERE. The machine's only edge out of `PURGING` is `-> DELETED`, so every
 * candidate fail state is illegal from here and declaring one would throw
 * `tenancy_illegal_lifecycle_transition` on the failure path instead of recording the failure. A
 * purge that stops at the eighth owner leaves the tenant in `PURGING`, which is honest — it IS
 * mid-purge — and `tenancy.tenant.retry` re-drives it from the step that failed.
 *
 * WHICH IS ALSO THE ANSWER TO "A FAILED SERVICE PARKS RATHER THAN SKIPS": there is no skip to write.
 * `drive` returns on the first failing step, so the steps after it never run and `confirm-purge`
 * — the one that reaches `DELETED` — is unreachable while any owner has not answered. The property
 * is structural, not a rule some future edit has to remember.
 */
const purgeStepLogger = new Logger('TenantPurgeStep');

function purgeStepsFor(commands: readonly string[]): TenancyOperationStep[] {
  assertNoSurvivorPurged(commands);
  return commands.map((command) => ({
    name: `purge-${tenantPurgeCommandOwner(command)}`,
    enterState: 'PURGING' as TenantLifecycleState,
    async run(context: TenancyStepContext): Promise<TenancyStepOutcome> {
      const port = context.purge;
      if (!port) {
        // Terminal, and the `provisioner` disposition rather than the `verifier` one: an unwired
        // transport means the owner services were never ASKED, which is not "unchecked", it is
        // "not done". It arrives with a deploy, not with a retry.
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.purgePortUnavailable,
          TENANCY_DETAIL_CODES.purgePortNotWired,
          false,
        );
      }
      let result;
      try {
        result = await port.purge(command, {
          // THE SLUG, NOT THE AGGREGATE ID. Every owner service in this platform stores the customer
          // under the realm name — that is what the gateway derives from a session and passes down on
          // every request — and the tenancy aggregate id means nothing outside this service. Sending
          // the wrong one deletes nothing and reports success, which is the failure this whole table
          // is written against.
          tenantId: context.tenant.slug,
          purgeId: context.operation.operationId,
        });
      } catch (error) {
        if (error instanceof TenantPurgeTargetUnconfiguredError) {
          throw new TenancyStepError(
            TENANCY_OPERATION_ERROR_CODES.purgeTargetUnconfigured,
            TENANCY_DETAIL_CODES.purgeTargetNotConfigured,
            false,
          );
        }
        if (error instanceof TenantPurgeSendError && error.kind === 'unserved') {
          throw new TenancyStepError(
            TENANCY_OPERATION_ERROR_CODES.purgeOwnerUnserved,
            TENANCY_DETAIL_CODES.ownerPurgeUnserved,
            false,
          );
        }
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.purgeOwnerUnreachable,
          TENANCY_DETAIL_CODES.ownerPurgeUnreachable,
          true,
        );
      }
      if (!result.ok) {
        // THE FULL REASON GOES TO THE LOG AND NOWHERE ELSE. `detailSafe` is a closed vocabulary on a
        // cross-tenant collection (see `SAFE_DETAILS` and the credential it once persisted), so an
        // owner's free-text reason cannot be persisted whatever it says. Discarding it entirely was
        // the previous behaviour, and it left an operator with a code and no way to find out which
        // half of a delegating owner failed. Diagnosis belongs here, in a per-service log.
        //
        // A MODULE-LEVEL LOGGER, NOT `this.logger`. These steps are built by a module-level function
        // and `run` is invoked as a method on the plain step object, so `this` is that object and
        // `this.logger` is `undefined` — an optional call there compiles, runs, and logs nothing.
        purgeStepLogger.error(
          `${command} refused for tenant ${context.tenant.id}: ${result.reason}`,
        );
        // A DEPLOY-SHAPED REFUSAL FROM A DELEGATE PARKS, and it is checked before the ordinary
        // refusal because it is a strictly narrower case of one. `includes` rather than `startsWith`:
        // a delegate's refusal is relayed by its delegate, which prefixes its own marker, so this
        // token legitimately arrives mid-string.
        if (result.reason.includes(TENANT_PURGE_UNCONFIGURED_MARKER)) {
          throw new TenancyStepError(
            TENANCY_OPERATION_ERROR_CODES.purgeDelegateUnconfigured,
            TENANCY_DETAIL_CODES.purgeDelegateNotConfigured,
            false,
          );
        }
        throw new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.purgeOwnerRefused,
          // Which HALF of the owner failed, so the console does not tell an operator their cameras
          // and sites could not be erased when the fault is in the store topology empties for
          // runtime-config.
          result.reason.includes(TENANT_PURGE_DELEGATED_MARKER)
            ? TENANCY_DETAIL_CODES.ownerPurgeDelegateRefused
            : TENANCY_DETAIL_CODES.ownerPurgeRefused,
          // The OWNER's verdict about its own failure, and terminal unless it said otherwise. A
          // terminal failure parks the purge in front of an operator; a wrongly retryable one spends
          // the budget and parks anyway.
          result.retryable === true,
        );
      }
      // Zero is a SUCCESS and says so. A re-driven purge finds the collections already empty, which
      // is what idempotency means — see `ownerPurgedNothingLeft`. The two codes exist so an operator
      // reading the timeline can tell a first run from a resume without opening anything.
      const removed = Object.values(result.deleted).reduce((total, count) => total + count, 0);
      return {
        detailSafe:
          removed > 0
            ? TENANCY_DETAIL_CODES.ownerPurgedRowsRemoved
            : TENANCY_DETAIL_CODES.ownerPurgedNothingLeft,
      };
    },
  }));
}

/**
 * THE DEEP PURGE — `DELETION_REQUESTED -> FROZEN -> RETENTION_HOLD -> PURGE_APPROVED -> PURGING ->
 * DELETED`, the five edges `TENANT_DELETE_STEPS`'s header says nothing in this repository drove.
 *
 * WHAT THE THREE PRELUDE STEPS DO AND DO NOT DO, stated plainly because two of them look like
 * placeholders and one of them nearly was.
 *
 * `freeze-tenant` is a real cut-off and is the only prelude step that changes anything a customer can
 * observe: `FROZEN` is outside the published `ACTIVE`-only `keycloakAllowedTenants`, so the read-back
 * proves the document the gateway consults has stopped naming this customer. `DELETION_REQUESTED`
 * already achieved that, which is why this step's read-back is the same assertion rather than a new
 * one — it proves the property still holds at the moment the destruction starts, which is the moment
 * it matters.
 *
 * The delete operation records the request time and 30-day deadline. The request handler and
 * each purge step require the durable clock and a different operator's approval after the deadline.
 *
 * THE FAN-OUT IS `purgeStepsFor(TENANT_PURGE_COMMANDS)`, one step per owner service, in that list's
 * order. See that function for why it is derived, why every step declares `PURGING`, and why a failed
 * owner cannot be skipped.
 *
 * `confirm-purge` IS THE ONLY STEP THAT REACHES `DELETED`, and it is unreachable until every owner
 * step above it is recorded SUCCEEDED. That is the whole safety property of this table: the tombstone
 * cannot be written over services that never answered.
 */
export const TENANT_PURGE_STEPS: readonly TenancyOperationStep[] = [
  {
    name: 'freeze-tenant',
    enterState: 'FROZEN',
    async run(context) {
      await assertCatalogAgrees(context, 'FROZEN', false);
      return { detailSafe: TENANCY_DETAIL_CODES.tenantFrozen };
    },
  },
  {
    name: 'retention-hold',
    enterState: 'RETENTION_HOLD',
    async run(context) {
      await assertCatalogAgrees(context, 'RETENTION_HOLD', false);
      return { detailSafe: TENANCY_DETAIL_CODES.retentionHoldEntered };
    },
  },
  {
    name: 'record-purge-approval',
    enterState: 'PURGE_APPROVED',
    async run(context) {
      await assertCatalogAgrees(context, 'PURGE_APPROVED', false);
      return { detailSafe: TENANCY_DETAIL_CODES.purgeApproved };
    },
  },
  ...purgeStepsFor(TENANT_PURGE_COMMANDS),
  {
    name: 'confirm-purge',
    enterState: 'DELETED',
    async run(context) {
      // `false`: a deleted customer must not be in the allowlist. The projection keeps a `DELETED`
      // tenant in `lifecycle` as the tombstone and drops it from every SERVING surface, so this
      // assertion reads a document that still names the customer and no longer serves them.
      await assertCatalogAgrees(context, 'DELETED', false);
      return { detailSafe: TENANCY_DETAIL_CODES.purgeCompleted };
    },
  },
];

/**
 * RE-DERIVE AN EXISTING TENANT'S ROLES. One step, no lifecycle, no operator.
 *
 * WHY IT EXISTS. `bootstrap-iam-roles` runs exactly once in a tenant's life, at create. The
 * permission sets it folds come from `CAPABILITY_PACK_CATALOG`, so the day those arrays are
 * corrected every customer already provisioned keeps the OLD grant forever — measured on
 * `mangoplantation`, whose administrator held 35 keys and could not open the dashboard, the alerts
 * counters, or save anything in Access Control. Nothing in this repository could re-run the
 * derivation: tenancy's commands are create/approve/suspend/reactivate/retry/delete/purge/
 * accept-verification, and not one of them re-derives.
 *
 * NO `enterState` AND NO `failState`, AND BOTH OMISSIONS ARE THE DESIGN. Both fields are optional
 * (`TenancyOperationStep`), `drive` applies a transition only `if (step.enterState)` and
 * `abandonAttempt` returns immediately `if (!step?.failState)`. So an ACTIVE customer is ACTIVE
 * throughout, ACTIVE if this succeeds, and ACTIVE if it exhausts its attempts — a repair that could
 * move a live customer's lifecycle state would be a far worse defect than the one it repairs.
 *
 * IT REUSES THE STEP NAME `bootstrap-iam-roles` RATHER THAN INVENTING ONE, and that is load-bearing
 * in two places that would otherwise both have to be widened:
 *   - `drive` mints the entitlement-read capability only for a step with THIS name, so a differently
 *     named step would reach IAM with no capability and fail terminally;
 *   - `EntitlementResolutionService.causedBy` authorizes IAM's read back by matching
 *     `{ hash, state: running, currentStep: BOOTSTRAP_IAM_ROLES_STEP }` — with NO operation-type
 *     filter, so a repair is authorized by the identical fence a create is, written once.
 * The cross-tenant property comes free with it: the capability SELECTS the operation row, and the
 * caller cannot steer that lookup by naming a realm.
 *
 * WHAT IT WILL NOT DO. It writes only `prod.admin` and `prod.viewer`, it writes no bindings, and
 * IAM refuses to touch either role if that role carries no `entitlementRevision` stamp — see
 * `plannedOutcome` in `services/iam/src/domain/tenant-role-bootstrap.service.ts`. A tenant whose
 * roles somebody else authored is reported `foreign` and left exactly as it is.
 */
export const TENANT_REPAIR_ROLES_STEPS: readonly TenancyOperationStep[] = [
  {
    name: BOOTSTRAP_IAM_ROLES_STEP,
    run: runBootstrapIamRoles,
  },
];

/**
 * THE ONLY TENANTS THE SWEEP TOUCHES, and the list is short because every other state is a wrong
 * answer rather than a missing one.
 *
 * A realm exists from `provision-identity` onward, so the states BEFORE it have nothing to repair.
 * The states between it and `ACTIVE` have a create still running, and that create derives from the
 * same corrected arrays — a repair racing it would converge the same roles twice for no gain. The
 * DELETION CHAIN is the one that would actually do harm: writing a grant into a realm somebody has
 * asked us to erase is work in the wrong direction, and `DELETED` is a tombstone whose realm is
 * gone. `SUSPENDED` IS included deliberately — a stopped customer who pays is reactivated by a
 * lifecycle command that re-derives nothing, so leaving them out would mean the repair reached
 * every customer except the ones who had been away.
 */
export const ROLE_REPAIR_LIFECYCLE_STATES: readonly TenantLifecycleState[] = [
  'ACTIVE',
  'SUSPENDED',
];

/** No human ordered this. Recorded as itself, exactly as the saga's own actor is. */
export const ROLE_REPAIR_ACTOR_ID = 'tenant-role-repair-sweep';

/**
 * The idempotency key every repair of one grant shares.
 *
 * IT IS THE WHOLE CONTROL. `{tenantId, operationType, idempotencyKey}` is unique, so a second sweep
 * with an unchanged grant inserts nothing, on every replica and across every restart — the sweep
 * needs no "have I run?" marker, no schedule and no lock. The day the permission arrays change the
 * digest changes, the key changes with it, and exactly one new repair per tenant is opened.
 */
export function roleRepairIdempotencyKey(): string {
  return `role-grant-${capabilityGrantFingerprint()}`;
}

/**
 * The idempotency key for the convergence ONE COMPOSITION owes (owner decision D15).
 *
 * WHY A COMPOSE NEEDS A REPAIR AT ALL, and this is the defect it closes rather than a nicety.
 * `composeModules` writes `moduleSet` and the four fields beside it and NOTHING ELSE — it does not
 * bump `entitlementRevision`, does not republish the catalog and does not call IAM. The only path
 * from a module set to a permission a customer can use is `iam.tenant.bootstrap-roles`, whose only
 * trigger was the create saga and this sweep. So an operator ticked Forensics, was told "saved", and
 * the customer could not open the screen until the next deploy happened to change the grant
 * fingerprint. One mechanism converges roles onto entitlements, and this is how a compose enters it.
 *
 * KEYED ON THE MODULE REVISION AND DELIBERATELY NOT ON THE GRANT FINGERPRINT, which is the one
 * design choice here worth stating. The revision is monotonic per tenant and lives on the aggregate,
 * so:
 *  - a re-sent compose cannot open a second row (the unique index refuses it), and a replayed one
 *    never gets that far because the compare-and-set refuses a stale expectation first;
 *  - every later reader can RE-DERIVE this key from the tenant row alone. Folding the fingerprint in
 *    would make the key un-derivable after any deploy that changed the permission arrays, and
 *    `readPlanFeatures` would then report a converged customer as failed.
 *
 * It is a DIFFERENT key from the sweep's, so the two never collide: the sweep's row for this tenant
 * is normally `SUCCEEDED` already, and a duplicate against a succeeded row re-arms nothing — the
 * compose would have converged nothing while reporting that it had.
 */
export function composedModulesRepairKey(moduleRevision: number): string {
  return `modules-${moduleRevision}`;
}

/**
 * OPEN ONE `tenant.repair-roles` ROW FOR ONE TENANT, or say why there was nothing to open.
 *
 * A FREE FUNCTION AND NOT A METHOD, so the sweep and `TenancyService.composeModules` share ONE
 * mechanism rather than two that can disagree about what a repair row looks like. That is the whole
 * reason it moved out of the sweep: two places inserting this row is two places to forget the
 * re-arm, the actor, or `nextAttemptAt`.
 *
 * `'opened'` and `'rearmed'` are distinguished for the caller's log; both mean a repair is now
 * claimable. `'already-open'` means one was already in flight and nothing was done.
 */
export async function openRoleRepair(
  operationModel: Model<TenantOperationEntity>,
  tenantId: string,
  idempotencyKey: string,
  now: Date,
): Promise<'opened' | 'rearmed' | 'already-open'> {
  try {
    await operationModel.create({
      operationId: randomUUID(),
      tenantId,
      idempotencyKey,
      operationType: TENANCY_OPERATION_TYPES.tenantRepairRoles,
      state: TENANCY_OPERATION_STATES.pending,
      // Due immediately, exactly as every other opened operation is: the claim query matches
      // `nextAttemptAt: { $lte: now }`, and a row that left it unset would never be claimed.
      nextAttemptAt: new Date(now.getTime()),
      actorId: ROLE_REPAIR_ACTOR_ID,
    });
    return 'opened';
  } catch (error) {
    // THE IDEMPOTENCE, and it is the index's rather than this code's. A repair for this key already
    // exists for this tenant — whether from a previous boot, another replica sweeping at the same
    // instant, or this pod restarting — so there is nothing to open and nothing wrong.
    if (!isDuplicateKeyError(error)) throw error;
    // UNLESS THE ROW IT CLASHED WITH IS DEAD, which was the one case with no way out. A repair that
    // spent its eight attempts is `FAILED`; `claim`'s `$or` never selects a failed row, the unique
    // key is unchanged so no sweep can insert past it, and no operator can retry it —
    // `newestOperationIdByTenant` excludes this operation type precisely so the retry button stays
    // on the customer's own lifecycle. So a transient IAM outage during one sweep left a customer's
    // grant stale FOREVER, while the log said `already open`.
    //
    // Re-armed rather than replaced: the row IS the idempotency record, and inserting a second one
    // is what the unique index exists to refuse. `stepResults` is left as it stands, so `drive`'s own
    // rule applies — a step recorded `SUCCEEDED` is skipped and this one was not.
    return (await rearmFailedRepair(operationModel, tenantId, idempotencyKey, now))
      ? 'rearmed'
      : 'already-open';
  }
}

/**
 * Make a terminally failed repair claimable again, or report that there was none.
 *
 * A COMPARE-AND-SET ON `state: FAILED`, which is the whole of its safety: a repair that is `PENDING`
 * or `RUNNING` — the ordinary already-open case, and the one another replica sweeping at the same
 * instant produces — does not match, so nothing resets an attempt budget under a worker that is
 * using it. `attemptCount: 0` for the reason `retryOperation` gives: the budget counts attempts at
 * work, and a decrement would buy one attempt per restart.
 *
 * Deliberately NOT a general re-arm and deliberately not shared with `retryOperation`: this one
 * writes no operator, no reason and no retry counter, because no human asked for it.
 */
async function rearmFailedRepair(
  operationModel: Model<TenantOperationEntity>,
  tenantId: string,
  idempotencyKey: string,
  now: Date,
): Promise<boolean> {
  const result = await operationModel
    .updateOne(
      {
        tenantId,
        operationType: TENANCY_OPERATION_TYPES.tenantRepairRoles,
        idempotencyKey,
        state: TENANCY_OPERATION_STATES.failed,
      },
      {
        $set: {
          state: TENANCY_OPERATION_STATES.pending,
          nextAttemptAt: new Date(now.getTime()),
          attemptCount: 0,
        },
        $unset: {
          failureCode: 1,
          failureDetailSafe: 1,
          // A terminal failure released its claim already. Unset anyway, for the reason
          // `retryOperation` states: a stale owner and lease on a row the engine is about to claim
          // is the one pair that could make `claim`'s two branches disagree about who owns it.
          claimOwner: 1,
          claimExpiresAt: 1,
        },
      },
    )
    .exec();
  return (result?.matchedCount ?? 0) === 1;
}

/** Mongo's duplicate-key error, by code, not by message text. */
function isDuplicateKeyError(error: unknown): boolean {
  return (error as { code?: unknown })?.code === 11000;
}

const STEP_TABLES: Readonly<Record<string, readonly TenancyOperationStep[]>> = {
  [TENANCY_OPERATION_TYPES.tenantCreate]: TENANT_CREATE_STEPS,
  [TENANCY_OPERATION_TYPES.tenantRepairRoles]: TENANT_REPAIR_ROLES_STEPS,
  [TENANCY_OPERATION_TYPES.tenantSuspend]: TENANT_SUSPEND_STEPS,
  [TENANCY_OPERATION_TYPES.tenantReactivate]: TENANT_REACTIVATE_STEPS,
  [TENANCY_OPERATION_TYPES.tenantDelete]: TENANT_DELETE_STEPS,
  [TENANCY_OPERATION_TYPES.tenantPurge]: TENANT_PURGE_STEPS,
  [TENANCY_OPERATION_TYPES.tenantMeasurementPlanWithdraw]: [{name:'withdraw-measurement-plan',run:async()=>({})}],
  [TENANCY_OPERATION_TYPES.tenantMeasurementPlanReleaseHold]: [{name:'release-measurement-plan-hold',run:async()=>({})}],
};

/**
 * The state a re-driven operation's FIRST UNFINISHED STEP would try to enter, or `undefined` when
 * there is nothing left to run.
 *
 * WHY THE RETRY DOOR NEEDS THIS AT ALL. `drive` applies `step.enterState` through
 * `assertLegalLifecycleTransition`, and that throw is not an authored `TenancyStepError` — so it
 * takes neither park branch and lands in `failOperation` as a TERMINAL
 * `tenancy_illegal_lifecycle_transition`. A retry that re-armed an operation whose resume the machine
 * refuses would therefore burn the operator's one recovery action, record a failure code that names
 * the machine rather than the problem, and leave the customer exactly as dead as before. The whole
 * `verify` step's header is a worked example of that chain.
 *
 * So the door asks the question the engine is about to ask, BEFORE it writes anything, and refuses
 * with the two states in the body. It is the same shape `openLifecycleOperation` already uses for
 * suspend and reactivate — `resuming` there is `tenant.lifecycleState === enterState` — generalised
 * to "whichever step this operation would resume at".
 *
 * DERIVED FROM `STEP_TABLES`, WHICH IS WHY IT LIVES IN THIS FILE. The tables are the engine's and a
 * copy of the step order in the service would be a second declaration of the saga that could
 * disagree with the one that runs. Exported as a FUNCTION rather than as the tables themselves, so
 * the service cannot come to depend on their shape — and called at call time, never read at module
 * scope, for the require cycle `lifecycleCommandSpec` documents.
 *
 * THE RESUME RULE IS `drive`'S RULE, not a paraphrase: a step recorded `SUCCEEDED` is skipped, and
 * anything else — `RUNNING` (a worker died inside it), `FAILED`, or no record at all — is re-run.
 *
 * `undefined` IS AMBIGUOUS, AND THIS HEADER USED TO DENY IT. It said "`undefined` means every step
 * already succeeded", which was true only while every step in every table declared an `enterState`.
 * `TENANT_REPAIR_ROLES_STEPS` declares none — deliberately, so a repair moves no live customer's
 * lifecycle — so a repair with its one step still unfinished answers `undefined` here exactly as a
 * finished operation does. The caller cannot tell them apart from this answer alone, and
 * `TenancyService.retryOperation` therefore reports `operationHasNothingToResume` for a repair that
 * has everything left to do.
 *
 * That is not a live defect, because `newestOperationIdByTenant` excludes `tenant.repair-roles` and
 * the retry door reads nothing else — an operator's retry cannot reach a repair row at all, by
 * construction rather than by this check. A repair that spends its attempts is recovered by
 * `sweepRoleRepairs`, which re-arms its own failed row on the next process that sweeps. The
 * ambiguity is recorded here rather than papered over so the next table that declares a step with no
 * `enterState` does not inherit a silent wrong answer: such a step needs the resume STEP, not its
 * state, and this function would have to hand one back.
 */
export function resumeEnterStateFor(
  operationType: string,
  stepResults: readonly TenantOperationStepResultEntity[] | undefined,
): TenantLifecycleState | undefined {
  const steps = STEP_TABLES[operationType];
  if (!steps) return undefined;
  const results = stepResults ?? [];
  const next = steps.find(
    (step) =>
      results.find((entry) => entry.step === step.name)?.state !== TENANCY_STEP_STATES.succeeded,
  );
  return next?.enterState;
}

export type TenancyEngineResult =
  | { status: 'idle' }
  | { status: 'completed'; operationId: string }
  | {
      status: 'waiting';
      operationId: string;
      step: string;
      /** WHICH park. A caller that cannot tell "on a human" from "on a deploy" cannot report it. */
      state: (typeof TENANCY_OPERATION_STATES)['waitingApproval' | 'waitingConfiguration'];
    }
  | {
      status: 'failed';
      operationId: string;
      step?: string;
      failureCode: string;
      retryable: boolean;
    };

/**
 * 60 s, renewed at half-life, because pack 03 line 62 sizes the identity step at "30-60 s".
 *
 * The lease was 15 s and was never renewed, which put the slowest DECLARED step at four times its
 * own lease: a second replica reclaimed the row while the first was still inside a Keycloak call,
 * and both then drove the same step. 60 s is the top of the pack's own range, so a step that runs
 * to its documented worst case never loses its claim even if the heartbeat misses a beat; the
 * heartbeat is what covers everything past that, and is why the lease does not need to be guessed
 * generously. A longer lease is not free either — it is exactly how long a genuinely dead worker's
 * row sits untouchable, and it is the release path when a progress write throws (see `drive`).
 */
const LEASE_MS = 60_000;

/**
 * Renew at a THIRD of the lease, not half. Renewing at the deadline would race the deadline; even
 * at half, the slack a live renewal leaves on the lease (`LEASE_MS - LEASE_RENEW_MS`) was only 30 s
 * — and a successor whose clock ran 29 s ahead could still reclaim under it the moment the ~2 s
 * renewal round-trip plus the delay before the next timer fires ate the last second. At a third the
 * slack is 40 s, checked against the takeover budget below so that window cannot reopen.
 */
const LEASE_RENEW_MS = LEASE_MS / 3;

/**
 * The lease-takeover budget, as named numbers so the margin is CHECKED rather than trusted.
 *
 * A successor may wrongly reclaim a live worker's row only if, between one renewal landing and the
 * next, the far clock runs ahead by more than the lease slack. Three things spend that slack: the
 * two pods' CLOCK SKEW, the RENEWAL ROUND-TRIP (the deadline is anchored before the Mongo write, so
 * the write commits with that much less lease left — the RTT is already deducted, which is why it
 * belongs in the budget and is not merely noted), and the SCHEDULING DELAY before the next
 * heartbeat timer fires on a loaded event loop. Their sum must stay strictly under the slack.
 * GKE nodes run NTP, so 30 s of skew is a broken node, not a busy one; the other two are generous.
 */
const MAX_CLOCK_SKEW_MS = 30_000;
const MAX_RENEW_RTT_MS = 3_000;
const MAX_SCHEDULING_DELAY_MS = 2_000;

/**
 * The slack a live renewal leaves on the lease, and the budget that must fit inside it. Exported so
 * the takeover invariant `LEASE_TAKEOVER_BUDGET_MS < LEASE_SAFETY_MARGIN_MS` is a checked inequality
 * in the engine spec, not a comment that can drift from the constants above it: widen
 * `LEASE_RENEW_MS` (or shrink `LEASE_MS`) past that inequality and the check goes red.
 */
export const LEASE_SAFETY_MARGIN_MS = LEASE_MS - LEASE_RENEW_MS;
export const LEASE_TAKEOVER_BUDGET_MS =
  MAX_CLOCK_SKEW_MS + MAX_RENEW_RTT_MS + MAX_SCHEDULING_DELAY_MS;

/**
 * How often a parked operation re-asks — whether a human has approved it, or whether the deploy
 * that supplies its cell id has landed.
 *
 * A cross-collection claim (join `tenant_operations` to an approved `tenants` row) would answer on
 * the very next tick, but it is a second claim mechanism, and a second mechanism is a second thing
 * that can be wrong. A due-time recheck reuses the `nextAttemptAt` the claim query already reads.
 * The cost is one cheap claim per waiting tenant per 30 s, on a control plane whose whole
 * population of in-flight creates is measured in tens.
 *
 * One number for both parks on purpose. They are the same mechanism waiting on the same kind of
 * thing — something outside this process — and two constants with the same value is two places for
 * a future change to only half land.
 */
const PARKED_RECHECK_MS = 30_000;

const MAX_ATTEMPTS = 8;

/** The one error that means "stop touching this row": another replica owns it now. */
function isClaimLost(error: unknown): boolean {
  return error instanceof Error && error.message === TENANCY_OPERATION_ERROR_CODES.claimLost;
}

/**
 * Pack 01 WI-3's durable operation engine.
 *
 * The claim is one atomic `findOneAndUpdate` — the exact idiom in IAM's security outbox
 * dispatcher (`live-reader-security-outbox.dispatcher.ts:85-107`): a single `$or` that matches
 * either a due PENDING row or a RUNNING row whose lease has expired, a `$set` of owner and new
 * lease, an `$inc` of the attempt counter, and `new: true` so the winner reads back the row it
 * just took. A `find()` followed by an `updateOne()` would let two replicas drive the same step.
 *
 * There is deliberately no separate `recoverExpiredClaims()` sweep (IAM has one, run at boot).
 * The `$or` above already reclaims an expired lease on the very next tick, so a sweep would be a
 * second mechanism for the same job — and a second mechanism is a second thing that can be wrong.
 */
class MeasurementPlanPending extends Error {}
type MeasurementLifecycleGuard={legacy:true}|{legacy:false;install:unknown;ack:unknown};

@Injectable()
export class TenantOperationEngine implements OnModuleInit, OnModuleDestroy {
  readonly workerId = `tenancy-${randomUUID()}`;
  private readonly logger = new Logger(TenantOperationEngine.name);
  private poller?: AdaptivePoller;
  private pumping = false;
  /**
   * A terminal failure whose catalogue republish threw, waiting for the next tick to try again.
   *
   * `abandonAttempt` writes the failure lifecycle state and then republishes so a consumer can see
   * it. A terminally failed operation is never claimed again, so if that publish throws there is
   * nothing left to carry it — see `retryPendingCatalogPublish` for what that leaves and for the
   * residual this flag does NOT close.
   */
  private catalogRepublishPending = false;
  /** Set only by a sweep that completed. See `sweepRoleRepairsOnce`. */
  private roleRepairSwept = false;

  constructor(
    @InjectModel(TenantOperationEntity.name)
    private readonly operationModel: Model<TenantOperationEntity>,
    @InjectModel(TenantEntity.name)
    private readonly tenantModel: Model<TenantEntity>,
    @Optional()
    @Inject(TENANCY_IDENTITY_PROVISIONER)
    private readonly provisioner?: TenancyIdentityProvisioner,
    /**
     * `@Optional()` for the same reason the provisioner is, and with the same consequence: an
     * unwired catalog does not skip the step, it fails it terminally (`requireCatalog`). The
     * module registers it unconditionally; the optionality exists so a spec can construct the
     * engine without one and prove that refusal.
     */
    @Optional()
    @Inject(TenantCatalogService)
    private readonly catalog?: TenantCatalogService,
    /**
     * The verification canary's transport. `@Optional()` like the two above.
     *
     * ABSENT IS NO LONGER THE NORMAL CASE, and this comment used to say it was: "no chart supplies
     * `TENANCY_VERIFICATION_BASE_URL`, so the module's factory resolves to `undefined` and every
     * `verify` parks." Both rendered bundles supply it as of the retry-and-purge lane. Absent is now
     * the degraded case — an older chart, an overriding profile — and it still parks rather than
     * passing, which is why the optionality stays.
     */
    @Optional()
    @Inject(TENANT_VERIFICATION_PORT)
    private readonly verifier?: TenantVerificationPort,
    /**
     * The purge fan-out's transport. `@Optional()` like the three above, and it takes the
     * PROVISIONER's disposition rather than the verifier's: absent fails its step terminally.
     *
     * The module registers it unconditionally, so absent means a spec that constructed the engine
     * without one — which is exactly how `TENANT_SUSPEND_STEPS` and `TENANT_DELETE_STEPS` prove they
     * purge nothing. A suspend and a delete drive to completion on an engine with no purge port at
     * all, and a test that a purge command was NOT sent is otherwise unwritable.
     */
    @Optional()
    @Inject(TENANT_PURGE_PORT)
    private readonly purgePort?: TenantPurgePort,
    @Optional() @Inject(MeasurementPlanIntentService)
    private readonly measurementPlans?: MeasurementPlanIntentService,
  ) {}

  onModuleInit() {
    this.poller = startAdaptivePoller({ activeIntervalMs: 250, maxIdleIntervalMs: 5_000 }, () =>
      this.pump(),
    );
  }

  onModuleDestroy() {
    this.poller?.stop();
    this.poller = undefined;
  }

  /**
   * `protected` ONLY so a spec can drive the poller's own entry point.
   *
   * The sweep below has to run from something the deployed pod actually calls, and `runOnce` is the
   * wrong hook: every spec in this service drives `runOnce` directly, so sweeping there would insert
   * a repair into two dozen unrelated tests. That left `pump`, which nothing but the poller calls —
   * and a wiring that no test can reach is a wiring that can be deleted with every suite green.
   */
  protected async pump(): Promise<boolean> {
    if (this.pumping) return false;
    this.pumping = true;
    try {
      await this.sweepRoleRepairsOnce(new Date());
      const result = await this.runOnce();
      // A parked operation is not work. Counting it as activity would hold the adaptive poller at
      // its 250 ms interval for as long as a human takes to approve, which is hours.
      return result.status !== 'idle' && result.status !== 'waiting';
    } catch (error) {
      // Nothing is marked done by a write that threw, and the claim expires on its own, so the
      // row is picked up again by the `$or`. Backing off is the correct response to a broken
      // dependency; crashing the poller is not.
      //
      // It is NOT swallowed, though. A lost claim means this worker may have run a step's external
      // side effect and then found the row owned by somebody else — the duplicate is invisible on
      // the operation record by construction, so the log is the only place it can be seen at all.
      if (isClaimLost(error)) {
        this.logger.error(
          `${TENANCY_OPERATION_ERROR_CODES.claimLost}: worker ${this.workerId} lost its claim mid-operation; a successor owns the row and may re-run the step`,
        );
      } else {
        // The name, never the message: a driver or vendor error quotes the request that caused it.
        this.logger.warn(
          `tenancy operation pump backed off after ${error instanceof Error ? error.name : 'a non-error throw'}`,
        );
      }
      return false;
    } finally {
      this.pumping = false;
    }
  }

  /**
   * Run the sweep at most once per process, and never give up on it.
   *
   * ITS OWN `catch`, rather than letting the throw reach `pump`'s. A sweep is a convenience; driving
   * operations is the service's job, and a tenancy database that cannot answer a `find` must not
   * stop every customer's provisioning because a repair could not be enqueued. The flag is set only
   * on success, so a failed sweep is retried on the next tick for as long as the pod lives.
   *
   * ONCE PER PROCESS IS THE RIGHT CADENCE because the digest is compiled in: it cannot change while
   * this pod runs, so a second sweep can only re-derive the same key and insert nothing. The deploy
   * that changes the arrays is itself the restart that re-sweeps.
   *
   * IT IS ALSO WHAT BOUNDS THE RE-ARM, and that is the cost of the cadence rather than a hole in it.
   * `sweepRoleRepairs` revives its own failed rows, so a repair that spent its attempts on a
   * transient IAM outage is recovered by the next process that sweeps — a deploy, a restart, a
   * reschedule — and not before. A repair that fails an hour into this pod's life waits for one.
   * Sweeping on a timer instead would spend eight attempts per interval against a fault no retry
   * fixes; the restart is both the natural cadence and the one an operator can cause.
   */
  private async sweepRoleRepairsOnce(now: Date): Promise<void> {
    if (this.roleRepairSwept) return;
    try {
      const { opened, alreadyOpen } = await this.sweepRoleRepairs(now);
      this.roleRepairSwept = true;
      if (opened.length) {
        this.logger.log(
          `role-grant repair ${roleRepairIdempotencyKey()}: opened ${opened.length}, ` +
            `already open ${alreadyOpen.length}`,
        );
      }
    } catch (error) {
      // The name, never the message: a driver error quotes the request that caused it.
      this.logger.warn(
        `role-grant repair sweep did not run (${
          error instanceof Error ? error.name : 'a non-error throw'
        }); retrying on the next tick`,
      );
    }
  }

  /**
   * Open one `tenant.repair-roles` operation per catalog tenant whose grant may be stale.
   *
   * THE FENCES, AND EACH IS STRUCTURAL RATHER THAN A CHECK THAT COULD BE FORGOTTEN:
   * - The tenant ids come from THIS SERVICE'S OWN CATALOG COLLECTION and from nowhere else, so a
   *   realm that is not a tenancy customer is never named. That is what keeps the sweep off the
   *   platform operator realm (`veyviz-operators` has no `tenants` row and never will — it is not a
   *   customer) and off every legacy env-bootstrapped realm such as `kgf-studio`.
   * - The state filter is in the QUERY, so a tenant in the deletion chain is never even read.
   * - Nothing here decides a grant. Each operation re-runs the create's own step, so the repair and
   *   the create cannot derive differently.
   *
   * The second line of defence is IAM's, and it is the one that matters if a legacy realm ever IS
   * enrolled as a catalog tenant: a role carrying no `entitlementRevision` stamp is reported
   * `foreign` and left alone (`plannedOutcome`, `tenant-role-bootstrap.service.ts`).
   *
   * Returns what it did, per tenant, so a caller — today the log line above — can say how many
   * customers this deploy's grant change actually reached.
   */
  async sweepRoleRepairs(
    now: Date = new Date(),
  ): Promise<{ opened: string[]; alreadyOpen: string[] }> {
    const idempotencyKey = roleRepairIdempotencyKey();
    const tenants = (await this.tenantModel
      .find({
        // A `$or` of equalities rather than `$in`, so the filter reads the same to Mongo and to the
        // in-memory store the specs drive.
        $or: ROLE_REPAIR_LIFECYCLE_STATES.map((lifecycleState) => ({ lifecycleState })),
      })
      .lean()
      .exec()) as Array<{ id?: string }>;

    const opened: string[] = [];
    const alreadyOpen: string[] = [];
    for (const tenant of tenants) {
      if (!tenant.id) continue;
      const outcome = await openRoleRepair(this.operationModel, tenant.id, idempotencyKey, now);
      if (outcome === 'already-open') alreadyOpen.push(tenant.id);
      else opened.push(tenant.id);
    }
    return { opened, alreadyOpen };
  }

  /** One claim, one operation, driven as far as it goes. Exposed so tests drive it directly. */
  async runOnce(now: Date = new Date()): Promise<TenancyEngineResult> {
    // BEFORE the claim, and outside it, because the operation this owes a publish to is terminally
    // failed and will never be claimed again — there is no row left whose drive could carry it.
    await this.retryPendingCatalogPublish(now);
    const claimed = await this.claim(now);
    if (!claimed) return { status: 'idle' };
    return this.drive(claimed, now);
  }

  /**
   * Finish the publish `abandonAttempt` could not, on the next tick.
   *
   * WHY THIS EXISTS AT ALL. A terminal failure moves the tenant to `PROVISIONING_FAILED` and then
   * republishes so the catalogue describes it. That publish is deliberately swallowed — letting it
   * escape would replace the operation's real failure with this one and lose it — but swallowing it
   * was ALSO the end of the story: the operation is durably `failed`, `claim`'s `$or` never selects
   * a failed row, and `drive`'s `enterState` republish is the only other publisher. So the published
   * catalogue described a dead half-built tenant as `VALIDATING` or `PROVISIONING` until some
   * unrelated tenant happened to be created — possibly never on a cell that creates one customer.
   *
   * `publish` is content-idempotent, so a retry that turns out to be unnecessary reads the aggregate
   * and writes nothing. That is what makes retrying from the poller cheap enough to be the whole
   * mechanism rather than a new durable queue.
   *
   * A NON-RETRYABLE FAILURE CLEARS THE FLAG INSTEAD OF SPINNING. `catalogProjectionInvalid` is one
   * incoherent aggregate and no number of retries changes it; it also fails EVERY tenant create
   * terminally at `project-catalog` and logs the offending fields there, so it is already the
   * loudest thing on the cell. Retrying it every poll tick would add nothing but log volume.
   *
   * THE RESIDUAL, STATED RATHER THAN IMPLIED: this flag is process-local, AND THE WINDOW IS NOT ONE
   * TICK. A retryable failure RETAINS the flag — the final branch below warns and returns without
   * clearing it — so 250 ms to 5 s is the interval between RETRIES, not the length of the exposure.
   * That runs from the first failed publish until one eventually succeeds: a tenancy database
   * unreachable for ten minutes is a ten-minute window. A pod that dies anywhere inside it forgets
   * the intent, and the catalogue then waits for the next lifecycle move as it did before — which,
   * for a terminally failed operation that is never claimed again, is never. Closing that needs the
   * republish intent to be durable (a marker on the tenant row, swept like a claim), which is a
   * second durable mechanism; it is written up in `l1-18.md` §7 rather than built here, and the cost
   * is pinned by "a restart after repeated catalog republish failures loses the pending intent".
   */
  private async retryPendingCatalogPublish(now: Date): Promise<void> {
    if (!this.catalogRepublishPending) return;
    try {
      // Clears the flag itself on success, so every publisher discharges the debt and this method
      // owns only the failure dispositions.
      await this.republishCatalog();
    } catch (error) {
      if (error instanceof TenancyStepError && !error.retryable) {
        this.catalogRepublishPending = false;
        this.logger.error(
          `${error.message}: worker ${this.workerId} gave up republishing the tenant catalog after a terminal failure; the aggregate is incoherent and no retry can fix it`,
        );
        return;
      }
      this.logger.warn(
        `${error instanceof Error ? error.message : 'unknown publish failure'}: worker ${this.workerId} could not republish the tenant catalog on retry at ${now.toISOString()}; the published catalog still names a previous lifecycle state`,
      );
    }
  }

  async claim(now: Date): Promise<TenantOperationEntity | null> {
    return (await this.operationModel
      .findOneAndUpdate(
        {
          $or: [
            { state: TENANCY_OPERATION_STATES.pending, nextAttemptAt: { $lte: now } },
            // The approval recheck. Without this branch an operation parked on a human was never
            // selected again by anything, and setting `approvedBy` moved nothing.
            { state: TENANCY_OPERATION_STATES.waitingApproval, nextAttemptAt: { $lte: now } },
            // The configuration recheck, and the same sentence applies: without it, an operation
            // blocked on an unset `TENANCY_CELL_ID` is never selected again, and the deploy that
            // sets it moves nothing. This is the branch that makes a fixed deployment recover on
            // its own instead of through a hand-written database mutation.
            { state: TENANCY_OPERATION_STATES.waitingConfiguration, nextAttemptAt: { $lte: now } },
            { state: TENANCY_OPERATION_STATES.running, claimExpiresAt: { $lte: now } },
          ],
        },
        {
          $set: {
            state: TENANCY_OPERATION_STATES.running,
            claimOwner: this.workerId,
            claimExpiresAt: this.leaseExpiresAt(now),
          },
          $inc: { attemptCount: 1 },
          // THE PREVIOUS ATTEMPT'S CAPABILITY IS RETIRED BY THE WRITE THAT TAKES THE ROW, and this
          // one clause is what makes "a fresh capability per attempt" true from RUNNING rather than
          // only from the first `writeProgress`.
          //
          // Without it there is a real window and it recurs for ever. Nothing else clears the hash:
          // `park`, `failOperation` and the success write all leave it standing. So an operation
          // parked at `bootstrap-iam-roles` — which is exactly where an unconfigured entitlement
          // authority leaves it, rechecked every 30 s — is re-claimed into `state: RUNNING` with
          // `currentStep` still `bootstrap-iam-roles` and the OLD hash still on the row. That is the
          // resolver's exact filter (`assertReadIsCaused`), so the dead attempt's plaintext resolves
          // again until `drive` reaches its first write, and a parked operation re-opens that window
          // on every recheck.
          //
          // Here rather than in the three write paths because `claim` is the ONLY transition into
          // RUNNING in this service — `writeProgress` never sets that state and the create path mints
          // rows PENDING — so one clause closes it everywhere instead of three that must stay in step.
          $unset: { entitlementReadCapabilityHash: 1 },
        },
        { new: true, sort: { nextAttemptAt: 1, operationId: 1 } },
      )
      .lean()
      .exec()) as TenantOperationEntity | null;
  }

  /**
   * The step table for an operation type, or `undefined` for one this build does not know.
   *
   * `protected` and one line so a spec can drive the engine over a table of its own without the
   * production path gaining a constructor parameter, an injection token or a mutable field. Pack
   * 03 adds operation types by extending `STEP_TABLES`, not by overriding this.
   */
  protected stepsFor(operationType: string): readonly TenancyOperationStep[] | undefined {
    return STEP_TABLES[operationType];
  }

  /**
   * COMPOSE A CREATE'S TENANT INSIDE THE OPERATION THAT OWNS IT, WHICH IS THE ONLY PATH AN
   * INTERRUPTED CREATE RELIABLY TAKES.
   *
   * `TenancyService.mintOrAdoptDraft` composes at the mint, and `composeAdoptedDraft` composes on
   * the slug-duplicate adopt branch. That branch is reached ONLY when `findCreateOperation` found
   * nothing — its own spec fixture says so: "a DRAFT ... with no operation row behind it". The
   * ordinary interrupted create is the opposite shape. The operation row is written immediately
   * after the mint, so a create that died anywhere after that has BOTH rows, and a retry of it
   * returns at `createTenant`'s replay fast path without ever reaching `mintOrAdoptDraft`.
   *
   * MEASURED end to end through the real service over `fake-mongo`: create, strip the three fields
   * to the pre-D15 row shape, re-issue the create — `moduleSet` came back `undefined`. The engine
   * then drove `bootstrap-iam-roles`, the resolver read `moduleSet ?? []`, `deriveRoleSpecs` built
   * `prod.admin` from 9 capabilities instead of 12, the tenant reached ACTIVE, and the next pod's
   * boot sweep stamped the row `d15_tier_migration` — the exact "looks composed while Keycloak keeps
   * the short roles" state `composeAdoptedDraft`'s header calls strictly worse than staying
   * uncomposed.
   *
   * "WITH NO REPAIR BEHIND IT" USED TO END THAT SENTENCE AND IS CORRECTED, in the customer's favour.
   * The same boot that stamps the row also sweeps a `tenant.repair-roles` for every ACTIVE/SUSPENDED
   * tenant with no row for the current grant key, and a tenant that reached ACTIVE after the last
   * sweep has no such row — so a repair DOES open, and it converges the short role back to full. The
   * window is one pod restart, not forever. That is still worth this method: a restart can be days
   * away and the customer sees missing screens the whole time.
   *
   * WHY HERE AND NOT IN A STEP. A step recorded SUCCEEDED is skipped on resume, so composing in
   * `validate-intent` would miss every create interrupted after that step — which is most of them.
   * This runs once per drive, before any step body, so it precedes `bootstrap-iam-roles` on every
   * path into it: an ordinary poll, a resume after a rolling upgrade, and an operator's
   * `tenancy.tenant.retry` (which re-arms the row and leaves the composing to the next drive).
   *
   * WHY NOT IN `retryOperation`. Retry is not the only way an interrupted create resumes, and it is
   * not the common one: the operation may simply be claimed after the roll, SUCCEED, and go ACTIVE
   * uncomposed with nobody pressing anything.
   *
   * `tenantCreate` ONLY. A repair or a suspend must not compose — `ROLE_REPAIR_LIFECYCLE_STATES`
   * exists because composing a row a different operation is driving is a race, and the boot sweep
   * already owns tenants that are past create. This write is inside the create that owns the row,
   * so it races nothing.
   *
   * THE SAME CONDITIONAL WRITE AS THE OTHER TWO SITES, and it claims only what it wrote: a racing
   * composer means the update matched nothing and the tenant is returned exactly as read. A plan the
   * migration table does not name is left ABSENT, because `[]` would record a decision to sell a
   * negotiated customer nothing.
   */
  private async composeUncomposedCreate(tenant: TenantEntity): Promise<TenantEntity> {
    if (tenant.moduleSet !== undefined) return tenant;
    const defaultModuleSet = migratedModuleSetFor(tenant.planId);
    if (!defaultModuleSet) return tenant;
    // Typed at the WRITE rather than only where the origin constant is declared. Annotating
    // `PLAN_DEFAULT_ORIGIN` makes the compiler refuse a narrowed union; it does not refuse a bare
    // wrong literal written here, and `updateOne` runs no Mongoose validators, so such a literal
    // would persist a `moduleSetOrigin` the schema enum forbids.
    const composition: Pick<TenantEntity, 'moduleSet' | 'moduleRevision' | 'moduleSetOrigin'> = {
      moduleSet: [...defaultModuleSet],
      moduleRevision: 1,
      moduleSetOrigin: PLAN_DEFAULT_ORIGIN,
    };
    const composed = await this.tenantModel
      .updateOne({ id: tenant.id, moduleSet: { $exists: false } }, { $set: composition })
      .exec();
    if (composed.modifiedCount === 0) return tenant;
    return { ...tenant, ...composition };
  }

  private async requirePurgeRetention(tenant: TenantEntity, operation: TenantOperationEntity) {
    const requests = await this.operationModel
      .find({ tenantId: tenant.id, operationType: TENANCY_OPERATION_TYPES.tenantDelete })
      .lean()
      .exec();
    const actor = operation.actorId?.trim();
    const authorityMissing = !actor || requests.some((request) => !request.actorId?.trim() || request.actorId.trim() === actor);
    const refusal = purgeRetentionRefusal(
      tenant.retentionPolicy,
      requests,
      new Date(),
      operation.purgeApprovedAt ?? new Date(NaN),
    );
    if (authorityMissing || refusal) {
      throw new TenancyStepError(
        refusal ?? TENANCY_OPERATION_ERROR_CODES.purgeRetentionInvalid,
        TENANCY_DETAIL_CODES.purgeRetentionBlocked,
        false,
      );
    }
  }

  private async drive(operation: TenantOperationEntity, now: Date): Promise<TenancyEngineResult> {
    const steps = this.stepsFor(operation.operationType);
    if (!steps) {
      return this.failOperation(operation, undefined, undefined, operation.stepResults, now, {
        code: TENANCY_OPERATION_ERROR_CODES.unknownOperationType,
        detailSafe: TENANCY_DETAIL_CODES.unknownOperationType,
        retryable: false,
      });
    }

    let tenant = (await this.tenantModel
      .findOne({ id: operation.tenantId })
      .lean()
      .exec()) as TenantEntity | null;
    if (!tenant) {
      return this.failOperation(operation, undefined, undefined, operation.stepResults, now, {
        code: TENANCY_OPERATION_ERROR_CODES.tenantMissing,
        detailSafe: TENANCY_DETAIL_CODES.tenantRowAbsent,
        retryable: false,
      });
    }

    if (operation.operationType === TENANCY_OPERATION_TYPES.tenantCreate) {
      tenant = await this.composeUncomposedCreate(tenant);
    }

    let results = [...(operation.stepResults ?? [])];
    // The reserving step is already recorded SUCCEEDED, so it is skipped below and `reserveCell` —
    // the only place the aggregate's cell is ever compared against this deployment's — will not run
    // in this drive. Computed once, from the record rather than from a running flag, because it is
    // one question: does anything still check the cell? See `assertConfiguredCell`.
    const placementSkipped = steps.some(
      (step) =>
        step.reservesPlacement &&
        results.find((entry) => entry.step === step.name)?.state === TENANCY_STEP_STATES.succeeded,
    );
    for (const step of steps) {
      const prior = results.find((entry) => entry.step === step.name);
      // Resume: a step already recorded SUCCEEDED is not re-run. A step recorded RUNNING is a
      // worker that died mid-step, and IS re-run — every step is a converge, so re-running one is
      // the whole resume story rather than a special case.
      if (prior?.state === TENANCY_STEP_STATES.succeeded) continue;

      const startedAt = new Date(now.getTime());
      results = upsertStepResult(results, {
        step: step.name,
        startedAt,
        state: TENANCY_STEP_STATES.running,
      });
      // MINTED IN THE SAME WRITE THAT CLAIMS THE STEP, so there is no instant in which the step is
      // RUNNING and the capability that authorizes its read is not yet recorded. A fresh one per
      // attempt: a re-driven step after a dead worker gets a new secret, which retires the previous
      // attempt's capability without a sweep, an expiry or a clock.
      //
      // Minted for THIS step only. Every other step overwrites the hash with `null`, so a
      // capability cannot outlive the step it was issued for and a later step cannot present an
      // earlier one's.
      const entitlementReadCapability =
        step.name === BOOTSTRAP_IAM_ROLES_STEP
          ? randomBytes(ENTITLEMENT_READ_CAPABILITY_BYTES).toString('hex')
          : undefined;
      await this.writeProgress(operation.operationId, {
        currentStep: step.name,
        stepResults: results,
        entitlementReadCapabilityHash: entitlementReadCapability
          ? hashEntitlementReadCapability(entitlementReadCapability)
          : null,
      });

      let outcome: TenancyStepOutcome;
      try {
        // BEFORE the lifecycle move and before the body, because the property is "no step runs in
        // the wrong cell", not "the wrong cell is noticed once the work is done".
        if (placementSkipped) assertConfiguredCell(tenant);
        if (operation.operationType === TENANCY_OPERATION_TYPES.tenantPurge) {
          await this.requirePurgeRetention(tenant, operation);
        }
        if (step.enterState) {
          if (tenant.lifecycleState !== step.enterState) {
            assertLegalLifecycleTransition(tenant.lifecycleState, step.enterState);
            const planGuard=tenant.lifecycleState==='ACTIVE'&&step.enterState!=='ACTIVE'
              ?await this.guardMeasurementPlan(tenant,operation,'disabled'):undefined;
            if(planGuard)await this.renewOrAbandon(operation.operationId);
            tenant = await this.enterLifecycleState(tenant, step.enterState,planGuard);
          }
          // THE CATALOG IS REPUBLISHED ON EVERY LIFECYCLE MOVE, NOT ONLY BY `project-catalog`.
          //
          // The published catalog is now something a consumer READS (`services/reports`), so a
          // lifecycle state that never reaches it is a lifecycle state that never happens. The
          // decommission case is the one that matters: `DELETED` drops a tenant from every serving
          // surface and leaves a tombstone, and until something republishes, the deleted customer
          // is still in the published `reportCatalog` and still receiving scheduled reports.
          // Publishing only at `project-catalog` meant the create step was the only thing that
          // ever moved the catalog forward — so a deletion would be recorded on the aggregate and
          // then wait for an unrelated tenant to be created before anyone else could see it.
          //
          // AFTER the transition and OUTSIDE the compare-and-set, so it is retried. `drive` re-reads
          // the tenant on every attempt, so a re-driven step finds the state already correct and
          // performs no CAS — a republish that lived inside `enterLifecycleState` would therefore
          // run exactly once and, if that once failed, never again.
          //
          // `publish` is content-idempotent, so the steps whose transition changes nothing a
          // consumer can see cost one read and mint no revision.
          await this.republishCatalog();
        }
        // Bound once, so the step body sees the tenant as it was when the step started rather
        // than whatever the loop variable holds by the time the closure runs.
        const stepTenant = tenant;
        if(operation.operationType===TENANCY_OPERATION_TYPES.tenantMeasurementPlanWithdraw||operation.operationType===TENANCY_OPERATION_TYPES.tenantMeasurementPlanReleaseHold){
          const plans=this.measurementPlans;
          if(!plans)throw new MeasurementPlanPending();
          try{await this.withRenewedLease(operation.operationId,async()=>{
            if(operation.operationType===TENANCY_OPERATION_TYPES.tenantMeasurementPlanWithdraw){
              await plans.setHold(stepTenant.slug,operation.operationId,operation.actorId);
              const result=await plans.ensure(stepTenant.slug,operation.operationId,operation.actorId,'disabled');
              if(result.state!=='acknowledged'||result.install.fence.state!=='disabled')throw new MeasurementPlanPending();
            }else{
              await plans.beginRelease(stepTenant.slug,operation.operationId,operation.actorId);
              const result=await plans.ensure(stepTenant.slug,operation.operationId,operation.actorId,'enabled');
              if(result.state!=='acknowledged'||result.install.fence.state!=='enabled')throw new MeasurementPlanPending();
              await plans.finishRelease(stepTenant.slug,operation.operationId,operation.actorId);
            }
          });await this.renewOrAbandon(operation.operationId);
          }catch(error){if(isClaimLost(error))throw error;throw new MeasurementPlanPending();}
        }
        outcome = await this.withRenewedLease(operation.operationId, () =>
          step.run({
            tenant: stepTenant,
            operation,
            provisioner: this.provisioner,
            catalog: this.catalog,
            verifier: this.verifier,
            purge: this.purgePort,
            entitlementReadCapability,
            // Scoped to the tenant this operation is provisioning, at the one place that knows
            // which tenant that is. A step body cannot name another one.
            stampConfigurationRevision: (field, revision) =>
              this.stampConfigurationRevision(stepTenant.id, field, revision),
          }),
        );
        // The activation body must succeed before an eligible plan can be installed. Core catalog
        // publication may already be visible; the operation remains pending until the exact ACK.
        if(step.enterState==='ACTIVE'){
          await this.renewOrAbandon(operation.operationId);
          await this.guardMeasurementPlan(tenant,operation,'enabled');
          await this.renewOrAbandon(operation.operationId);
        }
        // The step's one write seam onto the aggregate. INSIDE the try on purpose: a divergence
        // here is this step's failure and is recorded as one, exactly like the lifecycle CAS above.
        // The reassignment matters as much as the write — a later step reading a `tenant` whose
        // `cellId` is stale is the trap a step-local write would have left behind.
        if (outcome?.reserveCellId) {
          // RE-PROVE THE CLAIM FIRST. `withRenewedLease` has already stopped its heartbeat by the
          // time this line runs, so without this the aggregate write was the one side effect in the
          // whole engine that no fence covered: a worker that stalled past its lease could stamp a
          // cell onto a tenant whose operation a successor had already recorded as FAILED, and the
          // record then said "nothing was reserved" over a row that named a cell.
          //
          // Same confirm-renew, same reason, as the one `withRenewedLease` makes before calling a
          // step body at all: a worker whose claim is gone issues no write, rather than issuing one
          // and discovering half a lease later that it should not have.
          await this.renewOrAbandon(operation.operationId);
          tenant = await this.reserveCell(tenant, outcome.reserveCellId);
        }
      } catch (error) {
        // Reuse the durable recheck without consuming the finite attempt budget while an ACK is pending.
        if(error instanceof MeasurementPlanPending)return this.park(operation,step,results,now,TENANCY_OPERATION_STATES.waitingConfiguration);
        // A lost claim is not this step's failure to record — the row belongs to a successor, and
        // writing anything onto it is the double-drive this whole mechanism exists to prevent.
        // Abandon: no result, no failure disposition, no release. The successor converges it.
        if (isClaimLost(error)) throw error;

        const failure = toStepFailure(error, operation.attemptCount);
        // Waiting on a human is not a failure and must not be recorded as one. The step stays
        // RUNNING — it genuinely is, on a person — so the recheck re-runs it unchanged.
        //
        // Gated on the STEP, not on the code alone. The code can arrive off a 409 body written by
        // another service (`toStepFailure`), and parking is the one disposition that costs an
        // operation nothing and re-runs it forever; a `provision-identity` that answers
        // `tenancy_approval_required` is an ordinary failure and is recorded as one.
        if (
          step.parksForApproval &&
          failure.code === TENANCY_OPERATION_ERROR_CODES.approvalRequired
        ) {
          return this.park(operation, step, results, now, TENANCY_OPERATION_STATES.waitingApproval);
        }
        // Blocked on this deployment's own configuration, which is the same shape of problem: no
        // retry fixes it, a deploy does, and recording it terminal made the fix unreachable because
        // the claim query never selects `FAILED`. Parked instead, with the REASON written onto the
        // step result — three different faults land here (key unset, value not a cell id, aggregate
        // in another cell) and a parked operation that does not say which one is a wall, not a queue.
        //
        // `failure.authored` is the guard, and it is the same one `parksForApproval` exists for: the
        // code can arrive off a 409 body another service wrote (`toStepFailure`), and parking is the
        // one disposition that spends nothing and re-runs forever. Only a `TenancyStepError` this
        // service threw may choose it.
        if (failure.authored && CONFIGURATION_BLOCKED_CODES.has(failure.code)) {
          // BEFORE the operation write, and for the same two reasons `failOperation` does it in
          // that order.
          //
          // FENCE. `abandonAttempt` advances `provisioningEpoch`, and that — not the lifecycle move
          // beside it — is what a delayed placement write cannot walk past. This park used to leave
          // the tenant exactly where a stale filter expects it; moving it to `PROVISIONING_FAILED`
          // narrowed the interval but did not close the window, because the recheck that recovers a
          // parked tenant moves it straight BACK to `PROVISIONING` and a stale filter looking for
          // that value matches again (ABA). The epoch only moves forward, so it holds across the
          // park AND across every recheck after it. See `reserveCell`'s header.
          //
          // HONESTY. `PROVISIONING` is what the operator inventory renders as work in progress
          // (`ATTENTION_STATES` / `IN_FLIGHT_STATES` in `tenant-inventory-workspace.tsx`), so a
          // tenant wedged on an unset ConfigMap key looked, on the primary tenant surface,
          // identical to one provisioning normally — indefinitely. The attempt genuinely did fail,
          // terminally for the attempt, so `step.failState` is the true statement; what stays
          // different from an ordinary failure is the OPERATION, which is parked, costs no
          // attempt, and re-drives itself when the deploy lands. `PROVISIONING_FAILED ->
          // PROVISIONING` is a declared edge, so the resume moves it back with no database
          // mutation and no new lifecycle state.
          // `terminal: false` — a park re-drives itself when the deploy lands, and the re-drive's
          // own `enterState` republish is what carries the catalog. See `abandonAttempt`.
          try{await this.abandonAttempt(operation.operationId, tenant, step, false);}
          catch(pending){if(pending instanceof MeasurementPlanPending)return this.park(operation,step,results,now,TENANCY_OPERATION_STATES.waitingConfiguration);throw pending;}
          return this.park(
            operation,
            step,
            upsertStepResult(results, {
              step: step.name,
              startedAt,
              state: TENANCY_STEP_STATES.running,
              detailSafe: safeDetail(failure.detailSafe),
            }),
            now,
            TENANCY_OPERATION_STATES.waitingConfiguration,
          );
        }
        results = upsertStepResult(results, {
          step: step.name,
          startedAt,
          state: TENANCY_STEP_STATES.failed,
          completedAt: new Date(),
          detailSafe: safeDetail(failure.detailSafe),
        });
        return this.failOperation(operation, step, tenant, results, now, failure);
      }

      results = upsertStepResult(results, {
        step: step.name,
        startedAt,
        state: TENANCY_STEP_STATES.succeeded,
        completedAt: new Date(),
        detailSafe: safeDetail(outcome?.detailSafe),
        evidenceRefs: safeEvidenceRefs(outcome?.evidenceRefs),
      });
      // Deliberately OUTSIDE the try above. A step that finished and a store that would not record
      // it are two different failures, and recording the first as the second would mark a step
      // FAILED that actually succeeded. If this throws, the step stays RUNNING, the claim lapses,
      // and the next worker converges it again — the one direction that is safe to be wrong in.
      //
      // And it is NOT released in a `finally`. The two ways to get here are a lost claim, where
      // releasing would strip a successor's ownership, and a Mongo the write just failed against,
      // where the release is a second write to the same broken store. The lease IS the release
      // path: the row is reclaimable `LEASE_MS` after the last renewal, by the same `$or` that
      // reclaims a dead worker's.
      await this.writeProgress(operation.operationId, { stepResults: results });
    }

    await this.writeProgress(operation.operationId, {
      state: TENANCY_OPERATION_STATES.succeeded,
      stepResults: results,
      $unset: {
        claimOwner: 1,
        claimExpiresAt: 1,
        currentStep: 1,
        nextAttemptAt: 1,
        // A retry that finally worked must not keep the previous attempt's failure. A SUCCEEDED
        // operation still carrying `tenancy_upstream_unavailable` is a timeline that contradicts
        // itself, and an operator reading it cannot tell which half is current.
        failureCode: 1,
        failureDetailSafe: 1,
      },
    });
    return { status: 'completed', operationId: operation.operationId };
  }

  /**
   * Compare-and-set on the tenant's lifecycle state, with the result actually READ.
   *
   * The CAS filter was always right and its answer was always discarded, which made it decorative:
   * when a concurrent writer had already moved the tenant, `matchedCount` was 0, the engine kept
   * its stale in-memory copy, and the operation could finish SUCCEEDED over a tenant still sitting
   * in VERIFYING. Two collections, no transaction, so the CAS result is the only place that
   * divergence is visible.
   *
   * A re-read decides which kind of divergence it is: somebody moving the tenant to where this
   * step was going is a converge and is fine (the step re-runs, that is the resume story); anything
   * else means two writers, and the operation stops rather than narrating a tenant it is not
   * driving.
   */
  /**
   * Make the published catalog describe the tenant states that are actually on the aggregate.
   *
   * Called after every lifecycle move rather than only from `project-catalog`, because the catalog
   * has a reader now — see the call site for why a tombstone that is never published is a deletion
   * that never happens.
   *
   * Same two dispositions `project-catalog` gives the same two outcomes, deliberately: `invalid` is
   * one incoherent aggregate and no retry changes it; `contended` is another publisher winning the
   * compare-and-set and the engine's own backoff is the right place to wait. An unwired catalog is
   * a no-op here and a terminal failure at `project-catalog` (`requireCatalog`), so a build without
   * the publisher still fails in exactly one place rather than in every step.
   */
  private async republishCatalog(): Promise<void> {
    if (!this.catalog) return;
    const published = await this.catalog.publish(new Date());
    if (published.ok) {
      // Cleared HERE rather than at the one call site that sets it, so that any successful publish
      // discharges the debt. `publish` always projects the CURRENT aggregate, so a republish driven
      // by an unrelated lifecycle move already carries the failed tenant's state — re-publishing it
      // afterwards would read the aggregate again to write nothing.
      this.catalogRepublishPending = false;
      return;
    }
    throw published.reason === 'invalid'
      ? new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.catalogProjectionInvalid,
          TENANCY_DETAIL_CODES.catalogProjectionIncoherent,
          false,
        )
      : new TenancyStepError(
          TENANCY_OPERATION_ERROR_CODES.catalogPublishContended,
          TENANCY_DETAIL_CODES.catalogPublishContended,
          true,
        );
  }

  private async guardMeasurementPlan(tenant:TenantEntity,operation:TenantOperationEntity,target:'enabled'|'disabled'):Promise<MeasurementLifecycleGuard|undefined>{
    const marker=process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
    if(marker!==undefined&&marker!=='false'&&marker!=='true')throw new MeasurementPlanPending();
    if(!this.measurementPlans){
      if(marker==='true'||tenant.measurementPlanControl!==undefined)throw new MeasurementPlanPending();
      return target==='disabled'?{legacy:true}:undefined;
    }
    try{
      const result=await this.measurementPlans.ensure(tenant.slug,operation.operationId,operation.actorId,target);
      if(result.state==='legacy'){if(marker==='true'||tenant.measurementPlanControl!==undefined)throw new MeasurementPlanPending();return target==='disabled'?{legacy:true}:undefined;}
      if(result.state==='not_eligible'){if(target==='disabled')throw new MeasurementPlanPending();return undefined;}
      if(target==='disabled'&&result.install.fence.state!=='disabled')throw new MeasurementPlanPending();
      return {legacy:false,install:result.install,ack:result.ack};
    }catch{throw new MeasurementPlanPending();}
  }

  private async enterLifecycleState(
    tenant: TenantEntity,
    next: TenantLifecycleState,
    guard?:MeasurementLifecycleGuard,
  ): Promise<TenantEntity> {
    const filter:Record<string,unknown>={id:tenant.id,lifecycleState:tenant.lifecycleState};
    if(guard){
      if(guard.legacy)filter.measurementPlanControl={$exists:false};
      else Object.assign(filter,{planId:tenant.planId,planRevision:tenant.planRevision,entitlementRevision:tenant.entitlementRevision,
        'measurementPlanControl.desired':guard.install,'measurementPlanControl.completedAck':guard.ack});
    }
    const result = await this.tenantModel
      .updateOne(
        filter,
        { $set: { lifecycleState: next } },
      )
      .exec();
    if ((result?.matchedCount ?? 0) === 1) return { ...tenant, lifecycleState: next };

    const current = (await this.tenantModel
      .findOne({ id: tenant.id })
      .lean()
      .exec()) as TenantEntity | null;
    if (current && current.lifecycleState === next && !guard) return current;
    if(guard)throw new MeasurementPlanPending();

    throw new TenancyStepError(
      TENANCY_OPERATION_ERROR_CODES.tenantStateDiverged,
      TENANCY_DETAIL_CODES.lifecycleStateDiverged,
      false,
    );
  }

  /**
   * Writes the reserved cell onto the aggregate ONCE, and refuses to move a tenant between cells.
   *
   * Same compare-and-set shape as `enterLifecycleState`, for the same reason: two collections and no
   * transaction, so the CAS answer is the only place a second writer is visible at all. `$exists:
   * false` is what makes the write happen exactly once — a re-run after a worker died mid-step
   * matches nothing, writes nothing, re-reads, and finds the cell it was about to write. That is the
   * whole idempotency story; the step needs no memory of its own.
   *
   * A DIFFERENT cell already on the row is NOT an overwrite. The tenant's realm, databases, media
   * and network policy all live in the cell it was first placed in, and rewriting the pointer moves
   * none of them: it only makes the record name a cell the data is not in, with `project-catalog`
   * and `verify` then aimed at the wrong one. Nothing a retry does changes the configured value
   * either — that takes a deploy — so the operation is PARKED on that deploy
   * (`CONFIGURATION_BLOCKED_CODES`) rather than failed, and resumes if the configuration is put
   * back. It used to be terminal `FAILED`, which the claim query never selects again.
   *
   * `provisioningEpoch` IS THE FENCE. `lifecycleState` is in the filter beside it — a
   * compare-and-set should be made on everything the write was decided from — but it CANNOT be the
   * fence and never could: the configuration park moves the tenant to `PROVISIONING_FAILED` and the
   * recheck that recovers it moves it straight back to `PROVISIONING`, which is exactly the value a
   * stale filter is looking for. An ordinary retryable failure and its retry do the same. A value
   * that legitimately returns to a previous value fences nothing; that is ABA, and it made the
   * previous version of this comment overstate what the lifecycle clause closed.
   *
   * The epoch only ever moves FORWARD. `abandonAttempt` advances it on every disposition that gives
   * an attempt up — the ordinary failure and the configuration park alike — so a write issued during
   * attempt N cannot land once attempt N has been abandoned, whatever the lifecycle state happens to
   * read at that moment.
   *
   * RESIDUE, WRITTEN AS INTERLEAVINGS RATHER THAN AS A BOUND. Five rounds of this lane declared a
   * bound by reasoning about what the fence prevents, and every one of them was disproved by an
   * interleaving nobody had drawn — including the sentence that used to end this paragraph, "one
   * lost operation, never a wrong cell on a tenant", which is FALSE. Two interleavings remain. Each
   * is pinned by a test that constructs it; neither is closed by anything in this file.
   *
   *   (1) A ZOMBIE CAN FAIL A LIVE OPERATION. A worker that read generation E, whose `$inc` has been
   *   in flight for longer than a full lease, can still advance E -> E+1 once, at any later time,
   *   PROVIDED nobody else has already advanced E. A successor that also read E and has not yet
   *   committed its `reserveCell` then misses and its operation fails `tenantStateDiverged`,
   *   non-retryable. Nothing else reads the epoch and no worker can advance a generation it never
   *   read, so this costs at most one operation per generation and cannot cascade.
   *
   *   (2) A CELL THIS DEPLOYMENT DID NOT CHOOSE CAN PERSIST ON THE AGGREGATE. W0 reads generation E
   *   while the configured cell is A, re-proves its claim and issues `reserveCell(A)`. W1 replaces
   *   it and reads the SAME generation E, now under configuration B — the epoch has not moved,
   *   because nobody has given the attempt up, and the epoch is the only thing that would have
   *   refused W0. W0's delayed compare-and-set then commits A: epoch, `lifecycleState` and
   *   `cellId: {$exists:false}` all still describe the row. W1's B write misses, re-reads, sees A,
   *   and parks on `placementCellDiverged`. A stays on the aggregate.
   *
   * So the honest statement is: at most one lost operation per generation, AND a cell chosen by a
   * worker nobody is driving any more can persist. What (2) does NOT do is pass — the aggregate
   * names A while this deployment is B, every later step would build in B, and that disagreement is
   * exactly what the divergence branch below parks on. It is a visibly parked operation naming
   * `placement_cell_diverged`, never a tenant reported provisioned into a cell its data is not in.
   * That is why it is a declared ceiling and not a stop-ship.
   *
   * Both exist because `tenants` and `tenant_operations` are two collections with no transaction
   * across them: the claim that would fence these writes cannot be a clause in a `tenants` filter.
   * Closing them needs a Mongo transaction — a replica-set dependency and a fail-closed probe this
   * service does not have — or the claim moved onto the tenant aggregate, which is a schema change,
   * not a fix.
   *
   * A THIRD INTERLEAVING USED TO ESCAPE THIS FUNCTION ENTIRELY, and it is closed elsewhere rather
   * than here. This compare-and-set only ever runs when the placement STEP runs, and a step recorded
   * SUCCEEDED is skipped on resume — so a successor that took the operation over under a DIFFERENT
   * configured cell never reached this code at all, ran every remaining step in its own cell over an
   * aggregate naming another, and could report SUCCEEDED. `assertConfiguredCell` closes it, before
   * the body and before the lifecycle move of every step in a drive where this one is skipped.
   *
   * SO THE BOUND, RESTATED AFTER THAT FIX, AND WITH ITS TWO ASSUMPTIONS NAMED RATHER THAN ASSUMED —
   * because five of this lane's six declared bounds were disproved by an interleaving nobody drew:
   *
   *   No step runs against a cell the aggregate does not name. A disagreement between the aggregate
   *   and this deployment always PARKS, visibly, on `placement_cell_diverged`, and is recovered by
   *   the configured cell being put back — never by relocating the tenant and never by passing.
   *   Residues (1) and (2) above are unchanged: an operation can still be lost, and a cell chosen by
   *   a worker nobody is driving can still persist on the aggregate. Neither passes.
   *
   *   ASSUMPTION 1: `TENANCY_CELL_ID` does not change under a running process. It is a container
   *   environment variable, fixed at exec; a ConfigMap edit reaches a pod only through a restart,
   *   which ends the drive. `configuredCellId` reads `process.env` per call so a TEST can stage the
   *   redeploy, and that is the only thing that moves it mid-process.
   *
   *   ASSUMPTION 2: the operation's step table HAS a `reservesPlacement` step. `tenantCreate` does.
   *   A future table without one — suspend, delete, migrate (pack 06) — arms nothing, and a pod in
   *   another cell would drive it unchecked. Deliberately not built for today: there is no such
   *   table, and a guard written against steps that do not exist is a guard nobody can test. The
   *   flag is the seam, and adding one to those tables is the whole change when they arrive.
   */
  private async reserveCell(tenant: TenantEntity, cellId: string): Promise<TenantEntity> {
    const result = await this.tenantModel
      .updateOne(
        {
          id: tenant.id,
          // `?? 0` is NOT belt and braces, it is the difference between fail-closed and fail-open,
          // and the reason is NOT the one this comment used to give. Measured against the installed
          // versions rather than argued: mongoose 8.19.1's query cast KEEPS a filter key whose value
          // is `undefined` (it does not strip it), and the driver resolves `ignoreUndefined: false`,
          // so `undefined` reaches the server as BSON **null** — and `{field: null}` MATCHES a
          // document that does not have the field at all. A row predating this field would therefore
          // have sailed straight through the fence while every normal row (epoch 0) was refused:
          // fail-open in exactly the place it must not be. With a concrete 0 the CAS misses such a
          // row instead, and the step reports a divergence. Equality on a non-null value requires the
          // field to EXIST, in the server and in `fake-mongo` alike — pinned by a test, because the
          // two agreeing is what makes every other fence test here mean anything.
          //
          // Such a row therefore wedges: it can never be placed, and `abandonAttempt`'s fenced `$inc`
          // no longer creates the field either (it used to, when it was unconditional). Deliberate —
          // the schema's `default: 0` means minted rows always carry it, so a row without one is a
          // row this build did not write, and self-healing into a weaker filter is the one thing a
          // fence must never do.
          provisioningEpoch: tenant.provisioningEpoch ?? 0,
          lifecycleState: tenant.lifecycleState,
          cellId: { $exists: false },
        },
        { $set: { cellId } },
      )
      .exec();
    if ((result?.matchedCount ?? 0) === 1) return { ...tenant, cellId };

    const current = (await this.tenantModel
      .findOne({ id: tenant.id })
      .lean()
      .exec()) as TenantEntity | null;
    if (current?.cellId === cellId) return current;

    // WHICH divergence, read off the row rather than assumed. A miss now has two causes and they
    // are different problems: the row names another cell (a configuration disagreement a deploy can
    // settle), or the row moved out from under us with no cell on it at all (two writers, which no
    // deploy settles). Reporting the second as the first would park a live conflict forever.
    const cellConflict = Boolean(current?.cellId);
    throw new TenancyStepError(
      cellConflict
        ? TENANCY_OPERATION_ERROR_CODES.placementCellDiverged
        : TENANCY_OPERATION_ERROR_CODES.tenantStateDiverged,
      cellConflict
        ? TENANCY_DETAIL_CODES.placementCellDiverged
        : TENANCY_DETAIL_CODES.lifecycleStateDiverged,
      false,
    );
  }

  /**
   * Runs a step body while keeping the claim alive under it, and gives up the moment it cannot.
   *
   * The heartbeat is fenced by exactly the same filter as every other write — state RUNNING and
   * `claimOwner` still us — so "renewal failed" and "we no longer own this row" are the same
   * event. When it happens the body is abandoned mid-flight: it keeps running in whatever remote
   * system it reached, which is why the guarantee is only as good as those calls being converges,
   * and this worker records nothing on the OPERATION.
   *
   * "PERFORMS NO FURTHER SIDE EFFECT" IS NOT TRUE OF THE BODY, and this comment used to say it was.
   * `Promise.race` does not cancel the loser: an abandoned body keeps executing to its last line,
   * including any write it makes on the way. Two such writes exist and each carries its own fence
   * rather than relying on this one — `reserveCell` re-proves the claim immediately before writing
   * (see the call site), and `stampConfigurationRevision` is monotonic in its own filter. Anything
   * a future step writes needs its own, for the same reason.
   *
   * The FIRST renewal is not the one `LEASE_RENEW_MS` from now — it is the one on the line below, before the
   * body is called at all. The claim can be arbitrarily stale by the time a step body starts: a
   * delayed Mongo response, a paused container or a long GC between the claim and here can put the
   * whole lease behind us, and a successor may already own the row. Without the confirm-renew the
   * step's remote call went out first and the loss surfaced half a lease later; with it, a body
   * whose claim is gone makes no RPC at all. It renews as well as reads, so the heartbeat schedule
   * below is measured from a deadline this worker actually holds.
   */
  private async withRenewedLease<T>(operationId: string, body: () => Promise<T>): Promise<T> {
    await this.renewOrAbandon(operationId);

    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const lost = new Promise<never>((_, reject) => {
      const beat = () => {
        timer = setTimeout(() => {
          if (stopped) return;
          this.renewOrAbandon(operationId).then(
            () => {
              if (!stopped) beat();
            },
            (error: unknown) => reject(error),
          );
        }, LEASE_RENEW_MS);
      };
      beat();
    });

    const running = body();
    // If the lease is lost first, nobody is left to read this promise's rejection. Attaching a
    // sink here keeps an abandoned step from crashing the process on an unhandled rejection.
    running.catch(() => {});
    try {
      return await Promise.race([running, lost]);
    } finally {
      stopped = true;
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Renew the lease, or turn ANY reason that failed into the one disposition that is safe.
   *
   * A renewal has exactly two outcomes that matter: it provably succeeded, or it did not. A lost
   * claim and a Mongo that timed out are the same state of knowledge — this worker cannot show it
   * still owns the row — and they must therefore have the same consequence: abandon, write nothing.
   *
   * They did not, and that was the hole. A transport error propagated raw, `isClaimLost` said no,
   * and the step's catch treated an unreachable STORE as a failed STEP: it recorded a step result,
   * moved the tenant to PROVISIONING_FAILED, released the operation back to PENDING and cleared the
   * claim — all while the original RPC was still running, and all on writes that could only land if
   * the store was reachable after all, i.e. exactly when a successor may already be driving it.
   *
   * So the reason is preserved in the LOG and nowhere else: `claim-lost` is a successor taking over
   * and is normal; `renewal-unreachable` is a store problem and is an operational signal. Neither
   * changes what happens next.
   */
  private async renewOrAbandon(operationId: string): Promise<void> {
    try {
      await this.renewClaim(operationId);
    } catch (error) {
      if (isClaimLost(error)) {
        this.logger.warn(
          `${TENANCY_OPERATION_ERROR_CODES.claimLost} (claim-lost): worker ${this.workerId} no longer owns operation ${operationId}; abandoning without writing`,
        );
        throw error;
      }
      // The name, never the message: a driver error quotes the request that caused it.
      this.logger.warn(
        `${TENANCY_OPERATION_ERROR_CODES.claimLost} (renewal-unreachable): worker ${this.workerId} could not renew its lease on operation ${operationId} after ${error instanceof Error ? error.name : 'a non-error throw'}; abandoning without writing`,
      );
      throw new Error(TENANCY_OPERATION_ERROR_CODES.claimLost);
    }
  }

  /**
   * The one place a lease deadline is computed, and the one place the clock assumption is stated.
   *
   * There is no server-authoritative time here, and this deliberately does not pretend otherwise.
   * Mongo's `$$NOW` would need a pipeline update on every lease write AND an `$expr` on the claim's
   * filter, and the claim is the one write in this service that has to stay a plain single-document
   * compare-and-set. So every lease deadline is a wall-clock reading of the pod that WROTE it,
   * compared against the wall clock of the pod that READS it.
   *
   * The lease math therefore ASSUMES BOUNDED CLOCK SKEW between pods, and the slack a live renewal
   * leaves on the lease (`LEASE_SAFETY_MARGIN_MS`, 40 s at a third-lease renewal) is the budget: a
   * live worker pushes its deadline `LEASE_MS` out every `LEASE_RENEW_MS`, so a successor can only
   * reclaim under it if skew PLUS the renewal round-trip PLUS the scheduling delay exceed that slack
   * — the inequality `LEASE_TAKEOVER_BUDGET_MS < LEASE_SAFETY_MARGIN_MS` that the spec checks. GKE
   * nodes run NTP; 30 s of skew is a broken node, not a busy one. If that stops being true the lever
   * is a SHORTER `LEASE_RENEW_MS`, not a longer `LEASE_MS` — the latter only lengthens how long a
   * genuinely dead worker's row is untouchable.
   */
  private leaseExpiresAt(now: Date = new Date()): Date {
    return new Date(now.getTime() + LEASE_MS);
  }

  /**
   * A tenant-scoped, STRICTLY MONOTONIC `$set` on one configuration revision.
   *
   * The filter carries `{ [field]: { $lt: revision } }` and that is the whole fence. It used to be
   * `{ id }` alone, on the reasoning that "a revision is idempotent by construction — a later
   * number is the value that should win". The first half is true and the second was not enforced
   * by anything: an unconditional `$set` means the LAST write wins, not the highest.
   *
   * The interleaving that made it wrong, and it is reachable: W0 publishes revision N and stalls
   * inside the step; its lease expires; W1 takes over, another create has changed the content, W1
   * publishes N+1 and stamps N+1; W0's continuation then stamps N. `withRenewedLease` races the
   * body against the heartbeat and does NOT cancel it, so an abandoned body genuinely keeps running
   * and genuinely reaches this line — the engine's own header says it "performs no FURTHER side
   * effect", and without this filter that sentence was false. The tenant was then left with a
   * `desiredConfigurationRevision` permanently below the catalog revision its own create published,
   * with nothing detecting it.
   *
   * A `$lt` filter rather than the claim re-proof `reserveCell` gets, because the two writes need
   * different things: a cell is a placement decision that must not be made twice, so it re-proves
   * ownership; a revision is a number whose correct value does not depend on who writes it, so
   * monotonicity is both necessary and sufficient and costs no round trip.
   *
   * WHAT `matchedCount` 0 ACTUALLY COVERS, corrected in round 3 because the previous sentence
   * described only the harmless half. It is USUALLY the ordinary no-op — the value is already at or
   * above `revision` — and that is not an error. But `$lt` is TYPE-BRACKETED in MongoDB: a missing,
   * null, or wrong-BSON-type revision field does not compare against a number and therefore does not
   * match. Because `matchedCount` is ignored here, such a document is silently NOT stamped and step
   * 6 still reports success — a tenant left permanently behind the catalog revision its own create
   * published, with the operation timeline saying it converged.
   *
   * Acceptable TODAY, and the reason is a property of the writers rather than of this line: both
   * revision fields are `required` with a numeric default on `TenantEntity`, and the only production
   * insert is `tenantModel.create` (no `insertMany`, no `bulkWrite`, no raw collection insert and no
   * import writer exists anywhere in `services/tenancy/src`). A future raw or bulk or WI-2 import
   * writer breaks that premise, and the fix then is validation or a migration on that writer — not a
   * change here, because a `matchedCount` check could not tell "already higher" from "never
   * matched".
   *
   * `updateMany` is deliberately not reachable from a step body: it would stamp a global counter
   * onto every tenant in the collection.
   */
  private async stampConfigurationRevision(
    tenantId: string,
    field: 'desiredConfigurationRevision' | 'observedConfigurationRevision',
    revision: number,
  ): Promise<void> {
    await this.tenantModel
      .updateOne({ id: tenantId, [field]: { $lt: revision } }, { $set: { [field]: revision } })
      .exec();
  }

  private async renewClaim(operationId: string): Promise<void> {
    const result = await this.operationModel
      .updateOne(
        {
          operationId,
          state: TENANCY_OPERATION_STATES.running,
          claimOwner: this.workerId,
        },
        { $set: { claimExpiresAt: this.leaseExpiresAt() } },
      )
      .exec();
    if ((result?.matchedCount ?? 0) !== 1) {
      throw new Error(TENANCY_OPERATION_ERROR_CODES.claimLost);
    }
  }

  /**
   * Parks the operation on something outside itself — a human, or a deploy — durably and for free.
   *
   * `attemptCount` is decremented back over the claim's `$inc`: the budget counts attempts at
   * WORK, and eight rechecks of an unanswered approval, or of a ConfigMap key nobody has set yet,
   * would otherwise exhaust an operation that has not failed at anything. Any failure from an
   * earlier attempt is unset for the same reason the success path unsets it — a waiting operation
   * carrying a stale `failureCode` reads as broken rather than queued.
   *
   * The step stays RUNNING, because it genuinely is: on a person, or on a deploy. What blocks it is
   * carried on the step result's `detailSafe` by the caller, not on `failureCode`, so the timeline
   * names the blocker without the record claiming a failure that has not happened.
   */
  private async park(
    operation: TenantOperationEntity,
    step: TenancyOperationStep,
    results: TenantOperationStepResultEntity[],
    now: Date,
    state: (typeof TENANCY_OPERATION_STATES)['waitingApproval' | 'waitingConfiguration'],
  ): Promise<TenancyEngineResult> {
    await this.writeProgress(operation.operationId, {
      state,
      currentStep: step.name,
      stepResults: results,
      nextAttemptAt: new Date(now.getTime() + PARKED_RECHECK_MS),
      $inc: { attemptCount: -1 },
      $unset: { claimOwner: 1, claimExpiresAt: 1, failureCode: 1, failureDetailSafe: 1 },
    });
    return { status: 'waiting', operationId: operation.operationId, step: step.name, state };
  }

  /**
   * Give an attempt up: advance the fence, then move the tenant to the step's declared fail state.
   *
   * ONE implementation for both dispositions that stop a step: the ordinary failure and the park on
   * this deployment's configuration. They differ in what happens to the OPERATION — one is recorded
   * failed or scheduled for retry, the other costs nothing and re-drives itself — and not in what
   * happened to the tenant, which in both cases is an attempt that did not place it. That is exactly
   * why the fence lives here: "an attempt was abandoned" is the one event both share.
   *
   * THE CLAIM IS PROVEN FIRST, and this is not decoration. Both writes below are aggregate writes,
   * and the rule `reserveCell` already follows is that a worker which cannot show it still owns the
   * row performs no side effect. Without the proof a worker whose lease had lapsed could advance a
   * live successor's fence and move a tenant the successor is driving — turning the fence into a way
   * to fail somebody else's legitimate operation. `renewOrAbandon` throws `claimLost`, which is the
   * one error `drive` already rethrows and `pump` already logs, and nothing is lost by not recording:
   * the caller's own `writeProgress` is fenced by the same filter and would throw a line later.
   *
   * THE `$inc` IS ITS OWN WRITE, AND IT IS ITSELF FENCED. It cannot ride along inside the lifecycle
   * move below, which is a best-effort compare-and-set that may legitimately miss (another writer
   * moved the tenant) or be skipped entirely (no `failState`, already there, no legal edge) — a
   * fence that only advances when THAT happens to match is not a fence. But it must not be
   * unconditional either, and it used to be: proving the claim one line above establishes ownership
   * at ONE INSTANT, and the proof and the write are two separate round trips. A `$inc` issued at
   * that instant can commit arbitrarily later, after a successor has taken the row over, and an
   * unconditional one would then stack a second advance on top of the successor's own — moving a
   * fence out from under a live worker and failing its legitimate placement CAS. That is the exact
   * harm the confirm-renew exists to prevent, arriving through the write it was meant to protect.
   *
   * SO THE FILTER PINS THE GENERATION THIS WORKER READ. The claim itself cannot be a clause here:
   * `claimOwner` lives on `tenant_operations` and the epoch lives on `tenants`, two collections with
   * no transaction between them, so no single conditional write can span both. `provisioningEpoch`
   * is the closest thing on THIS collection to "the attempt I am giving up on is still the current
   * one", and unlike the lifecycle state it cannot legitimately miss for a worker whose generation
   * is still current — nothing else advances it, and it never goes backwards. The epoch therefore
   * advances AT MOST ONCE PER GENERATION, by a worker that observed that generation.
   *
   * A MISS DOES NOT MEAN THIS WORKER IS THE STALE ONE, and reading it that way stranded tenants.
   * Three causes reach the miss and only the first belongs to a stale worker: a successor really did
   * advance the epoch; a ZOMBIE's delayed `$inc` landed under a worker that still owns the claim;
   * or the row predates `provisioningEpoch` entirely, which fails closed and misses on EVERY attempt
   * for the life of the row (see `reserveCell`). Skipping the lifecycle move in all three left the
   * last two with a terminal operation over a tenant still reading `PROVISIONING` — the state the
   * operator inventory renders as work in progress (`ATTENTION_STATES` / `IN_FLIGHT_STATES` in
   * `tenant-inventory-workspace.tsx`). A tenant nobody is driving, displayed as being driven, with
   * no automatic recovery and nothing on any screen to say so.
   *
   * THE CLAIM SEPARATES THE CAUSES, so that is what is asked. A genuinely replaced worker has lost
   * it and writes nothing; a live one records the failure its attempt really suffered. Same
   * confirm-renew, same reason, as the one `reserveCell` makes before its own aggregate write —
   * chosen over keeping the operation reclaimable because it is one line against teaching
   * `failOperation` to overrule the step's own retryability verdict, which would give that verdict
   * two sources of truth. RESIDUE, and it is the same shape as everything else here: the confirm and
   * the lifecycle write are two round trips, so a takeover landing between them lets this worker
   * move a live successor's tenant to `failState`; the successor's next lifecycle-pinned CAS then
   * misses and its operation fails. One lost operation, the same ceiling as `reserveCell`'s (1).
   *
   * `isLegal...` here, not `assertLegal...`. Failure handling must not throw a second error on top
   * of the first: a tenant already sitting in PROVISIONING_FAILED has no legal edge back to itself,
   * and refusing to record the failure because of that would lose it entirely.
   *
   * Unlike `enterLifecycleState`, an unmatched CAS is deliberately not escalated. This is the path
   * that RECORDS a failure; throwing a divergence on top of it would lose the original one, and the
   * tenant having been moved by another writer does not make the failure less true. The operation
   * record the caller writes next is the durable statement either way.
   */
  private async abandonAttempt(
    operationId: string,
    tenant: TenantEntity | undefined,
    step: TenancyOperationStep | undefined,
    /** Will anything drive this operation again? See the republish at the end of this method. */
    terminal: boolean,
  ): Promise<void> {
    if (!tenant) return;
    await this.renewOrAbandon(operationId);

    const advanced = await this.tenantModel
      .updateOne(
        // `?? 0` for the same reason `reserveCell` uses it, and read its note before changing this.
        { id: tenant.id, provisioningEpoch: tenant.provisioningEpoch ?? 0 },
        { $inc: { provisioningEpoch: 1 } },
      )
      .exec();
    if ((advanced?.matchedCount ?? 0) !== 1) {
      this.logger.warn(
        `${TENANCY_OPERATION_ERROR_CODES.tenantStateDiverged}: worker ${this.workerId} could not advance the provisioning fence on tenant ${tenant.id} from generation ${tenant.provisioningEpoch ?? 0}; re-proving the claim before recording the failure`,
      );
      // Throws if the claim is gone, which is the only cause that must write nothing. A worker that
      // still owns the row goes on to record the failure, so the tenant is never left reading
      // `PROVISIONING` under a terminal operation. See this method's header.
      await this.renewOrAbandon(operationId);
    }

    if (!step?.failState) return;
    if (tenant.lifecycleState === step.failState) return;
    if (!isLegalLifecycleTransition(tenant.lifecycleState, step.failState)) return;
    let guard:MeasurementLifecycleGuard|undefined;
    if(tenant.lifecycleState==='ACTIVE'&&step.failState!=='ACTIVE'){
      const operation=await this.operationModel.findOne({operationId}).lean<TenantOperationEntity>().exec();
      if(!operation)throw new MeasurementPlanPending();
      guard=await this.guardMeasurementPlan(tenant,operation,'disabled');
      await this.renewOrAbandon(operationId);
    }
    const filter:Record<string,unknown>={id:tenant.id,lifecycleState:tenant.lifecycleState};
    if(guard){if(guard.legacy)filter.measurementPlanControl={$exists:false};
      else Object.assign(filter,{planId:tenant.planId,planRevision:tenant.planRevision,entitlementRevision:tenant.entitlementRevision,
        'measurementPlanControl.desired':guard.install,'measurementPlanControl.completedAck':guard.ack});}
    const failureTransition = await this.tenantModel
      .updateOne(
        filter,
        { $set: { lifecycleState: step.failState } },
      )
      .exec();
    if (guard && (failureTransition?.matchedCount ?? 0) !== 1) {
      throw new MeasurementPlanPending();
    }

    // THE FAILURE TRANSITION IS A LIFECYCLE MOVE TOO, AND ON A TERMINAL FAILURE NOTHING ELSE WILL
    // EVER PUBLISH IT.
    //
    // `drive`'s `step.enterState` block republishes for the reason in its own note: a lifecycle
    // state a consumer cannot see is a lifecycle state that never happened. This transition was left
    // out of that on the argument that `PROVISIONING_FAILED` moves nothing a consumer SERVES — true
    // of `reportCatalog`, false of `lifecycle`, which is the surface pack 06 WI-1 has the gateway
    // enforce on. And unlike the deletion chain, which nothing on this build can reach, EVERY
    // terminal failure of `tenant.create` reaches this line, and a terminally failed operation is
    // never claimed again — so without this the published catalog describes a dead half-built tenant
    // as `VALIDATING` or `PROVISIONING` until some unrelated tenant happens to be created.
    //
    // `terminal` ONLY, AND THAT IS A MEASUREMENT RATHER THAN A PREFERENCE. Publishing on a RETRYABLE
    // failure moves the tenant out of `PROVISIONING` and the retry moves it straight back, so each
    // attempt mints two revisions — and `project-catalog` exits on acknowledgements OF THE REVISION
    // IT PUBLISHED, so the target moves faster than a consumer polling every 30 s can follow. That
    // is precisely the treadmill the `re-driving project-catalog` test guards against, and it went
    // red when this republish was unconditional: an acknowledgement of revision 1 arrived against a
    // catalog already at 2, and the step reported `catalogAcksIncomplete` for ever. A retried
    // operation needs nothing from here anyway — its next drive's `enterState` republish carries it.
    //
    // SWALLOWED, unlike `drive`'s, and that asymmetry is deliberate. This is the path that RECORDS a
    // failure; letting a publish error escape here would replace the operation's real failure with
    // this one and lose it, which is the same reason the compare-and-set above is not escalated.
    //
    // SWALLOWED IS NOT THE SAME AS FORGOTTEN, though, and it used to be. A terminally failed
    // operation is never claimed again, so a publish that threw here was never retried by anything
    // and the catalogue stayed at the previous lifecycle state indefinitely. The flag hands it to
    // the poller — see `retryPendingCatalogPublish`.
    if (!terminal) return;
    try {
      await this.republishCatalog();
    } catch (error) {
      this.catalogRepublishPending = true;
      this.logger.warn(
        // `TenancyStepError`'s message IS its code (`super(code)`), so this names the cause without
        // guessing at one — the two publish failures are different problems.
        `${error instanceof Error ? error.message : 'unknown publish failure'}: worker ${this.workerId} moved tenant ${tenant.id} to ${step.failState} but could not republish the tenant catalog, so the published catalog still names its previous lifecycle state`,
      );
    }
  }

  private async failOperation(
    operation: TenantOperationEntity,
    step: TenancyOperationStep | undefined,
    tenant: TenantEntity | undefined,
    results: TenantOperationStepResultEntity[],
    now: Date,
    failure: { code: string; detailSafe?: string; retryable: boolean },
  ): Promise<TenancyEngineResult> {
    const budgetSpent = failure.retryable && operation.attemptCount >= MAX_ATTEMPTS;
    const retryable = failure.retryable && !budgetSpent;
    // Computed BEFORE the abandon rather than after it, because the abandon now needs the answer:
    // only a failure nothing will re-drive republishes the state it just wrote.
    try{await this.abandonAttempt(operation.operationId, tenant, step, !retryable);}
    catch(error){
      if(error instanceof MeasurementPlanPending&&step)return this.park(operation,step,results,now,TENANCY_OPERATION_STATES.waitingConfiguration);
      throw error;
    }
    const patch: Record<string, unknown> = {
      stepResults: results,
      // A retryable failure that ran out of attempts is recorded as exhausted, not as its last
      // transient cause: "IAM timed out" on a row nobody will ever retry again reads as a
      // problem that is still being worked on.
      failureCode: budgetSpent
        ? TENANCY_OPERATION_ERROR_CODES.attemptsExhausted
        : safeFailureCode(failure.code),
      failureDetailSafe: safeDetail(failure.detailSafe),
      $unset: { claimOwner: 1, claimExpiresAt: 1 },
    };
    if (retryable) {
      // IAM's backoff, same numbers: `live-reader-security-outbox.dispatcher.ts:165-168`.
      const bounded = Math.max(1, Math.min(16, operation.attemptCount));
      patch.state = TENANCY_OPERATION_STATES.pending;
      patch.nextAttemptAt = new Date(now.getTime() + Math.min(60_000, 250 * 2 ** (bounded - 1)));
    } else {
      patch.state = TENANCY_OPERATION_STATES.failed;
      (patch.$unset as Record<string, number>).nextAttemptAt = 1;
    }

    await this.writeProgress(operation.operationId, patch);
    return {
      status: 'failed',
      operationId: operation.operationId,
      ...(step ? { step: step.name } : {}),
      failureCode: patch.failureCode as string,
      retryable,
    };
  }

  /**
   * Every write after the claim carries `{ state: RUNNING, claimOwner: this.workerId }`.
   *
   * That filter is what makes "a second replica never double-drives a step" true for the WRITES
   * and not only for the claim: a worker whose lease expired mid-step, and whose row another
   * replica has since taken, cannot mark anything complete — its update matches nothing and this
   * throws. Copied from IAM's `markStreamPublished` / `markSignalingDrainedAndAcked`
   * (`live-reader-security-outbox.dispatcher.ts:138-163`), including the `modifiedCount !== 1`
   * assertion, which is the part that turns a silent no-op into a visible error.
   */
  private async writeProgress(operationId: string, patch: Record<string, unknown>): Promise<void> {
    const { $unset, $inc, ...set } = patch as {
      $unset?: Record<string, number>;
      $inc?: Record<string, number>;
    };
    const update: Record<string, unknown> = { $set: set };
    if ($unset) update.$unset = $unset;
    if ($inc) update.$inc = $inc;

    const result = await this.operationModel
      .updateOne(
        {
          operationId,
          state: TENANCY_OPERATION_STATES.running,
          claimOwner: this.workerId,
        },
        update,
      )
      .exec();
    if ((result?.modifiedCount ?? 0) !== 1) {
      throw new Error(TENANCY_OPERATION_ERROR_CODES.claimLost);
    }
  }
}

/**
 * Replace-or-append by step name, computed in memory and written with a single `$set`.
 *
 * Mongo cannot `$pull` and `$push` the same array in one update, and only the claim holder may
 * write the row at all, so an in-memory recompute is both correct and one round trip. It also
 * means a re-run of a crashed step OVERWRITES its stale RUNNING record instead of appending a
 * second entry for the same step, which would make the timeline read as two attempts of different
 * steps.
 */
export function upsertStepResult(
  results: readonly TenantOperationStepResultEntity[],
  next: TenantOperationStepResultEntity,
): TenantOperationStepResultEntity[] {
  const cleaned: TenantOperationStepResultEntity = {
    step: next.step,
    startedAt: next.startedAt,
    state: next.state,
    ...(next.completedAt ? { completedAt: next.completedAt } : {}),
    ...(next.detailSafe ? { detailSafe: next.detailSafe } : {}),
    ...(next.evidenceRefs ? { evidenceRefs: next.evidenceRefs } : {}),
  };
  const index = results.findIndex((entry) => entry.step === next.step);
  if (index === -1) return [...results, cleaned];
  const copy = [...results];
  copy[index] = cleaned;
  return copy;
}

/**
 * An error we did not author gets a generic code and NO detail from its message.
 *
 * `TenancyStepError` is the only path by which a step's own words reach the record, and those
 * words are code tokens this file wrote. Anything else — a driver error, a vendor SDK throw — is
 * assumed to quote the request that caused it.
 *
 * The `code` a 409 body carries is likewise somebody else's string, so it is proposed here and
 * ratified by `safeFailureCode` on the way to the record, not trusted on arrival.
 */
export function toStepFailure(
  error: unknown,
  attemptCount: number,
): { code: string; detailSafe?: string; retryable: boolean; authored: boolean } {
  if (error instanceof TenancyStepError) {
    return {
      code: error.code,
      detailSafe: error.detailSafe,
      retryable: error.retryable,
      // WE threw this, so its code is ours to act on. See `drive`'s park branch: a disposition that
      // costs an operation nothing and re-runs it forever must never be selectable by a code lifted
      // off somebody else's 409 body.
      authored: true,
    };
  }
  const isConflict =
    typeof (error as { getStatus?: () => number })?.getStatus === 'function' &&
    (error as { getStatus: () => number }).getStatus() === 409;
  return {
    code: isConflict
      ? ((error as { getResponse?: () => { code?: string } }).getResponse?.()?.code ??
        TENANCY_OPERATION_ERROR_CODES.unexpectedStepError)
      : TENANCY_OPERATION_ERROR_CODES.unexpectedStepError,
    // Deliberately no `detailSafe`. An illegal-transition conflict is not retryable: the machine
    // refused the edge, and it will refuse it again with the same inputs forever.
    retryable: !isConflict && attemptCount < MAX_ATTEMPTS,
    authored: false,
  };
}
