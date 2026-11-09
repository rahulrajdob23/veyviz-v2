import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  CameraListQuery,
  CameraListQuerySchema,
  CameraRegisterInput,
  CameraRegisterSchema,
} from '../../dto/common';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { getRequestAuditMetadata, resolveRequestSourceIp } from '../../common/request-audit';
import { CamerasService } from './cameras.service';
import { AiHdClientAccessService } from './ai-hd-client-access.service';
import { IamService } from '../iam/iam.service';
import { Tenant } from '../../auth/tenant.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import type { RequestUser } from '../../auth/types';

@ApiTags('cameras')
@Controller('api/cameras')
export class CamerasController {
  constructor(
    private readonly camerasService: CamerasService,
    private readonly iamService: IamService,
    private readonly aiHdClients: AiHdClientAccessService,
  ) {}

  @Get()
  @Roles('admin', 'viewer')
  @RequirePermission('camera.registry.read')
  list(
    @Query(new ZodValidationPipe(CameraListQuerySchema))
    query: CameraListQuery,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.camerasService.list(query, tenantId, req.user, sourceIp);
  }

  @Get('/registry')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.registry.read')
  async registry(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.camerasService.registry(tenantId, req.user, sourceIp);
  }

  @Get(':id/ai-hd-clients')
  @Roles('admin')
  @RequirePermission('camera.registry.write')
  async aiHdClientOptions(
    @Param('id') id: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const { items } = await this.aiHdClients.list(
      tenantId,
      id,
      req.user,
      req.ip,
    );
    return { items };
  }

  @Post('/register')
  @Roles('admin')
  @RequirePermission('camera.registry.write')
  async register(
    @Body(new ZodValidationPipe(CameraRegisterSchema))
    body: CameraRegisterInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const actorId = req.user?.sub || 'system';
    const actorDisplayName = await this.iamService.resolveUserDisplayName(
      tenantId,
      actorId,
      {
        email: req.user?.email,
        preferredUsername: this.readStringClaim(
          req.user?.raw,
          'preferred_username',
        ),
        username: this.readStringClaim(req.user?.raw, 'username'),
        name: this.readStringClaim(req.user?.raw, 'name'),
        givenName: this.readStringClaim(req.user?.raw, 'given_name'),
        familyName: this.readStringClaim(req.user?.raw, 'family_name'),
      },
    );
    const audit = getRequestAuditMetadata(req);
    return this.camerasService.upsert(
      body,
      tenantId,
      actorId,
      actorDisplayName,
      audit,
      req.user,
      resolveRequestSourceIp(req, 'auth'),
    );
  }

  @Delete(':id')
  @Roles('admin')
  @RequirePermission('camera.registry.delete')
  async remove(@Param('id') id: string, @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.camerasService.remove(id, tenantId, req.user, resolveRequestSourceIp(req, 'auth'));
  }

  @Get(':id/stream-policy/history')
  @Roles('admin')
  @RequirePermission('iam.audit.read')
  async streamPolicyHistory(
    @Param('id') id: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const registry = (await this.camerasService.registry(
      tenantId,
      req.user,
      req.ip,
    )) as { items?: Array<{ id?: string }>; data?: Array<{ id?: string }> };
    if (
      !(registry.items ?? registry.data ?? []).some(
        (camera) => camera.id === id,
      )
    )
      throw new NotFoundException('Camera unavailable');
    const result = (await this.iamService.listCameraStreamPolicyAudit(
      tenantId,
      id,
    )) as { data?: Array<Record<string, unknown>> };
    return {
      items: (result.data ?? []).map((row) => ({
        id: row.id,
        actorId: row.actorId,
        createdAt: row.createdAt,
        outcome: row.reason,
        policy: row.context,
      })),
    };
  }

  @Patch(':id/stream-policy')
  @Roles('admin')
  @RequirePermission('camera.registry.write')
  async streamPolicy(
    @Param('id') id: string,
    @Body()
    body: {
      aiHdEnabled: boolean;
      expectedVersion?: number;
      sdMode?: 'always' | 'on_demand';
      aiHdDelivery?: 'cloud' | 'direct';
      aiHdAllowedClients?: string[];
    },
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const actorId = req.user?.sub ?? 'system';
    await this.aiHdClients.validateSave(tenantId, id, body, req.user, req.ip);
    const auditedPolicy = {
      sdMode: body.sdMode,
      aiHdEnabled: body.aiHdEnabled,
      aiHdDelivery: body.aiHdDelivery,
      aiHdAllowedClients: body.aiHdAllowedClients,
    };
    // Audit permission intent before mutation; a failed owner call never becomes a saved entry.
    await this.iamService.recordCameraStreamPolicyAudit(
      tenantId,
      id,
      actorId,
      'requested',
      auditedPolicy,
    );
    const result = await this.camerasService.setStreamPolicy(
      id,
      body,
      tenantId,
      actorId,
    );
    await this.iamService.recordCameraStreamPolicyAudit(
      tenantId,
      id,
      actorId,
      'saved',
      auditedPolicy,
    );
    return result;
  }

  private readStringClaim(
    raw: RequestUser['raw'] | undefined,
    key: string,
  ): string | undefined {
    const value = raw?.[key];
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }
}
