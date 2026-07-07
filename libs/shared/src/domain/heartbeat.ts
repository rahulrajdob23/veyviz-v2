import { z } from 'zod';

export const HeartbeatSchema = z.object({
  tenantId: z.string().trim().min(1).optional(),
  id: z.string().optional(),
  agentId: z.string().min(1),
  ts: z.number().int(),
  deviceId: z.string().trim().min(1).optional(),
  userPropertyDeviceId: z.string().trim().min(1).optional(),
  originProducerPrincipal: z.string().trim().min(1).optional(),
  live: z.object({
    camerasOnline: z.number().int().nonnegative().default(0),
    status: z.enum(['online', 'degraded', 'offline']),
  }),
});

export type Heartbeat = z.infer<typeof HeartbeatSchema>;
