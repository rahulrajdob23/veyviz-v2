import { RecordingExportSelectedIntervalSchema } from '@veyviz/contracts/dist/recording-export-interval';
import { RpcException } from '@nestjs/microservices';
import {
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS,
  MobileV1LprHistorySchema,
  MobileV1LprPlateHistorySchema,
  MobileV1LprSearchSchema,
  MobileV1LprTriageSchema,
  MobileNotificationSourceEventSchema,
  MobileV1AlertQuerySchema,
  MobileV1AlertAggregateQuerySchema,
  MobileV1AnalyticsQuerySchema,
  MobileV1NotificationListQuerySchema,
  MobileV1RecordingQuerySchema,
  MobileV1NotificationsReadAllSchema,
  MobileV1PreferencesUpdateSchema,
  MobileV1SelectedSiteUpdateSchema,
} from '@veyviz/contracts';
import { z, ZodError } from 'zod';

const boundedString = z.string().trim().min(1).max(256);
const optionalBoundedString = boundedString.optional();
const optionalOwnerDescription = z.string().trim().min(1).max(4_000).optional();
const optionalOwnerRef = z.string().trim().min(1).max(2_048).optional();
const stringList = z.array(boundedString).max(2_000);

export const mobilePrincipalSchema = z
  .object({
    tenantId: boundedString,
    sub: boundedString,
    principalType: z.enum(['user', 'client', 'device']).default('user'),
    principalIds: stringList,
    email: z.string().trim().email().max(320).optional(),
    roles: stringList.default([]),
    permissions: stringList.default([]),
    scopedPermissions: stringList.default([]),
    allowedCameraIds: stringList,
    permissionCameraIds: z.record(stringList).default({}),
    accessRevision: z.string().trim().min(16).max(128).optional(),
    sessionId: boundedString.optional(),
    sessionExpiresAt: z.string().datetime().optional(),
  })
  .strict();

const mobileListQueryShape = {
  page: z.number().int().min(1).max(100_000).default(1),
  limit: z.number().int().min(1).max(100).default(20),
  siteId: optionalBoundedString,
  floorId: optionalBoundedString,
  zoneId: optionalBoundedString,
  cameraId: optionalBoundedString,
  from: z.number().int().nonnegative().optional(),
  to: z.number().int().nonnegative().optional(),
  // The device's own timezone, forwarded by the gateway. A hint used to anchor
  // "today" when the site has not declared one; validated before it is used.
  timezone: z.string().trim().min(1).max(64).optional(),
} as const;

const validTimeRange = (value: { from?: number; to?: number }) =>
  value.from === undefined || value.to === undefined || value.from <= value.to;

export const mobileListQuerySchema = z
  .object(mobileListQueryShape)
  .strict()
  .refine(validTimeRange, {
    message: 'from must be less than or equal to to',
    path: ['from'],
  });

export const mobileLprQuerySchema = MobileV1LprSearchSchema;

const requestBaseShape = {
  internalToken: z.string().min(1).max(8_192),
  tenantId: boundedString,
  principal: mobilePrincipalSchema,
  sourceIp: z.string().trim().min(1).max(128).optional(),
  requestId: z.string().trim().min(1).max(256).optional(),
} as const;

export const mobileBaseRequestSchema = z.object(requestBaseShape).strict();
export const mobileListRequestSchema = z
  .object({ ...requestBaseShape, query: mobileListQuerySchema.default({}) })
  .strict();
export const mobileAlertsRequestSchema = z
  .object({ ...requestBaseShape, query: MobileV1AlertQuerySchema.default({}) })
  .strict();
export const mobileAlertAggregateRequestSchema = z
  .object({ ...requestBaseShape, query: MobileV1AlertAggregateQuerySchema.default({}) })
  .strict();
export const mobileRecordingsRequestSchema = z
  .object({ ...requestBaseShape, query: MobileV1RecordingQuerySchema.default({}) })
  .strict();
