import { RecordingExportSelectedIntervalSchema } from './recording-export-interval';
import { z } from 'zod';
import { AlertSearchTypeAliasesSchema, AlertSearchTypeAliasesHttpSchema } from './alert-search';

export const MOBILE_V1_PREFIX = '/api/mobile/v1' as const;

export const MobileV1ListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    siteId: z.string().trim().min(1).max(160).optional(),
    floorId: z.string().trim().min(1).max(160).optional(),
    zoneId: z.string().trim().min(1).max(160).optional(),
    cameraId: z.string().trim().min(1).max(160).optional(),
    from: z.coerce.number().int().nonnegative().optional(),
    to: z.coerce.number().int().nonnegative().optional(),
    // What the device believes its timezone is. A hint the server may use to
    // anchor "today" when the site has not declared one — never a permission
    // claim, and never trusted without validation.
    timezone: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export type MobileV1ListQuery = z.infer<typeof MobileV1ListQuerySchema>;

const MobileV1ResourceIdSchema = z.string().trim().min(1).max(256);

export const MobileV1RecordingQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    siteId: MobileV1ResourceIdSchema.optional(),
    cameraResourceId: MobileV1ResourceIdSchema.optional(),
    // Temporary compatibility alias. It is treated as the canonical resource
    // ID and is never combined with a floor, site, or display name.
    cameraId: MobileV1ResourceIdSchema.optional(),
    from: z.coerce.number().int().nonnegative().optional(),
    to: z.coerce.number().int().nonnegative().optional(),
    order: z.enum(['startedAt_desc', 'startedAt_asc']).default('startedAt_desc'),
  })
  .strict()
  .refine((value) => value.from === undefined || value.to === undefined || value.from <= value.to, {
    message: 'from must be less than or equal to to',
    path: ['from'],
  })
  .refine(
    (value) =>
      value.cameraResourceId === undefined ||
      value.cameraId === undefined ||
      value.cameraResourceId === value.cameraId,
    {
      message: 'cameraId alias must match cameraResourceId',
      path: ['cameraId'],
    },
  );

export type MobileV1RecordingQuery = z.infer<typeof MobileV1RecordingQuerySchema>;

const MobileAlertFilterListSchema = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .regex(/^[A-Za-z0-9_.:-]+(?:,[A-Za-z0-9_.:-]+){0,7}$/);

const MobileV1AlertQueryObjectSchema = MobileV1ListQuerySchema.extend({
  severity: MobileAlertFilterListSchema.optional(),
  status: MobileAlertFilterListSchema.optional(),
  type: MobileAlertFilterListSchema.optional(),
  category: MobileAlertFilterListSchema.optional(),
  search: z.string().trim().min(1).max(200).optional(),
  searchTypeAliases: AlertSearchTypeAliasesSchema.optional(),
  order: z.enum(['occurredAt_desc', 'occurredAt_asc']).default('occurredAt_desc'),
}).strict();

export const MobileV1AlertQuerySchema = MobileV1AlertQueryObjectSchema
  .refine(value => !value.searchTypeAliases || Boolean(value.search?.trim()), {
    message: 'searchTypeAliases requires search', path: ['searchTypeAliases'],
  })
  .refine((value) => value.from === undefined || value.to === undefined || value.from <= value.to, {
    message: 'from must be less than or equal to to',
    path: ['from'],
  });

export const MobileV1AlertAggregateQuerySchema = MobileV1AlertQueryObjectSchema
  .extend({ view: z.enum(['incidents', 'detections']).optional() })
  .refine(value => !value.searchTypeAliases || Boolean(value.search?.trim()), {
    message: 'searchTypeAliases requires search', path: ['searchTypeAliases'],
  })
  .refine((value) => value.from === undefined || value.to === undefined || value.from <= value.to, {
    message: 'from must be less than or equal to to',
    path: ['from'],
  })
  // Grouped owner analytics has no implicit mobile window and does not support
  // these raw-row filters. Refuse them rather than silently changing scope.
  .refine((value) => value.view !== 'incidents' || (value.from !== undefined && value.to !== undefined), {
    message: 'incidents view requires from and to',
    path: ['view'],
  })
  .refine((value) => value.view !== 'incidents' || (!value.status && !value.category && !value.search), {
    message: 'incidents view does not support status, category or search',
    path: ['view'],
  });

// Public HTTP is a single encoded string; all internal consumers use validated arrays.
export const MobileV1AlertQueryHttpSchema = MobileV1AlertQueryObjectSchema
  .extend({ searchTypeAliases: AlertSearchTypeAliasesHttpSchema.optional() })
  .pipe(MobileV1AlertQuerySchema);
