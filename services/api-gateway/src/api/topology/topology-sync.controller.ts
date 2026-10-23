import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../../auth/permissions.decorator';
import { ServiceClientPrincipalGuard } from '../../auth/service-client-principal.guard';
import { Tenant } from '../../auth/tenant.decorator';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  TopologySyncChangesQuery,
  TopologySyncChangesQuerySchema,
  TopologySyncSnapshotQuery,
  TopologySyncSnapshotQuerySchema,
} from '../../dto/topology-sync.dto';
import { TopologySyncService } from './topology-sync.service';

@ApiTags('topology')
@Controller('api/topology')
export class TopologySyncController {
  constructor(private readonly topologySyncService: TopologySyncService) {}

  @Get('snapshot')
  @UseGuards(ServiceClientPrincipalGuard)
  @RequirePermission('topology.sync.read')
  getSnapshot(@Tenant() tenantId: string,
    @Query(new ZodValidationPipe(TopologySyncSnapshotQuerySchema)) query: TopologySyncSnapshotQuery) {
    return this.topologySyncService.getSnapshot(tenantId, query.includeMeasurementConfig);
  }

  @Get('changes')
  @UseGuards(ServiceClientPrincipalGuard)
  @RequirePermission('topology.sync.read')
  getChanges(
    @Query(new ZodValidationPipe(TopologySyncChangesQuerySchema))
    query: TopologySyncChangesQuery,
    @Tenant() tenantId: string,
  ) {
    return this.topologySyncService.listChanges(
      tenantId,
      query.after,
      query.limit,
      query.entityTypes,
      query.includeMeasurementConfig,
    );
  }
}
