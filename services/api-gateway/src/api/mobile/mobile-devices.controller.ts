import { Body, Controller, Delete, Get, Header, Param, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { getRequestAuditMetadata } from '../../common/request-audit';
import { mergeMobileMeta } from './mobile-api-foundation';
import { MobileDevicesService } from './mobile-devices.service';
import { MobileFeatureFlagsService } from './mobile-feature-flags.service';

@ApiTags('mobile')
@Controller('api/mobile/v1')
export class MobileDevicesController {
  constructor(
    private readonly mobileDevices: MobileDevicesService,
    private readonly mobileFlags: MobileFeatureFlagsService,
  ) {}

  @Post('devices/register')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  async register(
    @Tenant() tenantId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    const registrationBody = this.mobileFlags.isEnabled('MOBILE_PUSH_ENABLED')
      ? body
      : { ...body, pushToken: undefined };
    return mergeMobileMeta(
      await this.mobileDevices.registerDevice(tenantId, registrationBody, req.user, {
        requestId: audit.requestId,
        sourceIp: audit.sourceIp,
        userAgent: audit.userAgent,
      }),
      req,
    );
  }

  @Get('devices')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  async list(
    @Tenant() tenantId: string,
    @Query('limit') limit: string | undefined,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileDevices.listDevices(tenantId, req.user, limit, {
        requestId: audit.requestId,
        sourceIp: audit.sourceIp,
        userAgent: audit.userAgent,
      }),
      req,
    );
  }

  @Delete('devices/:deviceId')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  async unregister(
    @Tenant() tenantId: string,
    @Param('deviceId') deviceId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileDevices.unregisterDevice(tenantId, deviceId, req.user, {
        requestId: audit.requestId,
        sourceIp: audit.sourceIp,
        userAgent: audit.userAgent,
      }),
      req,
    );
  }

  @Get('notifications')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  async notifications(
    @Tenant() tenantId: string,
    @Query() query: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileDevices.listNotifications(tenantId, query, req.user, {
        requestId: audit.requestId,
        sourceIp: audit.sourceIp,
        userAgent: audit.userAgent,
      }),
      req,
    );
  }

  @Post('notifications/read')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  async readNotifications(
    @Tenant() tenantId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileDevices.markNotificationsRead(tenantId, body ?? {}, req.user, {
        requestId: audit.requestId,
        sourceIp: audit.sourceIp,
        userAgent: audit.userAgent,
      }),
      req,
    );
  }

  @Post('notifications/resolve')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  async resolveNotification(
    @Tenant() tenantId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileDevices.resolveNotification(tenantId, body ?? {}, req.user, {
        requestId: audit.requestId,
        sourceIp: audit.sourceIp,
        userAgent: audit.userAgent,
      }),
      req,
    );
  }
}