export const MobileV1AlertAggregateQueryHttpSchema = MobileV1AlertQueryObjectSchema
  .extend({ view: z.enum(['incidents', 'detections']).optional(), searchTypeAliases: AlertSearchTypeAliasesHttpSchema.optional() })
  .pipe(MobileV1AlertAggregateQuerySchema);

export type MobileV1AlertQuery = z.infer<typeof MobileV1AlertQuerySchema>;
export type MobileV1AlertAggregateQuery = z.infer<typeof MobileV1AlertAggregateQuerySchema>;

export const MobileV1AnalyticsQuerySchema = z
  .object({
    siteId: z.string().trim().min(1).max(160).optional(),
    window: z.enum(['24h', '7d', '30d']).default('24h'),
  })
  .strict();

export type MobileV1AnalyticsQuery = z.infer<typeof MobileV1AnalyticsQuerySchema>;

const MobileV1AnalyticsStatusSchema = z.enum(['available', 'partial', 'unavailable']);
const MobileV1AnalyticsMetricSchema = z
  .object({
    key: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(256).optional(),
    value: z.union([z.number().finite(), z.string().trim().min(1).max(160)]),
    unit: z.string().trim().min(1).max(40).optional(),
  })
  .strict();
const MobileV1AnalyticsPointSchema = z
  .object({
    key: z.union([z.string().trim().min(1).max(80), z.number().finite()]),
    values: z.record(z.number().finite()).refine((value) => Object.keys(value).length <= 8),
  })
  .strict();
