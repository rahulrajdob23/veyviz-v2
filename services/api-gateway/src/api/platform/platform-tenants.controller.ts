import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type {
  TenancyOperationAccepted,
  TenancyOperationRecord,
  TenancyTenantPlanFeatures,
  TenancyTenantRecord,
} from '@veyviz/contracts';
import { RequirePermission } from '../../auth/permissions.decorator';
import type { RequestUser } from '../../auth/types';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  PlatformOperationParamsSchema,
  PlatformTenantCreateSchema,
  PlatformTenantAcceptVerificationSchema,
  PlatformTenantDeleteSchema,
  PlatformTenantLifecycleSchema,
  PlatformTenantModulesSchema,
  PlatformTenantParamsSchema,
  PlatformTenantPurgeSchema,
  PlatformTenantRetrySchema,
  type PlatformOperationParams,
  type PlatformTenantCreateInput,
  type PlatformTenantAcceptVerificationInput,
  type PlatformTenantDeleteInput,
  type PlatformTenantLifecycleInput,
  type PlatformTenantModulesInput,
  type PlatformTenantParams,
  type PlatformTenantPurgeInput,
  type PlatformTenantRetryInput,
} from './platform-tenants.dto';
import {
  PlatformTenantsService,
  type PlatformTenantInventory,
} from './platform-tenants.service';

/**
 * Pack 01 WI-4 / pack 02 WI-3: the operator console's door into the tenant control plane.
 *
 * `services/tenancy` has answered `tenancy.tenant.create`, `.get` and `.approve` since `f84a1a5e`
 * and nothing could reach them — the commands were unreachable, never unbuilt. These routes are
 * that reach, and nothing more: every decision about whether a create is legal, whether an
 * approval is allowed at this lifecycle state, and what an idempotency key means stays with the
 * owner. This layer authenticates, validates the shape, pins the platform scope, and translates
 * failures.
 *
 * Deliberately NOT decorated with `@Roles(...)`: a role check would additionally require the
 * customer-realm `admin` role, which platform operators have no reason to hold and every customer
 * admin does.
 *
 * **The permission is not what keeps customers out — `PlatformRealmGuard` is.** An earlier version
 * of this comment claimed `platform.tenants.view` is "seeded only in the `platform` IAM tenant, so
 * holding it is already proof of an operator-realm principal". Both halves were wrong. The catalog
 * is global so any tenant can bind the key, and `PermissionsGuard` resolves bindings in the
 * **authenticated realm** (`permissions.guard.ts:99-110`) — so the binding must be seeded under
 * `PLATFORM_OPERATOR_REALM`, not under `platform`. `platform` remains the catalog-governance
 * tenant and, separately, the `PLATFORM_TENANT_ID` RPC scope on the fan-out. The seeding is L2's
 * and is not done: contract request `l1-1.md` §1.
 *
 * Deliberately no `@Tenant()` parameter either — see `PlatformTenantsService.listTenants`.
 *
 * The policy-audit access record pack 02 WI-4 asks for is written by `PermissionsGuard`, which
 * calls `recordPolicyDecision` for every `@RequirePermission` route with the operator identity,
 * the decision, the method and the path. No second audit write is added here: two records for one
 * read is not a stronger trail, it is a trail that can disagree with itself.
 */
@ApiTags('platform')
@Controller('api/platform')
export class PlatformTenantsController {
  constructor(private readonly platformTenants: PlatformTenantsService) {}

  @Get('tenants')
  @RequirePermission('platform.tenants.view')
  @ApiOperation({
    summary: 'List every tenant in this cell (platform operators only)',
  })
  listTenants(): Promise<PlatformTenantInventory> {
    return this.platformTenants.listTenants();
  }

