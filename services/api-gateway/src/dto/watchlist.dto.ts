import { z } from 'zod';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  AlertTypeNotificationsSchema,
  AlertPolicyScheduleSchema,
  AlertTagsSchema,
  AlertTypeScopeSchema,
} from '@veyviz/shared/dist/domain/alert-type';
import {
  AlertCategorySchema,
  AlertThresholdsSchema,
  AlertTypeSchema,
  SeveritySchema,
} from '@veyviz/shared/dist/domain/enums';
// Type-only, so it is erased at emit and costs nothing at runtime.
import type { WatchlistPerson } from '@veyviz/shared';

export const WatchlistFaceSchema = z.object({
  id: z.string().optional(),
  label: z.string().optional(),
  dataUrl: z.string().min(16, 'Face data URL required'),
  storageKey: z.string().optional(),
  storageBucket: z.string().optional(),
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
  // The gateway parses the admin body before forwarding it, and z.object() drops
  // anything it does not declare. Both fields below are read by the watchlist owner
  // (resolveWatchlistPolicy), so omitting them here silently deletes the operator's
  // per-person recipient choice and leaves every match notifying the global list.
  recipientMode: z.enum(['inherit', 'add', 'replace', 'mute']).optional(),
  alertTypeKey: AlertTypeSchema.default('watchlist_match').optional(),
  severity: SeveritySchema.optional(),
  notifyOnSeverities: z.array(SeveritySchema).max(4).optional(),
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
  similarityThreshold: z.number().min(0.1).max(0.99).nullable().optional(),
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
  similarityThreshold: z.number().min(0.1).max(0.99).nullable().optional(),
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
    alertId?: string;
    personId: string;
    cameraId: string;
    cameraName: string;
    site: string;
    ts: string;
    similarity: number | null;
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

export const WatchlistAlertPolicySchema = z.object({
  key: z.literal('watchlist_match').default('watchlist_match'),
  alertTypeKey: AlertTypeSchema.default('watchlist_match').optional(),
  label: z.string().min(1),
  category: AlertCategorySchema.default('suspicious'),
  enabled: z.boolean(),
  defaultSeverity: SeveritySchema,
  severity: SeveritySchema.optional(),
  description: z.string().optional(),
  thresholds: AlertThresholdsSchema.optional(),
  notifications: AlertTypeNotificationsSchema,
  scope: AlertTypeScopeSchema.optional(),
  schedule: AlertPolicyScheduleSchema.optional(),
  alertTags: AlertTagsSchema.optional(),
});

export const WatchlistAlertPolicyUpdateSchema =
  WatchlistAlertPolicySchema.partial();

export type WatchlistAlertPolicyInput = z.infer<
  typeof WatchlistAlertPolicySchema
>;
export type WatchlistAlertPolicyUpdateInput = z.infer<
  typeof WatchlistAlertPolicyUpdateSchema
>;

export const WatchlistChangesQuerySchema = z.object({
  after: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

export type WatchlistChangesQuery = z.infer<typeof WatchlistChangesQuerySchema>;