const MobileV1AnalyticsBucketSchema = z
  .object({
    key: z.string().trim().min(1).max(160),
    label: z.string().trim().min(1).max(256).optional(),
    value: z.number().finite(),
    category: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
const MobileV1AnalyticsCameraSchema = z
  .object({
    id: z.string().trim().min(1).max(256),
    name: z.string().trim().min(1).max(256).optional(),
    status: z.enum(['online', 'offline', 'degraded', 'unknown']),
    siteId: z.string().trim().min(1).max(256).optional(),
    floorId: z.string().trim().min(1).max(256).optional(),
    zoneId: z.string().trim().min(1).max(256).optional(),
    updatedAt: z.string().datetime().optional(),
  })
  .strict();

export const MobileV1AnalyticsSectionSchema = z
  .object({
    status: MobileV1AnalyticsStatusSchema,
    reason: z.string().trim().min(1).max(160).optional(),
    metrics: z.array(MobileV1AnalyticsMetricSchema).max(32).default([]),
    points: z.array(MobileV1AnalyticsPointSchema).max(366).default([]),
    buckets: z.array(MobileV1AnalyticsBucketSchema).max(100).default([]),
    cameras: z.array(MobileV1AnalyticsCameraSchema).max(100).default([]),
  })
  .strict();

export const MobileV1AnalyticsResponseSchema = z
  .object({
    generatedAt: z.string().datetime(),
    scope: z
      .object({
        tenantId: z.string().trim().min(1).max(256),
        siteId: z.string().trim().min(1).max(256).nullable(),
        cameraIds: z.array(z.string().trim().min(1).max(256)).max(2_000),
        window: z.enum(['24h', '7d', '30d']),
        from: z.string().datetime(),
        to: z.string().datetime(),
      })
      .strict(),
    sections: z
      .object({
        overview: MobileV1AnalyticsSectionSchema,
        alerts: MobileV1AnalyticsSectionSchema,
        cameras: MobileV1AnalyticsSectionSchema,
        occupancy: MobileV1AnalyticsSectionSchema,
        lpr: MobileV1AnalyticsSectionSchema,
      })
      .strict(),
  })
  .strict();

export type MobileV1AnalyticsResponse = z.infer<typeof MobileV1AnalyticsResponseSchema>;

export const MobileV1RawAlertAggregateSchema = z
  .object({
    total: z.number().int().nonnegative(),
    byStatus: z.array(
      z
        .object({ status: z.string().min(1).max(80), count: z.number().int().nonnegative() })
        .strict(),
    ),
    bySeverity: z.array(
      z
        .object({ severity: z.string().min(1).max(80), count: z.number().int().nonnegative() })
        .strict(),
    ),
    byCategory: z.array(
      z
        .object({ category: z.string().min(1).max(160), count: z.number().int().nonnegative() })
        .strict(),
    ),
    // Optional, and therefore additive under `.strict()`: absent from an owner
    // that does not emit the facet, and absent when the previous window could
    // not be answered for.
    byType: z
      .array(
        z
          .object({ type: z.string().min(1).max(160), count: z.number().int().nonnegative() })
          .strict(),
      )
      .optional(),
    previousWindow: z
      .object({
        from: z.number().int().nonnegative(),
        to: z.number().int().nonnegative(),
        total: z.number().int().nonnegative(),
      })
      .strict()
      .optional(),
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
    generatedAt: z.string().datetime(),
    // 'unavailable' means nothing was counted (for example no camera scope
    // resolved). Clients must not render it as "zero alerts".
    completeness: z.enum(['complete', 'unavailable']),
  })
  .strict();

export const MobileV1GroupedIncidentAggregateSchema = z
  .object({
    total: z.number().int().nonnegative(),
    metric: z.literal('grouped_incidents'),
    timeBasis: z.literal('detection_event_time'),
    detectionTotal: z.number().int().nonnegative().optional(),
    openTotal: z.number().int().nonnegative().optional(),
    // Keep existing typed readers compatible; the grouped projection leaves
    // these absent unless the owner actually supplies them.
    byStatus: MobileV1RawAlertAggregateSchema.shape.byStatus.optional(),
    bySeverity: MobileV1RawAlertAggregateSchema.shape.bySeverity.optional(),
    byCategory: MobileV1RawAlertAggregateSchema.shape.byCategory.optional(),
    byType: MobileV1RawAlertAggregateSchema.shape.byType,
    previousWindow: MobileV1RawAlertAggregateSchema.shape.previousWindow,
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
    generatedAt: z.string().datetime(),
    completeness: z.enum(['complete', 'partial', 'unavailable']),
  })
  .strict();

export const MobileV1AlertAggregateSchema = z.union([
  MobileV1RawAlertAggregateSchema,
  MobileV1GroupedIncidentAggregateSchema,
]);
export type MobileV1AlertAggregate = z.infer<typeof MobileV1AlertAggregateSchema>;
export type MobileV1RawAlertAggregate = z.infer<typeof MobileV1RawAlertAggregateSchema>;

const MobileLprDispositionListSchema = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .regex(/^[A-Za-z0-9_.:-]+(?:,[A-Za-z0-9_.:-]+){0,7}$/);

const MobileV1LprQueryShape = {
  ...MobileV1ListQuerySchema.shape,
  disposition: MobileLprDispositionListSchema.optional(),
  order: z.enum(['occurredAt_desc', 'occurredAt_asc']).default('occurredAt_desc'),
} as const;

export const MobileV1LprQuerySchema = z
  .object(MobileV1LprQueryShape)
  .strict()
  .refine((value) => value.from === undefined || value.to === undefined || value.from <= value.to, {
    message: 'from must be less than or equal to to',
    path: ['from'],
  });

export type MobileV1LprQuery = z.infer<typeof MobileV1LprQuerySchema>;

// Raw plate and free-text searches are body-only. They must never be placed in
// mobile URLs, access logs, client history, or route telemetry.
export const MobileV1LprSearchSchema = z
  .object({
    ...MobileV1LprQueryShape,
    search: z.string().trim().min(1).max(120).optional(),
    plateText: z.string().trim().min(1).max(32).optional(),
  })
  .strict()
  .refine((value) => value.from === undefined || value.to === undefined || value.from <= value.to, {
    message: 'from must be less than or equal to to',
    path: ['from'],
  });

export type MobileV1LprSearchInput = z.infer<typeof MobileV1LprSearchSchema>;

const MobileV1LprHistoryShape = {
  page: MobileV1ListQuerySchema.shape.page,
  limit: MobileV1ListQuerySchema.shape.limit,
  siteId: MobileV1ListQuerySchema.shape.siteId,
  floorId: MobileV1ListQuerySchema.shape.floorId,
  zoneId: MobileV1ListQuerySchema.shape.zoneId,
  cameraId: MobileV1ListQuerySchema.shape.cameraId,
  from: MobileV1ListQuerySchema.shape.from,
  to: MobileV1ListQuerySchema.shape.to,
  order: z.enum(['occurredAt_desc', 'occurredAt_asc']).default('occurredAt_desc'),
} as const;

export const MobileV1LprHistorySchema = z
  .object(MobileV1LprHistoryShape)
  .strict()
  .refine((value) => value.from === undefined || value.to === undefined || value.from <= value.to, {
    message: 'from must be less than or equal to to',
    path: ['from'],
  });

export type MobileV1LprHistoryInput = z.infer<typeof MobileV1LprHistorySchema>;

export const MobileV1LprPlateHistorySchema = z
  .object({
    ...MobileV1LprHistoryShape,
    plateText: z.string().trim().min(1).max(32),
  })
  .strict()
  .refine((value) => value.from === undefined || value.to === undefined || value.from <= value.to, {
    message: 'from must be less than or equal to to',
    path: ['from'],
  });

export type MobileV1LprPlateHistoryInput = z.infer<typeof MobileV1LprPlateHistorySchema>;

export const MobileV1LprDecisionSchema = z.enum([
  'denied_entry',
  'authorized_once',
  'authorized_by_manager',
  'false_read',
  'escalated',
  'resolved',
]);

export const MobileV1LprTriageSchema = z
  .object({
    decision: MobileV1LprDecisionSchema,
    note: z.string().trim().min(1).max(1_000).optional(),
    idempotencyKey: z
      .string()
      .trim()
      .min(16)
      .max(128)
      .regex(/^[A-Za-z0-9._:-]+$/),
  })
  .strict();

export type MobileV1LprTriageInput = z.infer<typeof MobileV1LprTriageSchema>;

export const MobileV1LprAggregateSchema = z
  .object({
    total: z.number().int().nonnegative(),
    byDisposition: z.array(
      z
        .object({
          disposition: z.string().trim().min(1).max(80),
          count: z.number().int().nonnegative(),
        })
        .strict(),
    ),
    generatedAt: z.string().datetime(),
    completeness: z.literal('complete'),
  })
  .strict();

export type MobileV1LprAggregate = z.infer<typeof MobileV1LprAggregateSchema>;

export const MobileV1LprTriageReceiptSchema = z
  .object({
    visitId: z.string().trim().min(1).max(256),
    status: z.literal('recorded'),
    replayed: z.boolean(),
    occurredAt: z.string().datetime(),
  })
  .strict();

export type MobileV1LprTriageReceipt = z.infer<typeof MobileV1LprTriageReceiptSchema>;

const MobileDeviceSchema = z.object({
  deviceId: z.string().trim().min(16).max(200),
  platform: z.enum(['android', 'ios']),
  appVersion: z.string().trim().min(1).max(40),
  osVersion: z.string().trim().min(1).max(80).optional(),
});

export const MobileV1PushDeviceSchema = MobileDeviceSchema.extend({
  pushToken: z
    .string()
    .trim()
    .min(1)
    .max(512)
    .regex(/^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]{16,256}\]$/),
}).strict();

