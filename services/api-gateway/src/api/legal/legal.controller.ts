import {
  Controller,
  Get,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Roles } from '../../auth/roles.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { getRequestAuditMetadata } from '../../common/request-audit';
import { LegalService } from './legal.service';

@ApiTags('legal')
@Controller('api/legal')
export class LegalController {
  constructor(private readonly legalService: LegalService) {}

  @Get('public/current')
  async publicCurrent(@Query('locale') locale?: string) {
    const documents =
      await this.legalService.getCurrentRequiredDocuments(locale);
    return {
      documents: (documents as { data?: unknown }).data ?? [],
    };
  }

  @Get('current')
  async current(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('locale') locale?: string,
  ) {
    const user = this.requireUser(req);
    const [documents, status] = await Promise.all([
      this.legalService.getCurrentRequiredDocuments(locale),
      this.legalService.getUserAcceptanceStatus({
        tenantId,
        principalType: user.principalType ?? 'user',
        principalId: user.sub,
        email: user.email,
        locale,
        requestId: getRequestAuditMetadata(req).requestId,
      }),
    ]);
    return {
      ...(status as Record<string, unknown>),
      documents: (documents as { data?: unknown }).data ?? [],
    };
  }

  @Get('me')
  async me(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('locale') locale?: string,
  ) {
    const user = this.requireUser(req);
    return this.legalService.getUserAcceptanceStatus({
      tenantId,
      principalType: user.principalType ?? 'user',
      principalId: user.sub,
      email: user.email,
      locale,
      requestId: getRequestAuditMetadata(req).requestId,
    });
  }

  @Post('accept')
  async accept(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query('locale') locale?: string,
  ) {
    const user = this.requireUser(req);
    const metadata = getRequestAuditMetadata(req);
    return this.legalService.acceptRequiredDocuments({
      tenantId,
      principalType: user.principalType ?? 'user',
      principalId: user.sub,
      email: user.email,
      locale,
      requestId: metadata.requestId,
      sourceIp: metadata.sourceIp,
      userAgent: metadata.userAgent,
      sessionId: user.sid,
    });
  }

  @Get('admin/acceptances')
  @Roles('admin')
  @RequirePermission('legal.acceptances.read')
  async audit(
    @Tenant() tenantId: string,
    @Query('principalId') principalId?: string,
    @Query('documentType') documentType?: string,
    @Query('documentVersion') documentVersion?: string,
    @Query('limit') limit?: string,
  ) {
    return this.legalService.listAcceptanceAudit({
      tenantId,
      principalId,
      documentType,
      documentVersion,
      limit:
        typeof limit === 'string' && limit.trim() ? Number(limit) : undefined,
    });
  }

  private requireUser(req: Request & { user?: RequestUser }) {
    if (!req.user) {
      throw new UnauthorizedException('authenticated user is required');
    }
    return req.user;
  }
}