export const mobileAnalyticsRequestSchema = z
  .object({ ...requestBaseShape, query: MobileV1AnalyticsQuerySchema })
  .strict();
export const mobileLprListRequestSchema = z
  .object({ ...requestBaseShape, query: mobileLprQuerySchema.default({}) })
  .strict();
export const mobileLprHistoryRequestSchema = z
  .object({ ...requestBaseShape, id: boundedString, query: MobileV1LprHistorySchema })
  .strict();
export const mobileLprPlateHistoryRequestSchema = z
  .object({ ...requestBaseShape, query: MobileV1LprPlateHistorySchema })
  .strict();
export const mobileLprTriageRequestSchema = z
  .object({ ...requestBaseShape, id: boundedString, ...MobileV1LprTriageSchema.shape })
  .strict();
export const mobileObjectRequestSchema = z
  .object({ ...requestBaseShape, id: boundedString })
  .strict();
export const mobileAlertAcknowledgeRequestSchema = z
  .object({
    ...requestBaseShape,
    id: boundedString,
    idempotencyKey: z.string().trim().min(8).max(128),
    note: z.string().trim().min(1).max(1_000).optional(),
    userAgent: z.string().trim().min(1).max(512).optional(),
  })
  .strict();
export const mobileRecordingExportRequestSchema = z
  .object({
    ...requestBaseShape,
    recordingId: boundedString,
    selectedInterval: RecordingExportSelectedIntervalSchema.optional(),
    idempotencyKey: z.string().trim().min(8).max(128),
  })
  .strict();
export const mobileCapabilityRequestSchema = z
  .object({
    ...requestBaseShape,
    capability: z.enum(['streamToken', 'recordingExport', 'lnpr', 'push']),
  })
  .strict();
export const mobilePushDeviceSchema = z
  .object({
    deviceId: z.string().trim().min(16).max(200),
    platform: z.enum(['android', 'ios']),
    appVersion: z.string().trim().min(1).max(40),
    osVersion: z.string().trim().min(1).max(80).optional(),
    pushToken: z
      .string()
      .trim()
      .regex(/^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]{16,256}\]$/),
  })
  .strict();
export const mobileNotificationIngestRequestSchema = z
  .object({
    internalToken: z.string().min(1).max(8_192),
    tenantId: boundedString,
    event: MobileNotificationSourceEventSchema,
  })
  .strict();
// `mobile-experience.tenant.purge` (tenancy's purge driver, not the mobile app) — no `principal`,
// matching `TenantPurgeRequest` on the wire plus the `internalToken` the RPC port always adds.
export const mobileTenantPurgeRequestSchema = z
  .object({
    internalToken: z.string().min(1).max(8_192),
    tenantId: boundedString,
    purgeId: boundedString,
  })
  .strict();
export const mobileNotificationsListRequestSchema = z
  .object({ ...requestBaseShape, query: MobileV1NotificationListQuerySchema })
  .strict();
export const mobileNotificationsReadRequestSchema = z
  .object({
    ...requestBaseShape,
    notificationIds: z.array(boundedString).min(1).max(100),
  })
  .strict();
export const mobileNotificationsReadAllRequestSchema = z
  .object({ ...requestBaseShape, ...MobileV1NotificationsReadAllSchema.shape })
  .strict();
export const mobileNotificationResolveRequestSchema = z
  .object({ ...requestBaseShape, notificationId: boundedString })
  .strict();
export const mobilePreferencesGetRequestSchema = mobileBaseRequestSchema;
export const mobilePreferencesUpdateRequestSchema = z
  .object({ ...requestBaseShape, ...MobileV1PreferencesUpdateSchema.shape })
  .strict();
export const mobilePreferencesSelectSiteRequestSchema = z
  .object({ ...requestBaseShape, ...MobileV1SelectedSiteUpdateSchema.shape })
  .strict();

