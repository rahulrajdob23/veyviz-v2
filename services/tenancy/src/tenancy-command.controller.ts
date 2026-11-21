import { BadRequestException, Controller, UseGuards } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import {
  TENANT_CAPABILITIES_INTERNAL_COMMANDS,
  tenantCapabilitiesRequestSchema,
  type TenantCapabilitiesResult,
  type TenancyTenantCreateInput,
} from '@veyviz/contracts';
import { MeasurementPlanWithdrawRequestSchema, MeasurementPlanReleaseHoldRequestSchema } from '@veyviz/contracts/dist/measurement-plan-control-v1';
import { TENANT_ID_PATTERN, TENANT_SLUG_PATTERN } from './models/tenant.model';
import { requireOperatorAssertion } from './operator-assertion';
import { PlatformCommandGuard } from './platform-command.guard';
import { TENANCY_ERROR_CODES, TenancyService } from './tenancy.service';
import { TenantCatalogService } from './catalog/tenant-catalog.service';

type TenancyCommandMessage = Partial<Record<string, unknown>>;

/**
 * Pack 05 WI-1's operator permission for approving a tenant, and the string the gateway must name
 * in the assertion it mints. A literal rather than an import: `CANONICAL_PERMISSION_CATALOG` holds
 * the resource and the action as separate array entries, so importing it would rebuild this exact
 * string rather than check it. `tools/contracts/tenancy-contract-set.test.mjs` pins the flattened
 * key in a `deepEqual`, so a rename in the catalog turns a gate red rather than going unnoticed.
 */
const PLATFORM_TENANT_APPROVE_PERMISSION = 'platform.tenants.approve';

/**
 * The operator permission for BOTH lifecycle directions, and one key rather than two.
 *
 * `CANONICAL_PERMISSION_CATALOG` declares `platform.tenants: ['view', 'create', 'approve',
 * 'suspend', 'delete']` — there is no `reactivate` action, and inventing one here would ship a
 * command gated on a key nothing seeds anywhere, so reactivate would be refused for every operator
 * on every cell. That is strictly worse than the alternative it would be protecting against, which
 * is that an operator able to STOP a customer's service is also able to start it again — the less
 * dangerous of the two directions, and useless to an attacker who already holds the other.
 *
 * A literal for the same reason `PLATFORM_TENANT_APPROVE_PERMISSION` is one: the catalog holds the
 * resource and the action as separate array entries, so importing it would rebuild this string
 * rather than check it. `tools/contracts/tenancy-contract-set.test.mjs` pins the flattened key.
 */
const PLATFORM_TENANT_SUSPEND_PERMISSION = 'platform.tenants.suspend';

/**
 * The two RECOVERY permissions, and they are two different keys because they are two different
 * powers.
 *
 * `platform.operations.retry` is the catalogue's own name for re-driving an operation — it is declared
 * under `platform.operations`, not under `platform.tenants`, and nothing enforced it until now. It
 * costs a customer nothing: the worst a retry does is re-run a converge.
 *
 * `platform.tenants.delete` is the catalogue's most consequential platform key and, until now, gated
 * a route that did not exist — `operator-realm-bootstrap.service.ts` withheld it in as many words,
 * because granting a key with no route behind it is a grant nobody asked for. The route exists as of
 * this lane, so the grant is now owed, and both sides land in one commit: a spec derives the operator
 * grant from the routes the gateway actually registers and asserts SET EQUALITY, so an enforced key
 * with no grant (a button that 403s) and a granted key with no route (an unasked-for power) are both
 * red.
 *
 * NOT FOLDED INTO ONE KEY. An operator who may retry a stuck customer is not thereby an operator who
 * may request a live customer's deletion, and the catalogue already draws that line — reusing
 * `suspend` for delete, the way `reactivate` reuses it, would be wrong for exactly the reason that
 * one is right: suspend and reactivate are inverses of one another, so holding one and not the other
 * buys an attacker nothing. Deletion has no inverse.
 */
const PLATFORM_OPERATION_RETRY_PERMISSION = 'platform.operations.retry';
const PLATFORM_TENANT_DELETE_PERMISSION = 'platform.tenants.delete';
const PLATFORM_TENANT_PURGE_PERMISSION = 'platform.tenants.purge';

