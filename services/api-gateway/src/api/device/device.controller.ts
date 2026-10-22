import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import type { RequestUser } from '../../auth/types';
import { Tenant } from '../../auth/tenant.decorator';
import { DeviceMtlsGuard } from '../../auth/device-mtls.guard';
import { readBootstrapEnrolmentContext } from '../../common/request-audit';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  DeviceBootstrapCertInput,
  DeviceBootstrapCertSchema,
  DeviceBootstrapTokenIssueInput,
  DeviceBootstrapTokenIssueSchema,
  DeviceCsrInput,
  DeviceCsrSchema,
  DeviceEnrollInput,
  DeviceEnrollSchema,
  DeviceMappingAgentsInput,
  DeviceMappingAgentsSchema,
  DeviceMappingCamerasInput,
  DeviceMappingCamerasSchema,
  DeviceMappingsReplaceInput,
  DeviceMappingsReplaceSchema,
  DeviceRtspPublishTicketInput,
  DeviceRtspPublishTicketSchema,
} from '../../dto/device.dto';
import { DeviceService } from './device.service';
import { Throttle } from '@nestjs/throttler';
import { RtspAuthService } from '../../services/rtsp-auth.service';
import { mintTurnCredentials, buildIceServers } from '../../common/turn-credentials';
import { readViewerDeliveryPolicy } from '@veyviz/shared/dist/domain/viewer-delivery-policy';

const DEVICE_MUTATION_THROTTLE = {
  default: { limit: 20, ttl: 60_000 },
} as const;

@ApiTags('device')
@Controller('api/device')
export class DeviceController {
  constructor(private readonly deviceService: DeviceService, private readonly rtspAuth: RtspAuthService) {}

  @Get('viewer-config')
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @UseGuards(DeviceMtlsGuard)
  async viewerConfig(@Req() req: Request & { user?: RequestUser }) {
    const turn = mintTurnCredentials(`device-${req.user?.sub ?? ''}`, 3600, true);
    return { data: { viewerPeerEnabled: true,
      deliveryPolicy: readViewerDeliveryPolicy(process.env.LIVE_VIEWER_DELIVERY_POLICY), iceServers: buildIceServers(turn),
      expiresAt: turn.expiresAt, streamTicketJwks: await this.rtspAuth.getJwks() } };
  }

  @Get()
  @Roles('admin')
  @RequirePermission('topology.device_identity.configure')
  list(@Tenant() tenantId: string, @Query('limit') limit?: string) {
    const parsedLimit =
      typeof limit === 'string' && limit.trim() ? Number(limit) : undefined;
    return this.deviceService.list(tenantId, parsedLimit);
  }

  @Post('enroll')
  @Throttle(DEVICE_MUTATION_THROTTLE)
  @Roles('admin')
  @RequirePermission('topology.device_identity.configure')
  enroll(
    @Body(new ZodValidationPipe(DeviceEnrollSchema)) body: DeviceEnrollInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.deviceService.enroll(tenantId, body, req.user?.sub);
  }

  @Get(':deviceId/mappings')
  @Roles('admin')
  @RequirePermission('topology.device_identity.configure')
  getMappings(@Tenant() tenantId: string, @Param('deviceId') deviceId: string) {
    return this.deviceService.getMappings(tenantId, deviceId);
  }

  @Put(':deviceId/mappings')
  @Throttle(DEVICE_MUTATION_THROTTLE)
  @Roles('admin')
  @RequirePermission('topology.device_identity.configure')
  replaceMappings(
    @Tenant() tenantId: string,
    @Param('deviceId') deviceId: string,
    @Body(new ZodValidationPipe(DeviceMappingsReplaceSchema))
    body: DeviceMappingsReplaceInput,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.deviceService.replaceMappings(
      tenantId,
      deviceId,
      body,
      req.user?.sub,
    );
  }

  @Post(':deviceId/mappings/agents')
  @Throttle(DEVICE_MUTATION_THROTTLE)
  @Roles('admin')
  @RequirePermission('topology.device_identity.configure')
  addAgentMappings(
    @Tenant() tenantId: string,
    @Param('deviceId') deviceId: string,
    @Body(new ZodValidationPipe(DeviceMappingAgentsSchema))
    body: DeviceMappingAgentsInput,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.deviceService.addAgentMappings(
      tenantId,
      deviceId,
      body,
      req.user?.sub,
    );
  }

  @Post(':deviceId/mappings/cameras')
  @Throttle(DEVICE_MUTATION_THROTTLE)
  @Roles('admin')
  @RequirePermission('topology.device_identity.configure')
  addCameraMappings(
    @Tenant() tenantId: string,
    @Param('deviceId') deviceId: string,
    @Body(new ZodValidationPipe(DeviceMappingCamerasSchema))
    body: DeviceMappingCamerasInput,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.deviceService.addCameraMappings(
      tenantId,
      deviceId,
      body,
      req.user?.sub,
    );
  }

  @Delete(':deviceId/mappings/agents/:agentId')
  @Throttle(DEVICE_MUTATION_THROTTLE)
  @Roles('admin')
  @RequirePermission('topology.device_identity.configure')
  removeAgentMapping(
    @Tenant() tenantId: string,
    @Param('deviceId') deviceId: string,
    @Param('agentId') agentId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.deviceService.removeAgentMapping(
      tenantId,
      deviceId,
      agentId,
      req.user?.sub,
    );
  }

