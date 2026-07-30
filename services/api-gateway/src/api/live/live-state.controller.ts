import {
  Body,
  Controller,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { LiveStateService } from './live-state.service';
import { IdSchema, LiveStatusSchema, type LiveStatus } from '@veyviz/shared';
import { LiveTranscoderInternalGuard } from '../../auth/live-transcoder-internal.guard';
import { Tenant } from '../../auth/tenant.decorator';

const CONNECTOR_LIVE_STATUS_ALIASES: Record<string, LiveStatus> = {
  active: 'online',
  connected: 'online',
  healthy: 'online',
  running: 'online',
  started: 'online',
  streaming: 'online',
  down: 'offline',
  disconnected: 'offline',
  idle: 'offline',
  stopped: 'offline',
  unhealthy: 'degraded',
  error: 'degraded',
  failed: 'degraded',
  warning: 'degraded',
};

export function normalizeLiveStateStatusInput(value: unknown) {
  if (typeof value !== 'string') {
    return value;
  }
  const normalized = value.trim().toLowerCase();
  return CONNECTOR_LIVE_STATUS_ALIASES[normalized] ?? normalized;
}

const LiveStateStatusInputSchema = z.preprocess(
  normalizeLiveStateStatusInput,
  LiveStatusSchema,
);

export const UpsertLiveStateSchema = z.object({
  tenantId: z.string().trim().optional(),
  agentId: IdSchema,
  cameraId: IdSchema,
  status: LiveStateStatusInputSchema,
  fps: z.coerce.number().nonnegative().optional(),
  alertsInLastMin: z.coerce.number().nonnegative().optional(),
  deviceId: z.string().trim().optional(),
  userPropertyDeviceId: z.string().trim().optional(),
  originProducerPrincipal: z.string().trim().optional(),
  streamRuntime: z
    .object({
      sdRunning: z.boolean().optional(),
      aiHdRunning: z.boolean().optional(),
      viewerHdRunning: z.boolean().optional(),
      lastAppliedVersion: z.coerce.number().int().nonnegative().optional(),
      lastPolicyAckAt: z.coerce.number().int().nonnegative().optional(),
      lastError: z.string().trim().optional(),
      // Connector-reported direct-feed listener state. Routing telemetry only: the
      // address never authorizes anything, it only tells the read-ticket minter where
      // the listener is and whether it is actually up.
      directFeed: z
        .object({
          running: z.boolean().optional(),
          bindHost: z.string().trim().max(255).optional(),
          rtspPort: z.coerce.number().int().min(1).max(65535).optional(),
        })
        .optional(),
    })
    .optional(),
});

type UpsertLiveStateInput = z.infer<typeof UpsertLiveStateSchema>;

@ApiTags('live')
@Controller('/api/live/state')
export class LiveStateController {
  constructor(private readonly liveStateService: LiveStateService) {}

  @Post('/upsert')
  @UseGuards(LiveTranscoderInternalGuard)
  async upsert(
    @Body(new ZodValidationPipe(UpsertLiveStateSchema))
    body: UpsertLiveStateInput,
    @Tenant() tenantId: string,
  ) {
    const requestTenantId = tenantId?.trim();
    if (!requestTenantId) {
      throw new UnauthorizedException('request tenantId is required');
    }

    const sourceTenantId = body.tenantId?.trim();
    if (!sourceTenantId) {
      throw new UnauthorizedException(
        'machine live-state tenantId is required',
      );
    }
    if (sourceTenantId !== requestTenantId) {
      throw new UnauthorizedException('machine live-state tenant mismatch');
    }

    return this.liveStateService.upsert({
      ...body,
      tenantId: sourceTenantId,
    });
  }
}
