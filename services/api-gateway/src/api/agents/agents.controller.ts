import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  AgentListQuery,
  AgentListQuerySchema,
  AgentRegisterInput,
  AgentRegisterSchema,
} from '../../dto/common';
import { AgentsService } from './agents.service';
import { Tenant } from '../../auth/tenant.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import type { RequestUser } from '../../auth/types';

@ApiTags('agents')
@Controller('/api')
export class AgentsController {
  constructor(private readonly agentsService: AgentsService) {}

  @Get('/agents')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.agents.read')
  list(
    @Query(new ZodValidationPipe(AgentListQuerySchema))
    query: AgentListQuery,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.agentsService.list(query, tenantId, req.user, sourceIp);
  }

  @Delete('/agents/:id')
  @Roles('admin')
  @RequirePermission('topology.agents.delete')
  remove(@Param('id') id: string, @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.agentsService.remove(id, tenantId, req.user, req.ip ?? req.socket?.remoteAddress);
  }

  @Post('/agents/register')
  @Roles('admin')
  @RequirePermission('topology.agents.write')
  async register(
    @Body(new ZodValidationPipe(AgentRegisterSchema))
    dto: AgentRegisterInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.agentsService.register(dto, tenantId, req.user, req.ip ?? req.socket?.remoteAddress);
  }

  @Get('/health/agents')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.agents.read')
  healthAgents(
    @Query('thresholdMs') thresholdMs?: string,
    @Tenant() tenantId?: string,
  ) {
    return this.agentsService.health(thresholdMs, tenantId);
  }
}
