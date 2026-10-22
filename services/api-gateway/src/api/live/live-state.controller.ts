import {
  Body,
  Controller,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { LastFrameAtSchema } from '@veyviz/contracts';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { LiveStateService } from './live-state.service';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { IdSchema } from '@veyviz/shared/dist/domain/ids';
import {
  LiveStatusSchema,
  type LiveStatus,
} from '@veyviz/shared/dist/domain/enums';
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
  idle: 'online',
  stopped: 'offline',
  unhealthy: 'degraded',
  error: 'degraded',
  failed: 'degraded',
  warning: 'degraded',
};

const DIRECT_FEED_ERROR_MAX_LENGTH = 255;
const DIRECT_FEED_ERROR_DETAIL_MAX_LENGTH = 2048;
const DIRECT_FEED_DENY_REASON_MAX_LENGTH = 255;
const DIRECT_FEED_JWKS_KID_MAX_LENGTH = 255;
const DIRECT_FEED_APPLIED_CLIENTS_MAX_LENGTH = 128;
const DIRECT_FEED_APPLIED_CLIENT_MAX_LENGTH = 255;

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

// Direct-feed telemetry is best-effort operator information riding the same heartbeat as
// status/fps. An oversized or malformed field is therefore bounded away rather than
// rejected: a connector reporting an unbounded `str(exc)` in `lastErrorDetail` must not
// take the whole camera's live state down with it.
const boundedDirectFeedString = (maxLength: number) =>
  z
    .string()
    .trim()
    .transform((value) => value.slice(0, maxLength))
    .optional()
    .catch(undefined);

const DirectFeedNonNegativeIntegerSchema = z.coerce
  .number()
  .finite()
  .transform((value) =>
    Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.trunc(value))),
  )
  .optional()
  .catch(undefined);

const DirectFeedAppliedClientsSchema = z
  .preprocess(
    (value) =>
      Array.isArray(value)
        ? value
            .filter((entry): entry is string => typeof entry === 'string')
            .map((entry) => entry.trim())
            // An identifier is dropped rather than truncated: a shortened client id is a
            // different client, and the operator reading this list must not be shown one.
            .filter(
              (entry) =>
                entry.length > 0 &&
                entry.length <= DIRECT_FEED_APPLIED_CLIENT_MAX_LENGTH,
            )
            .slice(0, DIRECT_FEED_APPLIED_CLIENTS_MAX_LENGTH)
        : value,
    z.array(z.string()),
  )
  .optional()
  .catch(undefined);

export const UpsertLiveStateSchema = z.object({
  tenantId: z.string().trim().optional(),
  agentId: IdSchema,
  cameraId: IdSchema,
  status: LiveStateStatusInputSchema,
  lastFrameAt: LastFrameAtSchema.refine(
    (value) => Date.parse(value) <= Date.now() + 30_000,
    { message: 'frame receipt exceeds 30s clock skew' },
  ).optional(),
  fps: z.coerce.number().nonnegative().optional(),
  alertsInLastMin: z.coerce.number().nonnegative().optional(),
  deviceId: z.string().trim().optional(),
  userPropertyDeviceId: z.string().trim().optional(),
  originProducerPrincipal: z.string().trim().optional(),
  streamRuntime: z
    .object({
      healthState: z
        .enum([
          'idle',
          'starting',
          'streaming',
          'stream_fault',
          'offline',
          'status_unavailable',
        ])
        .optional(),
      sdRunning: z.boolean().optional(),
      aiHdRunning: z.boolean().optional(),
      viewerHdRunning: z.boolean().optional(),
      viewerPeer: z
        .object({
          running: z.boolean(),
          ready: z.boolean(),
          bootId: z.string().trim().min(1).max(128).optional(),
          configVersion: z.string().trim().min(1).max(128).optional(),
          signalingScope: z.literal('camera').optional(),
          version: z.literal(2).optional(),
          variants: z.array(z.enum(['sd', 'hd_source'])).max(2).optional(),
          routes: z.array(z.enum(['p2p', 'turn'])).max(2).optional(),
          variantReady: z.object({ sd: z.boolean(), hd_source: z.boolean() }).partial().optional(),
        })
        .optional(),
      lastAppliedVersion: z.coerce.number().int().nonnegative().optional(),
      lastPolicyAckAt: z.coerce.number().int().nonnegative().optional(),
      lastError: z.string().trim().optional(),
      // Connector-reported direct-feed listener state. Routing telemetry only: the
      // address never authorizes anything, it only tells the read-ticket minter where
      // the listener is and whether it is actually up.
      directFeed: z
        .object({
          active: z.boolean().optional(),
          running: z.boolean().optional(),
          bindHost: z.string().trim().max(255).optional(),
          rtspPort: z.coerce
            .number()
            .int()
            .min(1)
            .max(65535)
            .optional()
            .catch(undefined),
          lastError: boundedDirectFeedString(DIRECT_FEED_ERROR_MAX_LENGTH),
          lastErrorDetail: boundedDirectFeedString(
            DIRECT_FEED_ERROR_DETAIL_MAX_LENGTH,
          ),
          appliedClients: DirectFeedAppliedClientsSchema,
          lastTicketAcceptedAt: DirectFeedNonNegativeIntegerSchema,
          lastDenyReason: boundedDirectFeedString(
            DIRECT_FEED_DENY_REASON_MAX_LENGTH,
          ),
          authHeartbeatAt: DirectFeedNonNegativeIntegerSchema,
          authSessions: DirectFeedNonNegativeIntegerSchema,
          kickedTotal: DirectFeedNonNegativeIntegerSchema,
          controlPlaneAgeSec: DirectFeedNonNegativeIntegerSchema,
          jwksKid: boundedDirectFeedString(DIRECT_FEED_JWKS_KID_MAX_LENGTH),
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
