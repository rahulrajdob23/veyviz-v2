import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  STAFF_GROUP_COMMANDS,
  StaffGroupArchiveBodySchema,
  StaffGroupListBodySchema,
  StaffGroupListResultSchema,
  StaffGroupReadBodySchema,
  StaffGroupRecordSchema,
  StaffGroupUpsertBodySchema,
} from '@veyviz/contracts/dist/staff-group-v1';
import { z } from 'zod';
import type { Request } from 'express';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import { isDashboardStatsTenantEnabled, resolveDashboardStatsTrialSite } from '../../ws/dashboard-stats-trial-scope';
import { expandPermissionAliases } from '../../auth/permission-aliases';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { Tenant } from '../../auth/tenant.decorator';
import { tenantState } from '../../auth/tenant-state';
import { tenantCapabilityAccess } from '../../auth/tenant-capability-access';
import { readPlatformOperatorRealm } from '../platform/platform-realm.guard';
import type { RequestUser } from '../../auth/types';
import { getRequestAuditMetadata, resolveRequestSourceIp } from '../../common/request-audit';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  BindingUpsertInput,
  BindingUpsertSchema,
  PermissionUpsertInput,
  PermissionUpsertSchema,
  RevocationCreateInput,
  RevocationCreateSchema,
  RoleUpsertInput,
  RoleUpsertSchema,
  SelfSessionLogoutInput,
  SelfSessionLogoutSchema,
} from '../../dto/iam.dto';
import { IamService } from './iam.service';

const UI_SCOPED_PERMISSION_KEYS = [
  'alerts.alerts.read',
  'analytics.perimeters.read',
  'analytics.history.read',
  'analytics.lnpr.read',
  'lpr.visits.annotate',
  'lpr.policies.read',
  'lpr.policies.write',
  'lpr.purposes.read',
  'lpr.purposes.write',
  'lpr.settings.configure',
  'lpr.authorities.notify',
  'analytics.kpis.read',
  'analytics.global_kpis.read',
  'analytics.tree_grid.read',
  'analytics.trends.read',
  'analytics.floor_traffic.read',
  'analytics.infrastructure.read',
  'analytics.leaderboards.read',
  'analytics.hot_cold_zones.read',
  'analytics.conversion.read',
  'analytics.directory.read',
  'camera.registry.read',
  'topology.agents.read',
  'topology.sites.read',
  'topology.sites.write',
  'topology.ai_rule_criteria.read',
  'topology.ai_rule_criteria.write',
  'camera.streams.read',
  'camera.ptz.control',
  'dashboard.snapshots.read',
  'dashboard.history.read',
  'dashboard.events.read',
  'recording.files.read',
  'recording.signed_urls.export',
  'recording.files.delete',
  'forensics.searches.read',
  'forensics.searches.execute',
  'forensics.photo_policy.configure',
  'operations.ledger.read',
  'operations.events.review',
  'operations.rules.read',
  'operations.context.read',
  'operations.camera_capability.read',
  'operations.reports.run',
  'report.jobs.execute',
  'report.summary.read',
  'report.template_data.read',
  'report.uploads.write',
] as const;

const StaffGroupListQuerySchema = StaffGroupListBodySchema.extend({
  limit: z.string().regex(/^\d{1,3}$/).transform(Number).pipe(StaffGroupListBodySchema.shape.limit).optional(),
});
const StaffGroupArchiveInputSchema = StaffGroupArchiveBodySchema.omit({ groupId: true });

@ApiTags('iam')
@Controller('api/iam')
export class IamController {
  constructor(
    private readonly iamService: IamService,
    private readonly permissionsResolver: PermissionsResolverService,
  ) {}

