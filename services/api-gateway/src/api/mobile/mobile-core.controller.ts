import {
  Body,
  Controller,
  Get,
  Header,
  Optional,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { getRequestAuditMetadata } from '../../common/request-audit';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  applyMobileMetadataCache,
  mergeMobileMeta,
  mobileEnvelope,
} from './mobile-api-foundation';
import { MobileCoreService } from './mobile-core.service';
import { MobileDashboardComposerService } from './mobile-dashboard-composer.service';
import {
  MobileDashboardQuery,
  MobileDashboardQuerySchema,
} from './mobile-dashboard.schemas';
import { MobileFeatureFlagsService } from './mobile-feature-flags.service';

@ApiTags('mobile')
@Controller('api/mobile/v1')
export class MobileCoreController {
  constructor(
    private readonly mobileCore: MobileCoreService,
    private readonly mobileFlags: MobileFeatureFlagsService,
    @Optional()
    private readonly dashboardComposer?: MobileDashboardComposerService,
  ) {}

  @Get('app/config')
  appConfig(
    @Query('tenantId') tenantId: string | undefined,
    @Req() req: Request & { user?: RequestUser },
    @Res({ passthrough: true }) res: Response,
  ) {
    applyMobileMetadataCache(res, 60);
    const userTenantId = req.user?.tenantId?.trim();
    const requestedTenantId = tenantId?.trim();
    const effectiveTenantId =
      userTenantId && (!requestedTenantId || requestedTenantId === userTenantId)
        ? userTenantId
        : undefined;
    return mobileEnvelope(this.mobileFlags.appConfig(effectiveTenantId), req);
  }

  @Get('me')
  me(@Req() req: Request & { user?: RequestUser }) {
    this.mobileFlags.assertApiEnabled(
      req.user?.tenantId,
      getRequestAuditMetadata(req).requestId,
    );
    return mergeMobileMeta(this.mobileCore.me(req.user), req);
  }

  @Get('sites')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  async sites(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileCore.listSites(tenantId, req.user, audit.sourceIp),
      req,
    );
  }

  @Get('sites/selected')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  async selectedSite(
    @Tenant() tenantId: string,
    @Query('siteId') siteId: string | undefined,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileCore.selectedSite(
        tenantId,
        siteId,
        req.user,
        audit.sourceIp,
        audit,
      ),
      req,
    );
  }

  @Post('sites/select')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  async selectSite(
    @Tenant() tenantId: string,
    @Query('siteId') siteId: string | undefined,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileCore.selectedSite(
        tenantId,
        siteId,
        req.user,
        audit.sourceIp,
        audit,
      ),
      req,
    );
  }

  @Get('preferences')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  async preferences(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileCore.preferences(tenantId, req.user, audit),
      req,
    );
  }

  @Post('preferences')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  async updatePreferences(
    @Tenant() tenantId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileCore.updatePreferences(
        tenantId,
        body ?? {},
        req.user,
        audit,
      ),
      req,
    );
  }

  @Get('pins')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  async pins(
    @Tenant() tenantId: string,
    @Query() query: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileCore.listPins(tenantId, query ?? {}, req.user, audit),
      req,
    );
  }

  @Post('pins')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  async upsertPin(
    @Tenant() tenantId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileCore.upsertPin(tenantId, body ?? {}, req.user, audit),
      req,
    );
  }

  @Post('pins/delete')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  async deletePin(
    @Tenant() tenantId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileCore.deletePin(tenantId, body ?? {}, req.user, audit),
      req,
    );
  }

  @Get('dashboard/summary')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('dashboard.snapshots.read')
  async dashboardSummary(
    @Tenant() tenantId: string,
    @Query(new ZodValidationPipe(MobileDashboardQuerySchema))
    query: MobileDashboardQuery,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.composeDashboard(tenantId, query, req.user, audit.sourceIp),
      req,
    );
  }

  @Get('dashboard')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('dashboard.snapshots.read')
  async dashboard(
    @Tenant() tenantId: string,
    @Query(new ZodValidationPipe(MobileDashboardQuerySchema))
    query: MobileDashboardQuery,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.composeDashboard(tenantId, query, req.user, audit.sourceIp),
      req,
    );
  }

  private composeDashboard(
    tenantId: string,
    query: MobileDashboardQuery,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    if (this.dashboardComposer) {
      return this.dashboardComposer.compose(tenantId, user, sourceIp, query);
    }
    return this.mobileCore.dashboardSummary(tenantId, user, sourceIp);
  }
}