export type MobileV1PushDeviceInput = z.infer<typeof MobileV1PushDeviceSchema>;

export const MobileV1DeviceListQuerySchema = z
  .object({ limit: z.coerce.number().int().min(1).max(50).default(20) })
  .strict();

export type MobileV1DeviceListQuery = z.infer<typeof MobileV1DeviceListQuerySchema>;

export const MobileV1NotificationPreferencesSchema = z
  .object({
    criticalAlerts: z.boolean().default(true),
    systemUpdates: z.boolean().default(true),
    lnprHits: z.boolean().default(true),
    backgroundPush: z.boolean().default(false),
    defaultCameraQuality: z.literal('sd').default('sd'),
    autoStartLive: z.boolean().default(false),
  })
  .strict();

export const MobileV1PreferencesSchema = z
  .object({
    selectedSiteId: z.string().trim().min(1).max(256).optional(),
    selectedFloorId: z.string().trim().min(1).max(256).optional(),
    notificationPrefs: MobileV1NotificationPreferencesSchema,
    revision: z.number().int().nonnegative(),
    updatedAt: z.string().datetime().optional(),
  })
  .strict();

export const MobileV1PreferencesUpdateSchema = z
  .object({
    mutationId: z.string().trim().min(16).max(128),
    expectedRevision: z.number().int().nonnegative().optional(),
    notificationPrefs: MobileV1NotificationPreferencesSchema.partial()
      .strict()
      .refine((value) => Object.keys(value).length > 0, {
        message: 'At least one notification preference is required',
      }),
  })
  .strict();

export const MobileV1SelectedSiteUpdateSchema = z
  .object({
    mutationId: z.string().trim().min(16).max(128),
    expectedRevision: z.number().int().nonnegative().optional(),
    siteId: z.string().trim().min(1).max(256),
  })
  .strict();

