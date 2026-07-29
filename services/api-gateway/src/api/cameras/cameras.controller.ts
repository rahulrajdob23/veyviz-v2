import {
  Body,
  Controller,
  Delete,
  Get,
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
import { getRequestAuditMetadata } from '../../common/request-audit';
import { CamerasService } from './cameras.service';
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
    );
  }

  @Delete(':id')
  @Roles('admin')
  @RequirePermission('camera.registry.delete')
  async remove(@Param('id') id: string, @Tenant() tenantId: string) {
    return this.camerasService.remove(id, tenantId);
  }

  @Patch(':id/stream-policy')
  @Roles('admin')
  @RequirePermission('camera.registry.write')
  async streamPolicy(
    @Param('id') id: string,
    @Body()
    body: {
      aiHdEnabled: boolean;
      sdMode?: 'always' | 'on_demand';
      aiHdDelivery?: 'cloud' | 'direct';
      aiHdAllowedPeers?: string[];
      aiHdDirectAddress?: string;
    },
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const actorId = req.user?.sub ?? 'system';
    return this.camerasService.setStreamPolicy(id, body, tenantId, actorId);
  }

  private readStringClaim(
    raw: RequestUser['raw'] | undefined,
    key: string,
  ): string | undefined {
    const value = raw?.[key];
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }
}
