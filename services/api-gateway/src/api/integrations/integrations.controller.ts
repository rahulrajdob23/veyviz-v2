import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Roles } from '../../auth/roles.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  IntegrationSyncDomainParamSchema,
  ServiceClientIntegrationSyncConfigInput,
  ServiceClientIntegrationSyncConfigSchema,
} from '../../dto/service-client.dto';
import { ServiceClientsService } from '../service-clients/service-clients.service';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules. This one is `import type`, so it is erased at build time,
// but the path form is kept so a later value import off the same line cannot smuggle the barrel in.
import type { IntegrationSyncDomain } from '@veyviz/shared/dist/types';

@ApiTags('integrations')
@Controller('api/integrations')
export class IntegrationsController {
  constructor(private readonly serviceClientsService: ServiceClientsService) {}

  @Get('webhook-policy')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({
    summary: 'Read integration webhook delivery policy readiness',
  })
  getWebhookPolicy() {
    return this.serviceClientsService.getWebhookPolicy();
  }

  @Get(':clientId/:domain')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({
    summary: 'Read integration sync configuration for a service client domain',
  })
  getConfig(
    @Param('clientId') clientId: string,
    @Param('domain', new ZodValidationPipe(IntegrationSyncDomainParamSchema))
    domain: IntegrationSyncDomain,
    @Tenant() tenantId: string,
  ) {
    return this.serviceClientsService.getIntegrationSyncConfig(
      tenantId,
      clientId,
      domain,
    );
  }

  @Put(':clientId/:domain')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({
    summary: 'Configure integration sync delivery for a service client domain',
  })
  updateConfig(
    @Param('clientId') clientId: string,
    @Param('domain', new ZodValidationPipe(IntegrationSyncDomainParamSchema))
    domain: IntegrationSyncDomain,
    @Body(new ZodValidationPipe(ServiceClientIntegrationSyncConfigSchema))
    body: ServiceClientIntegrationSyncConfigInput,
    @Tenant() tenantId: string,
  ) {
    return this.serviceClientsService.updateIntegrationSyncConfig(
      tenantId,
      clientId,
      domain,
      body,
    );
  }
}