export const mobilePushDevicesListRequestSchema = z
  .object({ ...requestBaseShape, limit: z.number().int().min(1).max(50).default(20) })
  .strict();
export const mobilePushDeviceRegisterRequestSchema = z
  .object({ ...requestBaseShape, device: mobilePushDeviceSchema })
  .strict();
export const mobilePushDeviceUnregisterRequestSchema = z
  .object({
    ...requestBaseShape,
    deviceId: z.string().trim().min(16).max(200),
  })
  .strict();

export type MobilePrincipal = z.infer<typeof mobilePrincipalSchema>;
export type MobileListQuery = z.infer<typeof mobileListQuerySchema>;
export type MobileBaseRequest = z.infer<typeof mobileBaseRequestSchema>;
export type MobileListRequest = z.infer<typeof mobileListRequestSchema>;
export type MobileAlertsRequest = z.infer<typeof mobileAlertsRequestSchema>;
export type MobileAlertAggregateRequest = z.infer<typeof mobileAlertAggregateRequestSchema>;
export type MobileRecordingsRequest = z.infer<typeof mobileRecordingsRequestSchema>;
export type MobileAnalyticsRequest = z.infer<typeof mobileAnalyticsRequestSchema>;
export type MobileLprListRequest = z.infer<typeof mobileLprListRequestSchema>;
export type MobileLprHistoryRequest = z.infer<typeof mobileLprHistoryRequestSchema>;
export type MobileLprPlateHistoryRequest = z.infer<typeof mobileLprPlateHistoryRequestSchema>;
export type MobileLprTriageRequest = z.infer<typeof mobileLprTriageRequestSchema>;
export type MobileObjectRequest = z.infer<typeof mobileObjectRequestSchema>;
export type MobileAlertAcknowledgeRequest = z.infer<typeof mobileAlertAcknowledgeRequestSchema>;
export type MobileRecordingExportRequest = z.infer<typeof mobileRecordingExportRequestSchema>;
export type MobileNotificationIngestRequest = z.infer<typeof mobileNotificationIngestRequestSchema>;
export type MobileNotificationsListRequest = z.infer<typeof mobileNotificationsListRequestSchema>;
export type MobileNotificationsReadRequest = z.infer<typeof mobileNotificationsReadRequestSchema>;
export type MobileNotificationsReadAllRequest = z.infer<
  typeof mobileNotificationsReadAllRequestSchema
>;
export type MobileNotificationResolveRequest = z.infer<
  typeof mobileNotificationResolveRequestSchema
>;
export type MobilePreferencesGetRequest = z.infer<typeof mobilePreferencesGetRequestSchema>;
export type MobilePreferencesUpdateRequest = z.infer<typeof mobilePreferencesUpdateRequestSchema>;
export type MobilePreferencesSelectSiteRequest = z.infer<
  typeof mobilePreferencesSelectSiteRequestSchema
>;
export type MobilePushDevicesListRequest = z.infer<typeof mobilePushDevicesListRequestSchema>;
export type MobilePushDeviceRegisterRequest = z.infer<typeof mobilePushDeviceRegisterRequestSchema>;
export type MobilePushDeviceUnregisterRequest = z.infer<
  typeof mobilePushDeviceUnregisterRequestSchema
>;
export type MobileCapability = z.infer<typeof mobileCapabilityRequestSchema>['capability'];

export const MOBILE_EXPERIENCE_COMMANDS = MOBILE_EXPERIENCE_INTERNAL_COMMANDS;