  /**
   * 202, not 201, and the status is part of the contract rather than a preference.
   *
   * `tenancy.tenant.create` mints the aggregate and enqueues an operation; it never provisions
   * inline (pack 01 line 102). A 201 would tell the console the tenant exists and is done, and the
   * body it returns is an operation id precisely because it is not.
   *
   * `req.user` rather than a body field for the actor — see the schema's `actorId` note.
   */
  @Post('tenants')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('platform.tenants.create')
  @ApiOperation({
    summary: 'Create a tenant and return its provisioning operation (202)',
  })
  createTenant(
    @Body(new ZodValidationPipe(PlatformTenantCreateSchema))
    body: PlatformTenantCreateInput,
    @Req() req: Request & { user?: RequestUser },
  ): Promise<TenancyOperationAccepted> {
    return this.platformTenants.createTenant(body, req.user);
  }

  /**
   * Declared after `GET tenants`, which is the static route, so the parameterised one can never
   * shadow it.
   */
  @Get('tenants/:id')
  @RequirePermission('platform.tenants.view')
  @ApiOperation({ summary: 'Read one tenant aggregate' })
  getTenant(
    @Param(new ZodValidationPipe(PlatformTenantParamsSchema))
    params: PlatformTenantParams,
  ): Promise<TenancyTenantRecord> {
    return this.platformTenants.getTenant(params.id);
  }