export type MobileV1Preferences = z.infer<typeof MobileV1PreferencesSchema>;
export type MobileV1PreferencesUpdateInput = z.infer<typeof MobileV1PreferencesUpdateSchema>;
export type MobileV1SelectedSiteUpdateInput = z.infer<typeof MobileV1SelectedSiteUpdateSchema>;

const MobileNotificationIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9._:-]+$/);

const MobileBooleanQuerySchema = z.preprocess((value) => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}, z.boolean());

export const MobileV1NotificationListQuerySchema = z
  .object({
    cursor: z
      .string()
      .trim()
      .min(1)
      .max(512)
      .regex(/^[A-Za-z0-9_-]+$/)
      .optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    unreadOnly: MobileBooleanQuerySchema.default(false),
  })
  .strict();

export type MobileV1NotificationListQuery = z.infer<typeof MobileV1NotificationListQuerySchema>;

export const MobileV1NotificationsReadSchema = z
  .object({ notificationIds: z.array(MobileNotificationIdSchema).min(1).max(100) })
  .strict();

export type MobileV1NotificationsReadInput = z.infer<typeof MobileV1NotificationsReadSchema>;

export const MobileV1NotificationsReadAllSchema = z
  .object({ cutoff: z.string().datetime({ offset: true }).optional() })
  .strict();

export type MobileV1NotificationsReadAllInput = z.infer<typeof MobileV1NotificationsReadAllSchema>;

export const MobileV1NotificationResolveSchema = z
  .object({ notificationId: MobileNotificationIdSchema })
  .strict();

export type MobileV1NotificationResolveInput = z.infer<typeof MobileV1NotificationResolveSchema>;

// Metadata-only owner event. Media, tokens, plates, recipients, provider
// payloads, bucket/object identifiers, and URLs are deliberately absent.
//
// Alerts are visible through camera scope. Report delivery state is instead
// visible only to the requesting principal, represented by a one-way hash.
// That lets a user see the outcome of their own Send report action without
// leaking recipients or provider data to every camera viewer.
const MobileAlertNotificationSourceEventSchema = z
  .object({
    eventId: z.string().trim().min(1).max(200),
    eventType: z.literal('alerts.alert.created'),
    sourceDomain: z.literal('alerts'),
    resourceType: z.literal('alert'),
    resourceId: z.string().trim().min(1).max(200),
    cameraId: z.string().trim().min(1).max(200),
    siteId: z.string().trim().min(1).max(200).optional(),
    floorId: z.string().trim().min(1).max(200).optional(),
    zoneId: z.string().trim().min(1).max(200).optional(),
    alertType: z.string().trim().min(1).max(160).optional(),
    typeLabel: z.string().trim().min(1).max(256).optional(),
    testReplay: z.boolean().optional(),
    category: z.string().trim().min(1).max(80).optional(),
    severity: z.string().trim().min(1).max(40),
    occurredAt: z.string().datetime(),
  })
  .strict();

const MobileReportDeliveryNotificationSourceEventSchema = z
  .object({
    eventId: z.string().trim().min(1).max(200),
    eventType: z.enum([
      'reports.delivery.accepted',
      'reports.delivery.retrying',
      'reports.delivery.failed',
    ]),
    sourceDomain: z.literal('reports'),
    resourceType: z.literal('report-delivery'),
    resourceId: z.string().trim().min(1).max(200),
    requesterHash: z
      .string()
      .trim()
      .regex(/^sha256:[a-f0-9]{64}$/),
    severity: z.enum(['info', 'warning', 'critical']),
    occurredAt: z.string().datetime(),
  })
  .strict();

export const MobileNotificationSourceEventSchema = z.union([
  MobileAlertNotificationSourceEventSchema,
  MobileReportDeliveryNotificationSourceEventSchema,
]);

export type MobileNotificationSourceEvent = z.infer<typeof MobileNotificationSourceEventSchema>;

const MobileNormalizedEmailSchema = z.string().trim().toLowerCase().email().max(320);

export const MobileV1AuthConfigQuerySchema = z
  .object({
    tenantId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]+$/)
      .max(100),
  })
  .strict();

export type MobileV1AuthConfigQuery = z.infer<typeof MobileV1AuthConfigQuerySchema>;

export const MobileV1AuthCodeSchema = z
  .object({
    tenantId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]+$/)
      .max(100),
    code: z.string().trim().min(8).max(4096),
    codeVerifier: z
      .string()
      .min(43)
      .max(128)
      .regex(/^[A-Za-z0-9._~-]+$/),
    nonce: z
      .string()
      .min(32)
      .max(256)
      .regex(/^[A-Za-z0-9._~-]+$/),
    redirectUri: z.string().trim().url().max(500),
    device: MobileDeviceSchema,
  })
  .strict();

