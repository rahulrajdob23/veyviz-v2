import { Body, Controller, Post, Req, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { z } from 'zod';
import { requireOwnerInternalToken } from '../../common/owner-internal-token';
import { LiveService } from '../live/live.service';

const Input = z.object({
  tenantId: z.string().regex(/^[A-Za-z0-9._-]{1,180}$/),
  clientId: z.string().regex(/^[A-Za-z0-9._-]{1,180}$/),
  sessionId: z.string().uuid(), eventId: z.string().min(1).max(256), reason: z.string().min(1).max(256),
}).strict();

@Controller('/api/internal/live/ai-sessions')
export class AiSessionInternalController {
  constructor(private readonly live: LiveService) {}

  @Post('revoke')
  async revoke(@Body() body: unknown, @Req() req: Request) {
    const expected = Buffer.from(requireOwnerInternalToken('AI session control',
      'SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN', 'SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN_FILE'));
    const provided = Buffer.from(String(req.headers['x-internal-token'] ?? ''));
    if (!expected.length || provided.length !== expected.length || !timingSafeEqual(expected, provided)) {
      throw new UnauthorizedException('internal authentication required');
    }
    return { data: await this.live.revokeAiSession(Input.parse(body)) };
  }
}
