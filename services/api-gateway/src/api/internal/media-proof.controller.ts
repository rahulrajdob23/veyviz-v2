import {
  BadRequestException,
  Body,
  Controller,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { IdSchema } from '@veyviz/shared/dist/domain/ids';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { InternalServiceGuard } from '../../auth/internal-service.guard';
import { RtspAuthService } from '../../services/rtsp-auth.service';

const ProofStreamVariantSchema = z.enum(['sd', 'hd_source', 'hd_ai']);

const ProofStreamSchema = z.object({
  agentId: IdSchema,
  cameraId: IdSchema,
  variant: ProofStreamVariantSchema,
  path: z.string().trim().min(1).optional(),
});

const PublishTicketsSchema = z.object({
  tenantId: z.string().trim().min(1),
  subject: z.string().trim().min(1).optional(),
  streams: z.array(ProofStreamSchema).min(1).max(100),
});

type PublishTicketsInput = z.infer<typeof PublishTicketsSchema>;
type ProofStreamInput = z.infer<typeof ProofStreamSchema>;

@ApiTags('internal-media-proof')
@Controller('/api/internal/media-proof')
export class InternalMediaProofController {
  constructor(private readonly rtspAuth: RtspAuthService) {}

  @Post('publish-tickets')
  @UseGuards(InternalServiceGuard)
  async publishTickets(
    @Body(new ZodValidationPipe(PublishTicketsSchema))
    body: PublishTicketsInput,
  ) {
    if (process.env.MEDIA_PROOF_PUBLISHER_ENABLED !== 'true') {
      throw new ServiceUnavailableException('media proof publisher disabled');
    }

    const streams = await Promise.all(
      body.streams.map(async (stream) => {
        const path = this.resolvePath(body.tenantId, stream);
        const issued = await this.rtspAuth.issuePublishTicket({
          tenantId: body.tenantId,
          subject: body.subject?.trim() || 'veyviz-media-proof-publisher',
          agentId: stream.agentId,
          cameraId: stream.cameraId,
          variant: stream.variant,
          path,
        });
        return {
          agentId: stream.agentId,
          cameraId: stream.cameraId,
          variant: stream.variant,
          path,
          token: issued.token,
          expiresAt: issued.expiresAt,
          refreshAt: issued.refreshAt,
        };
      }),
    );

    return { data: { streams } };
  }

  private resolvePath(tenantId: string, stream: ProofStreamInput) {
    const expected = `tenants/${tenantId}/agents/${stream.agentId}/${stream.cameraId}/${stream.variant}`;
    const supplied = stream.path?.replace(/^\/+/, '');
    if (supplied && supplied !== expected) {
      throw new BadRequestException(
        'media proof path must match tenant, agent, camera, and variant',
      );
    }
    return supplied ?? expected;
  }
}
