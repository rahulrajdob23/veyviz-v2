import {
  BadGatewayException,
  ForbiddenException,
  HttpException,
  Injectable,
  OnModuleDestroy,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import {
  CircuitBreaker,
  executeInternalRpc,
  InternalRpcCircuitOpenError,
  InternalRpcError,
  toRpcErrorEnvelope,
  type InternalRpcRequest,
  type InternalRpcTransport,
  type RpcTimeoutPolicy,
} from '@veyviz/internal-rpc';
import {
  PLATFORM_TENANT_ID,
  type TenancyOperationAccepted,
  type TenancyOperationRecord,
  type TenancyTenantApproveRequest,
  type TenancyTenantCreateInput,
  type TenancyTenantAcceptVerificationRequest,
  type TenancyTenantDeleteRequest,
  type TenancyTenantGetRequest,
  type TenancyTenantLifecycleRequest,
  type TenancyOperationGetRequest,
  type TenancyTenantListRequest,
  type TenancyTenantModulesComposeRequest,
  type TenancyTenantPlanFeaturesRequest,
  type TenancyTenantPurgeRequest,
  type TenancyTenantRecord,
  type TenancyTenantPlanFeatures,
  type TenancyTenantRetryRequest,
} from '@veyviz/contracts';
import {
  assertInternalRpcTenantConsistency,
  createNestTcpInternalRpcTransport,
  isTransientNestTcpError,
  SINGLE_TRANSIENT_TCP_RETRY,
} from '../../common/internal-rpc-client';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { asRpcBody, withInternalToken } from '../../common/internal-payload';
import { issueInternalServiceJwt } from '../../common/internal-service-jwt';
import { recordApiGatewayDownstreamCommandFailure } from '../../common/production-observability';
import {
  extractRpcErrorCode,
  extractRpcErrorMessage,
  extractRpcStatusCode,
  throwRpcHttpException,
} from '../../common/rpc-http-error';
import type { RequestUser } from '../../auth/types';
import type {
  PlatformTenantCreateInput,
  PlatformTenantAcceptVerificationInput,
  PlatformTenantDeleteInput,
  PlatformTenantLifecycleInput,
  PlatformTenantModulesInput,
  PlatformTenantPurgeInput,
  PlatformTenantRetryInput,
} from './platform-tenants.dto';

export type PlatformTenantInventory = {
  items: TenancyTenantRecord[];
};

/** The permission the gateway enforces and then states in the assertion it mints. */
const PLATFORM_TENANT_APPROVE_PERMISSION = 'platform.tenants.approve';

/**
 * The permission for BOTH lifecycle directions, and one key rather than two.
 *
 * `CANONICAL_PERMISSION_CATALOG` declares `platform.tenants: ['view','create','approve','suspend',
 * 'delete']` — there is no `reactivate` action. Inventing one here would gate a route on a key
 * nothing seeds anywhere, so reactivate would be refused for every operator on every cell: strictly
 * worse than the thing it would be protecting against, which is that an operator who can STOP a
 * customer's service can also start it again. It must equal the literal the owner checks inside the
 * assertion (`services/tenancy/src/tenancy-command.controller.ts`), and a spec pins them equal.
 */
const PLATFORM_TENANT_SUSPEND_PERMISSION = 'platform.tenants.suspend';

/**
 * The two recovery permissions. Each must equal the literal the owner checks inside the assertion
 * (`services/tenancy/src/tenancy-command.controller.ts`), and a spec pins them equal.
 *
 * `platform.operations.retry` is the catalogue's own key for re-driving an operation and lives under
 * `platform.operations`, not under `platform.tenants`. `platform.tenants.delete` is the catalogue's
 * most consequential platform key and, until this lane, gated no route at all — which is why the
 * operator bootstrap withheld it by name.
 *
 * DELETE DOES NOT REUSE THE SUSPEND KEY, and the contrast with reactivate is the argument. Reactivate
 * shares suspend's key because the two are inverses: an operator who can stop a customer can start
 * them again, and holding one without the other buys an attacker nothing. Deletion has no inverse.
 */
const PLATFORM_OPERATION_RETRY_PERMISSION = 'platform.operations.retry';
const PLATFORM_TENANT_DELETE_PERMISSION = 'platform.tenants.delete';
const PLATFORM_TENANT_PURGE_PERMISSION = 'platform.tenants.purge';

/**
 * The third recovery key, and the only one of the three that DECIDES something about a customer.
 *
 * `platform.tenants.verify` gates accepting a customer whose provisioning verification could not be
 * completed. Not `platform.operations.retry`: that one asks the machine to check again, and this one
 * records the answer the machine could not give. Not `platform.break_glass.execute` either — the
 * operator realm holds no break-glass key by deliberate decision, and one route needing an override
 * is not a reason to hand the account the whole emergency block.
 */
const PLATFORM_TENANT_VERIFY_PERMISSION = 'platform.tenants.verify';

/**
 * Owner decision D15's compose key, and it is deliberately NOT one of the tenant lifecycle keys.
 *
 * `platform.entitlements.manage` is the catalogue's own existing name for this authority — pack 13
 * §3 already says a plan is "editable only by `platform.entitlements.manage` through the operator
 * portal", and composing one customer's modules is the per-customer half of the same thing.
 * Reusing `platform.tenants.suspend` or `...approve` would gate "what is this customer sold" on
 * "may this customer be stopped", which are different powers with different blast radii: through
 * D15a's fence, a composition decides what that customer's own administrator may hand out inside
 * their tenant.
 *
 * It must equal the literal the owner checks inside the assertion
 * (`services/tenancy/src/tenancy-command.controller.ts`), and `tenancy-contract-set.test.mjs` pins
 * the two sides equal.
 */
const PLATFORM_ENTITLEMENTS_MANAGE_PERMISSION = 'platform.entitlements.manage';

/**
 * The assertion contract, verbatim from
 * `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-3.md` part 2, and
 * cross-checked against the verifier that already enforces it
 * (`services/tenancy/src/operator-assertion.ts`). These are not defaults to be tuned: every one is
 * compared for equality on the other side, so a "harmless" change here refuses every approval.
 */
const OPERATOR_ASSERTION = {
  audience: 'veyviz-tenancy-service',
  issuer: 'veyviz-api-gateway',
  subject: 'api-gateway',
  ttlSeconds: 120,
  /**
   * The signing secret, shared with `services/tenancy` (l1-3 part 1). Named explicitly because
   * `issueInternalServiceJwt` defaults to the FORENSICS key ring — signing a tenancy approval
   * with the forensics secret would produce a token nothing can verify, and the failure would
   * surface as an opaque 403 from the owner rather than as a misconfiguration here.
   *
   * `activeKidEnvKey` is passed to the signer rather than read here and passed as a value: an
   * UNSET tenancy active kid is a permitted configuration, and reading it here meant handing the
   * signer `undefined`, at which point it fell back to `FORENSICS_SERVICE_JWT_ACTIVE_KID` and
   * stamped the forensics `kid` onto a token signed with the tenancy secret. The verifier holds no
   * key by that name and refuses the ring, so every approval became a 502.
   */
  secretsEnvKey: 'TENANCY_OPERATOR_ASSERTION_SECRETS',
  secretEnvKey: 'TENANCY_OPERATOR_ASSERTION_SECRET',
  activeKidEnvKey: 'TENANCY_OPERATOR_ASSERTION_ACTIVE_KID',
  /**
   * The verifier's ceiling, which configuration can only LOWER
   * (`operator-assertion.ts:330`). Read here so the two sides cannot be configured into permanent
   * disagreement: a cell that tightens the ceiling to 60 seconds would otherwise refuse every
   * 120-second assertion this gateway mints, and the refusal reads as an operator permission
   * problem rather than as a setting.
   */
  maxTtlEnvKey: 'TENANCY_OPERATOR_ASSERTION_MAX_TTL_SEC',
} as const;

/**
 * `issueInternalServiceJwt`'s own floor (`clampTtlSeconds`). A verifier ceiling below this is
 * unsatisfiable — the signer would raise the lifetime back above it — so the mint is refused here
 * rather than producing a token the owner is guaranteed to reject.
 */
const MIN_ASSERTION_TTL_SECONDS = 30;

/**
 * Nest's own answer when the remote registers no handler for a pattern:
 * `@nestjs/microservices/constants.js` `NO_MESSAGE_HANDLER`. Restated rather than deep-imported
 * from the package's internals, the same way this service restates the tenant id grammar.
 */
const NO_MESSAGE_HANDLER =
  'There is no matching message handler defined in the remote service.';

/**
 * A reply that arrived intact over the wire and that this route cannot use — a non-array
 * inventory, a record missing `approvedBy`, an operation with no step timeline.
 *
 * It exists so the ONE thing that separates it from every other rejection survives into
 * `classifyDownstreamFailure`: the transport succeeded. Round 4 raised these outside `call()`'s
 * try, so the breaker had already recorded a success and the telemetry catch never ran — the
 * customer got a 502 while both instruments recorded health. Subclassing `BadGatewayException`
 * keeps the wire answer and every existing assertion byte-identical; only the classification is new.
 *
 * It is thrown from inside the transport (see `call`), so `executeInternalRpc` sees it as the
 * attempt failing rather than succeeding — which is the difference between the breaker counting it
 * and the breaker being RESET by it.
 */
// Exported so the classification test below can construct one directly — see
// `classifyDownstreamFailure`'s export note for why that test exists.
export class MalformedOwnerReplyError extends BadGatewayException {}

/**
 * "Nothing answered this command" — a DEPLOYMENT fault (an owner that never registered the
 * handler, or a rename that landed on one side only), never a statement about the thing asked for.
 */
function isUnservedCommandError(error: unknown): boolean {
  const message =
    typeof error === 'string'
      ? error
      : typeof (error as { message?: unknown } | null)?.message === 'string'
        ? (error as { message: string }).message
        : '';
  return message.includes(NO_MESSAGE_HANDLER);
}

/** The authenticated human this request acts as. Never a value the caller supplied. */
export type PlatformOperator = {
  sub: string;
  email?: string;
  sid?: string;
  jti?: string;
};

@Injectable()
export class PlatformTenantsService implements OnModuleDestroy {
  private readonly tenancyClient: ClientProxy;
  private readonly circuitBreaker = new CircuitBreaker({
    name: 'api-gateway.platform-tenants',
  });

  constructor() {
    this.tenancyClient = createInternalTcpClient({
      hostEnvKeys: ['TENANCY_SERVICE_HOST', 'TENANCY_HOST'],
      portEnvKeys: ['TENANCY_SERVICE_PORT', 'TENANCY_PORT'],
      defaultHost: 'tenancy-service',
      defaultPort: 7015,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.tenancyClient.close();
  }

  /**
   * The fan-out tenant is the `PLATFORM_TENANT_ID` literal, never the caller's tenant.
   *
   * `services/tenancy`'s `PlatformCommandGuard` refuses any payload whose `tenantId` is not that
   * literal, and `assertInternalRpcTenantConsistency` refuses an envelope that disagrees with the
   * payload. Passing the operator's own tenant through here would therefore be refused rather than
   * leak — but it would also be the wrong question: this route reads the platform inventory, and
   * who may read it is settled by `platform.tenants.view` on the controller, one hop earlier.
   */
  async listTenants(): Promise<PlatformTenantInventory> {
    const payload: TenancyTenantListRequest = { tenantId: PLATFORM_TENANT_ID };
    return this.call('tenancy.tenant.list', asRpcBody(payload), (result) => {
      // RCA class 2: a failed or malformed read must never reach the portal as an empty inventory.
      // "No tenants exist" and "the read did not work" are different sentences and the console
      // renders them differently, so the distinction has to survive this boundary.
      if (!Array.isArray(result)) {
        throw new MalformedOwnerReplyError(
          'tenancy.tenant.list did not return a tenant list',
        );
      }
      return { items: result as TenancyTenantRecord[] };
    });
  }

  /**
   * Pack 01 WI-3's create, as a 202. This method does not wait for provisioning and must not: the
   * owner answers with an operation id and the caller follows `getOperation`.
   *
   * `actorId` IS THE POINT OF THIS METHOD'S SIGNATURE. It is derived from the verified session,
   * one argument along, and every other field is copied field-by-field out of the validated body.
   * Spreading the body would put the caller back in charge of who is recorded as having created
   * the tenant, which is the defect `TenancyTenantApproveRequest` already had to have surgery to
   * remove from the approval path.
   */
  async createTenant(
    input: PlatformTenantCreateInput,
    user: RequestUser | undefined,
  ): Promise<TenancyOperationAccepted> {
    const operator = requireHumanOperator(user);
    const payload: TenancyTenantCreateInput = {
      tenantId: PLATFORM_TENANT_ID,
      slug: input.slug,
      displayName: input.displayName,
      planId: input.planId,
      adminEmail: input.adminEmail,
      // Field by field, like everything else on this payload, and conditional so an omitted box
      // stays omitted rather than crossing the wire as an empty string the owner would then have to
      // decide the meaning of.
      ...(input.contactPhone ? { contactPhone: input.contactPhone } : {}),
      ...(input.businessAddress
        ? { businessAddress: input.businessAddress }
        : {}),
      ...(input.dataRegion ? { dataRegion: input.dataRegion } : {}),
      ...(input.isolationTier ? { isolationTier: input.isolationTier } : {}),
      idempotencyKey: input.idempotencyKey,
      actorId: operator.sub,
      ...(input.reason ? { reason: input.reason } : {}),
    };

    return this.call(
      'tenancy.tenant.create',
      asRpcBody(payload),
      (result) =>
        requireRecord(result, 'tenancy.tenant.create', [
          'tenantId',
          'operationId',
          'state',
        ]) as unknown as TenancyOperationAccepted,
    );
  }

  /** One tenant aggregate. A 404 from the owner stays a 404 — that one IS about the tenant. */
  async getTenant(id: string): Promise<TenancyTenantRecord> {
    const payload: TenancyTenantGetRequest = {
      tenantId: PLATFORM_TENANT_ID,
      id,
    };
    return this.call(
      'tenancy.tenant.get',
      asRpcBody(payload),
      (result) =>
        requireRecord(result, 'tenancy.tenant.get', [
          'id',
          'slug',
          'lifecycleState',
        ]) as unknown as TenancyTenantRecord,
    );
  }

  /**
   * Pack 03 step 2. The gateway has already proved WHO is asking (`PlatformRealmGuard`,
   * `PermissionsGuard`); the assertion is its signed statement of that decision, and it is the
   * only thing `services/tenancy` will accept as the approver's name.
   *
   * The assertion is minted BEFORE the call and bound to this `id`, so a ticket cannot be replayed
   * at another tenant, and a mint failure never reaches the owner as a half-formed approval.
   */
  async approveTenant(
    id: string,
    user: RequestUser | undefined,
  ): Promise<TenancyTenantRecord> {
    const operator = requireHumanOperator(user);
    const payload: TenancyTenantApproveRequest = {
      tenantId: PLATFORM_TENANT_ID,
      id,
      operatorAssertion: await this.mintOperatorAssertion(
        'tenancy.tenant.approve',
        PLATFORM_TENANT_APPROVE_PERMISSION,
        id,
        operator,
      ),
    };

    return this.call(
      'tenancy.tenant.approve',
      asRpcBody(payload),
      (result) =>
        // `approvedBy` is asserted, not merely hoped for: an "approved" answer that names no
        // approver is not an approval, and rendering it as one would put a tenant into
        // provisioning with the one durable record of human authorisation missing.
        requireRecord(result, 'tenancy.tenant.approve', [
          'id',
          'lifecycleState',
          'approvedBy',
        ]) as unknown as TenancyTenantRecord,
    );
  }

  /**
   * Pack 06 WI-3: stop a customer's service, and start it again. Register item T2-2.
   *
   * 202, NOT 200, AND THE DIFFERENCE IS NOT COSMETIC. Unlike approve — which writes a field and has
   * already happened by the time it answers — these enqueue an operation. The customer is cut off
   * when the engine drives the first step, seconds later, and the console follows it through
   * `getOperation` exactly as it follows a create. Answering 200 would tell an operator the customer
   * was stopped at a moment when they demonstrably were not.
   *
   * ONE PRIVATE METHOD FOR BOTH, because the four things that make these calls safe — the human
   * check, the assertion bound to THIS command and THIS tenant, the platform-pinned scope, and the
   * field-by-field payload — must be identical in both directions, and two copies is one place for a
   * later edit to land on only one of them.
   *
   * The reply is validated for `operationId` AND `state`, not merely for being an object: a
   * suspension answered without an operation id is a suspension the console cannot follow, which is
   * indistinguishable on screen from one that never happened.
   */
  async suspendTenant(
    id: string,
    input: PlatformTenantLifecycleInput,
    user: RequestUser | undefined,
  ): Promise<TenancyOperationAccepted> {
    return this.lifecycleCommand('tenancy.tenant.suspend', id, input, user);
  }

  async reactivateTenant(
    id: string,
    input: PlatformTenantLifecycleInput,
    user: RequestUser | undefined,
  ): Promise<TenancyOperationAccepted> {
    return this.lifecycleCommand('tenancy.tenant.reactivate', id, input, user);
  }

  /**
   * Owner decision D15's Plan & Features read. A read, so no assertion: `platform.tenants.view` at
   * the route is the whole of who may look, exactly as on `getTenant`.
   *
   * VALIDATED FOR `tenantId` AND `planId` ONLY. The rest of the payload — the offers, the unsellable
   * rows, the provenance — is the owner's answer and is relayed whole, because a gateway that
   * re-derived any of it would be a second opinion about what a customer is entitled to. Those two
   * are checked because a reply that names no customer and no plan is not an answer about either.
   */
  async getPlanFeatures(id: string): Promise<TenancyTenantPlanFeatures> {
    const payload: TenancyTenantPlanFeaturesRequest = {
      tenantId: PLATFORM_TENANT_ID,
      id,
    };
    return this.call(
      'tenancy.tenant.plan-features.get',
      asRpcBody(payload),
      (result) =>
        requireRecord(result, 'tenancy.tenant.plan-features.get', [
          'tenantId',
          'planId',
        ]) as unknown as TenancyTenantPlanFeatures,
    );
  }

  /**
   * Owner decision D15's compose — the operator choosing one customer's modules.
   *
   * 200, NOT 202, and the difference from every other write on this surface is the point: this one
   * opens no operation and enqueues nothing. The composition is on the aggregate by the time the
   * owner replies, and the reply IS the new state — so the console renders what it was given rather
   * than following a timeline. A 202 here would tell an operator to wait for something that has
   * already happened.
   *
   * THE BODY IS COPIED FIELD BY FIELD, like every other write here. `expectedModuleRevision` in
   * particular is relayed unchanged and never re-read: a gateway that fetched the current revision
   * and filled it in would be answering the concurrency question on the operator's behalf, which is
   * exactly the check being defeated.
   */
  async composeTenantModules(
    id: string,
    input: PlatformTenantModulesInput,
    user: RequestUser | undefined,
  ): Promise<TenancyTenantPlanFeatures> {
    const operator = requireHumanOperator(user);
    const payload: TenancyTenantModulesComposeRequest = {
      tenantId: PLATFORM_TENANT_ID,
      id,
      moduleSet: input.moduleSet,
      expectedModuleRevision: input.expectedModuleRevision,
      operatorAssertion: await this.mintOperatorAssertion(
        'tenancy.tenant.modules.compose',
        PLATFORM_ENTITLEMENTS_MANAGE_PERMISSION,
        id,
        operator,
      ),
    };
    return this.call(
      'tenancy.tenant.modules.compose',
      asRpcBody(payload),
      (result) =>
        requireRecord(result, 'tenancy.tenant.modules.compose', [
          'tenantId',
          'planId',
        ]) as unknown as TenancyTenantPlanFeatures,
    );
  }

  /**
   * Request a customer's deletion (202), and the confirmation goes through UNCHANGED.
   *
   * `confirmSlug` IS RELAYED AND NEVER CHECKED HERE, and that is the decision rather than an
   * omission. The check is "does this equal the tenant's own slug", and this service does not know
   * the tenant's slug — it would have to fetch the aggregate to find out, and then it would be a
   * second implementation of a rule the owner already enforces, able to disagree with it. Worse, a
   * gateway that validated the token would be the place a future edit could make it optional, and the
   * owner would accept the call.
   *
   * So the gateway does what it does everywhere else on this surface: authenticate the human, bind an
   * assertion to THIS command and THIS tenant, pin the platform scope, copy the body field by field,
   * and let the owner decide. A missing or wrong confirmation comes back as the owner's 400 with its
   * own code, which is exactly what a console needs to raise the confirm prompt.
   */
  async deleteTenant(
    id: string,
    input: PlatformTenantDeleteInput,
    user: RequestUser | undefined,
  ): Promise<TenancyOperationAccepted> {
    const operator = requireHumanOperator(user);
    const payload: TenancyTenantDeleteRequest = {
      tenantId: PLATFORM_TENANT_ID,
      id,
      idempotencyKey: input.idempotencyKey,
      operatorAssertion: await this.mintOperatorAssertion(
        'tenancy.tenant.delete',
        PLATFORM_TENANT_DELETE_PERMISSION,
        id,
        operator,
      ),
      ...(input.confirmSlug ? { confirmSlug: input.confirmSlug } : {}),
      ...(input.reason ? { reason: input.reason } : {}),
    };

    return this.call(
      'tenancy.tenant.delete',
      asRpcBody(payload),
      (result) =>
        requireRecord(result, 'tenancy.tenant.delete', [
          'tenantId',
          'operationId',
          'state',
        ]) as unknown as TenancyOperationAccepted,
    );
  }

  /**
   * Destroy the customer's data across every owner service (202) — the second half of a deletion.
   *
   * IT MINTS AN ASSERTION FOR ITS OWN COMMAND NAME, `tenancy.tenant.purge`, and that is what makes the
   * two halves two authorisations rather than one. The assertion is bound to the command, so a delete
   * ticket cannot drive a purge and a purge ticket cannot drive a delete, however the caller aims it.
   *
   * THE SECOND-PERSON RULE IS THE OWNER'S AND IS NOT RESTATED HERE, for the reason `deleteTenant` gives
   * about the confirmation. The rule is "the operator asking to purge must not be one who asked for the
   * deletion", and answering it means reading this tenant's delete operations — rows this service does
   * not hold and would have to fetch, producing a second implementation able to disagree with the first.
   * Worse, a gateway that answered it would be the place a future edit could make it lenient, and the
   * owner would accept the call. The refusal comes back as the owner's 403 with
   * `tenancy_purge_second_person_required`, which is exactly what the console needs to say so.
   *
   * `confirmSlug` AND `reason` ARE UNCONDITIONAL, unlike delete's, so both are copied without the
   * presence test that guards delete's optional pair. `PlatformTenantPurgeSchema` has already refused a
   * body missing either, and `TenancyTenantPurgeRequest` declares both required — so a spread that
   * silently omitted an empty one would produce a payload the owner refuses, one hop later, with a
   * message about a field the caller did supply.
   *
   * 202, like every other write on this surface. The acceptance is written; the fourteen owner services
   * have not been asked yet — the engine does that on its next poll, one step per owner, and any of them
   * can still fail the purge. A 200 would tell an operator a customer's data was destroyed at the moment
   * it demonstrably was not.
   */
  async purgeTenant(
    id: string,
    input: PlatformTenantPurgeInput,
    user: RequestUser | undefined,
  ): Promise<TenancyOperationAccepted> {
    const operator = requireHumanOperator(user);
    const payload: TenancyTenantPurgeRequest = {
      tenantId: PLATFORM_TENANT_ID,
      id,
      idempotencyKey: input.idempotencyKey,
      operatorAssertion: await this.mintOperatorAssertion(
        'tenancy.tenant.purge',
        PLATFORM_TENANT_PURGE_PERMISSION,
        id,
        operator,
      ),
      confirmSlug: input.confirmSlug,
      reason: input.reason,
    };

    return this.call(
      'tenancy.tenant.purge',
      asRpcBody(payload),
      (result) =>
        requireRecord(result, 'tenancy.tenant.purge', [
          'tenantId',
          'operationId',
          'state',
        ]) as unknown as TenancyOperationAccepted,
    );
  }

  /**
   * Re-drive the tenant's newest operation (202).
   *
   * NOT THROUGH `lifecycleCommand`, for the one reason the payload shows: there is no idempotency key.
   * A retry opens no operation, so there is no second row a key could deduplicate — see
   * `TenancyTenantRetryRequest`. Everything else is identical, including the reply validation: a retry
   * answered without an operation id is a retry the console cannot follow, which on screen is
   * indistinguishable from one that never happened.
   *
   * 202, LIKE CREATE AND SUSPEND AND UNLIKE APPROVE. The re-arm write has happened by the time this
   * answers, but the WORK has not: the engine claims the row on its next poll. A 200 would tell an
   * operator the customer was fixed at the moment they were merely queued.
   */
  async retryTenantOperation(
    id: string,
    input: PlatformTenantRetryInput,
    user: RequestUser | undefined,
  ): Promise<TenancyOperationAccepted> {
    const operator = requireHumanOperator(user);
    const payload: TenancyTenantRetryRequest = {
      tenantId: PLATFORM_TENANT_ID,
      id,
      operatorAssertion: await this.mintOperatorAssertion(
        'tenancy.tenant.retry',
        PLATFORM_OPERATION_RETRY_PERMISSION,
        id,
        operator,
      ),
      ...(input.reason ? { reason: input.reason } : {}),
    };

    return this.call(
      'tenancy.tenant.retry',
      asRpcBody(payload),
      (result) =>
        requireRecord(result, 'tenancy.tenant.retry', [
          'tenantId',
          'operationId',
          'state',
        ]) as unknown as TenancyOperationAccepted,
    );
  }

  /**
   * Accept a customer whose verification could not be completed (202).
   *
   * SAME SHAPE AS RETRY, DIFFERENT KEY AND DIFFERENT PURPOSE. No idempotency key, because it opens no
   * operation; a required reason, because this is the one write on this surface that records a
   * customer as good on a person's word rather than on a machine check; and its own assertion purpose,
   * so a retry ticket cannot drive an acceptance even for an operator holding both keys.
   *
   * 202 rather than 200 for the same reason as the rest of this surface: the acceptance write has
   * happened, the WORK has not. The engine claims the row on its next poll and still has to run
   * `activate`, which refuses a customer with no live invitation — so answering 200 would tell an
   * operator the customer was live at a moment when that was not yet decided.
   */
  async acceptTenantVerification(
    id: string,
    input: PlatformTenantAcceptVerificationInput,
    user: RequestUser | undefined,
  ): Promise<TenancyOperationAccepted> {
    const operator = requireHumanOperator(user);
    const payload: TenancyTenantAcceptVerificationRequest = {
      tenantId: PLATFORM_TENANT_ID,
      id,
      operatorAssertion: await this.mintOperatorAssertion(
        'tenancy.tenant.accept-verification',
        PLATFORM_TENANT_VERIFY_PERMISSION,
        id,
        operator,
      ),
      reason: input.reason,
    };

    return this.call(
      'tenancy.tenant.accept-verification',
      asRpcBody(payload),
      (result) =>
        requireRecord(result, 'tenancy.tenant.accept-verification', [
          'tenantId',
          'operationId',
          'state',
        ]) as unknown as TenancyOperationAccepted,
    );
  }

  private async lifecycleCommand(
    command: 'tenancy.tenant.suspend' | 'tenancy.tenant.reactivate',
    id: string,
    input: PlatformTenantLifecycleInput,
    user: RequestUser | undefined,
  ): Promise<TenancyOperationAccepted> {
    const operator = requireHumanOperator(user);
    const payload: TenancyTenantLifecycleRequest = {
      tenantId: PLATFORM_TENANT_ID,
      id,
      idempotencyKey: input.idempotencyKey,
      operatorAssertion: await this.mintOperatorAssertion(
        command,
        PLATFORM_TENANT_SUSPEND_PERMISSION,
        id,
        operator,
      ),
      ...(input.reason ? { reason: input.reason } : {}),
    };

    // The command is passed through as a VARIABLE, and that was checked rather than assumed. A
    // literal-per-branch version of this line was written first, on the theory that
    // `generate-architecture-inventory.mjs` needs a literal to record a gateway sender — and then
    // measured: the regenerated catalog still reported 60 gateway senders, and
    // `tenancy.tenant.approve`, which HAS been a literal at its call site since it landed, records
    // `gatewaySenders: []` too. The generator does not recognise this service's `call()` idiom at
    // all, so the branch bought nothing and was removed. The catalog's ownership half — the part
    // that is enforced — is correct: both commands appear with their tenancy handler.
    return this.call(
      command,
      asRpcBody(payload),
      (result) =>
        requireRecord(result, command, [
          'tenantId',
          'operationId',
          'state',
        ]) as unknown as TenancyOperationAccepted,
    );
  }

  /**
   * The operation timeline behind a 202.
   *
   * `stepResults` is asserted to be an ARRAY separately from the string keys, because an absent
   * one and an empty one are different facts the console draws differently — "nothing has run
   * yet" versus "the read did not work" (RCA class 2, same rule as `listTenants`).
   */
  async getOperation(operationId: string): Promise<TenancyOperationRecord> {
    const payload: TenancyOperationGetRequest = {
      tenantId: PLATFORM_TENANT_ID,
      operationId,
    };
    return this.call('tenancy.operation.get', asRpcBody(payload), (result) => {
      const record = requireRecord(result, 'tenancy.operation.get', [
        'operationId',
        'state',
      ]);
      if (!Array.isArray(record.stepResults)) {
        throw new MalformedOwnerReplyError(
          'tenancy.operation.get returned an operation without a step timeline',
        );
      }
      return record as unknown as TenancyOperationRecord;
    });
  }

  /**
   * l1-3 part 2, claim for claim. Every value below is compared for equality by
   * `requireOperatorAssertion`, so this is a contract restatement and not a set of options.
   *
   * `principalType: 'user'` is a LITERAL, and `requireHumanOperator` is what makes writing it
   * honest. Deriving it from `req.user.principalType` would put a value the verifier refuses on
   * the wire for a machine caller; hard-coding it without the guard would launder a service-client
   * session in the operator realm into a human approver, which is exactly what the verifier's
   * check exists to stop. The refusal happens here, where the caller can be told why.
   */
  private async mintOperatorAssertion(
    /**
     * The command this ticket may drive, and NOTHING ELSE. The verifier compares `purpose` for
     * equality against the command it is answering, so a suspend ticket cannot drive a reactivate
     * even though the two share a permission. It became a parameter when the lifecycle routes
     * landed; it was a hard-coded `'tenancy.tenant.approve'` before, and hard-coding it while adding
     * a second caller would have minted approve tickets for suspend calls that the owner then
     * refuses — a 502 that reads as a permission problem.
     */
    command: string,
    /** The permission this gateway states it enforced. Compared for equality by the verifier. */
    permission: string,
    targetTenantId: string,
    operator: PlatformOperator,
  ): Promise<string> {
    try {
      const ttlSeconds = this.assertionTtlSeconds();
      if (ttlSeconds < MIN_ASSERTION_TTL_SECONDS) {
        // Unsatisfiable configuration, refused where it is known rather than sent and refused by
        // the owner: the signer's floor is above this cell's ceiling, so no assertion this gateway
        // can mint would ever verify.
        throw new Error('the configured assertion ceiling cannot be satisfied');
      }
      return await issueInternalServiceJwt({
        audience: OPERATOR_ASSERTION.audience,
        purpose: command,
        subject: OPERATOR_ASSERTION.subject,
        issuer: OPERATOR_ASSERTION.issuer,
        ttlSeconds,
        secretsEnvKey: OPERATOR_ASSERTION.secretsEnvKey,
        secretEnvKey: OPERATOR_ASSERTION.secretEnvKey,
        activeKidEnvKey: OPERATOR_ASSERTION.activeKidEnvKey,
        // The verifier refuses a bare, empty or duplicate-kid ring entry outright
        // (`operator-assertion.ts:387`). Minting under the permissive grammar would mean a cell
        // deploys healthy and fails on its first approval.
        strictKeyRing: true,
        claims: {
          // The RPC scope, not a realm and not the tenant being approved.
          tenantId: PLATFORM_TENANT_ID,
          targetTenantId,
          permission,
          requestedBy: {
            sub: operator.sub,
            ...(operator.email ? { email: operator.email } : {}),
            principalType: 'user' as const,
            ...(operator.sid ? { sid: operator.sid } : {}),
            ...(operator.jti ? { jti: operator.jti } : {}),
          },
        },
      });
    } catch {
      // RCA class 2, on the same axis as `failUpstream`. The signing secret is deployment's, not
      // the operator's, so a cell that never mounted it must not answer an operator who genuinely
      // holds `platform.tenants.approve` with "you are not permitted". The message names neither
      // the env key nor the path — it crosses back to a browser.
      throw new BadGatewayException(
        'this gateway cannot mint an operator approval assertion',
      );
    }
  }

  /**
   * The lifetime to mint, never greater than the ceiling this cell's verifier is configured with.
   *
   * Mirrors `operator-assertion.ts`'s `boundedSeconds` reading of the same variable: unreadable or
   * negative means the verifier keeps its 300-second default, so we keep our 120.
   */
  private assertionTtlSeconds(): number {
    const raw = process.env[OPERATOR_ASSERTION.maxTtlEnvKey]?.trim();
    const parsed = raw ? Number(raw) : Number.NaN;
    if (!Number.isFinite(parsed) || parsed < 0) {
      return OPERATOR_ASSERTION.ttlSeconds;
    }
    return Math.min(OPERATOR_ASSERTION.ttlSeconds, Math.floor(parsed));
  }

  /**
   * One send, one failure translation, one timeout policy, one breaker.
   *
   * Written once rather than per route: five copies of a retry/breaker/translate block is five
   * places for one of them to quietly stop distinguishing a refusal from an outage.
   *
   * `validate` runs INSIDE THE TRANSPORT, not on the returned value, and that placement is the
   * whole point of the argument. It has now been wrong in two different ways:
   *
   * - Round 4 and earlier ran it after `call` returned, so a 502 for an unusable reply was raised
   *   outside the catch below and neither instrument saw it.
   * - Round 5 moved it inside this try, which fixed the counter but not the breaker:
   *   `executeInternalRpc` calls `breaker.recordSuccess()` the moment the transport resolves
   *   (`libs/internal-rpc/src/execute.ts:85`), and `recordSuccess` ZEROES the failure counter. So
   *   every malformed reply wiped whatever real failures had accumulated, and a tenancy pod
   *   answering nothing but garbage could never trip the breaker at all.
   *
   * Passing a transport that sends AND validates puts the shape check inside `executeInternalRpc`'s
   * own try, before line 85. One attempt now produces exactly one verdict. No hook had to be added
   * to `libs/internal-rpc` (L0's): `executeInternalRpc` already takes the transport as an argument,
   * and `sendNestTcpInternalRpc` is only the three lines inlined here.
   *
   * `validate` is still not retried in any useful sense — the budget's `retryable` is
   * `isTransientNestTcpError`, which is false for a `MalformedOwnerReplyError`, so a reply we
   * cannot parse is not parsed a second time.
   *
   * BUILDING the call happens ABOVE the try; MAKING it happens inside, and that line is where the
   * two instruments start. `withInternalToken` and `assertInternalRpcTenantConsistency` are both
   * refusals about THIS gateway — an internal token this pod never mounted, an envelope whose
   * tenant disagrees with its own payload — raised before a byte is sent and before tenancy has
   * been asked anything. Under the try they were attributed to tenancy twice over:
   *
   * - the breaker. `createNestTcpInternalRpcTransport`'s returned transport runs its own copy of
   *   the consistency check, so with no preflight the mismatch is raised from INSIDE
   *   `executeInternalRpc`'s try. `countsAgainstBreaker` reads a plain `Error` with no status,
   *   `classifyDownstreamFailure` answers `owner-fault`, and five of them shed all five routes
   *   over a fault tenancy never had.
   * - the counter. Even with the preflight, running it under this try means the catch below
   *   records `veyviz_api_downstream_command_failures_total{service: 'tenancy'}` for a command
   *   that was never sent — this side's programming error filed as the owner's.
   *
   * No `caller-fault` member was added to `DownstreamFailureKind` for this, deliberately: nothing
   * that fails up here ever reaches `classifyDownstreamFailure`, so the member would be
   * unreachable and both of its policy rows dead — the exact class-3 defect the `malformed-reply`
   * branch below was restored to prevent. The PLACEMENT is the policy, and it is pinned rather
   * than merely stated: 'a tenant mismatch is this gateway's fault' in
   * `platform-tenants.service.spec.ts` reddens on the breaker assertion if these two lines are
   * deleted, and on the counter assertion if they are moved back under the try.
   *
   * The operator-visible answer is unchanged either way — `ProblemDetailsFilter` scrubs every 5xx
   * detail to one generic sentence, so this was an opaque 500 through `failUpstream` and is an
   * opaque 500 now. What moved is only who the instruments blame.
   */
  private async call<T>(
    command: string,
    payload: Record<string, unknown>,
    validate: (result: unknown) => T,
  ): Promise<T> {
    const rpcRequest: InternalRpcRequest = {
      tenantId: PLATFORM_TENANT_ID,
      command,
      payload: withInternalToken(payload),
    };
    assertInternalRpcTenantConsistency(rpcRequest);

    try {
      const send = createNestTcpInternalRpcTransport(this.tenancyClient);
      // The cast is the generic signature meeting a fixed answer: `InternalRpcTransport` is generic
      // over what the CALLER expects, and this one always produces `T` because `validate` says so.
      // `executeInternalRpc<T>` below is the call site that binds them.
      const sendAndValidate = (async (request) =>
        validate(await send(request))) as InternalRpcTransport;

      return await executeInternalRpc<T>(sendAndValidate, rpcRequest, {
        ...SINGLE_TRANSIENT_TCP_RETRY,
        circuitBreaker: this.circuitBreaker,
        timeoutPolicy: this.timeoutPolicy(),
        recordFailure: countsAgainstBreaker,
      });
    } catch (error) {
      // NOT the breaker's predicate — the telemetry one (`countsAsCommandFailure`, below). Both are
      // derived from the single `classifyDownstreamFailure` next to it, so a new error kind is
      // classified once; what they must NOT share is the POLICY. This counter answers "did the
      // customer's command fail?", the breaker answers "is tenancy sick?", and those are different
      // questions about the same rejection: an unserved command and an internal 401/403/408/429 are
      // customer-visible failures that say nothing about the pod's health, so the breaker ignores
      // them and this counter must not.
      if (countsAsCommandFailure(error)) {
        recordApiGatewayDownstreamCommandFailure({
          service: 'tenancy',
          command,
          error,
        });
      }
      return this.failUpstream(error);
    }
  }

  /**
   * Copied from `AlertTypesService.timeoutPolicy`, the sibling that runs this same adapter.
   *
   * Without it `resolveTimeoutMs` returns undefined and `sendWithTimeout` awaits the transport
   * forever: a tenancy pod that accepts the socket and never answers holds the operator's request
   * open until something further out gives up, and the 504 branch below is unreachable.
   */
  private timeoutPolicy(): RpcTimeoutPolicy {
    const raw = process.env.PLATFORM_TENANTS_INTERNAL_RPC_TIMEOUT_MS?.trim();
    const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
    return {
      timeoutMs: Number.isFinite(parsed) && parsed > 0 ? parsed : 3000,
      budgetName: 'api-gateway.platform-tenants',
    };
  }

  private failUpstream(error: unknown): never {
    // A `MalformedOwnerReplyError` reaches here now that validation runs inside `call`. It falls
    // through every branch below and `throwRpcHttpException` rethrows an `HttpException`
    // untouched, so the operator still gets the same 502 and the same sentence as before — the
    // only thing that changed is that the counter saw it on the way past.
    if (error instanceof InternalRpcError) {
      const envelope = toRpcErrorEnvelope(error);
      throw new HttpException(
        {
          error: envelope.code,
          message: envelope.message,
          internalRpc: envelope,
        },
        envelope.statusCode,
      );
    }

    // Tenancy authenticates the *gateway* — the shared internal token, the platform-scope literal
    // and, on approve, the operator assertion signed with a secret both sides mount — not the
    // operator's session. Relaying its 401/403 verbatim would tell an operator who does hold the
    // permission that they are not permitted, which is false; the real fault is a missing token, a
    // missing assertion secret, or a misrouted client on this side.
    const statusCode = extractRpcStatusCode(error);
    if (statusCode === 401 || statusCode === 403) {
      throw new BadGatewayException(
        'tenancy service refused the platform-scope call',
      );
    }

    // RCA class 2, the axis this whole method exists on. Below here every remaining rejection used
    // to arrive at the browser as one indistinguishable 500 — an owner that answered "no such
    // command", a socket that kept dying, and a genuinely unexpected fault all read the same, and
    // the first two have completely different remedies (deploy the handler / look at the pod)
    // from the third. Each gets its own status BEFORE the global filter sees it, because
    // `ProblemDetailsFilter` maps an unclassified rejection to 500 and cannot recover the origin.
    if (isUnservedCommandError(error)) {
      throw new BadGatewayException(
        'tenancy service does not serve this command',
      );
    }
    if (isTransientNestTcpError(error)) {
      // The retry budget is already spent by the time this is reached, so this is not "a blip" —
      // it is the connection failing repeatedly. 503 is retryable and honest; 500 says the gateway
      // is broken, which it is not.
      throw new ServiceUnavailableException('tenancy service is unreachable');
    }

    // THE OWNER'S OWN REFUSAL CODE, CARRIED. Measured before it was written: `throwRpcHttpException`
    // builds its Nest exception from the MESSAGE alone, so a tenancy
    // `BadRequestException({ code: 'tenancy_deletion_confirmation_required', ... })` reached the
    // browser as `{ message, error: 'Bad Request', statusCode: 400 }` and the code was gone. The
    // docblock on `deleteTenant` above says the opposite in as many words — "comes back as the
    // owner's 400 with its own code, which is exactly what a console needs to raise the confirm
    // prompt" — and it was false for every one of the twelve `tenancy_*` codes.
    //
    // Without it a console cannot tell one 400 from another. `tenancy_deletion_confirmation_required`
    // (raise the type-the-name box and resend) and `tenancy_invalid_request` (the operator typed
    // something too long) are the same status with different next moves, and the only thing that
    // separates them is this string. The alternative — matching the owner's prose — is worse than
    // useless here, because `ProblemDetailsFilter.translateExceptionResponse` TRANSLATES that prose.
    //
    // ONLY on the statuses the operator can act on, and only ON TOP of the exception this function
    // already threw. A 5xx code can be an unwrapped syscall value, which `ProblemDetailsFilter`
    // scrubs on purpose; re-stating that policy here would be a second copy of it.
    const ownerCode = ACTIONABLE_OWNER_STATUS_CODES.has(statusCode ?? 0)
      ? extractRpcErrorCode(error)
      : undefined;
    if (ownerCode) {
      throw new HttpException(
        {
          code: ownerCode,
          message:
            extractRpcErrorMessage(error) ?? 'tenancy service call failed',
        },
        statusCode as number,
      );
    }

    throwRpcHttpException(error, {
      fallbackMessage: 'tenancy service call failed',
    });
  }
}

/**
 * The statuses on which the owner's stated code is relayed: the ones a human can do something about.
 *
 * Deliberately the same three `apps/web`'s BFF calls actionable, and deliberately NOT 401/403 — the
 * gateway answers those from its own `refused` branch without reading a body, because telling a 403
 * from a 404 on this surface maps which routes exist.
 */
const ACTIONABLE_OWNER_STATUS_CODES = new Set([400, 404, 409]);

/**
 * What KIND of thing a downstream rejection is. Classified once, here, and read by two consumers
 * that deliberately disagree about what to do with it.
 *
 * The two policies below must not be copies of one another — that is how they drift apart as new
 * error kinds appear — and must not be the SAME predicate, which is how one consumer's policy gets
 * silently imposed on the other. Both have now happened on this file in successive rounds: first
 * the counter recorded every caught rejection (inflating it with ordinary 404s), then it borrowed
 * the breaker's predicate wholesale and went blind to unserved commands, 401/403, 408 and 429 —
 * every one of which is a failure the customer actually suffered. One classification, two stated
 * policies, side by side, is the shape that survives both mistakes.
 */
type DownstreamFailureKind =
  /** This gateway's own breaker refusing to dial. Nothing was ever asked of tenancy. */
  | 'circuit-open'
  /** No `@MessagePattern` is registered for the command. A deployment fault; the pod is healthy. */
  | 'unserved'
  /** The owner looked and answered: 404 for an unknown id, 409 for a conflict. Working as designed. */
  | 'domain-refusal'
  /** Any other 4xx: 401/403 (a token or assertion THIS side never mounted), 408, 429, 400. */
  | 'call-refused'
  /**
   * The transport succeeded and the answer is unusable. Round 5 called this "the one kind that is
   * not a rejection"; as of round 6 it IS one — `call` validates inside the transport, so
   * `executeInternalRpc` sees the attempt fail rather than succeed. That is the whole fix.
   */
  | 'malformed-reply'
  /** 5xx the owner states, a transport failure, a timeout, or a rejection carrying no status. */
  | 'owner-fault';

/** The two the owner is entitled to answer without being sick or misconfigured. */
const DOMAIN_REFUSAL_STATUS_CODES = new Set([404, 409]);

/**
 * Exported for one reason: `COUNTS_AGAINST_BREAKER['malformed-reply']` and `['owner-fault']` are
 * both `true` today, and `COUNTS_AS_COMMAND_FAILURE` agrees on both too — so the two policy maps
 * cannot tell a test that the `MalformedOwnerReplyError` branch above got deleted. A round that
 * drops it compiles, the union member goes unreachable, and every existing table row stays green,
 * because it was measuring the POLICY, not the KIND. This function is the kind. Test it directly.
 */
export function classifyDownstreamFailure(
  error: unknown,
): DownstreamFailureKind {
  if (error instanceof InternalRpcCircuitOpenError) {
    return 'circuit-open';
  }
  // Ahead of the status read on purpose: this is a `BadGatewayException`, and the generic branch
  // below would otherwise read our own 502 off it and file it under `owner-fault`.
  //
  // DECLARED CEILING, and it is now GUARDED rather than only declared. `malformed-reply` and
  // `owner-fault` carry the SAME verdict in both policy maps, so deleting this branch changes no
  // OBSERVABLE behaviour and every policy-level row in the suite stays green. That is exactly how
  // round 6 deleted it by accident: the union member went unreachable, BOTH of its map rows went
  // dead, and a later round could have flipped either one, expected a behaviour change and got a
  // green suite that changed nothing.
  //
  // The two policies are deliberately NOT pushed apart to make that testable — manufacturing a
  // difference between them would change behaviour to satisfy a test. The guard is an assertion on
  // the KIND instead: `classifyDownstreamFailure` is exported for that one reason, and
  // 'classifies a MalformedOwnerReplyError as malformed-reply, not owner-fault' in
  // `platform-tenants.service.spec.ts` reddens the moment this branch is removed. It is the only
  // test in the suite that can see it, because it is the only one that reads the kind rather than
  // a policy answer. What is still unguarded is the reverse — the two rows quietly drifting apart
  // — and closing that would need a policy difference to exist first.
  if (error instanceof MalformedOwnerReplyError) {
    return 'malformed-reply';
  }
  if (isUnservedCommandError(error)) {
    return 'unserved';
  }
  const statusCode = extractRpcStatusCode(error);
  if (statusCode === undefined || statusCode < 400 || statusCode >= 500) {
    return 'owner-fault';
  }
  return DOMAIN_REFUSAL_STATUS_CODES.has(statusCode)
    ? 'domain-refusal'
    : 'call-refused';
}

/**
 * Whether a rejection is evidence that `services/tenancy` is UNHEALTHY (contract request l1-1 §2,
 * consumed through `InternalRpcOptions.recordFailure`).
 *
 * Without this every rejection counted. Five well-formed reads for tenants that do not exist —
 * proof the owner is alive, reachable and answering — tripped the breaker, and the sixth request
 * on ANY of these five routes got `503 CIRCUIT_OPEN` about a healthy service. Since the breaker is
 * shared, an operator holding only `platform.tenants.view` could deny tenant creation for
 * 30 seconds by asking for five ids that are not there.
 *
 * `circuit-open` is excluded for a second, separate reason: counting it would re-stamp `openedAt`
 * on every blocked call, so a busy route could never reach the half-open reset at all. `unserved`
 * and `call-refused` are excluded because the process is up and answering — opening the breaker
 * over one missing `@MessagePattern`, or over the assertion secret this side failed to mount,
 * would take the other four routes down for a fault tenancy did not have.
 *
 * **Stated as a total map, not as a comparison.** Both policies used to be expressions over a
 * subset (`=== 'owner-fault'`, and a three-way `||`), so adding a sixth kind to
 * `DownstreamFailureKind` compiled and both consumers silently answered `false` for it — the drift
 * the single classifier was introduced to prevent, reintroduced one layer up. `Record<Kind, …>`
 * makes an unclassified kind a compile error in both consumers at once.
 */
const COUNTS_AGAINST_BREAKER: Record<DownstreamFailureKind, boolean> = {
  'circuit-open': false,
  unserved: false,
  'domain-refusal': false,
  'call-refused': false,
  /**
   * TRUE. Round 5 said false and gave two reasons; both were wrong and are recorded here so the
   * next round does not re-derive them:
   *
   * 1. **"Arithmetic — `recordSuccess` already fired."** Circular. It fired only because validation
   *    sat outside `executeInternalRpc`'s operation boundary. Validating inside the transport
   *    removes the premise: one attempt, one verdict, and it is a failure. And the state left
   *    behind was not neutral — `recordSuccess` ZEROES `failures`, so every malformed reply erased
   *    the real failures already banked. Garbage from the owner got no load shedding AND
   *    resuscitated a breaker that was one failure from opening.
   * 2. **"Policy — our checks are stricter than the owner's contract."** Materially false, and
   *    checked at the source rather than assumed: `stepResults` is mandatory in
   *    `libs/contracts/src/tenancy-commands.ts:175` and `toOperationRecord` always emits an array
   *    (`services/tenancy/src/tenancy.service.ts:623`); `approvedBy` is optional only on the
   *    general aggregate, and `approveTenant` returns a non-blank one on every path
   *    (`tenancy.service.ts:187`). Every other required key is non-optional in the contract type.
   *    So a malformed reply is the owner breaking its own contract, which is exactly "tenancy is
   *    sick".
   *
   * The blast radius is real and accepted rather than designed around: this breaker is shared by
   * list, create, get, approve and operation reads, so five malformed replies shed all five for
   * 30 seconds. That is the same treatment `owner-fault` already gets for the same reason, and
   * per-command breakers would be a bigger change made on no evidence.
   */
  'malformed-reply': true,
  'owner-fault': true,
};

function countsAgainstBreaker(error: unknown): boolean {
  return COUNTS_AGAINST_BREAKER[classifyDownstreamFailure(error)];
}

/**
 * Whether the caller's command actually FAILED — the question
 * `veyviz_api_downstream_command_failures_total` claims to answer.
 *
 * Wider than the breaker's set by exactly `unserved` and `call-refused`. Neither is evidence of a
 * sick pod, and both are unambiguously a broken command: an unregistered handler, a missing
 * internal token, an unmounted assertion secret, an 8-second owner timeout, an overload shed at
 * 429. All of those reach the operator as a 5xx, so a counter that hides them reports a healthy
 * gateway through an outage.
 *
 * Narrower by exactly `domain-refusal` and `circuit-open`: a 404 for a tenant that does not exist
 * and a 409 on a conflicting write are the owner answering correctly, and a circuit-open
 * short-circuit is this gateway reporting its own breaker — already counted when the failures that
 * opened it were recorded, and counting it again would multiply one outage by its blocked traffic.
 *
 * Total over the union for the same reason as the map above.
 */
const COUNTS_AS_COMMAND_FAILURE: Record<DownstreamFailureKind, boolean> = {
  'circuit-open': false,
  unserved: true,
  'domain-refusal': false,
  'call-refused': true,
  /** The operator asked for a tenant and got a 502. That is a failed command whoever's fault it is. */
  'malformed-reply': true,
  'owner-fault': true,
};

function countsAsCommandFailure(error: unknown): boolean {
  return COUNTS_AS_COMMAND_FAILURE[classifyDownstreamFailure(error)];
}

/**
 * The acting human, from the verified session and from nowhere else.
 *
 * A machine identity must never stand in for a human on this surface. `PlatformRealmGuard` proves
 * the caller's REALM is the operator realm; it says nothing about whether the principal inside
 * that realm is a person, and a service client provisioned there would otherwise be minted into
 * `approvedBy` as one. `services/tenancy` refuses a non-`user` assertion anyway — this refusal
 * exists so the operator is told at the door, by the service that knows why, instead of reading a
 * 502 about somebody else's verifier.
 *
 * `principalType` is always populated by `OidcGuard` (`resolvePrincipalType` returns one of three
 * values, never undefined); the `?? 'user'` matches `PermissionsGuard`'s own reading so an
 * unauthenticated-but-present shape cannot be refused for a different reason than it deserves.
 */
export function requireHumanOperator(
  user: RequestUser | undefined,
): PlatformOperator {
  const sub = user?.sub?.trim();
  if (!sub) {
    throw new UnauthorizedException('operator identity is required');
  }
  if ((user?.principalType ?? 'user') !== 'user') {
    throw new ForbiddenException(
      'only a human operator may act on the platform tenant surface',
    );
  }
  return {
    sub,
    email: user?.email?.trim() || undefined,
    sid: user?.sid?.trim() || undefined,
    jti: user?.jti?.trim() || undefined,
  };
}

/**
 * "The owner answered with a record" proven, not assumed — the single-record twin of
 * `listTenants`' `Array.isArray` guard.
 *
 * Without it, `undefined`, `null`, `{}` and `{ success: 'true' }` all reach the console as a
 * tenant, an operation or an approval. That is precisely the fail-open `l1-3` part 3 describes on
 * the IAM adapter, where the same permissive shape let a tenant reach ACTIVE with no realm.
 */
function requireRecord(
  result: unknown,
  command: string,
  requiredStringKeys: string[],
): Record<string, unknown> {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new MalformedOwnerReplyError(`${command} did not return a record`);
  }
  const record = result as Record<string, unknown>;
  for (const key of requiredStringKeys) {
    const value = record[key];
    if (typeof value !== 'string' || !value.trim()) {
      throw new MalformedOwnerReplyError(
        `${command} returned a record without ${key}`,
      );
    }
  }
  return record;
}
