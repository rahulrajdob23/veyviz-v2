import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { RequirePermission } from '../../auth/permissions.decorator';
import type { RequestUser } from '../../auth/types';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  PlatformOperatorInviteSchema,
  type PlatformOperatorInviteInput,
} from './platform-operators.dto';
import { PlatformOperatorsService } from './platform-operators.service';

/**
 * "Invite a second member of staff" — the console's door to Veyviz's own operator realm.
 *
 * **WHY IT HAD TO EXIST AT ALL, since almost none of the machinery underneath it is new.** Adding an
 * operator was possible before this: set `operatorRealmBootstrap.enabled` and name the address, and
 * the Helm post-upgrade hook invites them. That path costs a full deploy per colleague, runs under
 * `--rollback-on-failure` so a mail failure reverts the release, and settles a `pending` invitation
 * as `unchanged` rather than re-sending — so a link that expired unnoticed could not be re-issued at
 * all. These two routes are the same invitation, without a deploy and with a re-send.
 *
 * **WHY IT LIVES UNDER `/api/platform` RATHER THAN ON THE EXISTING IAM SURFACE.**
 * `PlatformRealmGuard` is an inverse fence: a session on the operator realm is refused on every
 * non-platform path, so `/api/iam/principals/users` and `/api/iam/users/invite` are unreachable for
 * the only audience that would use them — and `prod.admin` holds no `iam.*` key, so they would be
 * refused a second time on permission. Any operator-facing route must be written here.
 *
 * **WHAT KEEPS A CUSTOMER OUT, in order.** `PlatformRealmGuard` refuses any session whose realm is
 * not `PLATFORM_OPERATOR_REALM` before a permission is ever evaluated, and `req.user.tenantId` is a
 * value `OidcGuard` has already reconciled against the token's issuer, so it cannot be spoofed by a
 * claim. The permission is the second gate, not the first: `CANONICAL_PERMISSION_CATALOG` is global,
 * so a customer-tenant admin can bind `platform.operators.invite` inside their own tenant and it
 * buys them nothing. `platform-realm.guard.spec.ts` pins that ordering; the spec beside this file
 * pins that these two routes are inside the fence.
 *
 * Deliberately no `@Roles(...)` and no `@Tenant()`, for the same reasons `PlatformTenantsController`
 * gives: a role check would additionally require the customer-realm `admin` role, and the tenant
 * this surface acts on is the operator realm, decided by the service from deployment configuration
 * rather than by anything on the request.
 *
 * The policy-audit record is written by `PermissionsGuard` for every `@RequirePermission` route,
 * with the operator identity, the decision, the method and the path. No second audit write is added
 * here — two records for one action is not a stronger trail, it is a trail that can disagree with
 * itself.
 */
@ApiTags('platform')
@Controller('api/platform')
export class PlatformOperatorsController {
  constructor(private readonly operators: PlatformOperatorsService) {}

  /**
   * `platform.operators.view`, NOT `platform.tenants.view`, and the distinction is the point.
   *
   * A tenant is a customer; an operator is a colleague. Riding the tenant read key would make
   * "may read the customer inventory" silently start meaning "may read the staff list" for every
   * cell, including any future role composed of tenant keys alone.
   *
   * It is a separate key from `invite` below for the reason `platform.tenants` splits view from
   * create, and more sharply: `invite` mints a principal who will hold EVERY key in the platform
   * block, including `tenants.delete` and `operators.invite` itself. Being entitled to see who is on
   * staff is not being entitled to add to it. Both are granted to `prod.admin` today, so the split
   * separates nothing on this cell — it is the vocabulary that has to be right, because roles are
   * composed from it later and a key that conflates a read with the widest write in the product
   * cannot be un-conflated afterwards.
   */
  @Get('operators')
  @RequirePermission('platform.operators.view')
  @ApiOperation({
    summary:
      'List the invitations to this cell’s operator realm and where each one got to',
  })
  listOperators(): Promise<{ items: unknown[]; truncated: boolean }> {
    return this.operators.listOperators();
  }

  /**
   * Invite a colleague onto the operator realm, or re-send to one already invited.
   *
   * 202, LIKE CREATE AND THE LIFECYCLE PAIR, AND UNLIKE APPROVE. What has certainly happened when
   * this answers is that an invitation row was claimed and a one-time link was mailed. What has NOT
   * happened is that anybody can do anything: the human has to open the link and set a password, and
   * only then does a read converge their binding to `prod.admin`. A 201 would tell an operator their
   * colleague exists, at the moment they demonstrably do not.
   *
   * NO IDEMPOTENCY KEY, and its absence is a decision rather than an omission. The address IS the
   * key: `iam_invitations` is uniquely indexed on `(tenantId, email)` and a second call for the same
   * address recycles the account, so pressing the button twice mails one live link either way. A key
   * would promise a dedupe that the natural key already provides, and a promise nothing checks is
   * worse than none.
   *
   * NO ROLE OR PRIVILEGE FIELD IN THE BODY — see `PlatformOperatorInviteSchema`. The invitee gets
   * the operator administrator role and there is no other kind of operator in v1, so the route
   * offers no choice rather than offering one nobody asked for.
   *
   * Declared after `GET operators`, which is the static read, keeping this file's route order the
   * same shape as `PlatformTenantsController`'s: statics first, so no parameterised route added
   * later can shadow one.
   */
  @Post('operators')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('platform.operators.invite')
  @ApiOperation({
    summary:
      'Invite a member of Veyviz staff, or re-send to one already invited (202)',
  })
  inviteOperator(
    @Body(new ZodValidationPipe(PlatformOperatorInviteSchema))
    body: PlatformOperatorInviteInput,
    @Req() req: Request & { user?: RequestUser },
  ): Promise<{ email: string; expiresAt: string }> {
    return this.operators.inviteOperator(body, req.user);
  }
}
