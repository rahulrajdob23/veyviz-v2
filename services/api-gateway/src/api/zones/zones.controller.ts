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
import { ZoneUpsertSchema, type ZoneUpsertInput } from '../../dto/common';
import { ZonesService } from './zones.service';
import { Tenant } from '../../auth/tenant.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import type { RequestUser } from '../../auth/types';
import { resolveRequestSourceIp } from '../../common/request-audit';

@ApiTags('zones')
@Controller('api/zones')
export class ZonesController {
  constructor(private readonly zonesService: ZonesService) {}

  @Get()
  @Roles('admin', 'viewer')
  @RequirePermission('topology.zones.read')
  async list(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.zonesService.list(tenantId, req.user, sourceIp);
  }

  @Post()
  @Roles('admin')
  @RequirePermission('topology.zones.write')
  async create(
    @Body(new ZodValidationPipe(ZoneUpsertSchema))
    body: ZoneUpsertInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.zonesService.upsert(body, tenantId, req.user, resolveRequestSourceIp(req, 'auth'));
  }

  @Put(':id')
  @Roles('admin')
  @RequirePermission('topology.zones.write')
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ZoneUpsertSchema.partial({ id: true })))
    body: ZoneUpsertInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.zonesService.upsert({ ...body, id }, tenantId, req.user, resolveRequestSourceIp(req, 'auth'));
  }

  @Delete(':id')
  @Roles('admin')
  @RequirePermission('topology.zones.delete')
  async remove(@Param('id') id: string, @Tenant() tenantId: string,@Req() req:Request & {user?:RequestUser}) {
    return this.zonesService.remove(id,tenantId,req.user,resolveRequestSourceIp(req,'auth'));
  }
}
