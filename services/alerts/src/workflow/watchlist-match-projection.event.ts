import { z } from 'zod';

export const ALERT_WATCHLIST_MATCH_REQUESTED_V1 =
  'alerts.watchlist.match.requested.v1' as const;
export const AlertWatchlistMatchRequestedV1Schema = z
  .object({
    alertId: z.string().trim().min(1).max(200),
    watchlistPersonId: z.string().trim().min(1).max(200),
    cameraResourceId: z.string().trim().min(1).max(300),
    occurredAt: z.string().datetime(),
    similarity: z.number().finite().min(0).max(1),
    evidenceState: z.enum(['none', 'still', 'clip', 'still_and_clip']),
  })
  .strict();
export type AlertWatchlistMatchRequestedV1 = z.infer<
  typeof AlertWatchlistMatchRequestedV1Schema
>;