/**
 * THE THIRD RECOVERY POWER, AND IT IS THE ONLY ONE THAT DECIDES SOMETHING ABOUT A CUSTOMER RATHER
 * THAN RE-RUNNING SOMETHING.
 *
 * `platform.tenants.verify` gates accepting a customer whose verification could not be completed. Its
 * own key rather than `platform.operations.retry` because the two acts are not the same size: a retry
 * asks the machine to check again, and this one records the answer the machine could not give. An
 * operator entitled to press "try again" is not thereby entitled to say "call it verified".
 *
 * Not `platform.break_glass.execute` either, which was the obvious candidate and is wrong: the
 * operator realm deliberately holds NO break-glass key (`operator-realm-bootstrap.service.spec.ts`
 * asserts its absence by name), and one route needing an override is not a reason to hand the account
 * the whole emergency block.
 */
const PLATFORM_TENANT_VERIFY_PERMISSION = 'platform.tenants.verify';

/**
 * The operator permission for composing a customer's modules (owner decision D15).
 *
 * `platform.entitlements.manage` is the catalogue's own existing key for this — pack 13 §3 already
 * says a plan is "editable only by `platform.entitlements.manage` through the operator portal", and
 * a composition is the per-customer half of the same authority. NOT `platform.tenants.suspend` or
 * any other key that happens to be granted: deciding what a customer is sold is not a lifecycle act,
 * and D15a makes it decide what that customer's own administrator may hand out.
 *
 * A literal for the same reason the others here are: the catalog holds the resource and the action
 * as separate array entries, so importing it would rebuild this string rather than check it.
 */
const PLATFORM_ENTITLEMENTS_MANAGE_PERMISSION = 'platform.entitlements.manage';

/** The tenant slug echoed back to confirm a dangerous deletion. Bounded like every wire string. */
const MAX_CONFIRM_SLUG_LENGTH = 63;

/**
 * The wire bounds on a composition.
 *
 * The count ceiling is not a business rule — the service refuses anything that is not a sellable
 * pack, and there are six of those today — it is the bound that stops an unbounded array reaching a
 * `Set` and a Mongo document. Generous enough that it can never refuse a real composition, small
 * enough that it is not a memory lever.
 *
 * `MAX_MODULE_ID_LENGTH` matches `entitlementKeySchema`'s own ceiling in `libs/contracts`, restated
 * here for the reason every bound on this controller is restated: the gateway is not the only
 * possible caller, and a bound that exists only in front of one door is not a bound.
 */
const MAX_COMPOSED_MODULES = 64;
const MAX_MODULE_ID_LENGTH = 128;

/**
 * The two caller-authored strings a lifecycle command carries, bounded HERE.
 *
 * They match the gateway DTO's bounds, and the duplication is deliberate in the same way the id
 * grammar's is: the gateway is not the only possible caller of an internal command, and a bound that
 * exists only in front of one door is not a bound. `idempotencyKey` reaches a Mongo query, so its
 * ceiling is the load-bearing one; `reason` is persisted onto a cross-tenant operation row.
 */
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;
const MAX_REASON_LENGTH = 1000;

/**
 * Every command on this controller is platform-scope and internal-only. Both checks are the
 * class-level guard's, not each handler's, so a handler added by a later work item cannot be
 * written without them. See `platform-command.guard.ts` for why health is exempt.
 */
@UseGuards(PlatformCommandGuard)
@Controller()
export class TenancyCommandController {
  constructor(
    private readonly tenancyService: TenancyService,
    private readonly catalog: TenantCatalogService,
  ) {}

  /**
   * Pack 03 WI-4's read: the versioned runtime catalog every product surface is meant to replace
   * its deploy-time env JSON with.
   *
   * NO PAYLOAD IS READ AT ALL, and that is the whole handler. The class guard has already proved
   * the internal token and pinned `tenantId` to the platform literal, and the document is global —
   * there is no per-caller narrowing to get wrong, and adding a filter parameter would create one.
   *
   * `null` when nothing has been published is passed through deliberately rather than defaulted to
   * an empty document: a consumer reads it as "keep the fallback you booted with", and an empty
   * document as "this platform serves nobody". See `TenantCatalogService.current`.
   */
  @MessagePattern({ cmd: 'tenancy.catalog.get' })
  async catalogGet() {
    return this.catalog.current();
  }

