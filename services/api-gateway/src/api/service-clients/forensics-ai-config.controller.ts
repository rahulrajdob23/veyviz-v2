import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Roles } from '../../auth/roles.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  ServiceClientForensicsAiExecutionConfigInput,
  ServiceClientForensicsAiExecutionConfigSchema,
} from '../../dto/service-client.dto';
import { ForensicsService } from '../forensics/forensics.service';
import { ServiceClientsService } from './service-clients.service';

@ApiTags('service-clients')
@Controller('api/service-clients/:clientId/forensics-ai-config')
export class ForensicsAiConfigController {
  constructor(
    private readonly serviceClients: ServiceClientsService,
    private readonly forensics: ForensicsService,
  ) {}

  @Get()
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({
    summary: 'Read the assigned Forensics AI execution configuration',
  })
  async getCurrent(
    @Param('clientId') clientId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    await this.requireSameTenantClient(tenantId, clientId);
    return {
      data: await this.forensics.getAiExecutionConfig(
        clientId,
        tenantId,
        req.user,
      ),
    };
  }

  @Put()
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({
    summary: 'Append a Forensics AI execution configuration revision',
  })
  async revise(
    @Param('clientId') clientId: string,
    @Body(new ZodValidationPipe(ServiceClientForensicsAiExecutionConfigSchema))
    body: ServiceClientForensicsAiExecutionConfigInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    await this.requireSameTenantClient(tenantId, clientId);
    return {
      data: await this.forensics.reviseAiExecutionConfig(
        clientId,
        tenantId,
        body,
        req.user,
      ),
    };
  }

  @Post('revoke')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Revoke a Forensics AI execution configuration' })
  async revoke(
    @Param('clientId') clientId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    await this.requireSameTenantClient(tenantId, clientId);
    return {
      data: await this.forensics.revokeAiExecutionConfig(
        clientId,
        tenantId,
        req.user,
      ),
    };
  }

  private async requireSameTenantClient(tenantId: string, clientId: string) {
    const response = await this.serviceClients.getServiceClient(
      tenantId,
      clientId,
    );
    const root = asRecord(response);
    const candidate = asRecord(root?.data) ?? root;
    if (
      !candidate ||
      candidate.tenantId !== tenantId ||
      candidate.clientId !== clientId
    ) {
      // Do not disclose whether a service-client ID exists under another tenant.
      throw new NotFoundException('Service client not found');
    }
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