export const OWNER_COMMANDS = {
  sites: 'sites.list',
  cameraRegistry: 'cameras.registry',
  liveCameras: 'live.cameras',
  dashboard: 'dashboard.snapshot',
  analyticsKpis: 'analytics.kpis',
  analyticsTrends: 'analytics.trends',
  analyticsFloorTraffic: 'analytics.floor_traffic',
  alerts: 'alerts.list',
  alertStats: 'alerts.stats',
  alertDetail: 'alerts.detail',
  alertAcknowledge: 'alerts.acknowledge',
  recordings: 'recordings.list',
  recordingDetail: 'recordings.get',
  recordingExportRequest: 'recordings.export.request',
  recordingExportRead: 'recordings.export.read',
  lprVisits: 'lpr.visit_sessions',
  lprVisit: 'lpr.visit_session',
  lprVisitHistory: 'lpr.visit_sessions',
  lprTriage: 'lpr.visit_sessions.decision',
  lprSummary: 'lpr.visit_summary',
  pushDevicesList: 'mobile.push-devices.list',
  pushDeviceRegister: 'mobile.push-devices.register',
  pushDeviceUnregister: 'mobile.push-devices.unregister',
} as const;

const unknownRecordSchema = z.record(z.unknown());
export const ownerListResponseSchema = z.union([
  z.array(unknownRecordSchema),
  z
    .object({
      data: z
        .union([
          z.array(unknownRecordSchema),
          z
            .object({
              items: z.array(unknownRecordSchema).optional(),
              rows: z.array(unknownRecordSchema).optional(),
              results: z.array(unknownRecordSchema).optional(),
            })
            .passthrough(),
        ])
        .optional(),
      items: z.array(unknownRecordSchema).optional(),
      rows: z.array(unknownRecordSchema).optional(),
      results: z.array(unknownRecordSchema).optional(),
      meta: unknownRecordSchema.optional(),
    })
    .passthrough(),
]);
export const ownerObjectResponseSchema = z.union([
  unknownRecordSchema,
  z.object({ data: unknownRecordSchema }).passthrough(),
]);

const ownerCountSchema = { count: z.number().int().nonnegative() } as const;
export const ownerGroupedIncidentAggregateResponseSchema = z
  .object({
    tenantId: boundedString,
    total: z.number().int().nonnegative(),
    metric: z.literal('grouped_incidents'),
    timeBasis: z.literal('detection_event_time'),
    detectionTotal: z.number().int().nonnegative().optional(),
    openTotal: z.number().int().nonnegative().optional(),
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
    generatedAt: z.string().datetime(),
    completeness: z.enum(['complete', 'partial']),
  })
  .passthrough();

export const ownerAlertAggregateResponseSchema = z
  .object({
    tenantId: boundedString,
    total: z.number().int().nonnegative(),
    byStatus: z.array(z.object({ ...ownerCountSchema, status: boundedString }).strict()),
    bySeverity: z.array(z.object({ ...ownerCountSchema, severity: boundedString }).strict()),
    byCategory: z.array(z.object({ ...ownerCountSchema, category: boundedString }).strict()),
    // Optional: an alerts image older than this facet still answers the command.
    byType: z.array(z.object({ ...ownerCountSchema, type: boundedString }).strict()).optional(),
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
    generatedAt: z.string().datetime(),
    completeness: z.literal('complete'),
  })
  .passthrough();

export const projectedSiteSchema = z
  .object({
    id: optionalBoundedString,
    name: optionalBoundedString,
    groupId: optionalBoundedString,
    // The site's own day, when the owner knows it. Read by the dashboard to
    // decide what "today" means for this site.
    timezone: optionalBoundedString,
  })
  .strict();
const ownerCapabilitiesSchema = z
  .object({
    live: z.boolean().optional(),
    qualitySelection: z.boolean().optional(),
    snapshot: z.boolean().optional(),
    recordings: z.boolean().optional(),
    audio: z.boolean().optional(),
    diagnostics: z.boolean().optional(),
    reboot: z.boolean().optional(),
  })
  .passthrough();
const ownerCameraHealthSchema = z
  .object({
    status: optionalBoundedString,
    state: optionalBoundedString,
    updatedAt: optionalBoundedString,
  })
  .passthrough();
