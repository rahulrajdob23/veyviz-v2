import { z } from 'zod';

export const ConnectorCapabilitiesSchema = z.object({
  sdPolicy: z.number().int().min(0).max(100).optional(),
  sdCloudPolicy: z.number().int().min(0).max(100).optional(),
  directAiSessionLease: z.number().int().min(0).max(100).optional(),
  viewerPeer: z.number().int().min(0).max(100).optional(),
});

export const HeartbeatSchema = z.object({
  tenantId: z.string().trim().min(1).optional(),
  id: z.string().optional(),
  agentId: z.string().min(1),
  connectorCapabilities: ConnectorCapabilitiesSchema.optional(),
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
