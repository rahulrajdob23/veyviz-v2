import {
  BadRequestException,
  Controller,
  Body,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Tenant } from '../../auth/tenant.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import { AnalyticsService } from './analytics.service';
import { Req } from '@nestjs/common';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';
import { LprAuthorityRoutingService } from '../lpr/lpr-authority-routing.service';

function infrastructurePeriod(query: Record<string, unknown>) {
  const { from, to, siteId } = query;
  if ((from === undefined) !== (to === undefined)) {
    throw new BadRequestException('Both from and to are required for an incident period');
  }
  const epoch = (value: unknown): number => {
    if (typeof value !== 'string' || !/^-?\d+$/.test(value)) {
      throw new BadRequestException('Incident period must contain integer epoch milliseconds');
    }
    const result = Number(value);
    if (!Number.isSafeInteger(result) || !Number.isFinite(new Date(result).getTime())) {
      throw new BadRequestException('Invalid incident period');
    }
    return result;
  };
  const period: { from?: number; to?: number } =
    from === undefined ? {} : { from: epoch(from), to: epoch(to) };
  if (period.from !== undefined && period.to !== undefined && period.from > period.to) {
    throw new BadRequestException('Incident period starts after it ends');
  }
  if (siteId !== undefined && (typeof siteId !== 'string' || !siteId.trim() || siteId.length > 500)) {
    throw new BadRequestException('Invalid siteId');
  }
  return { ...period, ...(typeof siteId === 'string' ? { siteId: siteId.trim() } : {}) };
}

function lprSiteScope(siteId: unknown) {
  const validatedSiteId = infrastructurePeriod({ siteId }).siteId;
  return validatedSiteId === undefined ? {} : { siteId: validatedSiteId };
}

@ApiTags('analytics')
@Controller('api/analytics')
export class AnalyticsController {
  constructor(
    private readonly analyticsService: AnalyticsService,
    private readonly lprAuthorityRouting: LprAuthorityRoutingService,
  ) {}

  @Get('operator-facts/correction')
  @Roles('admin')
  @RequirePermission('topology.polygons.write')
  getCorrectionContext(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('siteId') siteId: string,
    @Query('boundarySetId') boundarySetId: string,
  ) {
    return this.analyticsService.getCorrectionContext(
      tenantId,
      { siteId, boundarySetId },
      req.user,
      req.ip ?? req.socket?.remoteAddress,
    );
  }

  @Post('operator-facts/correction')
  @Roles('admin')
  @RequirePermission('topology.polygons.write')
  correctOccupancy(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Body() body: unknown,
  ) {
    return this.analyticsService.correctOccupancy(
      tenantId,
      body,
      req.user,
      req.ip ?? req.socket?.remoteAddress,
    );
  }

  @Get('operator-facts')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.global_kpis.read')
  async getOperatorFacts(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('siteId') siteId: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.getOperatorFacts(
      tenantId,
      siteId,
      req.user,
      sourceIp,
    );
  }

  @Get('perimeters')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.perimeters.read')
  async listPerimeters(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('type') type?: string,
    @Query('agentId') agentId?: string,
    @Query('zoneId') zoneId?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.listPerimeters(
      tenantId,
      type,
      agentId,
      zoneId,
      req.user,
      sourceIp,
    );
  }

  @Get('history')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.history.read')
  async getHistory(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('perimeterId') perimeterId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.getHistory(
      tenantId,
      perimeterId,
      from,
      to,
      limit,
      req.user,
      sourceIp,
    );
  }

  @Get('kpis')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.kpis.read')
  async getKpis(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('agentId') agentId?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.getKpis(tenantId, agentId, req.user, sourceIp);
  }

  @Get('global-kpis')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.global_kpis.read')
  async getGlobalKpis(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('agentId') agentId?: string,
    @Query('siteId') siteId?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.getGlobalKpis(
      tenantId,
      agentId,
      req.user,
      sourceIp,
      infrastructurePeriod({ siteId }).siteId,
    );
  }

  @Get('units/:id/history')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.history.read')
  async getUnitHistory(
    @Tenant() tenantId: string,
    @Param('id') unitId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('range') range?: string,
    @Query('type') type?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.getUnitHistory(
      tenantId,
      unitId,
      range,
      type,
      req.user,
      sourceIp,
    );
  }

  @Get('camera-analytics/:cameraId')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.history.read')
  async getCameraAnalytics(
    @Tenant() tenantId: string,
    @Param('cameraId') cameraId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.getCameraAnalytics(
      tenantId,
      cameraId,
      req.user,
      sourceIp,
    );
  }

  @Get('trends')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.trends.read')
  async getTrends(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('range') range?: string,
    @Query('perimeterId') perimeterId?: string,
    @Query('agentId') agentId?: string,
    @Query('siteId') siteId?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.getTrends(
      tenantId,
      range,
      perimeterId,
      agentId,
      req.user,
      sourceIp,
      infrastructurePeriod({ siteId }).siteId,
    );
  }

