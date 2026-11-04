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
import { resolveRequestSourceIp } from '../../common/request-audit';
import { FloorIdentityCreateBodySchema, type FloorIdentityCreateBody } from '@veyviz/contracts/dist/floor-identity-v1';
import {
  SiteOperatorFactConfigurationInputSchema,
  type SiteOperatorFactConfigurationInput,
} from '@veyviz/contracts/dist/operator-facts';

@ApiTags('sites')
@Controller('api/sites')
export class SitesController {
  constructor(private readonly sitesService: SitesService) {}

  @Get(':id/floors')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  async readFloors(@Param('id') id: string, @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.sitesService.readFloors(id, tenantId, req.user, resolveRequestSourceIp(req, 'auth'));
  }

  @Post(':id/floors')
  @Roles('admin')
  @RequirePermission('topology.sites.write')
  async createFloor(@Param('id') id: string, @Body(new ZodValidationPipe(FloorIdentityCreateBodySchema)) body: FloorIdentityCreateBody, @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.sitesService.createFloor(id, body, tenantId, req.user, resolveRequestSourceIp(req, 'auth'));
  }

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

  @Get(':id/operator-facts')
  @Roles('admin')
  @RequirePermission('topology.sites.write')
  async getOperatorFacts(
    @Param('id') id: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.sitesService.getOperatorFacts(
      id,
      tenantId,
      req.user,
      resolveRequestSourceIp(req, 'auth'),
    );
  }

  @Put(':id/operator-facts')
  @Roles('admin')
  @RequirePermission('topology.sites.write')
  async saveOperatorFacts(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(SiteOperatorFactConfigurationInputSchema))
    body: SiteOperatorFactConfigurationInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.sitesService.saveOperatorFacts(
      id,
      body,
      tenantId,
      req.user,
      resolveRequestSourceIp(req, 'auth'),
    );
  }

  @Post()
  @Roles('admin')
  @RequirePermission('topology.sites.write')
  async upsert(
    @Body(new ZodValidationPipe(SiteUpsertSchema))
    body: SiteUpsertInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.sitesService.upsert(
      body,
      tenantId,
      undefined,
      req.user,
      resolveRequestSourceIp(req, 'auth'),
    );
  }

  @Put(':id')
  @Roles('admin')
  @RequirePermission('topology.sites.write')
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(SiteUpsertSchema))
    body: SiteUpsertInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.sitesService.upsert(
      body,
      tenantId,
      id,
      req.user,
      resolveRequestSourceIp(req, 'auth'),
    );
  }

  @Delete(':id')
  @Roles('admin')
  @RequirePermission('topology.sites.delete')
  async remove(@Param('id') id: string, @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.sitesService.remove(id, tenantId, req.user, resolveRequestSourceIp(req, 'auth'));
  }
}
