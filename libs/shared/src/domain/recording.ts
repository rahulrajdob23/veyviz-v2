import { z } from 'zod';

import { IdSchema } from './ids';

export const RecordingSchema = z.object({
  id: IdSchema,
  cameraId: IdSchema,
  cameraName: z.string().optional(),
  tStart: z.number().int(),
  tEnd: z.number().int(),
  vaultKey: z.string(),
  signedUrlExp: z.number().int().optional(),
  meta: z.record(z.unknown()).optional(),
  floorId: z.string().optional(),
  floorName: z.string().optional(),
  zoneId: z.string().optional(),
  zoneName: z.string().optional(),
  storageBucket: z.string().optional(),
  publicUrl: z.string().url().optional(),
  durationSeconds: z.number().nonnegative().optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
});

export type RecordingModel = z.infer<typeof RecordingSchema>;
