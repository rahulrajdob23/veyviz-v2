import { Body, Controller, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { PublicSupervisionListV1Schema, PublicSupervisionReadV1Schema, PublicSupervisionSaveV1Schema } from '@veyviz/contracts/dist/supervision-configuration-v1';
import type { RequestUser } from '../../auth/types';
import { Tenant } from '../../auth/tenant.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { SupervisionConfigurationService } from './supervision-configuration.service';

type UserRequest = Request & { user?: RequestUser };
const sourceIp = (request: UserRequest) => request.ip ?? request.socket?.remoteAddress;

@ApiTags('topology')
@Controller('api/topology/supervision-configurations')
export class SupervisionConfigurationController {
  constructor(private readonly owner: SupervisionConfigurationService) {}
  @Post('list')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.supervision.read')
  list(@Body(new ZodValidationPipe(PublicSupervisionListV1Schema)) body: unknown, @Tenant() tenantId: string, @Req() request: UserRequest) {
    return this.owner.list(body, tenantId, request.user, sourceIp(request));
  }
  @Post('read')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.supervision.read')
  read(@Body(new ZodValidationPipe(PublicSupervisionReadV1Schema)) body: unknown, @Tenant() tenantId: string, @Req() request: UserRequest) {
    return this.owner.read(body, tenantId, request.user, sourceIp(request));
  }
  @Post()
  @Roles('admin', 'viewer')
  @RequirePermission('topology.supervision.configure')
  save(@Body(new ZodValidationPipe(PublicSupervisionSaveV1Schema)) body: unknown, @Tenant() tenantId: string, @Req() request: UserRequest) {
    return this.owner.save(body, tenantId, request.user, sourceIp(request));
  }
}