  @Get('floor-traffic')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.floor_traffic.read')
  async getFloorTraffic(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.getFloorTraffic(tenantId, req.user, sourceIp);
  }

  @Get('infrastructure')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.infrastructure.read')
  async getInfrastructure(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('agentId') agentId?: string,
    @Query() query: Record<string, unknown> = {},
  ) {
    const period = infrastructurePeriod(query);
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.getInfrastructure(
      tenantId,
      agentId,
      req.user,
      sourceIp,
      period,
    );
  }

  @Get('queue-breaches')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.infrastructure.read')
  async getQueueBreaches(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('siteId') siteId?: string,
    @Query('floorId') floorId?: string,
    @Query('agentId') agentId?: string,
    @Query('zoneId') zoneId?: string,
    @Query('cameraId') cameraId?: string,
    @Query('ruleIntent') ruleIntent?: string,
    @Query('ruleId') ruleId?: string,
    @Query('geometryId') geometryId?: string,
    @Query('calibrationVersion') calibrationVersion?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.getQueueBreaches(
      tenantId,
      {
        from,
        to,
        siteId,
        floorId,
        agentId,
        zoneId,
        cameraId,
        ruleIntent,
        ruleId,
        geometryId,
        calibrationVersion,
      },
      req.user,
      sourceIp,
    );
  }

  @Get('leaderboards')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.leaderboards.read')
  async getLeaderboards(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('agentId') agentId?: string,
    @Query('siteId') siteId?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.getLeaderboards(
      tenantId,
      agentId,
      req.user,
      sourceIp,
      infrastructurePeriod({ siteId }).siteId,
    );
  }

  @Get('hot-cold-zones')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.hot_cold_zones.read')
  async getHotColdZones(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('agentId') agentId?: string,
    @Query('siteId') siteId?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.getHotColdZones(
      tenantId,
      agentId,
      req.user,
      sourceIp,
      infrastructurePeriod({ siteId }).siteId,
    );
  }

  @Get('conversion')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.conversion.read')
  async getConversion(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('sourceId') sourceId: string,
    @Query('targetId') targetId: string,
    @Query('range') range?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.getConversion(
      tenantId,
      sourceId,
      targetId,
      range,
      req.user,
      sourceIp,
    );
  }

  @Get('directory')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.directory.read')
  async getDirectory(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('agentId') agentId?: string,
    @Query('siteId') siteId?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.getDirectory(
      tenantId,
      agentId,
      req.user,
      sourceIp,
      infrastructurePeriod({ siteId }).siteId,
    );
  }

  @Get('lnpr-events')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  async getLnprEvents(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('cameraId') cameraId?: string,
    @Query('agentId') agentId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('siteId') siteId?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.lprAuthorityRouting.getLnprEvents(
      tenantId,
      { cameraId, agentId, from, to, page, limit, ...lprSiteScope(siteId) },
      req.user,
      sourceIp,
    );
  }

  @Get('lnpr-stats')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  async getLnprStats(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('cameraId') cameraId?: string,
    @Query('agentId') agentId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('siteId') siteId?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.lprAuthorityRouting.getLnprStats(
      tenantId,
      { cameraId, agentId, from, to, ...lprSiteScope(siteId) },
      req.user,
      sourceIp,
    );
  }

  @Get('lpr-visit-sessions')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  async getLprVisitSessions(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('cameraId') cameraId?: string,
    @Query('agentId') agentId?: string,
    @Query('plateText') plateText?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('siteId') siteId?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.lprAuthorityRouting.getLprVisitSessions(
      tenantId,
      { cameraId, agentId, plateText, from, to, page, limit, ...lprSiteScope(siteId) },
      req.user,
      sourceIp,
    );
  }

  @Get('lpr-visit-sessions/:id')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  async getLprVisitSession(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.lprAuthorityRouting.getLprVisitSession(
      tenantId,
      id,
      req.user,
      sourceIp,
    );
  }

  @Get('lpr-visit-summary')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  async getLprVisitSummary(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('cameraId') cameraId?: string,
    @Query('agentId') agentId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('siteId') siteId?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.lprAuthorityRouting.getLprVisitSummary(
      tenantId,
      { cameraId, agentId, from, to, ...lprSiteScope(siteId) },
      req.user,
      sourceIp,
    );
  }

  @Delete('perimeters/:id')
  @Roles('admin')
  @RequirePermission('analytics.perimeters.delete')
  @HttpCode(204)
  async deletePerimeter(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.deletePerimeter(
      tenantId,
      id,
      req.user,
      sourceIp,
    );
  }

  @Post('reset/:cameraId')
  @Roles('admin')
  @RequirePermission('analytics.camera_resets.execute')
  @HttpCode(204)
  async resetCamera(
    @Tenant() tenantId: string,
    @Param('cameraId') cameraId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.analyticsService.resetCamera(
      tenantId,
      cameraId,
      req.user,
      sourceIp,
    );
  }
}
