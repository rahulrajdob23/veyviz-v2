import { z } from 'zod';

export const WatchlistAlertMatchProjectionSchema = z
  .object({
    alertId: z.string().trim().min(1).max(200),
    watchlistPersonId: z.string().trim().min(1).max(200),
    cameraResourceId: z.string().trim().min(1).max(300),
    occurredAt: z.string().datetime(),
    similarity: z.number().finite().min(0).max(1),
    evidenceState: z.enum(['none', 'still', 'clip', 'still_and_clip']),
  })
  .strict();
export type WatchlistAlertMatchProjection = z.infer<typeof WatchlistAlertMatchProjectionSchema>;