export type MobileV1AuthCodeInput = z.infer<typeof MobileV1AuthCodeSchema>;

export const MobileV1TenantDiscoverySchema = z
  .object({
    email: MobileNormalizedEmailSchema,
  })
  .strict();

export type MobileV1TenantDiscoveryInput = z.infer<typeof MobileV1TenantDiscoverySchema>;

export const MobileV1TenantDiscoveryResponseSchema = z
  .object({
    tenants: z.array(
      z
        .object({
          tenantId: z
            .string()
            .trim()
            .regex(/^[A-Za-z0-9._-]+$/)
            .max(100),
          displayLabel: z.string().trim().min(1).max(200),
          // Additive and optional. This response is pre-authenticated, so the
          // payload stays at the account's realm role: no names, no emails, no
          // site labels. Omitted, never fabricated, when IAM cannot answer.
          // siteCount is deliberately absent: no owner reachable from this
          // pre-auth path holds it (see the mobile-auth service note).
          role: z
            .string()
            .trim()
            .regex(/^[A-Za-z0-9 ._-]+$/)
            .max(60)
            .optional(),
        })
        .strict(),
    ),
  })
  .strict();

export type MobileV1TenantDiscoveryResponse = z.infer<typeof MobileV1TenantDiscoveryResponseSchema>;

// Transitional browser-free native authentication. Keep this schema isolated so
// it can be removed when the parked passkey/MFA migration is complete.
export const MobileV1NativeCredentialSchema = z
  .object({
    tenantId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]+$/)
      .max(100),
    email: MobileNormalizedEmailSchema.optional(),
    operatorId: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9._@+-]+$/)
      .optional(),
    // Passwords are deliberately not trimmed or normalized.
    password: z.string().min(1).max(128),
    device: MobileDeviceSchema,
  })
  .strict()
  .superRefine((value, context) => {
    if (Number(Boolean(value.email)) + Number(Boolean(value.operatorId)) !== 1) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'exactly one of email or operatorId is required',
        path: ['email'],
      });
    }
  });

export type MobileV1NativeCredentialInput = z.infer<typeof MobileV1NativeCredentialSchema>;

export const MobileV1AuthLoginSchema = z.union([
  MobileV1AuthCodeSchema,
  MobileV1NativeCredentialSchema,
]);

export type MobileV1AuthLoginInput = z.infer<typeof MobileV1AuthLoginSchema>;

export const MobileV1AuthRefreshSchema = z
  .object({
    tenantId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]+$/)
      .max(100),
    refreshToken: z.string().trim().min(16).max(16_384),
    sessionId: z.string().trim().min(1).max(200),
    deviceId: z.string().trim().min(16).max(200),
    authMode: z.enum(['pkce', 'native-credential']).optional(),
  })
  .strict();

export type MobileV1AuthRefreshInput = z.infer<typeof MobileV1AuthRefreshSchema>;

export const MobileV1LogoutSchema = z
  .object({
    mode: z.enum(['session', 'others', 'all']).default('session'),
  })
  .strict();

export type MobileV1LogoutInput = z.infer<typeof MobileV1LogoutSchema>;

export const MobileV1AlertAcknowledgeSchema = z
  .object({
    idempotencyKey: z.string().trim().min(8).max(200),
    note: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();

export type MobileV1AlertAcknowledgeInput = z.infer<typeof MobileV1AlertAcknowledgeSchema>;

export const MobileV1RecordingExportSchema = z
  .object({
    selectedInterval: RecordingExportSelectedIntervalSchema.optional(),
    idempotencyKey: z.string().trim().min(8).max(200),
  })
  .strict();

export type MobileV1RecordingExportInput = z.infer<typeof MobileV1RecordingExportSchema>;

export const MobileV1EnvelopeSchema = z.object({
  data: z.unknown(),
  meta: z
    .object({
      requestId: z.string().optional(),
      generatedAt: z.string().datetime(),
      page: z.number().int().positive().optional(),
      limit: z.number().int().positive().optional(),
      total: z.number().int().nonnegative().optional(),
      warnings: z.array(z.string()).optional(),
    })
    .passthrough(),
});

export const MobileV1ErrorSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    requestId: z.string().optional(),
    retryable: z.boolean(),
  }),
});
