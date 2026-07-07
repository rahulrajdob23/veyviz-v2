import { Body, Controller, Delete, Get, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { FeaturesService } from './features.service';
import { Tenant } from '../../auth/tenant.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';

@ApiTags('features')
@Controller('api/features')
export class FeaturesController {
  constructor(private readonly features: FeaturesService) {}

  @Get()
  @Roles('admin', 'viewer')
  @RequirePermission('topology.features.read')
  list(@Tenant() tenantId: string) {
    return this.features.list(tenantId);
  }

  @Post()
  @Roles('admin')
  @RequirePermission('topology.features.write')
  create(@Body() body: Record<string, unknown>, @Tenant() tenantId: string) {
    return this.features.create(tenantId, body);
  }

  @Delete()
  @Roles('admin')
  @RequirePermission('topology.features.delete')
  delete(@Query('id') id: string, @Tenant() tenantId: string) {
    return this.features.delete(tenantId, id);
  }
}