export const ownerCameraRowSchema = z
  .object({
    tenantId: optionalBoundedString,
    id: optionalBoundedString,
    _id: optionalBoundedString,
    registryId: optionalBoundedString,
    cameraId: optionalBoundedString,
    name: optionalBoundedString,
    displayName: optionalBoundedString,
    label: optionalBoundedString,
    siteId: optionalBoundedString,
    site: optionalBoundedString,
    siteName: optionalBoundedString,
    siteLabel: optionalBoundedString,
    floorId: optionalBoundedString,
    agentId: optionalBoundedString,
    floorName: optionalBoundedString,
    floorLabel: optionalBoundedString,
    zoneId: optionalBoundedString,
    zoneName: optionalBoundedString,
    zoneLabel: optionalBoundedString,
    status: optionalBoundedString,
    state: optionalBoundedString,
    health: ownerCameraHealthSchema.optional(),
    streamRuntime: ownerCameraHealthSchema.optional(),
    updatedAt: optionalBoundedString,
    registrationStatus: optionalBoundedString,
    healthAvailability: optionalBoundedString,
    storageHealth: optionalBoundedString,
    firmwareVersion: optionalBoundedString,
    firmware: optionalBoundedString,
    capabilities: ownerCapabilitiesSchema.optional(),
  })
  .passthrough();
export const projectedCameraSchema = z
  .object({
    tenantId: optionalBoundedString,
    id: optionalBoundedString,
    cameraId: optionalBoundedString,
    name: optionalBoundedString,
    siteId: optionalBoundedString,
    siteName: optionalBoundedString,
    floorId: optionalBoundedString,
    floorName: optionalBoundedString,
    agentId: optionalBoundedString,
    zoneId: optionalBoundedString,
    zoneName: optionalBoundedString,
    status: z.enum(['online', 'offline', 'degraded', 'unknown']),
    updatedAt: optionalBoundedString,
    registrationStatus: optionalBoundedString,
    healthAvailability: optionalBoundedString,
    storageHealth: optionalBoundedString,
    firmwareVersion: optionalBoundedString,
    capabilities: ownerCapabilitiesSchema.optional(),
  })
  .strict();
export type ProjectedCamera = z.infer<typeof projectedCameraSchema>;
const ownerAcknowledgementSchema = z
  .object({ acknowledgedAt: z.union([boundedString, z.date()]).optional() })
  .passthrough();
export const ownerAlertRowSchema = z
  .object({
    tenantId: optionalBoundedString,
    id: optionalBoundedString,
    _id: optionalBoundedString,
    alertId: optionalBoundedString,
    title: optionalBoundedString,
    name: optionalBoundedString,
    type: optionalBoundedString,
    typeKey: optionalBoundedString,
    typeLabel: optionalBoundedString,
    testReplay: z.boolean().optional(),
    category: optionalBoundedString,
    description: optionalOwnerDescription,
    message: optionalOwnerDescription,
    severity: optionalBoundedString,
    level: optionalBoundedString,
    status: optionalBoundedString,
    state: optionalBoundedString,
    cameraId: optionalBoundedString,
    cameraResourceId: optionalBoundedString,
    cameraName: optionalBoundedString,
    siteId: optionalBoundedString,
    siteName: optionalBoundedString,
    floorId: optionalBoundedString,
    floorName: optionalBoundedString,
    zoneId: optionalBoundedString,
    zoneName: optionalBoundedString,
    agentId: optionalBoundedString,
    occurredAt: z.union([boundedString, z.number().finite(), z.date()]).optional(),
    timestamp: z.union([boundedString, z.number().finite(), z.date()]).optional(),
    createdAt: z.union([boundedString, z.number().finite(), z.date()]).optional(),
    ts: z.union([boundedString, z.number().finite(), z.date()]).optional(),
    acknowledgedAt: z.union([boundedString, z.number().finite(), z.date()]).optional(),
    acknowledgement: ownerAcknowledgementSchema.optional(),
    snapshotUrl: optionalOwnerRef,
    previewObjectRef: optionalOwnerRef,
    alertRecordingUrl: optionalOwnerRef,
    clipObjectRef: optionalOwnerRef,
    recordingId: optionalBoundedString,
  })
  .passthrough();
