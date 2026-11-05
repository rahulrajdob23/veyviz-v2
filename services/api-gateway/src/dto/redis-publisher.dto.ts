import { z } from 'zod';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { REDIS_PUBLISHER_ALLOWED_STREAMS } from '@veyviz/shared/dist/domain/redis-publisher';

const REDIS_PUBLISHER_ALLOWED_STREAM_VALUES = [
  ...REDIS_PUBLISHER_ALLOWED_STREAMS,
] as [string, ...string[]];

const RedisPublisherAllowedStreamSchema = z.enum(
  REDIS_PUBLISHER_ALLOWED_STREAM_VALUES,
);

export const RedisPublisherCreateSchema = z.object({
  publisherId: z.string().trim().min(1).max(128),
  displayName: z.string().trim().min(1).max(255),
  vendor: z.string().trim().max(255).optional(),
  owner: z.string().trim().max(255).optional(),
  contactEmail: z.string().trim().email().optional(),
  environment: z.string().trim().max(64).optional(),
  allowedStreams: z.array(RedisPublisherAllowedStreamSchema).min(1),
  redisDb: z.number().int().min(0).optional(),
  expiresAt: z.string().datetime().optional(),
  measurementServiceClientId:z.string().trim().min(1).max(200).optional(),
});

export type RedisPublisherCreateInput = z.infer<
  typeof RedisPublisherCreateSchema
>;
