import { BadRequestException, Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { LiveTranscoderInternalGuard } from '../../auth/live-transcoder-internal.guard';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { RtspAuthService } from '../../services/rtsp-auth.service';

const ReadTicketSchema = z.object({
  tenantId: z.string().trim().min(1).regex(/^[^/\\\s]+$/),
  agentId: z.string().trim().min(1).regex(/^[^/\\\s]+$/),
  cameraId: z.string().trim().min(1).regex(/^[^/\\\s]+$/),
  sourcePath: z.string().trim().min(1),
}).strict();

@ApiTags('internal')
@Controller('/api/internal/live-preview')
export class LivePreviewInternalController {
  constructor(private readonly rtspAuth: RtspAuthService) {}

  @Post('read-ticket')
  @UseGuards(LiveTranscoderInternalGuard)
  async readTicket(
    @Body(new ZodValidationPipe(ReadTicketSchema)) body: z.infer<typeof ReadTicketSchema>,
  ) {
    const path = `tenants/${body.tenantId}/agents/${body.agentId}/${body.cameraId}/sd`;
    if (body.sourcePath !== path) {
      throw new BadRequestException('sourcePath must match the exact SD camera path');
    }
    const issued = await this.rtspAuth.issueReadTicket({
      tenantId: body.tenantId,
      subject: 'veyviz-processor',
      principalType: 'client',
      clientSurface: 'machine',
      workloadKind: 'sd-preview',
      protocol: 'rtsp',
      agentId: body.agentId,
      cameraId: body.cameraId,
      variant: 'sd',
      path,
    });
    return {
      data: {
        agentId: body.agentId, cameraId: body.cameraId, variant: 'sd', path,
        token: issued.token, expiresAt: issued.expiresAt, expiresInSec: issued.expiresInSec,
      },
    };
  }
}
