import { z } from 'zod';
const id = z.string().trim().min(1).max(256);
const label = z.string().trim().min(1).max(256);
const iso = z.string().datetime();
const reason = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{1,79}$/);
export const MobileAvailabilitySchema = z.enum([
  'available',
  'empty',
  'partial',
  'unavailable',
  'unsupported',
  'denied',
  'stale',
]);
export const MobileCompletenessSchema = z.enum(['complete', 'partial', 'unavailable']);
export const MobileScopeSchema = z.object({ tenantId: id, siteId: id.optional() }).strict();
export const MobileFreshnessSchema = z
  .object({
    generatedAt: iso,
    completeness: MobileCompletenessSchema,
    reasonCode: reason.optional(),
  })
  .strict();
export const MobileIdentitySchema = z
  .object({
    resourceId: id,
    cameraId: id.optional(),
    agentId: id.optional(),
    siteId: id.optional(),
    floorId: id.optional(),
    zoneId: id.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.cameraId !== undefined && value.cameraId === value.resourceId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'cameraId must remain distinct from canonical resourceId',
        path: ['cameraId'],
      });
    }
  });
export const MobileDisplayLocationSchema = z
  .object({
    cameraName: label,
    siteName: label.optional(),
    floorName: label.optional(),
    zoneName: label.optional(),
  })
  .strict();
export const MobileCapabilitiesSchema = z
  .object({
    live: z.boolean(),
    qualitySelection: z.boolean(),
    snapshot: z.boolean(),
    recordings: z.boolean(),
    audio: z.boolean(),
    diagnostics: z.boolean(),
    reboot: z.boolean(),
    push: z.boolean().optional(),
    lprExport: z.boolean().optional(),
  })
  .strict();
export const MobileCameraStateSchema = z
  .object({
    registrationStatus: z.enum(['registered', 'unregistered', 'unknown']),
    agentConnection: z.enum(['online', 'offline', 'unknown']),
    sourceAvailability: z.enum(['available', 'unavailable', 'unknown']),
    currentPlayback: z.enum([
      'idle',
      'requesting',
      'connecting',
      'playing',
      'recovering',
      'paused',
      'offline',
      'unavailable',
    ]),
    healthAvailability: z.enum(['available', 'partial', 'unavailable']),
    storageHealth: z.enum(['healthy', 'warning', 'failed', 'unknown']),
    firmwareVersion: label.optional(),
  })
  .strict();
export const MobileCameraSummarySchema = z
  .object({
    identity: MobileIdentitySchema,
    location: MobileDisplayLocationSchema,
    state: MobileCameraStateSchema,
    capabilities: MobileCapabilitiesSchema,
    freshness: MobileFreshnessSchema,
  })
  .strict();
export const MobileCameraDetailSchema = MobileCameraSummarySchema.extend({
  recentAlertIds: z.array(id).max(20),
}).strict();
export const MobileLiveIdentitySchema = z
  .object({
    resourceId: id,
    cameraId: id,
    agentId: id,
    siteId: id.optional(),
    floorId: id.optional(),
    zoneId: id.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.cameraId === value.resourceId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'cameraId must remain distinct from canonical resourceId',
        path: ['cameraId'],
      });
    }
  });
export const MobileLiveTargetSchema = z
  .object({
    identity: MobileLiveIdentitySchema,
    location: MobileDisplayLocationSchema,
    sourceStatus: z.enum(['online', 'offline', 'unknown']),
    availability: MobileAvailabilitySchema,
    capabilities: MobileCapabilitiesSchema,
    freshness: MobileFreshnessSchema,
    displayOrder: z.number().int().nonnegative().optional(),
    descriptorExpiresAt: iso.optional(),
    reasonCode: reason.optional(),
  })
  .strict();
export const MobileAlertEvidenceStateSchema = z.enum([
  'available',
  'processing',
  'missing',
  'expired',
  'denied',
  'unavailable',
]);
export const MobileAlertEvidenceSchema = z
  .object({
    state: MobileAlertEvidenceStateSchema,
    availability: MobileAvailabilitySchema,
    hasStill: z.boolean(),
    hasClip: z.boolean(),
    previewPath: z.string().startsWith('/api/mobile/v1/').optional(),
    clipPath: z.string().startsWith('/api/mobile/v1/').optional(),
    reasonCode: reason.optional(),
  })
  .strict();
export const MobileAlertListItemSchema = z
  .object({
    alertId: id,
    camera: MobileIdentitySchema,
    location: MobileDisplayLocationSchema,
    title: label,
    severity: z.enum(['info', 'low', 'medium', 'high', 'critical']),
    status: z.enum(['open', 'acknowledged', 'resolved']),
    category: label,
    occurredAt: iso,
    evidence: MobileAlertEvidenceSchema,
  })
  .strict();
