import { z } from 'zod';
import { AlertSearchTypeAliasesHttpSchema } from '@veyviz/contracts/dist/alert-search';
import { AlertWorkspaceQueryFields } from '@veyviz/contracts/dist/alerts-workspace';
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
import { IdSchema } from '@veyviz/shared/dist/domain/ids';
import { SiteSchema } from '@veyviz/shared/dist/domain/site';
import { SiteReportingTimeInputSchema } from '@veyviz/contracts/dist/operator-facts';

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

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

const UnsupportedRecordingFilterSchema = z.never({
  invalid_type_error: 'Recording kind, label and alert filters are unavailable: the recording owner has no authoritative kind/label or authorized alert join.',
}).optional();

export const RecordingListQuerySchema = withTimeRangeRefinement(
  PaginationQuerySchema.extend({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    // A requested limit remains an upper bound; existing 101..200 requests use the internal ceiling.
    limit: z.coerce.number().int().min(1).max(200).default(50).transform(value => Math.min(value, 100)),
    camera: IdSchema.trim().min(1).max(1000).optional(),
    cameraId: IdSchema.trim().min(1).max(1000).optional(),
    siteId: IdSchema.trim().min(1).max(1000).optional(),
    floorId: IdSchema.trim().min(1).max(1000).optional(),
    zoneId: IdSchema.trim().min(1).max(1000).optional(),
    from: z.coerce.number().int().nonnegative().max(8_640_000_000_000_000).optional(),
    to: z.coerce.number().int().nonnegative().max(8_640_000_000_000_000).optional(),
    order: z.enum(['startedAt_desc', 'startedAt_asc']).optional(),
    kind: UnsupportedRecordingFilterSchema,
    recordingType: UnsupportedRecordingFilterSchema,
    type: UnsupportedRecordingFilterSchema,
    label: UnsupportedRecordingFilterSchema,
    onlyWithAlerts: UnsupportedRecordingFilterSchema,
    severity: UnsupportedRecordingFilterSchema,
  }),
);

export type RecordingListQuery = z.infer<typeof RecordingListQuerySchema>;

export const AlertsListQuerySchema = withTimeRangeRefinement(
  PaginationQuerySchema.extend({
    alertId: z.string().trim().min(1).max(200).optional(),
    cameraId: IdSchema.optional(),
    siteId: IdSchema.optional(),
    type: z.string().optional(),
    severity: z.string().optional(),
    status: z.string().trim().min(1).max(500).optional(),
    category: z.string().optional(),
    floorId: IdSchema.optional(),
    zoneId: IdSchema.optional(),
    tag: z.string().trim().min(1).max(48).optional(),
    query: z.string().optional(),
    searchTypeAliases: AlertSearchTypeAliasesHttpSchema.optional(),
    view: z.enum(['events', 'incidents']).optional(),
    projection: z.literal('summary').optional(),
    timeBasis: z.enum(['last_seen', 'detection_event_time']).optional(),
  }).merge(TimeRangeObjectSchema).merge(AlertWorkspaceQueryFields),
).refine(query => !query.searchTypeAliases || Boolean(query.query?.trim()), {
  message: 'searchTypeAliases requires query', path: ['searchTypeAliases'],
}).refine((query) => query.projection === undefined || query.view === 'incidents', {
  message: '`projection=summary` requires `view=incidents`',
  path: ['projection'],
}).refine(query => Boolean(query.topologyKind) === Boolean(query.topologyId), {
  message: 'Topology kind and id must be supplied together', path: ['topologyId'],
}).refine(query => !query.topologyUnassigned || (Boolean(query.topologyKind) && query.topologyId === 'unassigned'), {
  message: 'Unassigned topology requires an explicit kind and unassigned id', path: ['topologyUnassigned'],
}).refine(query => !(query.pagination || query.cursor || query.triageStatus || query.topologyKind || query.olderCritical) || query.view === 'incidents', {
  message: 'Workspace filters require view=incidents', path: ['view'],
});

export type AlertsListQuery = z.infer<typeof AlertsListQuerySchema>;

export const AlertCreateSchema = AlertSchema;

export type AlertCreateInput = z.infer<typeof AlertCreateSchema>;

export const SiteUpsertSchema = SiteSchema.extend({
  id: IdSchema.optional(),
  reportingTime: SiteReportingTimeInputSchema.optional(),
})
  .pick({
    id: true,
    name: true,
    groupId: true,
    reportingTime: true,
  })
  .strict();

export type SiteUpsertInput = z.infer<typeof SiteUpsertSchema>;

export const CameraRegisterSchema = CameraSchema.extend({
  id: IdSchema.optional(),
  labels: z.array(z.string()).optional(),
  permitted: z.boolean().optional(),
  zoneId: IdSchema.nullable().optional(),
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
