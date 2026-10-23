import { z } from 'zod';

import { AlertCategorySchema, AlertTypeSchema, SeveritySchema } from '../domain/enums';

export const alertLevelSchema = z.enum(['info', 'warning', 'critical']);

export const alertPresentationSchema = z.object({
  typeLabel: z.string().optional(),
  cameraName: z.string().optional(),
  siteName: z.string().optional(),
  floorName: z.string().optional(),
  zoneName: z.string().optional(),
  ruleName: z.string().optional(),
  drawingAreaName: z.string().optional(),
  drawingAreaReferenced: z.boolean().optional(),
  resolvedAt: z.string().datetime().optional(),
  locale: z.enum(['en', 'ar']).optional(),
  testReplay: z.boolean().optional(),
  alertUrl: z.string().optional(),
});

const localeContextSchema = z.object({
  locale: z.string().min(1).optional(),
  preferredLanguage: z.string().min(1).optional(),
  language: z.string().min(1).optional(),
});

export const alertEventSchema = z.object({
  id: z.string().min(1),
  deviceId: z.string().min(1),
  type: AlertTypeSchema,
  category: AlertCategorySchema,
  severity: SeveritySchema,
  level: alertLevelSchema.default('info'),
  message: z.string().min(1),
  presentation: alertPresentationSchema.optional(),
  testReplay: z.boolean().optional(),
  snapshotUrl: z.string().min(1).optional(),
  watchlistPersonId: z.string().optional(),
  alertTags: z.array(z.string().min(1).max(48)).max(12).optional(),
  notifications: z
    .object({
      whatsapp: z.array(z.string()).optional(),
      email: z.array(z.string()).optional(),
      notifyOnSeverities: z.array(SeveritySchema).max(4).optional(),
    })
    .optional(),
  locale: z.string().min(1).optional(),
  preferredLanguage: z.string().min(1).optional(),
  language: z.string().min(1).optional(),
  user: localeContextSchema.optional(),
  tenant: localeContextSchema
    .extend({
      defaultLocale: z.string().min(1).optional(),
      defaultLanguage: z.string().min(1).optional(),
    })
    .optional(),
  payload: z.record(z.unknown()).default({}),
  createdAt: z.string().datetime(),
});

export const createAlertInputSchema = alertEventSchema
  .omit({
    id: true,
    createdAt: true,
    level: true,
  })
  .extend({
    id: z.string().min(1).optional(),
    createdAt: z.string().datetime().optional(),
    level: alertLevelSchema.optional(),
  });

export type AlertEvent = z.infer<typeof alertEventSchema>;
export type AlertLevel = z.infer<typeof alertLevelSchema>;
export type CreateAlertInput = z.infer<typeof createAlertInputSchema>;
