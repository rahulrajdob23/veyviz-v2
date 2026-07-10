import { Body, Controller, Header, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';
import { getRequestAuditMetadata } from '../../common/request-audit';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  MobileLoginInput,
  MobileLoginSchema,
  MobileLogoutAllInput,
  MobileLogoutAllSchema,
  MobileLogoutInput,
  MobileLogoutSchema,
  MobileRefreshInput,
  MobileRefreshSchema,
} from './mobile-auth.schemas';
import { MobileAuthService } from './mobile-auth.service';
import { MobileRouteRateLimiter, mergeMobileMeta } from './mobile-api-foundation';
import { MobileFeatureFlagsService } from './mobile-feature-flags.service';

@ApiTags('mobile')
@Controller('api/mobile/v1/auth')
export class MobileAuthController {
  private readonly sensitiveRouteLimiter = new MobileRouteRateLimiter();

  constructor(
    private readonly mobileAuth: MobileAuthService,
    private readonly mobileFlags: MobileFeatureFlagsService,
  ) {}

  @Post('login')
  @Header('Cache-Control', 'no-store')
  async login(
    @Body(new ZodValidationPipe(MobileLoginSchema)) body: MobileLoginInput,
    @Req() req: Request,
  ) {
    const audit = getRequestAuditMetadata(req);
    this.sensitiveRouteLimiter.assertAllowed({ route: 'auth.login', limit: 10, windowMs: 60_000 }, req, [body.tenantId, body.device.deviceId]);
    this.mobileFlags.assertApiEnabled(body.tenantId, audit.requestId);
    const result = await this.mobileAuth.login(body, {
      requestId: audit.requestId,
      sourceIp: audit.sourceIp,
      userAgent: audit.userAgent,
    });
    return mergeMobileMeta(result, req);
  }

  @Post('refresh')
  @Header('Cache-Control', 'no-store')
  async refresh(
    @Body(new ZodValidationPipe(MobileRefreshSchema)) body: MobileRefreshInput,
    @Req() req: Request,
  ) {
    const audit = getRequestAuditMetadata(req);
    this.sensitiveRouteLimiter.assertAllowed({ route: 'auth.refresh', limit: 30, windowMs: 60_000 }, req, [body.tenantId, body.sessionId, body.deviceId]);
    this.mobileFlags.assertApiEnabled(body.tenantId, audit.requestId);
    const result = await this.mobileAuth.refresh(body, {
      requestId: audit.requestId,
      sourceIp: audit.sourceIp,
      userAgent: audit.userAgent,
    });
    return mergeMobileMeta(result, req);
  }

  @Post('logout')
  @Header('Cache-Control', 'no-store')
  async logout(
    @Body(new ZodValidationPipe(MobileLogoutSchema)) body: MobileLogoutInput,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.sensitiveRouteLimiter.assertAllowed({ route: 'auth.logout', limit: 30, windowMs: 60_000 }, req, [body.tenantId ?? req.user?.tenantId, body.sessionId, body.deviceId]);
    this.mobileFlags.assertApiEnabled(
      body.tenantId ?? req.user?.tenantId,
      audit.requestId,
    );
    return mergeMobileMeta(
      await this.mobileAuth.logout(body, req.user, {
        requestId: audit.requestId,
        sourceIp: audit.sourceIp,
        userAgent: audit.userAgent,
      }),
      req,
    );
  }

  @Post('logout-all')
  @Header('Cache-Control', 'no-store')
  async logoutAll(
    @Body(new ZodValidationPipe(MobileLogoutAllSchema))
    body: MobileLogoutAllInput,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.sensitiveRouteLimiter.assertAllowed({ route: 'auth.logoutAll', limit: 10, windowMs: 60_000 }, req, [body.tenantId ?? req.user?.tenantId]);
    this.mobileFlags.assertApiEnabled(
      body.tenantId ?? req.user?.tenantId,
      audit.requestId,
    );
    return mergeMobileMeta(
      await this.mobileAuth.logoutAll(body, req.user, {
        requestId: audit.requestId,
        sourceIp: audit.sourceIp,
        userAgent: audit.userAgent,
      }),
      req,
    );
  }
}
