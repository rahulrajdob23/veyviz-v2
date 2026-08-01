import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/zod.pipe';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { HeartbeatSchema } from '@veyviz/shared/dist/domain/heartbeat';
import { LiveTranscoderInternalGuard } from '../../auth/live-transcoder-internal.guard';
import { Tenant } from '../../auth/tenant.decorator';
import { HeartbeatsService } from './heartbeats.service';
import { Throttle } from '@nestjs/throttler';

@ApiTags('heartbeats')
@Controller('/api/heartbeats')
export class HeartbeatsController {
  constructor(private readonly heartbeatsService: HeartbeatsService) {}

  @Post('/ingest')
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @UseGuards(LiveTranscoderInternalGuard)
  async ingest(
    @Body(new ZodValidationPipe(HeartbeatSchema))
    dto: z.infer<typeof HeartbeatSchema>,
    @Tenant() tenantId: string,
  ) {
    return this.heartbeatsService.ingest(
      tenantId,
      dto as Record<string, unknown>,
    );
  }
}
