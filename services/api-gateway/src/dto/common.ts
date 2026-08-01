import { z } from 'zod';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { AgentSchema } from '@veyviz/shared/dist/domain/agent';
import { AlertSchema } from '@veyviz/shared/dist/domain/alert';
import {
  CameraHealthSchema,
  CameraSchema,
} from '@veyviz/shared/dist/domain/camera';
import { ZoneBoundsSchema } from '@veyviz/shared/dist/domain/dashboard';
import { HeartbeatSchema } from '@veyviz/shared/dist/domain/heartbeat';
import { IdSchema } from '@veyviz/shared/dist/domain/ids';
import type { PageMeta } from '@veyviz/shared/dist/domain/pagination';
import { SiteSchema } from '@veyviz/shared/dist/domain/site';

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

const TimeRangeObjectSchema = z.object({
  from: z.coerce.number().int().optional(),
  to: z.coerce.number().int().optional(),
});

const withTimeRangeRefinement = <Schema extends z.ZodTypeAny>(schema: Schema) =>
  schema.superRefine((value, ctx) => {
    const { from, to } = value as { from?: number; to?: number };
    if (from !== undefined && to !== undefined && from > to) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '`from` must be less than or equal to `to`',
        path: ['from'],
      });
    }
  });

export const TimeRangeQuerySchema = withTimeRangeRefinement(
  TimeRangeObjectSchema,
);

export type TimeRangeQuery = z.infer<typeof TimeRangeQuerySchema>;

export const AgentListQuerySchema = PaginationQuerySchema.extend({
  siteId: IdSchema.optional(),
});

export type AgentListQuery = z.infer<typeof AgentListQuerySchema>;

export const AgentRegisterSchema = AgentSchema.extend({
  id: IdSchema.optional(),
  lastSeen: z.number().int().optional(),
}).pick({
  id: true,
  name: true,
  siteId: true,
  capabilities: true,
  version: true,
  lastSeen: true,
  capacity: true,
});

export type AgentRegisterInput = z.infer<typeof AgentRegisterSchema>;

export const CameraListQuerySchema = PaginationQuerySchema.extend({
  siteId: IdSchema.optional(),
  agentId: IdSchema.optional(),
  cameraId: IdSchema.optional(),
  zoneId: IdSchema.optional(),
  q: z.string().min(1).optional(),
});

export type CameraListQuery = z.infer<typeof CameraListQuerySchema>;

export const RecordingListQuerySchema = withTimeRangeRefinement(
  PaginationQuerySchema.extend({
    camera: IdSchema.optional(),
    cameraId: IdSchema.optional(),
  }).merge(TimeRangeObjectSchema),
);

export type RecordingListQuery = z.infer<typeof RecordingListQuerySchema>;

export const AlertsListQuerySchema = withTimeRangeRefinement(
  PaginationQuerySchema.extend({
    cameraId: IdSchema.optional(),
    type: z.string().optional(),
    severity: z.string().optional(),
    category: z.string().optional(),
    floorId: IdSchema.optional(),
    zoneId: IdSchema.optional(),
    tag: z.string().trim().min(1).max(48).optional(),
    query: z.string().optional(),
  }).merge(TimeRangeObjectSchema),
);

export type AlertsListQuery = z.infer<typeof AlertsListQuerySchema>;

export const AlertCreateSchema = AlertSchema;

export type AlertCreateInput = z.infer<typeof AlertCreateSchema>;

export const HeartbeatCreateSchema = HeartbeatSchema;
export type HeartbeatCreateInput = z.infer<typeof HeartbeatCreateSchema>;

export const SiteUpsertSchema = SiteSchema.extend({
  id: IdSchema.optional(),
}).pick({
  id: true,
  name: true,
  groupId: true,
});

export type SiteUpsertInput = z.infer<typeof SiteUpsertSchema>;

export const CameraRegisterSchema = CameraSchema.extend({
  id: IdSchema.optional(),
  labels: z.array(z.string()).optional(),
  health: CameraHealthSchema,
}).pick({
  id: true,
  agentId: true,
  cameraId: true,
  siteId: true,
  zoneId: true,
  name: true,
  labels: true,
  health: true,
  permitted: true,
  floorLabel: true,
  zoneLabel: true,
  rtspUrl: true,
  lnprEnabled: true,
  gateControlEnabled: true,
  lprFlowRole: true,
  enabledAiRuleIntents: true,
});

export type CameraRegisterInput = z.infer<typeof CameraRegisterSchema>;

export const ZoneUpsertSchema = z.object({
  id: IdSchema.optional(),
  floorId: IdSchema,
  name: z.string().min(1),
  bounds: ZoneBoundsSchema,
});

export type ZoneUpsertInput = z.infer<typeof ZoneUpsertSchema>;

export const HeartbeatListQuerySchema = withTimeRangeRefinement(
  PaginationQuerySchema.extend({
    agentId: IdSchema.optional(),
  }).merge(TimeRangeObjectSchema),
);

export type HeartbeatListQuery = z.infer<typeof HeartbeatListQuerySchema>;

export type PaginatedResponse<T> = {
  data: T[];
  meta: PageMeta;
};