  @Delete(':deviceId/mappings/cameras/:cameraId')
  @Throttle(DEVICE_MUTATION_THROTTLE)
  @Roles('admin')
  @RequirePermission('topology.device_identity.configure')
  removeCameraMapping(
    @Tenant() tenantId: string,
    @Param('deviceId') deviceId: string,
    @Param('cameraId') cameraId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.deviceService.removeCameraMapping(
      tenantId,
      deviceId,
      cameraId,
      req.user?.sub,
    );
  }

  @Get('mappings/resolve')
  @Roles('admin')
  @RequirePermission('topology.device_identity.configure')
  resolveMappings(
    @Tenant() tenantId: string,
    @Query('agentId') agentId?: string,
    @Query('cameraId') cameraId?: string,
  ) {
    return this.deviceService.resolveMappings(tenantId, { agentId, cameraId });
  }

  @Get('mappings/violations')
  @Roles('admin')
  @RequirePermission('topology.device_identity.configure')
  listMappingViolations(
    @Tenant() tenantId: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit =
      typeof limit === 'string' && limit.trim() ? Number(limit) : undefined;
    return this.deviceService.listMappingViolations(tenantId, parsedLimit);
  }

  @Get('mappings/conflicts')
  @Roles('admin')
  @RequirePermission('topology.device_identity.configure')
  listMappingConflicts(@Tenant() tenantId: string) {
    return this.deviceService.listMappingConflicts(tenantId);
  }

  @Post('csr')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseGuards(DeviceMtlsGuard)
  csr(
    @Body(new ZodValidationPipe(DeviceCsrSchema)) body: DeviceCsrInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.deviceService.csr(tenantId, body, req.user?.sub);
  }

  @Post('bootstrap-token')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Roles('admin')
  @RequirePermission('topology.device_identity.configure')
  issueBootstrapToken(
    @Body(new ZodValidationPipe(DeviceBootstrapTokenIssueSchema))
    body: DeviceBootstrapTokenIssueInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.deviceService.issueBootstrapToken(
      tenantId,
      body,
      req.user?.sub,
    );
  }

  @Post('bootstrap-cert')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  bootstrapCert(
    @Body(new ZodValidationPipe(DeviceBootstrapCertSchema))
    body: DeviceBootstrapCertInput,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const { sourceIp, userAgent } = readBootstrapEnrolmentContext(req);
    return this.deviceService.bootstrapCert(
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
  @UseGuards(DeviceMtlsGuard)
  rotateCert(
    @Body(new ZodValidationPipe(DeviceCsrSchema)) body: DeviceCsrInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.deviceService.rotateCert(tenantId, body, req.user?.sub);
  }

  @Post('publish-ticket')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @UseGuards(DeviceMtlsGuard)
  publishTicket(
    @Body(new ZodValidationPipe(DeviceRtspPublishTicketSchema))
    body: DeviceRtspPublishTicketInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.deviceService.publishTicket(tenantId, body, req.user?.sub);
  }

  @Post(':deviceId/revoke-active-certificate')
  @Throttle(DEVICE_MUTATION_THROTTLE)
  @Roles('admin')
  @RequirePermission(
    'topology.device_certificates.configure',
    'topology.device_identity.configure',
  )
  revokeActiveCertificate(
    @Tenant() tenantId: string,
    @Param('deviceId') deviceId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.deviceService.revokeActiveCertificate(
      tenantId,
      deviceId,
      req.user?.sub,
    );
  }

  @Delete(':deviceId')
  @Throttle(DEVICE_MUTATION_THROTTLE)
  @Roles('admin')
  @RequirePermission(
    'topology.device_certificates.configure',
    'topology.device_identity.configure',
  )
  deleteDevice(
    @Tenant() tenantId: string,
    @Param('deviceId') deviceId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.deviceService.deleteDevice(tenantId, deviceId, req.user?.sub);
  }

  @Get(':deviceId/certificate')
  @Roles('admin')
  @RequirePermission(
    'topology.device_certificates.read',
    'topology.device_identity.configure',
  )
  getActiveCertificate(
    @Tenant() tenantId: string,
    @Param('deviceId') deviceId: string,
  ) {
    return this.deviceService.getActiveCertificate(tenantId, deviceId);
  }

  @Get('ca')
  @Roles('admin')
  @RequirePermission(
    'topology.device_certificates.read',
    'topology.device_identity.configure',
  )
  getCertificateAuthorityBundle(@Tenant() tenantId: string) {
    return this.deviceService.getCertificateAuthorityBundle(tenantId);
  }

  @Get(':deviceId/certificates')
  @Roles('admin')
  @RequirePermission(
    'topology.device_certificates.read',
    'topology.device_identity.configure',
  )
  listCertificates(
    @Tenant() tenantId: string,
    @Param('deviceId') deviceId: string,
    @Query('includeRevoked') includeRevoked?: string,
  ) {
    const parsedIncludeRevoked =
      includeRevoked === undefined
        ? undefined
        : includeRevoked.trim().toLowerCase() !== 'false';
    return this.deviceService.listCertificates(
      tenantId,
      deviceId,
      parsedIncludeRevoked,
    );
  }
}
