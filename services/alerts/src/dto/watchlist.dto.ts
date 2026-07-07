import { z } from 'zod';
import {
  AlertPolicyScheduleSchema,
  AlertTagsSchema,
  AlertTypeNotificationsSchema,
  AlertTypeSchema,
  AlertTypeScopeSchema,
  SeveritySchema,
  type WatchlistPerson,
} from '@veyviz/shared';

export const WatchlistFaceSchema = z.object({
  id: z.string().optional(),
  label: z.string().optional(),
  dataUrl: z.string().min(16, 'Face data URL required'),
  storageKey: z.string().optional(),
  embeddingId: z.string().optional(),
});

export type WatchlistFaceInput = z.infer<typeof WatchlistFaceSchema>;

export const WatchlistSubscriberSchema = z.object({
  type: z.enum(['email', 'whatsapp']),
  value: z.string().min(3),
  label: z.string().optional(),
});

export type WatchlistSubscriberInput = z.infer<
  typeof WatchlistSubscriberSchema
>;

export const WatchlistPersonAlertPolicySchema = z.object({
  enabled: z.boolean().optional(),
  alertTypeKey: AlertTypeSchema.default('watchlist_match').optional(),
  severity: SeveritySchema.optional(),
  scope: AlertTypeScopeSchema.optional(),
  schedule: AlertPolicyScheduleSchema.optional(),
  alertTags: AlertTagsSchema.optional(),
  notifications: AlertTypeNotificationsSchema,
});

export const WatchlistCreateSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(2),
  riskLevel: z.enum(['low', 'medium', 'high']),
  enabled: z.boolean().optional(),
  similarityThreshold: z.number().min(0.1).max(0.99).optional(),
  notes: z
    .string()
    .max(2_000)
    .optional()
    .transform((value) => value?.trim() || undefined),
  tags: z.array(z.string()).optional(),
  alertPolicy: WatchlistPersonAlertPolicySchema.optional(),
  faces: z.array(WatchlistFaceSchema).min(1),
  subscribers: z.array(WatchlistSubscriberSchema).optional(),
});

export type WatchlistCreateInput = z.infer<typeof WatchlistCreateSchema>;

export const WatchlistUpdateSchema = z.object({
  name: z.string().min(2).optional(),
  riskLevel: z.enum(['low', 'medium', 'high']).optional(),
  enabled: z.boolean().optional(),
  similarityThreshold: z.number().min(0.1).max(0.99).optional(),
  notes: z
    .string()
    .max(2_000)
    .optional()
    .transform((value) => value?.trim() || undefined),
  tags: z.array(z.string()).optional(),
  alertPolicy: WatchlistPersonAlertPolicySchema.nullish(),
  facesToAdd: z.array(WatchlistFaceSchema).optional(),
  faceIdsToRemove: z.array(z.string()).optional(),
});

export type WatchlistUpdateInput = z.infer<typeof WatchlistUpdateSchema>;

export type WatchlistListResponse = {
  data: WatchlistPerson[];
  matches: Array<{
    id: string;
    personId: string;
    cameraId: string;
    cameraName: string;
    site: string;
    ts: string;
    similarity: number;
    snapshotUrl?: string;
  }>;
  summary?: {
    total: number;
    active: number;
    flaggedToday: number;
  };
  whatsapp: Array<{
    id: string;
    phoneNumber: string;
    label?: string;
    createdAt: string;
    lastNotifiedAt?: string;
    active: boolean;
  }>;
};
