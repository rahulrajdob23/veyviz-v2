import { z } from 'zod';

import { AlertCategorySchema, AlertTypeSchema, SeveritySchema } from './enums';
import { IdSchema } from './ids';
import { MobileNotificationRecipientSchema } from './alert-type';

export const AlertPayloadSchema = z
  .object({
    faceId: z.string().optional(),
    bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
    count: z.number().int().nonnegative().optional(),
    snapshotKey: z.string().optional(),
    snapshotUrl: z.string().min(1).optional(),
    watchlistPersonId: z.string().optional(),
    similarity: z.number().min(0).max(1).optional(),
    score: z.number().min(0).max(1).optional(),
  })
  .passthrough();

export const AlertSchema = z.object({
  id: IdSchema.optional(),
  cameraId: IdSchema,
  cameraName: z.string().optional(),
  agentId: IdSchema.optional(),
  siteId: IdSchema.optional(),
  zoneId: z.string().optional(),
  zoneName: z.string().optional(),
  floorId: z.string().optional(),
  floorName: z.string().optional(),
  ts: z.number().int(),
  type: AlertTypeSchema,
  category: AlertCategorySchema.optional(),
  severity: SeveritySchema.default('medium'),
  payload: AlertPayloadSchema.optional(),
  snapshotUrl: z.string().min(1).optional(),
  snapshotBucket: z.string().min(1).optional(),
  snapshotObjectKey: z.string().min(1).optional(),
  alertRecordingUrl: z.string().min(1).optional(),
  alertRecordingBucket: z.string().min(1).optional(),
  alertRecordingObjectKey: z.string().min(1).optional(),
  watchlistPersonId: z.string().optional(),
  notifications: z
    .object({
      whatsapp: z.array(z.string()).optional(),
      email: z.array(z.string()).optional(),
      mobile: z.array(MobileNotificationRecipientSchema).optional(),
    })
    .optional(),
  extras: z.record(z.any()).optional(),
  status: z.enum(['new', 'ack', 'closed']).default('new'),
});

export type Alert = z.infer<typeof AlertSchema>;
