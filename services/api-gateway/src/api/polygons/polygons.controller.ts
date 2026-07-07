import {
  Body,
  Controller,
  Delete,
  Get,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { PolygonsService } from './polygons.service';
import { Tenant } from '../../auth/tenant.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';

const PolygonReplaceRequestSchema = z.object({
  cameraId: z.string().min(1),
  rois: z.array(z.unknown()),
});

type PolygonReplaceRequest = z.infer<typeof PolygonReplaceRequestSchema>;

const PolygonListQuerySchema = z.object({
  cameraId: z.string().min(1),
});

type PolygonListQuery = z.infer<typeof PolygonListQuerySchema>;

const PolygonDeleteQuerySchema = z.object({
  cameraId: z.string().min(1),
  id: z.string().optional(),
});

type PolygonDeleteQuery = z.infer<typeof PolygonDeleteQuerySchema>;

const PolygonUpsertRequestSchema = z
  .object({
    cameraId: z.string().min(1),
  })
  .passthrough();

type PolygonUpsertRequest = z.infer<typeof PolygonUpsertRequestSchema>;

@ApiTags('polygons')
@Controller('api/polygons')
export class PolygonsController {
  constructor(private readonly polygons: PolygonsService) {}

  @Get()
  @Roles('admin', 'viewer')
  @RequirePermission('topology.polygons.read')
  list(
    @Query(new ZodValidationPipe(PolygonListQuerySchema))
    query: PolygonListQuery,
    @Tenant() tenantId: string,
  ) {
    return this.polygons.list(tenantId, query.cameraId);
  }

  @Put()
  @Roles('admin')
  @RequirePermission('topology.polygons.write')
  replace(
    @Body(new ZodValidationPipe(PolygonReplaceRequestSchema))
    body: PolygonReplaceRequest,
    @Tenant() tenantId: string,
  ) {
    return this.polygons.replace(tenantId, body.cameraId, body.rois);
  }

  @Post()
  @Roles('admin')
  @RequirePermission('topology.polygons.write')
  upsert(
    @Body(new ZodValidationPipe(PolygonUpsertRequestSchema))
    body: PolygonUpsertRequest,
    @Tenant() tenantId: string,
  ) {
    return this.polygons.saveOne(tenantId, body.cameraId, body);
  }

  @Delete()
  @Roles('admin')
  @RequirePermission('topology.polygons.delete')
  remove(
    @Query(new ZodValidationPipe(PolygonDeleteQuerySchema))
    query: PolygonDeleteQuery,
    @Tenant() tenantId: string,
  ) {
    return this.polygons.remove(tenantId, query.cameraId, query.id);
  }
}
