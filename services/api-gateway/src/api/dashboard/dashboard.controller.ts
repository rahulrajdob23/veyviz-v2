import { Controller, Get, Req, Sse } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DashboardService } from './dashboard.service';
import { Tenant } from '../../auth/tenant.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';

@ApiTags('dashboard')
@Controller('api/dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get('snapshot')
  @Roles('admin', 'viewer')
  @RequirePermission('dashboard.snapshots.read')
  snapshot(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.dashboardService.getSnapshot(tenantId, req.user, sourceIp);
  }

  @Get('history')
  @Roles('admin', 'viewer')
  @RequirePermission('dashboard.history.read')
  history(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.dashboardService.getHistory(tenantId, req.user, sourceIp);
  }

  @Sse('events')
  @Roles('admin', 'viewer')
  @RequirePermission('dashboard.events.read')
  events(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.dashboardService.snapshotStream(tenantId, req.user, sourceIp);
  }
}
