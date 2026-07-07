import { z } from 'zod';

export const deviceStatusSchema = z.enum(['online', 'offline', 'error']);

export const deviceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  lastSeen: z.string().datetime(),
  status: deviceStatusSchema,
  metadata: z.record(z.string()).optional(),
});

export type Device = z.infer<typeof deviceSchema>;
export type DeviceStatus = z.infer<typeof deviceStatusSchema>;
