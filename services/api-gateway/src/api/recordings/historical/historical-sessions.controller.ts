import { BadRequestException, Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { HistoricalControlRequestSchema, HistoricalOpenRequestSchema } from '@veyviz/contracts/dist/recording-historical-session';
import { RequirePermission } from '../../../auth/permissions.decorator';
import { Roles } from '../../../auth/roles.decorator';
import { Tenant } from '../../../auth/tenant.decorator';
import type { RequestUser } from '../../../auth/types';
import { ZodValidationPipe } from '../../../common/zod.pipe';
import { HistoricalSessionsService } from './historical-sessions.service';

type HumanRequest = Request & { user?: RequestUser };
const sessionIdSchema = z.object({ sessionId: z.string().uuid() });

@Controller('api/recordings/historical')
export class HistoricalSessionsController {
  constructor(private readonly sessions: HistoricalSessionsService) {}
  @Post('capability')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  capability(@Tenant() tenantId: string, @Req() req: HumanRequest, @Body(new ZodValidationPipe(HistoricalOpenRequestSchema)) body: z.infer<typeof HistoricalOpenRequestSchema>) {
    return this.sessions.capability(tenantId, req.user, req.ip ?? req.socket?.remoteAddress, body).then(data => ({ data }));
  }
  @Post('sessions')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  open(@Tenant() tenantId: string, @Req() req: HumanRequest, @Body(new ZodValidationPipe(HistoricalOpenRequestSchema)) body: z.infer<typeof HistoricalOpenRequestSchema>) {
    return this.sessions.open(tenantId, req.user, req.ip ?? req.socket?.remoteAddress, body).then(data => ({ data }));
  }
  @Get('sessions/:sessionId')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  read(@Tenant() tenantId: string, @Req() req: HumanRequest, @Param(new ZodValidationPipe(sessionIdSchema)) params: z.infer<typeof sessionIdSchema>) {
    return this.sessions.read(tenantId, req.user, req.ip ?? req.socket?.remoteAddress, params.sessionId).then(data => ({ data }));
  }
  @Post('control')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  control(@Tenant() tenantId: string, @Req() req: HumanRequest, @Body(new ZodValidationPipe(HistoricalControlRequestSchema)) body: z.infer<typeof HistoricalControlRequestSchema>) {
    if (body.action === 'close') throw new BadRequestException('use the bound session close route');
    return this.sessions.control(tenantId, req.user, req.ip ?? req.socket?.remoteAddress, body).then(data => ({ data }));
  }
  // Global human authentication still applies; a revoked reader may always release its own session.
  @Post('sessions/:sessionId/close')
  close(@Tenant() tenantId: string, @Req() req: HumanRequest, @Param(new ZodValidationPipe(sessionIdSchema)) params: z.infer<typeof sessionIdSchema>) {
    return this.sessions.control(tenantId, req.user, req.ip ?? req.socket?.remoteAddress, { action: 'close', sessionId: params.sessionId }).then(data => ({ data }));
  }
}