  /**
   * The operator write pack 03 step 2 has always read and nothing could produce.
   *
   * `platform.tenants.approve` is enforced here AND named inside the signed assertion the service
   * mints, because `services/tenancy` will not take this gateway's word for who approved. The two
   * are the same string for a reason: `PLATFORM_TENANT_APPROVE_PERMISSION` in
   * `platform-tenants.service.ts` is what goes on the wire, and a spec pins them equal.
   *
   * 200, not 202: unlike create, this one has already happened by the time it answers — the
   * `approvedBy` field is written before the owner replies.
   */
  @Post('tenants/:id/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('platform.tenants.approve')
  @ApiOperation({ summary: 'Approve a tenant awaiting operator approval' })
  approveTenant(
    @Param(new ZodValidationPipe(PlatformTenantParamsSchema))
    params: PlatformTenantParams,
    @Req() req: Request & { user?: RequestUser },
  ): Promise<TenancyTenantRecord> {
    return this.platformTenants.approveTenant(params.id, req.user);
  }

  /**
   * Pack 06 WI-3, register item T2-2: the operator console's stop and start.
   *
   * BOTH ARE GATED ON `platform.tenants.suspend`, one key rather than two, and that is a decision
   * rather than an oversight. The canonical permission catalogue has no `reactivate` action, so a
   * new key would gate this route on something nothing seeds — reactivate would be refused for every
   * operator on every cell, which is strictly worse than an operator who can stop a customer also
   * being able to start them again. See `PLATFORM_TENANT_SUSPEND_PERMISSION` in the service.
   *
   * 202, LIKE CREATE AND UNLIKE APPROVE. These enqueue an operation; the customer is cut off when
   * the engine drives it, not when this route answers. A 200 would tell the console the customer was
   * already stopped, which is the one thing a suspension screen must not get wrong.
   *
   * Declared AFTER `GET tenants/:id`, so no parameterised route can shadow a static one, and the
   * suffix keeps them unambiguous from the approve route above.
   */
  @Post('tenants/:id/suspend')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('platform.tenants.suspend')
  @ApiOperation({
    summary:
      'Stop a customer’s service and return the operation that does it (202)',
  })
  suspendTenant(
    @Param(new ZodValidationPipe(PlatformTenantParamsSchema))
    params: PlatformTenantParams,
    @Body(new ZodValidationPipe(PlatformTenantLifecycleSchema))
    body: PlatformTenantLifecycleInput,
    @Req() req: Request & { user?: RequestUser },
  ): Promise<TenancyOperationAccepted> {
    return this.platformTenants.suspendTenant(params.id, body, req.user);
  }

  @Post('tenants/:id/reactivate')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('platform.tenants.suspend')
  @ApiOperation({
    summary: 'Start a suspended customer’s service again (202)',
  })
  reactivateTenant(
    @Param(new ZodValidationPipe(PlatformTenantParamsSchema))
    params: PlatformTenantParams,
    @Body(new ZodValidationPipe(PlatformTenantLifecycleSchema))
    body: PlatformTenantLifecycleInput,
    @Req() req: Request & { user?: RequestUser },
  ): Promise<TenancyOperationAccepted> {
    return this.platformTenants.reactivateTenant(params.id, body, req.user);
  }

  /**
   * The two RECOVERY routes, and until they landed the operator console had no answer for a customer
   * whose provisioning failed. Measured on `veyviz-staging`: three tenants at `PROVISIONING_FAILED`
   * with `tenancy_attempts_exhausted`, and the engine's claim query never selects a failed row — so
   * there was no route, no command and no automatic path back. The only recovery was a hand-written
   * database mutation.
   *
   * `POST .../retry` re-drives the tenant's newest operation. Gated on `platform.operations.retry` —
   * the catalogue's own key for exactly this, declared under `platform.operations` and enforced
   * nowhere until now. NOT on `platform.tenants.view`: reading why a customer failed and re-driving
   * their provisioning are a read and a write, and the comment below explains why the read shares a
   * key with the inventory. The write must not.
   *
   * `POST .../delete` requests a customer's deletion. Gated on `platform.tenants.delete`, which has
   * been in the catalogue since pack 05 and gated NO route — `operator-realm-bootstrap.service.ts`
   * says so in as many words and withholds the grant for that reason. The route exists now, so the
   * grant is owed, and both halves land in one commit because a spec derives the operator grant from
   * the routes this module actually registers and asserts set equality.
   *
   * IT DOES NOT REUSE `platform.tenants.suspend`, and the contrast with reactivate two methods up is
   * the whole argument: reactivate shares suspend's key because they are inverses of each other, so
   * holding one without the other buys an attacker nothing. Deletion has no inverse.
   *
   * `POST`, NOT `DELETE`, and it is not a REST oversight. The request carries a body — an idempotency
   * key, a reason, and the confirmation token — and a `DELETE` with a required body is a shape
   * proxies, CDNs and fetch wrappers are entitled to drop. It would also read as "the customer is
   * gone", and this route does not delete a customer's data: it drives one lifecycle edge to
   * `DELETION_REQUESTED`, which stops them being served. `POST` beside `suspend` and `reactivate` is
   * the honest shape — a lifecycle transition an operator requests, answered 202 with the operation
   * that performs it.
   *
   * BOTH 202, LIKE CREATE AND THE LIFECYCLE PAIR. Each enqueues or re-arms an operation; the engine
   * does the work on its next poll. A 200 would tell an operator the customer was fixed, or stopped,
   * at a moment when they demonstrably were not.
   *
   * Declared AFTER the static routes and after `GET tenants/:id`, so no parameterised route can
   * shadow a static one — same rule as every route above.
   */
  @Post('tenants/:id/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('platform.operations.retry')
  @ApiOperation({
    summary: 'Re-drive a failed provisioning operation and return it (202)',
  })
  retryTenantOperation(
    @Param(new ZodValidationPipe(PlatformTenantParamsSchema))
    params: PlatformTenantParams,
    @Body(new ZodValidationPipe(PlatformTenantRetrySchema))
    body: PlatformTenantRetryInput,
    @Req() req: Request & { user?: RequestUser },
  ): Promise<TenancyOperationAccepted> {
    return this.platformTenants.retryTenantOperation(params.id, body, req.user);
  }

  @Post('tenants/:id/delete')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('platform.tenants.delete')
  @ApiOperation({
    summary:
      'Request a customer’s deletion and return the operation that does it (202)',
  })
  deleteTenant(
    @Param(new ZodValidationPipe(PlatformTenantParamsSchema))
    params: PlatformTenantParams,
    @Body(new ZodValidationPipe(PlatformTenantDeleteSchema))
    body: PlatformTenantDeleteInput,
    @Req() req: Request & { user?: RequestUser },
  ): Promise<TenancyOperationAccepted> {
    return this.platformTenants.deleteTenant(params.id, body, req.user);
  }

  /**
   * THE SECOND HALF OF A DELETION, AND THE MOST DESTRUCTIVE ROUTE IN THIS PRODUCT.
   *
   * `POST .../delete` stops a customer being served and drives one edge to `DELETION_REQUESTED`. This
   * one destroys their data: it walks `TENANT_PURGE_COMMANDS` — every owner service, one step each,
   * recorded on the operation timeline — deletes their Keycloak realm, and lands the tenant in
   * `DELETED`. `PURGING` has exactly one edge out and it goes forward. There is no undo and no route
   * that puts any of it back.
   *
   * `platform.tenants.delete`, THE SAME KEY AS DELETE, AND THAT IS THE CONTRACT'S DECISION RATHER THAN
   * A SHORTCUT. `@veyviz/contracts` states it in as many words: a new key would need a catalogue entry,
   * an IAM canonical entry and a grant on the operator role, so until that whole chain deployed nobody
   * could purge anything — including the customers already sitting in `DELETION_REQUESTED`, who are the
   * reason this route exists. What makes the second half a SEPARATE authorisation is the owner's
   * second-person rule, which needs no deploy to be true: `services/tenancy` refuses a purge whose actor
   * requested any of this tenant's deletions, so the operator who asked cannot also destroy.
   *
   * THE ASSERTION NAMES `tenancy.tenant.purge`, not the permission's namesake command. The owner binds
   * an assertion to the command it was minted for, so holding the key is not the same as holding a
   * ticket: a delete assertion cannot drive a purge. That is the second reason one key gates two routes
   * without the two acts collapsing into one.
   *
   * `POST`, NOT `DELETE`, for the reason `deleteTenant` gives one method up — the body carries an
   * idempotency key, a required reason and a required confirmation, and a `DELETE` with a required body
   * is a shape proxies and fetch wrappers are entitled to drop. Here the dropped body would be the
   * typed customer name.
   *
   * 202, LIKE EVERY OTHER WRITE HERE. The acceptance is written; not one owner service has been asked
   * yet. A 200 would tell an operator a customer's data was destroyed at the moment the engine had not
   * begun, and this is the one route where believing that too early cannot be walked back.
   *
   * Declared after the static routes and after `GET tenants/:id`, so no parameterised route shadows a
   * static one — the same rule as every route above.
   */
  @Post('tenants/:id/purge')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('platform.tenants.delete')
  @ApiOperation({
    summary:
      'Destroy a customer’s data across every owner service and return the operation (202)',
  })
  purgeTenant(
    @Param(new ZodValidationPipe(PlatformTenantParamsSchema))
    params: PlatformTenantParams,
    @Body(new ZodValidationPipe(PlatformTenantPurgeSchema))
    body: PlatformTenantPurgeInput,
    @Req() req: Request & { user?: RequestUser },
  ): Promise<TenancyOperationAccepted> {
    return this.platformTenants.purgeTenant(params.id, body, req.user);
  }

  /**
   * THE THIRD RECOVERY ROUTE, and it is the one that answers "and then what?" for a customer the
   * machine cannot finish.
   *
   * `verify` parks when nothing answers it: no attempt spent, re-driven every 30 s, cleared when the
   * thing it waits on lands. Measured on `veyviz-staging`, nothing landed — every customer ever
   * created sat at `WAITING_CONFIGURATION` / `verify`, retry refuses a parked operation by design, and
   * the only interaction an operator had on that row was Remove. A state a customer cannot leave is
   * not an actionable state however loudly the console renders it.
   *
   * `platform.tenants.verify`, ITS OWN KEY. An operator entitled to press "try again" is not thereby
   * entitled to say "call it verified" — the first re-runs a check, the second replaces one. The
   * catalogue gained the action in the same commit as this route, and the operator grant with it,
   * because the bootstrap spec asserts set equality against the routes this module registers.
   *
   * `POST`, 202, and a REQUIRED reason in the body. The 202 is the same promise the rest of this
   * surface makes: the acceptance is written, the work is not done — the engine resumes at `activate`,
   * which still refuses a customer with no live invitation for their administrator.
   *
   * Declared after the static routes and after `GET tenants/:id`, so no parameterised route shadows a
   * static one — the same rule as every route above.
   */
  @Post('tenants/:id/accept-verification')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('platform.tenants.verify')
  @ApiOperation({
    summary:
      'Accept a customer whose verification could not be completed and return the operation (202)',
  })
  acceptTenantVerification(
    @Param(new ZodValidationPipe(PlatformTenantParamsSchema))
    params: PlatformTenantParams,
    @Body(new ZodValidationPipe(PlatformTenantAcceptVerificationSchema))
    body: PlatformTenantAcceptVerificationInput,
    @Req() req: Request & { user?: RequestUser },
  ): Promise<TenancyOperationAccepted> {
    return this.platformTenants.acceptTenantVerification(
      params.id,
      body,
      req.user,
    );
  }

  /**
   * Owner decision D15's Plan & Features read — what this customer is on, what they hold, what this
   * deployment can sell them, and why every capability they have resolved.
   *
   * `platform.tenants.view`, the same key as the customer detail read it renders inside: an operator
   * entitled to open a customer is entitled to see what that customer is entitled to. The split that
   * matters is on the WRITE below, which carries `platform.entitlements.manage`.
   *
   * Declared after the static `GET tenants` and after `GET tenants/:id`, so no parameterised route
   * shadows a static one and the suffix keeps this unambiguous from the aggregate read.
   */
  @Get('tenants/:id/plan-features')
  @RequirePermission('platform.tenants.view')
  @ApiOperation({
    summary:
      'Read a customer’s plan, module composition, module offers and capability provenance',
  })
  getPlanFeatures(
    @Param(new ZodValidationPipe(PlatformTenantParamsSchema))
    params: PlatformTenantParams,
  ): Promise<TenancyTenantPlanFeatures> {
    return this.platformTenants.getPlanFeatures(params.id);
  }

  /**
   * Owner decision D15's compose. Until this route existed, "the operator composes any module
   * combination for any customer" was not operator-possible, and D15 says in as many words that it
   * "must not be claimed" until it is.
   *
   * 200, ALONE WITH APPROVE ON THIS SURFACE, and for the same reason approve is: it opens no
   * operation. The composition is written by the time the owner replies and the reply is the new
   * state, so the console renders it rather than following a timeline. A 202 would tell an operator
   * to wait for something that has already happened.
   *
   * `platform.entitlements.manage` — the catalogue's own key for entitlement authority, and NOT a
   * lifecycle key. See `PLATFORM_ENTITLEMENTS_MANAGE_PERMISSION` in the service.
   */
  @Post('tenants/:id/modules')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('platform.entitlements.manage')
  @ApiOperation({ summary: 'Compose a customer’s module set (200)' })
  composeTenantModules(
    @Param(new ZodValidationPipe(PlatformTenantParamsSchema))
    params: PlatformTenantParams,
    @Body(new ZodValidationPipe(PlatformTenantModulesSchema))
    body: PlatformTenantModulesInput,
    @Req() req: Request & { user?: RequestUser },
  ): Promise<TenancyTenantPlanFeatures> {
    return this.platformTenants.composeTenantModules(params.id, body, req.user);
  }

  /**
   * Gated on `platform.tenants.view`, not on a permission of its own.
   *
   * An operation record is the timeline of a tenant's provisioning — the same fact the tenant
   * inventory shows, one level of detail down. A separate key would have to be seeded separately
   * and would leave an operator able to list tenants but not read why one of them failed, which is
   * the moment the console exists for. `platform.operations.retry` is the WRITE side and is enforced
   * on `POST tenants/:id/retry` above, which is where that split belongs.
   */
  @Get('operations/:operationId')
  @RequirePermission('platform.tenants.view')
  @ApiOperation({ summary: 'Read one tenant provisioning operation timeline' })
  getOperation(
    @Param(new ZodValidationPipe(PlatformOperationParamsSchema))
    params: PlatformOperationParams,
  ): Promise<TenancyOperationRecord> {
    return this.platformTenants.getOperation(params.operationId);
  }
}
