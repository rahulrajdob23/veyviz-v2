import { Body, Controller, Header, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { WsTicketService } from './ws-ticket.service';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Throttle } from '@nestjs/throttler';

const WsTicketRequestSchema = z
  .object({
    scope: z
      .enum([
        'alerts',
        'dashboard',
        'analytics',
        'dashboard-stats',
        'forensics',
        'lnpr',
        'sd',
      ])
      .optional()
      .default('alerts'),
    ttlMs: z.coerce.number().positive().optional(),
    agentId: z.string().trim().min(1).max(128).optional(),
    cameraId: z.string().trim().min(1).max(128).optional(),
  })
  .refine(
    ({ scope, agentId, cameraId }) =>
      scope !== 'sd' || (Boolean(agentId) && Boolean(cameraId)),
    {
      message: 'agentId and cameraId are required for sd tickets',
      path: ['agentId'],
    },
  );

type WsTicketRequest = z.infer<typeof WsTicketRequestSchema>;

const WS_TICKET_RATE_LIMIT_LIMIT = Math.max(
  120,
  Number(process.env.WS_TICKET_RATE_LIMIT_LIMIT ?? 1200),
);
const WS_TICKET_RATE_LIMIT_TTL_MS = Math.max(
  1_000,
  Number(process.env.WS_TICKET_RATE_LIMIT_TTL_MS ?? 60_000),
);

@ApiTags('ws')
@Controller('api/ws')
export class WsTicketController {
  constructor(private readonly wsTicketService: WsTicketService) {}

  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @Header('Expires', '0')
  @Post('ticket')
  @Throttle({
    default: {
      limit: WS_TICKET_RATE_LIMIT_LIMIT,
      ttl: WS_TICKET_RATE_LIMIT_TTL_MS,
    },
  })
  @Roles('admin', 'viewer')
  @RequirePermission('ws.tickets.execute')
  ticket(
    @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(WsTicketRequestSchema)) body: WsTicketRequest,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.wsTicketService.issue(
      req.user,
      body.scope,
      body.ttlMs,
      sourceIp,
      body.scope === 'sd'
        ? { agentId: body.agentId, cameraId: body.cameraId }
        : undefined,
    );
  }
}