export const projectedAlertSchema = z
  .object({
    tenantId: optionalBoundedString,
    id: optionalBoundedString,
    title: optionalBoundedString,
    category: optionalBoundedString,
    description: optionalOwnerDescription,
    recordingId: optionalBoundedString,
    // Machine-readable type. `title` is prose for display and collapses type into it,
    // so a client cannot classify an alert without this.
    typeKey: optionalBoundedString,
    typeLabel: optionalBoundedString,
    testReplay: z.boolean().optional(),
    // Display name of the matched person on a watchlist alert. Deliberately no
    // person identifier and no biometric confidence score — see the plan header.
    watchlistPersonName: optionalBoundedString,
    severity: boundedString,
    status: boundedString,
    cameraId: optionalBoundedString,
    cameraResourceId: optionalBoundedString,
    cameraName: optionalBoundedString,
    siteId: optionalBoundedString,
    siteName: optionalBoundedString,
    floorId: optionalBoundedString,
    floorName: optionalBoundedString,
    zoneId: optionalBoundedString,
    zoneName: optionalBoundedString,
    occurredAt: optionalBoundedString,
    acknowledgedAt: optionalBoundedString,
    hasPreview: z.boolean(),
    hasClip: z.boolean(),
    snapshotUrl: optionalOwnerRef,
    alertRecordingUrl: optionalOwnerRef,
  })
  .strict();
export type ProjectedAlert = z.infer<typeof projectedAlertSchema>;
export const ownerRecordingRowSchema = z
  .object({
    id: boundedString,
    recordingId: optionalBoundedString,
    alertId: optionalBoundedString,
    tenantId: boundedString,
    cameraId: boundedString,
    cameraResourceId: optionalBoundedString,
    edgeCameraId: optionalBoundedString,
    cameraName: optionalBoundedString,
    siteId: optionalBoundedString,
    siteName: optionalBoundedString,
    floorId: optionalBoundedString,
    floorName: optionalBoundedString,
    zoneId: optionalBoundedString,
    zoneName: optionalBoundedString,
    tStart: z.number().finite().nonnegative(),
    tEnd: z.number().finite().nonnegative(),
    durationSeconds: z.number().finite().nonnegative().optional(),
    status: optionalBoundedString,
    hasMedia: z.boolean(),
    signedUrl: optionalBoundedString,
    publicUrl: optionalBoundedString,
  })
  .passthrough();
export const projectedRecordingSchema = z
  .object({
    id: optionalBoundedString,
    alertId: optionalBoundedString,
    cameraResourceId: optionalBoundedString,
    cameraId: optionalBoundedString,
    cameraName: optionalBoundedString,
    siteId: optionalBoundedString,
    siteName: optionalBoundedString,
    floorId: optionalBoundedString,
    floorName: optionalBoundedString,
    zoneId: optionalBoundedString,
    zoneName: optionalBoundedString,
    startedAt: optionalBoundedString,
    endedAt: optionalBoundedString,
    durationSeconds: z.number().finite().nonnegative().optional(),
    status: optionalBoundedString,
    hasClip: z.boolean(),
    signedUrl: optionalBoundedString,
    publicUrl: optionalBoundedString,
  })
  .strict();
export type ProjectedRecording = z.infer<typeof projectedRecordingSchema>;

export function parseRequest<T>(schema: { parse(value: unknown): T }, value: unknown): T {
  try {
    return schema.parse(value);
  } catch (error) {
    if (error instanceof ZodError) {
      throw new RpcException({ statusCode: 400, message: 'invalid_mobile_request' });
    }
    throw error;
  }
}
