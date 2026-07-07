import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Req,
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { SiteUpsertInput, SiteUpsertSchema } from '../../dto/common';
import { SitesService } from './sites.service';
import { Tenant } from '../../auth/tenant.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import type { RequestUser } from '../../auth/types';

@ApiTags('sites')
@Controller('api/sites')
export class SitesController {
  constructor(private readonly sitesService: SitesService) {}

  @Get()
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  async list(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.sitesService.list(tenantId, req.user, sourceIp);
  }

  @Post()
  @Roles('admin')
  @RequirePermission('topology.sites.write')
  async upsert(
    @Body(new ZodValidationPipe(SiteUpsertSchema))
    body: SiteUpsertInput,
    @Tenant() tenantId: string,
  ) {
    return this.sitesService.upsert(body, tenantId);
  }

  @Put(':id')
  @Roles('admin')
  @RequirePermission('topology.sites.write')
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(SiteUpsertSchema))
    body: SiteUpsertInput,
    @Tenant() tenantId: string,
  ) {
    return this.sitesService.upsert(body, tenantId, id);
  }

  @Delete(':id')
  @Roles('admin')
  @RequirePermission('topology.sites.delete')
  async remove(@Param('id') id: string, @Tenant() tenantId: string) {
    return this.sitesService.remove(id, tenantId);
  }
}
