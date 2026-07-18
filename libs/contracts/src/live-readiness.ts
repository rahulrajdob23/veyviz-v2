import { z } from 'zod';

export const LIVE_READINESS_INTERNAL_PATH = '/readiness' as const;

export const LiveReadinessPathDetailSchema = z
  .object({
    tracks: z.array(z.string()),
    codec: z.string().nullable(),
    browserPlayable: z.boolean(),
  })
  .strict();

export type LiveReadinessPathDetail = z.infer<typeof LiveReadinessPathDetailSchema>;

export const LiveReadinessDataSchema = z
  .object({
    readyPaths: z.array(z.string()),
    detailsByPath: z.record(LiveReadinessPathDetailSchema),
    controlUnavailable: z.boolean(),
  })
  .strict();

export type LiveReadinessData = z.infer<typeof LiveReadinessDataSchema>;
