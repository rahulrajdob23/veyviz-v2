import { BadRequestException, Controller, Get, Param, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CatalogEventsQuerySchema, CatalogReadQuerySchema, CatalogOwnerSchema, RecordingCatalogQuerySchema, CatalogCoverageQuerySchema, CatalogWindowEventsQuerySchema, type CatalogWindowEventsQuery, type CatalogCoverageQuery, type RecordingCatalogQuery } from '@veyviz/contracts/dist/recording-catalog';
import type { z } from 'zod';
import { Tenant } from '../../../auth/tenant.decorator';
import { Roles } from '../../../auth/roles.decorator';
import { RequirePermission } from '../../../auth/permissions.decorator';
import type { RequestUser } from '../../../auth/types';
import { ZodValidationPipe } from '../../../common/zod.pipe';
import { GatewayRecordingCatalogService } from './recording-catalog.service';

@Controller('api/recording-catalog')
@Roles('admin', 'viewer')
@RequirePermission('recording.files.read', 'alerts.alerts.read')
export class GatewayRecordingCatalogController {
  constructor(private readonly catalog: GatewayRecordingCatalogService) {}
  @Get('events')
  windowEvents(@Query(new ZodValidationPipe(CatalogWindowEventsQuerySchema)) query: CatalogWindowEventsQuery,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.catalog.windowEvents(query, tenantId, req.user, req.ip ?? req.socket?.remoteAddress);
  }
  @Get('coverage')
  coverage(@Query(new ZodValidationPipe(CatalogCoverageQuerySchema)) query: CatalogCoverageQuery,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.catalog.coverage(query, tenantId, req.user, req.ip ?? req.socket?.remoteAddress);
  }
  @Get()
  list(@Query(new ZodValidationPipe(RecordingCatalogQuerySchema)) query: RecordingCatalogQuery,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.catalog.list(query, tenantId, req.user, req.ip ?? req.socket?.remoteAddress);
  }
  @Get(':owner/:sourceId')
  read(@Param('owner') owner: string, @Param('sourceId') sourceId: string,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(CatalogReadQuerySchema)) options: z.infer<typeof CatalogReadQuerySchema>) {
    const parsed = CatalogOwnerSchema.safeParse(owner);
    if (!parsed.success || !sourceId.trim() || sourceId.length > 256) throw new BadRequestException('Invalid catalog source');
    return this.catalog.read(parsed.data, sourceId, tenantId, req.user, req.ip ?? req.socket?.remoteAddress, options);
  }
  @Get(':owner/:sourceId/events')
  events(@Param('owner') owner: string, @Param('sourceId') sourceId: string,
    @Query(new ZodValidationPipe(CatalogEventsQuerySchema)) query: z.infer<typeof CatalogEventsQuerySchema>,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    const parsed = CatalogOwnerSchema.safeParse(owner);
    if (!parsed.success || !sourceId.trim() || sourceId.length > 256) throw new BadRequestException('Invalid catalog source');
    return this.catalog.events(parsed.data, sourceId, query, tenantId, req.user, req.ip ?? req.socket?.remoteAddress);
  }
}
