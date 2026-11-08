import { z } from 'zod';
import { REDIS_PUBLISHER_ALLOWED_STREAMS } from './redis-publisher';

const streams = [...REDIS_PUBLISHER_ALLOWED_STREAMS] as [string, ...string[]];
export const RedisPublisherCreateFieldsSchema = z.object({
  publisherId: z.string().trim().min(1).max(128),
  displayName: z.string().trim().min(1).max(255),
  vendor: z.string().trim().max(255).optional(),
  owner: z.string().trim().max(255).optional(),
  contactEmail: z.string().trim().email().optional(),
  environment: z.string().trim().max(64).optional(),
  allowedStreams: z.array(z.enum(streams)).min(1),
  redisDb: z.number().int().min(0).optional(),
  expiresAt: z.string().datetime().optional(),
  measurementServiceClientId: z.string().trim().min(1).max(200).optional(),
  alertServiceClientId: z.string().trim().min(1).max(200).optional(),
});
export const RedisAlertPublisherCreateBodyV1Schema = RedisPublisherCreateFieldsSchema.strict();