export const MobileAlertDetailSchema = MobileAlertListItemSchema.extend({
  description: z.string().trim().min(1).max(4000).optional(),
  recordingId: id.optional(),
}).strict();
export const MobileRecordingRelationshipSchema = z
  .object({
    cameraResourceId: id,
    alertId: id.optional(),
    relation: z.enum(['direct', 'alert_evidence', 'camera_time_window', 'none']),
  })
  .strict();
export const MobileDeliveryStateSchema = z.enum([
  'test_only',
  'queued',
  'sending',
  'submitted',
  'delivered',
  'read',
  'retrying',
  'failed',
  'unknown',
]);
export const MobileRecordingSummarySchema = z
  .object({
    recordingId: id,
    camera: MobileIdentitySchema,
    location: MobileDisplayLocationSchema,
    startedAt: iso,
    endedAt: iso.optional(),
    availability: MobileAvailabilitySchema,
    freshness: MobileFreshnessSchema,
    thumbnailPath: z.string().startsWith('/api/mobile/v1/').optional(),
  })
  .strict();
export const MobileRecordingDetailSchema = MobileRecordingSummarySchema.extend({
  clipPath: z.string().startsWith('/api/mobile/v1/').optional(),
  relationship: MobileRecordingRelationshipSchema,
}).strict();
const dashboardSection = z
  .object({
    availability: MobileAvailabilitySchema,
    completeness: MobileCompletenessSchema,
    total: z.number().int().nonnegative().optional(),
    returned: z.number().int().nonnegative(),
    displayed: z.number().int().nonnegative(),
    freshness: MobileFreshnessSchema,
  })
  .strict()
  .superRefine((v, c) => {
    if (v.completeness === 'complete' && v.total === undefined)
      c.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'complete sections require an authoritative total',
        path: ['total'],
      });
    if (v.displayed > v.returned)
      c.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'displayed cannot exceed returned',
        path: ['displayed'],
      });
    if (v.total !== undefined && v.returned > v.total)
      c.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'returned cannot exceed total',
        path: ['returned'],
      });
  });
export const MobileDashboardResponseSchema = z
  .object({
    contractVersion: z.literal('mobile.v1.p0'),
    generatedAt: iso,
    scope: MobileScopeSchema,
    cameras: dashboardSection,
    alerts: dashboardSection,
    recordings: dashboardSection,
    onlineCameras: dashboardSection.optional(),
    needsAttention: dashboardSection.optional(),
    incidents: dashboardSection.optional(),
  })
  .strict();
const analyticsSection = z
  .object({
    availability: MobileAvailabilitySchema,
    completeness: MobileCompletenessSchema,
    metrics: z
      .array(
        z
          .object({ key: label, value: z.number().finite().nullable(), unit: label.optional() })
          .strict(),
      )
      .max(64),
    reasonCode: reason.optional(),
  })
  .strict();
export const MobileAnalyticsResponseSchema = z
  .object({
    contractVersion: z.literal('mobile.v1.p0'),
    scope: MobileScopeSchema,
    freshness: MobileFreshnessSchema,
    sections: z
      .object({
        overview: analyticsSection,
        alerts: analyticsSection,
        cameras: analyticsSection,
        occupancy: analyticsSection,
        lpr: analyticsSection,
      })
      .strict(),
  })
  .strict();
export type MobileAvailability = z.infer<typeof MobileAvailabilitySchema>;
export type MobileCompleteness = z.infer<typeof MobileCompletenessSchema>;
export type MobileScope = z.infer<typeof MobileScopeSchema>;
export type MobileFreshness = z.infer<typeof MobileFreshnessSchema>;
export type MobileIdentity = z.infer<typeof MobileIdentitySchema>;
export type MobileDisplayLocation = z.infer<typeof MobileDisplayLocationSchema>;
export type MobileCapabilities = z.infer<typeof MobileCapabilitiesSchema>;
export type MobileCameraState = z.infer<typeof MobileCameraStateSchema>;
export type MobileDashboardResponse = z.infer<typeof MobileDashboardResponseSchema>;
export type MobileCameraSummary = z.infer<typeof MobileCameraSummarySchema>;
export type MobileCameraDetail = z.infer<typeof MobileCameraDetailSchema>;
export type MobileLiveTarget = z.infer<typeof MobileLiveTargetSchema>;
export type MobileAlertListItem = z.infer<typeof MobileAlertListItemSchema>;
export type MobileAlertDetail = z.infer<typeof MobileAlertDetailSchema>;
export type MobileAlertEvidence = z.infer<typeof MobileAlertEvidenceSchema>;
export type MobileRecordingSummary = z.infer<typeof MobileRecordingSummarySchema>;
export type MobileRecordingDetail = z.infer<typeof MobileRecordingDetailSchema>;
export type MobileRecordingRelationship = z.infer<typeof MobileRecordingRelationshipSchema>;
export type MobileAlertEvidenceState = z.infer<typeof MobileAlertEvidenceStateSchema>;
export type MobileDeliveryState = z.infer<typeof MobileDeliveryStateSchema>;
export type MobileAnalyticsResponse = z.infer<typeof MobileAnalyticsResponseSchema>;