  @MessagePattern({ cmd: TENANT_CAPABILITIES_INTERNAL_COMMANDS.current })
  async currentCapabilities(@Payload() payload: TenancyCommandMessage): Promise<TenantCapabilitiesResult> {
    const request = tenantCapabilitiesRequestSchema.safeParse(payload);
    if (!request.success) {
      throw new BadRequestException('Current capabilities require a bounded realm and platform scope');
    }
    return this.tenancyService.readCurrentCapabilities(request.data.realm);
  }

  @MessagePattern({ cmd: 'tenancy.tenant.list' })
  async tenantList() {
    return this.tenancyService.listTenants();
  }

  @MessagePattern({ cmd: 'tenancy.tenant.get' })
  async tenantGet(@Payload() payload: TenancyCommandMessage) {
    const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
    if (!id) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: 'tenancy.tenant.get requires a tenant aggregate id',
      });
    }
    return this.tenancyService.getTenant(id);
  }

  /**
   * Pack 03 step 2's operator approval — the write that lets `await-approval` stop parking.
   *
   * TWO CHECKS, AND THEY ANSWER DIFFERENT QUESTIONS. `PlatformCommandGuard` has already proved the
   * CALLER SERVICE: the shared internal token, and a payload `tenantId` pinned to the platform
   * literal, so the tenant being approved can only ever be named by `id` and a customer tenant
   * cannot approve itself. That is service authentication. It says nothing about which HUMAN asked.
   *
   * `requireOperatorAssertion` answers that second question, and it is the reason `actorId` is gone
   * from this payload. An earlier shape took the approver's name from the caller — so anything
   * across the internal boundary holding the one shared token (a gateway bug, a compromised gateway
   * pod, a cell deployed without the intended NetworkPolicy) could approve any tenant and choose
   * the name recorded against it. `approvedBy` is the only durable record that a human authorised a
   * provision; a value the caller invents is not that record. It now comes from a signed, expiring
   * assertion bound to this command, to `platform.tenants.approve`, and to THIS tenant id.
   *
   * ORDER IS LOAD-BEARING: `id` is parsed first because the assertion is verified AGAINST it, and
   * the service is not reached on any refusal path — a rejected approval performs no Mongo read and
   * no Mongo write.
   *
   * AND IT IS CHECKED AGAINST THE CANONICAL GRAMMAR, not merely for being non-blank. The aggregate
   * id the store will hold is `TENANT_ID_PATTERN` (lowercase UUID) and nothing else, so anything
   * outside it cannot name a tenant that exists — an oversized or malformed string reaching Mongo
   * is a query nobody can answer, and an UPPERCASE one would be a second spelling of a real id
   * that the assertion is then bound to. The grammar is imported from the model rather than
   * restated, so the wire and the store cannot disagree about what an id is.
   */
  @MessagePattern({ cmd: 'tenancy.tenant.approve' })
  async tenantApprove(@Payload() payload: TenancyCommandMessage) {
    const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
    if (!TENANT_ID_PATTERN.test(id)) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: 'tenancy.tenant.approve requires a tenant aggregate id',
      });
    }
    const { actorId } = requireOperatorAssertion(payload, {
      command: 'tenancy.tenant.approve',
      permission: PLATFORM_TENANT_APPROVE_PERMISSION,
      targetTenantId: id,
    });
    return this.tenancyService.approveTenant(id, actorId);
  }

  /**
   * Pack 06 WI-3's two lifecycle writes. Register item T2-2 — until these landed, the operator
   * console was read-only end to end and a customer could be stopped only by editing the database.
   *
   * BOTH GO THROUGH ONE PRIVATE METHOD, and that is not tidiness. The four things that make these
   * commands safe — the id grammar, the assertion binding, the key bound, and taking `actorId` from
   * the VERIFIED claims rather than from the payload — have to be identical on both directions, and
   * two copies is one place for a later edit to land on only one of them. The single difference is
   * the command string, and it is the argument.
   *
   * THE ASSERTION IS BOUND TO THE COMMAND, so a suspend ticket cannot drive a reactivate: the
   * verifier compares `purpose` for equality against the command name. The two share a PERMISSION
   * (see `PLATFORM_TENANT_SUSPEND_PERMISSION`) and do not share a ticket.
   */
  @MessagePattern({ cmd: 'tenancy.tenant.suspend' })
  async tenantSuspend(@Payload() payload: TenancyCommandMessage) {
    return this.lifecycleCommand(
      'tenancy.tenant.suspend',
      payload,
      (id, input) => this.tenancyService.suspendTenant(id, input),
      PLATFORM_TENANT_SUSPEND_PERMISSION,
    );
  }

  @MessagePattern({ cmd: 'tenancy.measurement-ai-plan.withdraw.v1' })
  async measurementPlanWithdraw(@Payload() payload:TenancyCommandMessage){
    return this.measurementPlanCommand('tenancy.measurement-ai-plan.withdraw.v1',payload,false);
  }

  @MessagePattern({ cmd: 'tenancy.measurement-ai-plan.release-hold.v1' })
  async measurementPlanReleaseHold(@Payload() payload:TenancyCommandMessage){
    return this.measurementPlanCommand('tenancy.measurement-ai-plan.release-hold.v1',payload,true);
  }

  private async measurementPlanCommand(command:string,payload:TenancyCommandMessage,release:boolean){
    if(!payload||typeof payload!=='object'||Array.isArray(payload))
      throw new BadRequestException({code:TENANCY_ERROR_CODES.invalidRequest,message:'invalid measurement plan operation'});
    const {tenantId:_tenantId,internalToken:_internalToken,operatorAssertion:_operatorAssertion,...body}=payload;
    const parsed=(release?MeasurementPlanReleaseHoldRequestSchema:MeasurementPlanWithdrawRequestSchema).safeParse(body);
    if(!parsed.success||!TENANT_ID_PATTERN.test(parsed.data.targetTenantId))throw new BadRequestException({code:TENANCY_ERROR_CODES.invalidRequest,message:'invalid measurement plan operation'});
    const {targetTenantId:id,idempotencyKey}=parsed.data;
    let expectedHold:{withdrawOperationId:string;disabledGeneration:number}|undefined;
    if(release){
      const detail=MeasurementPlanReleaseHoldRequestSchema.parse(body);
      expectedHold={withdrawOperationId:detail.expectedWithdrawOperationId,disabledGeneration:detail.expectedDisabledGeneration};
    }
    const {actorId}=requireOperatorAssertion(payload,{command,permission:PLATFORM_ENTITLEMENTS_MANAGE_PERMISSION,targetTenantId:id});
    return this.tenancyService.openMeasurementPlanOperation(id,{idempotencyKey,actorId,...(expectedHold?{expectedHold}:{})});
  }

  @MessagePattern({ cmd: 'tenancy.tenant.reactivate' })
  async tenantReactivate(@Payload() payload: TenancyCommandMessage) {
    return this.lifecycleCommand(
      'tenancy.tenant.reactivate',
      payload,
      (id, input) => this.tenancyService.reactivateTenant(id, input),
      PLATFORM_TENANT_SUSPEND_PERMISSION,
    );
  }

  /**
   * Request a customer's deletion. It goes through `lifecycleCommand` because every safety property a
   * suspension needs is a property a deletion needs, and only ONE thing is added: the confirmation.
   *
   * `confirmSlug` IS BOUNDED AND PARSED HERE, and its rule is enforced in the service. That split is
   * the same one the id grammar already uses: the wire bound belongs at the door, because an
   * unbounded caller-controlled string must not reach a comparison or a Mongo query even on a request
   * about to be refused — and the DECISION (which lifecycle states require it) belongs where the
   * tenant is read, because the door cannot know the tenant's state or its slug.
   *
   * It is NOT defaulted, NOT trimmed into existence, and an empty string reaches the service as
   * absent. A blank confirmation is no confirmation, and folding it to `undefined` here is what makes
   * `confirmSlug: '   '` refused for a live customer rather than accepted as "supplied".
   *
   * A SEPARATE PERMISSION FROM SUSPEND, deliberately — see `PLATFORM_TENANT_DELETE_PERMISSION`. And a
   * separate assertion purpose, so a suspend ticket cannot drive a delete: `lifecycleCommand` binds
   * the assertion to the command name it is given, which is this method's whole reason for passing
   * the permission as an argument rather than inheriting it.
   */
  @MessagePattern({ cmd: 'tenancy.tenant.delete' })
  async tenantDelete(@Payload() payload: TenancyCommandMessage) {
    const rawConfirm = typeof payload?.confirmSlug === 'string' ? payload.confirmSlug.trim() : '';
    if (rawConfirm.length > MAX_CONFIRM_SLUG_LENGTH) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: `tenancy.tenant.delete confirmSlug must be at most ${MAX_CONFIRM_SLUG_LENGTH} characters`,
      });
    }
    return this.lifecycleCommand(
      'tenancy.tenant.delete',
      payload,
      (id, input) =>
        this.tenancyService.deleteTenant(id, {
          ...input,
          ...(rawConfirm ? { confirmSlug: rawConfirm } : {}),
        }),
      PLATFORM_TENANT_DELETE_PERMISSION,
    );
  }

  /** Current owner authority comes from the stored purge phase and approving operator, not payload claims. */
  @MessagePattern({ cmd: 'tenancy.tenant.purge_authorize_owner' })
  async tenantPurgeAuthorizeOwner(@Payload() payload: TenancyCommandMessage) {
    const targetTenantId = payload?.targetTenantId;
    const purgeId = payload?.purgeId;
    const owner = payload?.owner;
    if (payload?.tenantId !== 'platform' || (owner !== 'recordings' && owner !== 'alerts' && owner !== 'forensics') ||
        typeof targetTenantId !== 'string' || !TENANT_SLUG_PATTERN.test(targetTenantId) ||
        typeof purgeId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(purgeId) ||
        typeof payload?.internalToken !== 'string' || !payload.internalToken.trim()) {
      throw new BadRequestException({ code: TENANCY_ERROR_CODES.invalidRequest });
    }
    return this.tenancyService.authorizeOwnerPurge({
      tenantId: 'platform', targetTenantId, purgeId, owner, internalToken: payload.internalToken,
    });
  }

  @MessagePattern({ cmd: 'tenancy.tenant.recording_write_authorize' })
  async tenantRecordingWriteAuthorize(@Payload() payload: TenancyCommandMessage) {
    if (payload?.tenantId !== 'platform' || typeof payload?.targetTenantId !== 'string' ||
        !TENANT_SLUG_PATTERN.test(payload.targetTenantId) || typeof payload?.internalToken !== 'string' ||
        !payload.internalToken.trim()) throw new BadRequestException({ code: TENANCY_ERROR_CODES.invalidRequest });
    return this.tenancyService.authorizeRecordingWrite({
      tenantId: 'platform', targetTenantId: payload.targetTenantId, internalToken: payload.internalToken,
    });
  }

  /** Physical purge requires its own target-bound assertion, typed confirmation and second person. */
  @MessagePattern({ cmd: 'tenancy.tenant.purge' })
  async tenantPurge(@Payload() payload: TenancyCommandMessage) {
    const confirmSlug = typeof payload?.confirmSlug === 'string' ? payload.confirmSlug.trim() : '';
    if (!confirmSlug || confirmSlug.length > MAX_CONFIRM_SLUG_LENGTH) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: `tenancy.tenant.purge requires confirmSlug of at most ${MAX_CONFIRM_SLUG_LENGTH} characters`,
      });
    }
    const reason = typeof payload?.reason === 'string' ? payload.reason.trim() : '';
    if (!reason || reason.length > MAX_REASON_LENGTH) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: `tenancy.tenant.purge requires a reason of at most ${MAX_REASON_LENGTH} characters`,
      });
    }
    return this.lifecycleCommand(
      'tenancy.tenant.purge',
      payload,
      // `reason` is passed explicitly rather than taken from `input`. `lifecycleCommand` treats it as
      // optional and omits an empty one, which is right for every other command here and would make
      // this call site's required field silently absent if it were merely inherited.
      (id, input) => this.tenancyService.purgeTenant(id, { ...input, confirmSlug, reason }),
      PLATFORM_TENANT_PURGE_PERMISSION,
    );
  }

  /**
   * Re-drive the tenant's newest operation — the command whose absence made a failed provision
   * permanent.
   *
   * IT DOES NOT GO THROUGH `lifecycleCommand`, and the difference is exactly one field: there is no
   * idempotency key to bound, because a retry opens no operation. It re-arms the row already there,
   * so there is no second document a key could deduplicate; the idempotency is the compare-and-set on
   * `state: FAILED` in `retryOperation`. Routing it through the shared method would have meant either
   * inventing a key the caller cannot use for anything or making the key optional there, and an
   * optional idempotency key on a method whose other two callers require one is how one of them
   * quietly stops requiring it.
   *
   * THE ORDER IS THE SAME ORDER, and it is load-bearing for the same reason: `id` is parsed against
   * the canonical grammar first, because the assertion is verified AGAINST it — a ticket minted for
   * tenant A must not be usable at tenant B. The service is not reached on any refusal path, so a
   * rejected retry performs no read and no write.
   *
   * `reason` is bounded and OPTIONAL, exactly as it is on the lifecycle commands, and it is the one
   * caller-authored string here that reaches the record. IT DID NOT, AND THAT WAS THE FINDING: this
   * paragraph asserted it while the call below passed `{ actorId }` alone, so the string was validated
   * by the gateway schema, by the wire type and by the bound six lines down, and then dropped. It is
   * stored as `retryReason` — its own field, because `reason` holds the words of whoever OPENED the
   * operation and a re-drive must not overwrite them.
   */
  @MessagePattern({ cmd: 'tenancy.tenant.retry' })
  async tenantRetry(@Payload() payload: TenancyCommandMessage) {
    const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
    if (!TENANT_ID_PATTERN.test(id)) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: 'tenancy.tenant.retry requires a tenant aggregate id',
      });
    }
    const reason = typeof payload?.reason === 'string' ? payload.reason.trim() : '';
    if (reason.length > MAX_REASON_LENGTH) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: `tenancy.tenant.retry reason must be at most ${MAX_REASON_LENGTH} characters`,
      });
    }
    const { actorId } = requireOperatorAssertion(payload, {
      command: 'tenancy.tenant.retry',
      permission: PLATFORM_OPERATION_RETRY_PERMISSION,
      targetTenantId: id,
    });
    return this.tenancyService.retryOperation(id, { actorId, ...(reason ? { reason } : {}) });
  }

  /**
   * A named operator accepts a customer whose verification could not be completed.
   *
   * SEPARATE FROM RETRY, AND THE PERMISSION IS THE ARGUMENT. A retry re-runs a converge and costs a
   * customer nothing, which is why `platform.operations.retry` gates it. This one records a customer
   * as good on a human's word instead of on a machine check, so it carries its own key
   * (`platform.tenants.verify`) and its own assertion purpose — an operator who may re-drive an
   * operation does not thereby acquire the power to wave a verification through, and a retry ticket
   * cannot drive an acceptance.
   *
   * `reason` IS REQUIRED HERE, alone on this controller. Every other command treats it as optional
   * because the act itself is the record; here the act is "I decided this without evidence", and a
   * decision like that with no stated reason is an audit row that answers nothing. Bounded by the same
   * `MAX_REASON_LENGTH` as the rest, because the bound belongs at the door either way.
   *
   * NO IDEMPOTENCY KEY, exactly as the retry has none and for the same reason: it opens no operation,
   * it re-arms the one already on the tenant. Its idempotency is the compare-and-set on the parked
   * state.
   */
  @MessagePattern({ cmd: 'tenancy.tenant.accept-verification' })
  async tenantAcceptVerification(@Payload() payload: TenancyCommandMessage) {
    const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
    if (!TENANT_ID_PATTERN.test(id)) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: 'tenancy.tenant.accept-verification requires a tenant aggregate id',
      });
    }
    const reason = typeof payload?.reason === 'string' ? payload.reason.trim() : '';
    if (!reason || reason.length > MAX_REASON_LENGTH) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: `tenancy.tenant.accept-verification requires a reason of at most ${MAX_REASON_LENGTH} characters`,
      });
    }
    const { actorId } = requireOperatorAssertion(payload, {
      command: 'tenancy.tenant.accept-verification',
      permission: PLATFORM_TENANT_VERIFY_PERMISSION,
      targetTenantId: id,
    });
    return this.tenancyService.acceptVerification(id, { actorId, reason });
  }

  /**
   * ORDER IS LOAD-BEARING, and it is the same order `tenantApprove` uses one method up.
   *
   * `id` is parsed first because the assertion is verified AGAINST it — a ticket minted for tenant A
   * must not be usable at tenant B, and it can only be checked once we know which id this call
   * names. The key is bounded before the assertion too, so an unbounded caller-controlled string
   * never reaches a Mongo query even on a request that is about to be refused. The service is not
   * reached on any refusal path: a rejected suspend performs no read and no write.
   *
   * `reason` is bounded and OPTIONAL, and it is the one caller-authored string that reaches the
   * operation record. It is not `detailSafe` — that field is a closed vocabulary because it is
   * emitted by steps; `reason` is an operator's own words about why they stopped a customer, which
   * is exactly what an audit row should carry. The bound is what keeps it a sentence.
   */
  private async lifecycleCommand(
    command:
      | 'tenancy.tenant.suspend'
      | 'tenancy.tenant.reactivate'
      | 'tenancy.tenant.delete'
      | 'tenancy.tenant.purge',
    payload: TenancyCommandMessage,
    run: (
      id: string,
      input: { idempotencyKey: string; actorId: string; reason?: string },
    ) => Promise<unknown>,
    /**
     * Every lifecycle command supplies its own canonical permission. The command is bound
     * separately, so neither a shared lifecycle key nor an offboarding ticket authorizes purge.
     */
    permission: string,
  ) {
    const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
    if (!TENANT_ID_PATTERN.test(id)) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: `${command} requires a tenant aggregate id`,
      });
    }
    const idempotencyKey =
      typeof payload?.idempotencyKey === 'string' ? payload.idempotencyKey.trim() : '';
    if (!idempotencyKey || idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: `${command} requires an idempotency key of at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters`,
      });
    }
    const reason = typeof payload?.reason === 'string' ? payload.reason.trim() : '';
    if (reason.length > MAX_REASON_LENGTH) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: `${command} reason must be at most ${MAX_REASON_LENGTH} characters`,
      });
    }

    const { actorId } = requireOperatorAssertion(payload, {
      command,
      permission,
      targetTenantId: id,
    });
    return run(id, { idempotencyKey, actorId, ...(reason ? { reason } : {}) });
  }

  /**
   * D15's Plan & Features read. Same id grammar as every other single-tenant command; no assertion,
   * because it decides nothing about a customer — the gateway's `platform.tenants.view` decides who
   * may look, and this is the same class of read as `tenancy.tenant.get`.
   */
  @MessagePattern({ cmd: 'tenancy.tenant.plan-features.get' })
  async tenantPlanFeaturesGet(@Payload() payload: TenancyCommandMessage) {
    const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
    if (!TENANT_ID_PATTERN.test(id)) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: 'tenancy.tenant.plan-features.get requires a tenant aggregate id',
      });
    }
    return this.tenancyService.readPlanFeatures(id);
  }

  /**
   * D15's compose — the operator choosing one customer's modules.
   *
   * IT TAKES AN OPERATOR ASSERTION. It is not a lifecycle command (it opens no operation, and it
   * carries no idempotency key because the composition IS the request: sending the same array twice
   * is the same end state, and the revision fence refuses the second one anyway). But the `actorId`
   * it records is exactly the kind of value `TenancyTenantApproveRequest` explains must never come
   * from the caller — composing a customer decides what they are sold and, through D15a's fence,
   * what their own administrator may hand out inside their tenant.
   *
   * THE MODULE ARRAY IS BOUNDED AND TYPE-CHECKED AT THE DOOR, like every wire string on this
   * controller. The DECISION about which ids are sellable belongs in the service, next to the
   * catalogue that answers it; the door's job is that an unbounded caller-controlled array of
   * unbounded strings does not reach a `Set` or a Mongo write even on a request about to be refused.
   */
  @MessagePattern({ cmd: 'tenancy.tenant.modules.compose' })
  async tenantModulesCompose(@Payload() payload: TenancyCommandMessage) {
    const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
    if (!TENANT_ID_PATTERN.test(id)) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: 'tenancy.tenant.modules.compose requires a tenant aggregate id',
      });
    }
    const raw = payload?.moduleSet;
    if (
      !Array.isArray(raw) ||
      raw.length > MAX_COMPOSED_MODULES ||
      !raw.every(
        (entry) =>
          typeof entry === 'string' && entry.length > 0 && entry.length <= MAX_MODULE_ID_LENGTH,
      )
    ) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: `tenancy.tenant.modules.compose requires a moduleSet of at most ${MAX_COMPOSED_MODULES} module ids`,
      });
    }
    const expectedModuleRevision = payload?.expectedModuleRevision;
    // REQUIRED AND NOT DEFAULTED. A missing expectation defaulted to 0 would pass the fence on every
    // never-composed customer and fail it on every composed one — a coin toss dressed as a
    // concurrency check. A caller that cannot say which revision it read has not read one.
    if (
      typeof expectedModuleRevision !== 'number' ||
      !Number.isInteger(expectedModuleRevision) ||
      expectedModuleRevision < 0
    ) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message:
          'tenancy.tenant.modules.compose requires the expectedModuleRevision the composition was read at',
      });
    }

    const { actorId } = requireOperatorAssertion(payload, {
      command: 'tenancy.tenant.modules.compose',
      permission: PLATFORM_ENTITLEMENTS_MANAGE_PERMISSION,
      targetTenantId: id,
    });
    return this.tenancyService.composeModules(id, {
      moduleSet: raw as string[],
      expectedModuleRevision,
      actorId,
    });
  }

  /**
   * Pack 01 WI-3: accepts and returns `{ tenantId, operationId, state }`. It does not provision.
   *
   * The class guard has already refused a caller with no internal token and a payload whose
   * `tenantId` is not the platform literal, so the body starts at "the intent is well formed?" —
   * which is `normalizeCreateInput`'s question, not this method's.
   */
  @MessagePattern({ cmd: 'tenancy.tenant.create' })
  async tenantCreate(@Payload() payload: TenancyCommandMessage) {
    return this.tenancyService.createTenant(payload as unknown as TenancyTenantCreateInput);
  }

  /**
   * `operationId` is checked against the canonical grammar, not merely for being non-blank, for
   * the same reason `tenantApprove` does: it is minted via `randomUUID()` (see
   * `tenancy.service.ts#createTenant`), so `TENANT_ID_PATTERN` is exactly the id space the store
   * can hold, and anything outside it cannot name an operation that exists.
   */
  @MessagePattern({ cmd: 'tenancy.operation.get' })
  async operationGet(@Payload() payload: TenancyCommandMessage) {
    const operationId = typeof payload?.operationId === 'string' ? payload.operationId.trim() : '';
    if (!TENANT_ID_PATTERN.test(operationId)) {
      throw new BadRequestException({
        code: TENANCY_ERROR_CODES.invalidRequest,
        message: 'tenancy.operation.get requires an operation id',
      });
    }
    return this.tenancyService.getOperation(operationId);
  }

  /**
   * `forTenantId` narrows the platform-wide timeline to one customer tenant; it is a filter, not
   * the calling tenant — the envelope `tenantId` stays pinned to the platform literal by the class
   * guard. Absent, the full platform-wide timeline is returned.
   *
   * CHECKED AGAINST THE GRAMMAR, not merely for being non-blank (RCA class 2). Any other non-blank
   * string reaches Mongo, matches nothing and comes back as a successful `[]` — so "the id you gave
   * me cannot name a tenant" and "this tenant has genuinely done nothing" become the same answer,
   * and a console showing an empty timeline cannot tell which it is looking at. `not-a-tenant`,
   * an uppercase spelling of a real id, and a 10,000-character string all resolve here instead.
   */
  @MessagePattern({ cmd: 'tenancy.operation.list' })
  async operationList(@Payload() payload: TenancyCommandMessage) {
    const raw = payload?.forTenantId;
    let forTenantId: string | undefined;
    if (raw !== undefined) {
      if (typeof raw !== 'string' || !TENANT_ID_PATTERN.test(raw.trim())) {
        throw new BadRequestException({
          code: TENANCY_ERROR_CODES.invalidRequest,
          message:
            'tenancy.operation.list forTenantId, when present, must be a tenant aggregate id',
        });
      }
      forTenantId = raw.trim();
    }
    return this.tenancyService.listOperations(forTenantId);
  }
}
