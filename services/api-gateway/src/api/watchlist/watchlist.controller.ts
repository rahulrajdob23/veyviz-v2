import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ServiceClientPrincipalGuard } from '../../auth/service-client-principal.guard';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { resolveTenantWatchlistManagementConfig } from '../../config/tenant-menu-config';
import {
  WatchlistAlertPolicyUpdateInput,
  WatchlistAlertPolicyUpdateSchema,
  WatchlistChangesQuery,
  WatchlistChangesQuerySchema,
  WatchlistCreateInput,
  WatchlistCreateSchema,
  WatchlistUpdateInput,
  WatchlistUpdateSchema,
} from '../../dto/watchlist.dto';
import { WatchlistService } from './watchlist.service';
import type { Request, Response } from 'express';
import { WatchlistRecognitionSchema, type WatchlistRecognition } from '@veyviz/contracts/dist/watchlist-recognition-v1';
import type { RequestUser } from '../../auth/types';

@ApiTags('watchlist')
@Controller('api/watchlist')
export class WatchlistController {
  constructor(private readonly watchlistService: WatchlistService) {}

  @Post('recognitions')
  @UseGuards(ServiceClientPrincipalGuard)
  async ingestRecognition(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(WatchlistRecognitionSchema)) body: WatchlistRecognition,
    @Req() req: Request & { user?: RequestUser },
    @Res({ passthrough: true }) response: Response,
  ) {
    const receipt = await this.watchlistService.ingestRecognition(tenantId, body, req.user, req.ip ?? req.socket.remoteAddress);
    response.status(receipt.data.result === 'saved' ? 201 : 200);
    return receipt;
  }

  @Get()
  @RequirePermission('watchlist.people.read')
  list(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }, @Query('siteId') siteId?: string, @Query('personId') personId?: string) {
    if (siteId !== undefined && (typeof siteId !== 'string' || !siteId.trim() || siteId.length > 500)) {
      throw new BadRequestException('Invalid siteId');
    }
    if (personId !== undefined && (typeof personId !== 'string' || !personId.trim() || personId.length > 128)) {
      throw new BadRequestException('Invalid personId');
    }
    return this.watchlistService.list(tenantId, siteId?.trim(), req.user, req.ip ?? req.socket?.remoteAddress, personId?.trim());
  }

  @Get('alert-policy')
  @RequirePermission('watchlist.people.read', 'watchlist.alerting.configure')
  getAlertPolicy(@Tenant() tenantId: string) {
    return this.watchlistService.getAlertPolicy(tenantId);
  }

  @Put('alert-policy')
  @RequirePermission('watchlist.alerting.configure', 'alerts.types.configure')
  updateAlertPolicy(
    @Body(new ZodValidationPipe(WatchlistAlertPolicyUpdateSchema))
    body: WatchlistAlertPolicyUpdateInput,
    @Tenant() tenantId: string,
  ) {
    return this.watchlistService.updateAlertPolicy(tenantId, body);
  }

  @Get('snapshot')
  @UseGuards(ServiceClientPrincipalGuard)
  @RequirePermission('watchlist.sync.read')
  getSnapshot(@Tenant() tenantId: string) {
    return this.watchlistService.getSnapshot(tenantId);
  }

  @Get('changes')
  @UseGuards(ServiceClientPrincipalGuard)
  @RequirePermission('watchlist.sync.read')
  getChanges(
    @Query(new ZodValidationPipe(WatchlistChangesQuerySchema))
    query: WatchlistChangesQuery,
    @Tenant() tenantId: string,
  ) {
    return this.watchlistService.listChanges(
      tenantId,
      query.after,
      query.limit,
    );
  }

  @Post()
  @RequirePermission('watchlist.people.write')
  create(
    @Body(new ZodValidationPipe(WatchlistCreateSchema))
    body: WatchlistCreateInput,
    @Tenant() tenantId: string,
  ) {
    this.assertWatchlistManagementEnabled(tenantId);
    return this.watchlistService.create(tenantId, body);
  }

  @Get(':id')
  @RequirePermission('watchlist.people.read')
  getOne(@Param('id') id: string, @Tenant() tenantId: string) {
    return this.watchlistService.getById(tenantId, id);
  }

  @Delete(':id')
  @RequirePermission('watchlist.people.delete')
  delete(@Param('id') id: string, @Tenant() tenantId: string) {
    this.assertWatchlistManagementEnabled(tenantId);
    return this.watchlistService.delete(tenantId, id);
  }

  @Patch(':id')
  @RequirePermission('watchlist.people.write')
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(WatchlistUpdateSchema))
    body: WatchlistUpdateInput,
    @Tenant() tenantId: string,
  ) {
    this.assertWatchlistManagementEnabled(tenantId);
    return this.watchlistService.update(tenantId, id, body);
  }

  private assertWatchlistManagementEnabled(tenantId: string) {
    const config = resolveTenantWatchlistManagementConfig(
      process.env as Record<string, string | undefined>,
      tenantId,
    );
    if (!config.topLevelEnabled || !config.managementEnabled) {
      throw new ForbiddenException(
        `Watchlist management is disabled for tenant "${tenantId}"`,
      );
    }
  }
}