  @Get('me')
  async currentAccess(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(z.object({ cameraId: z.string().trim().min(1).max(128).optional() }))) query: { cameraId?: string } = {},
  ) {
    const user = req.user;
    const cameraId = query.cameraId;
    if (!user) {
      // This used to return a 200 with empty roles/permissions. Every consumer
      // reads that as "this operator is allowed nothing" and hides every screen,
      // which is indistinguishable from a real account with no grants - the
      // failure never surfaces. `/iam/me` with no authenticated principal is an
      // authentication failure, and the web access provider already renders a
      // non-200 as an error rather than as an empty permission set.
      throw new UnauthorizedException('authenticated principal required');
    }

    const principalType = user.principalType ?? 'user';
    const requestId = getRequestAuditMetadata(req).requestId;
    const principalIds = Array.from(
      new Set(
        [user.sub, ...(user.principalIds ?? [])]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );

    const resolvedAccessSets = await Promise.all(
      principalIds.map(async (principalId) => {
        const [resolvedPermissions, scopedPermissions] = await Promise.all([
          this.permissionsResolver.resolvePermissions(
            tenantId,
            principalType,
            principalId,
            undefined,
            requestId,
          ),
          this.permissionsResolver.resolveScopedPermissionsInAnyScope(
            tenantId,
            principalType,
            principalId,
            [...UI_SCOPED_PERMISSION_KEYS],
            undefined,
            requestId,
          ),
        ]);
        return {
          resolvedPermissions,
          scopedPermissions,
        };
      }),
    );

    const directPermissions = await tenantCapabilityAccess.filterPermissions(tenantId, principalType, [
      ...(user.permissions ?? []),
      ...resolvedAccessSets.flatMap((entry) => entry.resolvedPermissions),
    ]);
    // The Web uses concrete keys from this response. Only an authored alias may add its canonical keys.
    const permissions = Array.from(
      expandPermissionAliases(directPermissions, {
        includeReverseAliases: principalType !== 'user' || tenantId === readPlatformOperatorRealm(),
      }),
    ).sort((left, right) => left.localeCompare(right));

    const scopedCandidates = Array.from(
      new Set(resolvedAccessSets.flatMap((entry) => entry.scopedPermissions)),
    );
    const availableScopedPermissions = new Set(
      await tenantCapabilityAccess.filterPermissions(tenantId, principalType, scopedCandidates),
    );
    const scopedPermissions = scopedCandidates
      .filter((permission) => availableScopedPermissions.has(permission))
      .filter((permission) => !permissions.includes(permission))
      .sort((left, right) => left.localeCompare(right));

    const sdTicket = cameraId
      ? {
          cameraId,
          allowed: (principalType !== 'user' || await tenantCapabilityAccess.scopeAllowed(tenantId, 'sd')) &&
            expandPermissionAliases([
            ...(user.permissions ?? []),
            ...(await Promise.all(principalIds.map((principalId) =>
              this.permissionsResolver.resolvePermissions(
                tenantId, principalType, principalId,
                { cameraId, sourceIp: resolveRequestSourceIp(req, 'auth') }, requestId,
              ),
            ))).flat(),
          ]).has('ws.tickets.execute'),
        }
      : undefined;

    // Branding comes from the selected authenticated tenant, not email discovery.
    // A catalogue outage must not turn a valid permission response into a failure.
    const tenantDisplayName = await tenantState.catalogDiscoveryTenants()
      .then((tenants) => tenants?.find((tenant) => tenant.realm === tenantId)?.displayName?.trim())
      .catch(() => undefined);

    return {
      tenant: { realm: tenantId, displayName: tenantDisplayName || tenantId },
      principalType,
      principalIds,
      roles: user.roles ?? [],
      permissions,
      scopedPermissions,
      runtimeCapabilities: {
        dashboardStatsSiteId: resolveDashboardStatsTrialSite(tenantId),
        dashboardStatsAllAuthorizedSites: isDashboardStatsTenantEnabled(tenantId) && !process.env.DASHBOARD_STATS_TRIAL_SCOPE,
        ...(sdTicket ? { sdTicket } : {}),
      },
    };
  }

  @Get('staff-groups')
  @RequirePermission('iam.bindings.read')
  async listStaffGroups(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query() query: unknown,
  ) {
    const actor = this.staffGroupActor(tenantId, req);
    const body = StaffGroupListBodySchema.parse(StaffGroupListQuerySchema.parse(query ?? {}));
    const result = StaffGroupListResultSchema.parse(
      await this.iamService.staffGroups(STAFF_GROUP_COMMANDS.list, actor, body),
    );
    for (const group of result.groups) this.requireStaffGroupTenant(group.tenantId, tenantId);
    return result;
  }

  @Get('staff-groups/:groupId')
  @RequirePermission('iam.bindings.read')
  async readStaffGroup(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Param('groupId') groupId: string,
  ) {
    const actor = this.staffGroupActor(tenantId, req);
    const body = StaffGroupReadBodySchema.parse({ groupId });
    const result = StaffGroupRecordSchema.parse(
      await this.iamService.staffGroups(STAFF_GROUP_COMMANDS.read, actor, body),
    );
    this.requireStaffGroupTenant(result.tenantId, tenantId);
    return result;
  }

  @Post('staff-groups')
  @HttpCode(200)
  @RequirePermission('iam.roles.write')
  async upsertStaffGroup(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Body() raw: unknown,
  ) {
    const actor = this.staffGroupActor(tenantId, req);
    const body = StaffGroupUpsertBodySchema.parse(raw);
    const result = StaffGroupRecordSchema.parse(
      await this.iamService.staffGroups(STAFF_GROUP_COMMANDS.upsert, actor, body),
    );
    this.requireStaffGroupTenant(result.tenantId, tenantId);
    return result;
  }

  @Post('staff-groups/:groupId/archive')
  @HttpCode(200)
  @RequirePermission('iam.roles.write')
  async archiveStaffGroup(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Param('groupId') groupId: string,
    @Body() raw: unknown,
  ) {
    const actor = this.staffGroupActor(tenantId, req);
    const body = StaffGroupArchiveBodySchema.parse({ ...StaffGroupArchiveInputSchema.parse(raw), groupId });
    const result = StaffGroupRecordSchema.parse(
      await this.iamService.staffGroups(STAFF_GROUP_COMMANDS.archive, actor, body),
    );
    this.requireStaffGroupTenant(result.tenantId, tenantId);
    return result;
  }

  private staffGroupActor(tenantId: string, req: Request & { user?: RequestUser }) {
    if (process.env.TICKETING_GROUP_ROUTING_ENABLED !== 'true') {
      throw new NotFoundException('Staff groups unavailable');
    }
    const user = req.user;
    if (
      user?.principalType !== 'user' || user.authnMethod !== 'bearer' ||
      !tenantId || tenantId !== user.tenantId || !user.sub || user.raw.sub !== user.sub
    ) {
      throw new UnauthorizedException('Staff group session required');
    }
    if (process.env.TICKETING_STAFF_GROUPS_TENANT_ID !== tenantId) {
      throw new NotFoundException('Staff groups unavailable');
    }
    const sid = user.sid?.trim();
    const sessionKind = sid ? 'sid' as const : 'jti' as const;
    const sessionId = sid || user.jti?.trim();
    const sessionVersion = [user.raw.session_version, user.raw.auth_time, user.raw.iat].find(
      (value): value is number => Number.isSafeInteger(value) && (value as number) >= 0,
    );
    if (!sessionId || sessionVersion === undefined) {
      throw new UnauthorizedException('Staff group session required');
    }
    return {
      tenantId,
      actorId: user.sub,
      principalType: 'user' as const,
      authorizationContext: { sessionId, sessionKind, sessionVersion },
      sourceIp: resolveRequestSourceIp(req, 'auth'),
    };
  }

  private requireStaffGroupTenant(actualTenant: string, tenantId: string) {
    if (actualTenant !== tenantId) throw new NotFoundException('Staff group unavailable');
  }

  @Get('roles')
  @Roles('admin')
  @RequirePermission('iam.roles.read')
  async listRoles(@Tenant() tenantId: string) {
    return this.iamService.listRoles(tenantId);
  }

  @Post('roles')
  @Roles('admin')
  @RequirePermission('iam.roles.write')
  async createRole(
    @Body(new ZodValidationPipe(RoleUpsertSchema))
    body: RoleUpsertInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.iamService.upsertRole(tenantId, body, req.user?.sub, undefined);
  }

  @Put('roles/:roleId')
  @Roles('admin')
  @RequirePermission('iam.roles.write')
  async updateRole(
    @Param('roleId') roleId: string,
    @Body(new ZodValidationPipe(RoleUpsertSchema))
    body: RoleUpsertInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.iamService.upsertRole(tenantId, body, req.user?.sub, roleId);
  }

  @Post('roles/seed-built-in')
  @Roles('admin')
  @RequirePermission('iam.roles.write')
  async seedBuiltInRoles(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const requestId = getRequestAuditMetadata(req).requestId;
    return this.iamService.seedBuiltInRoles(
      tenantId,
      req.user?.sub ?? '',
      requestId,
    );
  }

  @Delete('roles/:roleId')
  @Roles('admin')
  @RequirePermission('iam.roles.delete')
  async deleteRole(
    @Param('roleId') roleId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.iamService.deleteRole(tenantId, roleId, req.user?.sub);
  }

  @Post('roles/migrate-legacy-permissions')
  @Roles('admin')
  @RequirePermission('iam.roles.write')
  async migrateLegacyRolePermissions(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.iamService.migrateLegacyRolePermissions(
      tenantId,
      req.user?.sub,
    );
  }

  @Get('permissions')
  @Roles('admin')
  @RequirePermission('iam.permissions.read')
  async listPermissions(@Tenant() tenantId: string) {
    return this.iamService.listPermissions(tenantId);
  }

  @Post('permissions')
  @Roles('admin')
  @RequirePermission('iam.permissions.write')
  async createPermission(
    @Body(new ZodValidationPipe(PermissionUpsertSchema))
    body: PermissionUpsertInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const actorId = req.user?.sub ?? '';
    return this.iamService.upsertPermission(tenantId, actorId, body);
  }

  @Delete('permissions/:permissionId')
  @Roles('admin')
  @RequirePermission('iam.permissions.delete')
  async deletePermission(
    @Param('permissionId') permissionId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const actorId = req.user?.sub ?? '';
    return this.iamService.deletePermission(tenantId, actorId, permissionId);
  }

  @Get('bindings')
  @Roles('admin')
  @RequirePermission('iam.bindings.read')
  async listBindings(@Tenant() tenantId: string) {
    return this.iamService.listBindings(tenantId);
  }

  @Get('principals/users')
  @Roles('admin')
  @RequirePermission('iam.bindings.read')
  async listUserPrincipals(
    @Tenant() tenantId: string,
    @Query('query') query?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit =
      typeof limit === 'string' && limit.trim() ? Number(limit) : undefined;
    return this.iamService.listUserPrincipals(tenantId, query, parsedLimit);
  }

  @Get('principals/users/:userId/sessions')
  @Roles('admin')
  @RequirePermission('iam.bindings.read')
  async listUserSessions(
    @Tenant() tenantId: string,
    @Param('userId') userId: string,
  ) {
    return this.iamService.listUserSessions(tenantId, userId);
  }

  @Get('principals/users/:userId/session-history')
  @Roles('admin')
  @RequirePermission('iam.audit.read')
  async listUserSessionHistory(
    @Tenant() tenantId: string,
    @Param('userId') userId: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit =
      typeof limit === 'string' && limit.trim() ? Number(limit) : undefined;
    return this.iamService.listSessionHistory(tenantId, userId, parsedLimit);
  }

  @Get('account/sessions')
  async listOwnSessions(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const userId = req.user?.sub?.trim();
    if (!userId) {
      return {
        data: [],
        degraded: true,
        reason: 'authenticated_user_required',
      };
    }
    return this.iamService.listUserSessions(tenantId, userId);
  }

  @Get('account/session-history')
  async listOwnSessionHistory(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('limit') limit?: string,
  ) {
    const userId = req.user?.sub?.trim();
    if (!userId) {
      return {
        data: [],
        degraded: true,
        reason: 'authenticated_user_required',
      };
    }
    const parsedLimit =
      typeof limit === 'string' && limit.trim() ? Number(limit) : undefined;
    return this.iamService.listSessionHistory(tenantId, userId, parsedLimit);
  }

  @Post('account/sessions/logout')
  async logoutOwnSessions(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(SelfSessionLogoutSchema))
    body: SelfSessionLogoutInput,
  ) {
    const userId = req.user?.sub?.trim();
    if (!userId) {
      return {
        success: false,
        degraded: true,
        reason: 'authenticated_user_required',
      };
    }
    const result = await this.iamService.logoutOwnSessions(
      tenantId,
      userId,
      body.mode,
      body.sessionId,
    );
    const sid = req.user?.sid?.trim();
    const jti = req.user?.jti?.trim();
    if (body.mode === 'all' && (sid || jti)) {
      const revocation = await this.iamService.createRevocation(
        tenantId,
        {
          sid,
          jti,
          reason: 'account_session_logout',
        },
        userId,
      );
      return {
        ...result,
        revocation,
      };
    }
    return result;
  }

  @Post('principals/users/:userId/sessions/logout')
  @Roles('admin')
  @RequirePermission('iam.revocations.revoke')
  async logoutUserSessions(
    @Tenant() tenantId: string,
    @Param('userId') userId: string,
  ) {
    return this.iamService.logoutUserSessions(tenantId, userId);
  }

  @Post('principals/users/:userId/disable')
  @Roles('admin')
  @RequirePermission('iam.bindings.revoke')
  async disableUser(
    @Tenant() tenantId: string,
    @Param('userId') userId: string,
  ) {
    return this.iamService.disableUser(tenantId, userId);
  }

  @Delete('principals/users/:userId')
  @Roles('admin')
  @RequirePermission('iam.bindings.revoke')
  async deleteUser(
    @Tenant() tenantId: string,
    @Param('userId') userId: string,
  ) {
    return this.iamService.deleteUser(tenantId, userId);
  }

  @Post('sessions/logout-all')
  @Roles('admin')
  @RequirePermission('iam.revocations.revoke')
  async logoutAllSessions(@Tenant() tenantId: string) {
    return this.iamService.logoutAllSessions(tenantId);
  }

  @Post('bindings')
  @Roles('admin')
  @RequirePermission('iam.bindings.grant')
  async createBinding(
    @Body(new ZodValidationPipe(BindingUpsertSchema))
    body: BindingUpsertInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.iamService.upsertBinding(tenantId, body, req.user?.sub);
  }

  @Delete('bindings/:bindingId')
  @Roles('admin')
  @RequirePermission('iam.bindings.revoke')
  async deleteBinding(
    @Param('bindingId') bindingId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.iamService.deleteBinding(tenantId, bindingId, req.user?.sub);
  }

  @Get('revocations')
  @Roles('admin')
  @RequirePermission('iam.revocations.read')
  async listRevocations(@Tenant() tenantId: string) {
    return this.iamService.listRevocations(tenantId);
  }

  @Post('revocations')
  @Roles('admin')
  @RequirePermission('iam.revocations.revoke')
  async createRevocation(
    @Body(new ZodValidationPipe(RevocationCreateSchema))
    body: RevocationCreateInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.iamService.createRevocation(tenantId, body, req.user?.sub);
  }

  @Get('audit')
  @Roles('admin')
  @RequirePermission('iam.audit.read')
  async listAudit(@Tenant() tenantId: string, @Query('limit') limit?: string) {
    const parsedLimit =
      typeof limit === 'string' && limit.trim() ? Number(limit) : undefined;
    return this.iamService.listAudit(tenantId, parsedLimit);
  }
}
