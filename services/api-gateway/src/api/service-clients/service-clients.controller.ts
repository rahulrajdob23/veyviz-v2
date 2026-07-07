import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Roles } from '../../auth/roles.decorator';
import { ServiceClientPrincipalGuard } from '../../auth/service-client-principal.guard';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  ServiceClientBootstrapCertInput,
  ServiceClientBootstrapCertSchema,
  ServiceClientForensicsProcessorConfigInput,
  ServiceClientForensicsProcessorConfigSchema,
  ServiceClientBootstrapTokenIssueInput,
  ServiceClientBootstrapTokenIssueSchema,
  ServiceClientRegistryCreateInput,
  ServiceClientRegistryCreateSchema,
  ServiceClientRegistryUpdateInput,
  ServiceClientRegistryUpdateSchema,
  ServiceClientTopologySyncConfigInput,
  ServiceClientTopologySyncConfigSchema,
  ServiceClientWatchlistSyncConfigInput,
  ServiceClientWatchlistSyncConfigSchema,
  ServiceClientRotateCertInput,
  ServiceClientRotateCertSchema,
} from '../../dto/service-client.dto';
import { ServiceClientsService } from './service-clients.service';

@ApiTags('service-clients')
@Controller('api/service-clients')
export class ServiceClientsController {
  constructor(private readonly serviceClientsService: ServiceClientsService) {}

