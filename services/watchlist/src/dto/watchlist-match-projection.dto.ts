import { z } from 'zod';

export const WatchlistAlertMatchProjectionSchema = z
  .object({
    alertId: z.string().trim().min(1).max(200),
    watchlistPersonId: z.string().trim().min(1).max(200),
    cameraResourceId: z.string().trim().min(1).max(300),
    occurredAt: z.string().datetime(),
    matchScore: z.number().finite().min(0).max(1).nullable(),
    thresholdApplied: z.number().finite().min(0).max(1).nullable(),
    thresholdSource: z.enum(['person', 'global', 'vendor', 'unknown']),
    decision: z.enum(['matched', 'below_threshold', 'indeterminate']),
    profileRevision: z.number().int().nonnegative().optional(),
    matcherVersion: z.string().trim().min(1).max(100).optional(),
    evidenceState: z.enum(['none', 'still', 'clip', 'still_and_clip']),
  })
  .strict()
  .superRefine((event, ctx) => {
    if (event.thresholdApplied === null && event.decision !== 'indeterminate') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['decision'],
        message: 'missing threshold requires indeterminate decision',
      });
    }
    if (event.matchScore === null && event.decision !== 'indeterminate') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['decision'],
        message: 'missing score requires indeterminate decision',
      });
    }
    if (
      event.thresholdApplied !== null &&
      event.matchScore !== null &&
      event.decision !==
        (event.matchScore >= event.thresholdApplied ? 'matched' : 'below_threshold')
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['decision'],
        message: 'decision disagrees with event-time threshold',
      });
    }
  });
export type WatchlistAlertMatchProjection = z.infer<typeof WatchlistAlertMatchProjectionSchema>;