  @Get()
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'List service-client registry entries' })
  listServiceClients(@Tenant() tenantId: string) {
    return this.serviceClientsService.listServiceClients(tenantId);
  }

  @Get('principal-options')
  @RequirePermission('iam.bindings.read', 'iam.bindings.grant')
  @ApiOperation({
    summary:
      'List safe service-client selector options for Access Control bindings',
  })
  listServiceClientPrincipalOptions(@Tenant() tenantId: string) {
    return this.serviceClientsService.listServiceClientPrincipalOptions(
      tenantId,
    );
  }

  @Post()
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Create a service-client registry entry' })
  createServiceClient(
    @Body(new ZodValidationPipe(ServiceClientRegistryCreateSchema))
    body: ServiceClientRegistryCreateInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.serviceClientsService.createServiceClient(
      tenantId,
      body,
      req.user?.sub,
    );
  }

  @Post('bootstrap-token')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({
    summary:
      'Issue a short-lived one-time bootstrap token for a service client',
  })
  issueBootstrapToken(
    @Body(new ZodValidationPipe(ServiceClientBootstrapTokenIssueSchema))
    body: ServiceClientBootstrapTokenIssueInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.serviceClientsService.issueBootstrapToken(
      tenantId,
      body,
      req.user?.sub,
    );
  }

  @Post('bootstrap-cert')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Exchange a one-time bootstrap token and CSR for a service client certificate',
  })
  bootstrapCert(
    @Body(new ZodValidationPipe(ServiceClientBootstrapCertSchema))
    body: ServiceClientBootstrapCertInput,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const forwardedFor = req.headers['x-forwarded-for'];
    const sourceIp =
      typeof forwardedFor === 'string'
        ? forwardedFor.split(',')[0]?.trim()
        : req.ip;
    const userAgent =
      typeof req.headers['user-agent'] === 'string'
        ? req.headers['user-agent'].trim()
        : undefined;
    return this.serviceClientsService.bootstrapCert(
      {
        ...body,
        sourceIp,
        userAgent,
      },
      req.user?.sub,
    );
  }

  @Post('rotate-cert')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseGuards(ServiceClientPrincipalGuard)
  @RequirePermission('service_identity.cert_rotation.execute')
  @ApiOperation({ summary: 'Rotate a service client certificate using mTLS' })
  rotateCert(
    @Body(new ZodValidationPipe(ServiceClientRotateCertSchema))
    body: ServiceClientRotateCertInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.serviceClientsService.rotateCert(tenantId, body, req.user?.sub);
  }

  @Get(':clientId')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Read a service-client registry entry' })
  getServiceClient(
    @Param('clientId') clientId: string,
    @Tenant() tenantId: string,
  ) {
    return this.serviceClientsService.getServiceClient(tenantId, clientId);
  }

  @Put(':clientId')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Update a service-client registry entry' })
  updateServiceClient(
    @Param('clientId') clientId: string,
    @Body(new ZodValidationPipe(ServiceClientRegistryUpdateSchema))
    body: ServiceClientRegistryUpdateInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.serviceClientsService.updateServiceClient(
      tenantId,
      clientId,
      body,
      req.user?.sub,
    );
  }

  @Get(':clientId/certificates')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'List service-client certificates' })
  listServiceClientCertificates(
    @Param('clientId') clientId: string,
    @Tenant() tenantId: string,
  ) {
    return this.serviceClientsService.listServiceClientCertificates(
      tenantId,
      clientId,
    );
  }

  @Post(':clientId/revoke-active-certificate')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Revoke the active service-client certificate' })
  revokeServiceClientActiveCertificate(
    @Param('clientId') clientId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.serviceClientsService.revokeServiceClientActiveCertificate(
      tenantId,
      clientId,
      req.user?.sub,
    );
  }

  @Get(':clientId/watchlist-sync')
  @Roles('admin')
  @RequirePermission(
    'topology.service_identity.configure',
    'watchlist.alerting.configure',
  )
  @ApiOperation({
    summary:
      'Read the watchlist sync webhook configuration for a service client',
  })
  getWatchlistSyncConfig(
    @Param('clientId') clientId: string,
    @Tenant() tenantId: string,
  ) {
    return this.serviceClientsService.getWatchlistSyncConfig(
      tenantId,
      clientId,
    );
  }

  @Put(':clientId/watchlist-sync')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({
    summary:
      'Configure signed watchlist sync webhook delivery for a service client',
  })
  updateWatchlistSyncConfig(
    @Param('clientId') clientId: string,
    @Body(new ZodValidationPipe(ServiceClientWatchlistSyncConfigSchema))
    body: ServiceClientWatchlistSyncConfigInput,
    @Tenant() tenantId: string,
  ) {
    return this.serviceClientsService.updateWatchlistSyncConfig(
      tenantId,
      clientId,
      body,
    );
  }

  @Get(':clientId/topology-sync')
  @Roles('admin')
  @RequirePermission(
    'topology.service_identity.configure',
    'topology.sync.read',
  )
  @ApiOperation({
    summary:
      'Read the topology sync webhook configuration for a service client',
  })
  getTopologySyncConfig(
    @Param('clientId') clientId: string,
    @Tenant() tenantId: string,
  ) {
    return this.serviceClientsService.getTopologySyncConfig(tenantId, clientId);
  }

  @Put(':clientId/topology-sync')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({
    summary:
      'Configure signed topology sync webhook delivery for a service client',
  })
  updateTopologySyncConfig(
    @Param('clientId') clientId: string,
    @Body(new ZodValidationPipe(ServiceClientTopologySyncConfigSchema))
    body: ServiceClientTopologySyncConfigInput,
    @Tenant() tenantId: string,
  ) {
    return this.serviceClientsService.updateTopologySyncConfig(
      tenantId,
      clientId,
      body,
    );
  }

  @Get(':clientId/forensics-processor')
  @Roles('admin')
  @RequirePermission(
    'topology.service_identity.configure',
    'forensics.searches.execute',
  )
  @ApiOperation({
    summary:
      'Read the forensics processor webhook configuration for a service client',
  })
  getForensicsProcessorConfig(
    @Param('clientId') clientId: string,
    @Tenant() tenantId: string,
  ) {
    return this.serviceClientsService.getForensicsProcessorConfig(
      tenantId,
      clientId,
    );
  }

  @Put(':clientId/forensics-processor')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({
    summary:
      'Configure signed forensics processor delivery for a service client',
  })
  updateForensicsProcessorConfig(
    @Param('clientId') clientId: string,
    @Body(new ZodValidationPipe(ServiceClientForensicsProcessorConfigSchema))
    body: ServiceClientForensicsProcessorConfigInput,
    @Tenant() tenantId: string,
  ) {
    return this.serviceClientsService.updateForensicsProcessorConfig(
      tenantId,
      clientId,
      body,
    );
  }
}
