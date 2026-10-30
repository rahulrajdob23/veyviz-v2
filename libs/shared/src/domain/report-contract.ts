import { z } from 'zod';

import { SUPPORTED_LOCALES } from '../i18n';
import { ReportRunContextSchema } from './report-run-context';
import { ReportBusinessAnalysisSchema } from './report-business';

const OptionalTrimmedStringSchema = z.string().trim().optional();
const RequiredTrimmedStringSchema = z.string().trim().min(1);
const ReportLocaleSchema = z.enum(SUPPORTED_LOCALES);
const ReportDirectionSchema = z.enum(['ltr', 'rtl']);
const ReportWindowBoundsSchema = z.object({
  from: z.number().int().nonnegative(),
  to: z.number().int().nonnegative(),
});
const ReportEmailSchema = z.string().trim().email();
const ReportRunContextRequestSchema = ReportRunContextSchema.omit({ tenantId: true }).extend({
  tenantId: RequiredTrimmedStringSchema,
});

export const ReportWindowOptionsSchema = z.object({
  windowMs: z.number().positive().optional(),
  site: RequiredTrimmedStringSchema.optional(),
});

export const ReportRecipientsSchema = z.object({
  emails: z.array(ReportEmailSchema),
});

export const ReportDeliveryOptionsSchema = z.object({
  email: z.boolean().optional(),
  recipients: z.array(ReportEmailSchema).optional(),
});

export const ReportRunRequestSchema = ReportRunContextRequestSchema.merge(
  ReportWindowOptionsSchema.merge(ReportDeliveryOptionsSchema),
);

export const ReportSummaryRequestSchema =
  ReportRunContextRequestSchema.merge(ReportWindowOptionsSchema);

export const ReportTemplateDataRequestSchema =
  ReportRunContextRequestSchema.merge(ReportWindowOptionsSchema);

export const ReportUploadRequestSchema = ReportRunContextRequestSchema.merge(
  z.object({
    filename: RequiredTrimmedStringSchema.optional(),
    pdfBase64: z.string().min(10),
    site: RequiredTrimmedStringSchema.optional(),
    email: z.boolean().optional(),
    recipients: z.array(ReportEmailSchema).optional(),
  }),
);

export const ReportStoreRequestSchema = ReportRunContextRequestSchema.merge(
  z.object({
    filename: RequiredTrimmedStringSchema,
    pdfBase64: z.string().min(10),
  }),
);

export const ReportZoneFlowEntrySchema = z.object({
  name: z.string(),
  flow: z.number().nonnegative(),
  peakPeriod: OptionalTrimmedStringSchema,
  insight: z.string(),
  perimeterId: OptionalTrimmedStringSchema,
  peakBucketStartIso: OptionalTrimmedStringSchema,
  sampleCount: z.number().int().nonnegative().optional(),
  basis: OptionalTrimmedStringSchema,
});

export const ReportTemplateMetaSchema = z.object({
  reportId: z.string(),
  testReplay: z.boolean().optional(),
  siteName: z.string(),
  siteLocation: OptionalTrimmedStringSchema,
  preparedFor: OptionalTrimmedStringSchema,
  generatedAt: z.string(),
  dateFrom: OptionalTrimmedStringSchema,
  dateTo: OptionalTrimmedStringSchema,
  classification: z.string(),
  window: z.string(),
  locale: ReportLocaleSchema,
  direction: ReportDirectionSchema,
  runContext: ReportRunContextSchema.optional(),
});

export const ReportSummaryTextSchema = z.object({
  status: z.string(),
  text: z.string(),
});

export const ReportKpisSchema = z.object({
  mallPeopleEstimate: z.number().nonnegative().optional(),
  totalOccupancy: z.number().nonnegative().optional(),
  peakOccupancy: z.number().nonnegative().optional(),
  peakTime: OptionalTrimmedStringSchema,
  avgDwellTime: OptionalTrimmedStringSchema,
  cameraHealth: z.number().nonnegative().optional(),
  cameraTotal: z.number().int().nonnegative().optional(),
  cameraOffline: z.number().int().nonnegative().optional(),
  totalEntries: z.number().nonnegative().optional(),
  floorsMonitored: z.number().int().nonnegative().optional(),
  activeZones: z.number().int().nonnegative().optional(),
});

export const ReportOperatorFactValueSchema = z.object({
  status: z.enum(['available', 'unavailable']),
  value: z.number().nonnegative().nullable(),
  reason: OptionalTrimmedStringSchema,
  observedAt: z.string().nullable(),
});

export const ReportOperatorFactsSchema = z.object({
  status: z.enum(['available', 'unavailable']),
  reason: OptionalTrimmedStringSchema,
  siteId: OptionalTrimmedStringSchema,
  siteLabel: OptionalTrimmedStringSchema,
  reportingTime: z
    .object({
      ianaTimezone: RequiredTrimmedStringSchema,
      businessDayStartsAt: RequiredTrimmedStringSchema,
      businessDate: RequiredTrimmedStringSchema,
    })
    .optional(),
  areas: z.array(
    z.object({
      id: RequiredTrimmedStringSchema,
      label: RequiredTrimmedStringSchema,
      currentPeople: ReportOperatorFactValueSchema,
    }),
  ),
  boundaries: z.array(
    z.object({
      id: RequiredTrimmedStringSchema,
      label: RequiredTrimmedStringSchema,
      latestEntries: ReportOperatorFactValueSchema,
      latestExits: ReportOperatorFactValueSchema,
      dayEntries: ReportOperatorFactValueSchema,
      dayExits: ReportOperatorFactValueSchema,
      mallEstimate: ReportOperatorFactValueSchema,
    }),
  ),
});

export const ReportTemplateToneSchema = z.enum(['good', 'warn', 'bad']);

export const ReportTemplateNamedCountSchema = z.object({
  name: z.string(),
  count: z.number().nonnegative(),
});

export const ReportTemplateDataQualitySchema = z.object({
  label: z.string(),
  description: z.string(),
  coveragePct: z.number().min(0).max(100),
  tone: ReportTemplateToneSchema,
});

export const ReportTemplateRiskSchema = z.object({
  title: z.string(),
  detail: z.string(),
});

export const ReportTemplateActionSchema = z.object({
  action: z.string(),
  owner: z.string(),
  priority: z.string(),
});

export const ReportTemplateAlertTotalsSchema = z.object({
  operational: z.number().int().nonnegative(),
  suspicious: z.number().int().nonnegative(),
  unclassified: z.number().int().nonnegative(),
});

export const ReportTemplateCameraHealthBreakdownSchema = z.object({
  online: z.number().int().nonnegative(),
  offline: z.number().int().nonnegative(),
});

export const ReportTemplateZonePerformanceRowSchema = z.object({
  name: z.string(),
  status: z.string(),
  flow: z.number().nonnegative(),
  peakPeriod: OptionalTrimmedStringSchema,
  insight: z.string(),
});

export const ReportTemplateChartsSchema = z.object({
  hourlyFootfall: OptionalTrimmedStringSchema,
  occupancyCurve: OptionalTrimmedStringSchema,
});

export const ReportTemplateVisibilitySchema = z.object({
  topRisks: z.boolean(),
  recommendedActions: z.boolean(),
  zonePerformance: z.boolean(),
  alerts: z.object({
    anomalies: z.boolean(),
    offlineCameras: z.boolean(),
  }),
  charts: z.object({
    hourlyFootfall: z.boolean(),
    occupancyCurve: z.boolean(),
  }),
});

export const ReportEvidenceSourceSchema = z.object({
  id: RequiredTrimmedStringSchema,
  label: RequiredTrimmedStringSchema,
  kind: z.enum(['mongo-query', 'aggregate', 'derived', 'llm-summary', 'chart', 'runtime-context']),
  generatedAt: RequiredTrimmedStringSchema,
  tenantId: RequiredTrimmedStringSchema,
  site: RequiredTrimmedStringSchema,
  window: z
    .object({
      from: RequiredTrimmedStringSchema,
      to: RequiredTrimmedStringSchema,
    })
    .optional(),
  fields: z.array(RequiredTrimmedStringSchema),
  recordCount: z.number().int().nonnegative().optional(),
  queryRef: OptionalTrimmedStringSchema,
});

export const ReportEvidenceClaimSchema = z.object({
  id: RequiredTrimmedStringSchema,
  text: RequiredTrimmedStringSchema,
  type: z.enum(['metric', 'narrative', 'recommendation', 'risk', 'chart']),
  evidenceIds: z.array(RequiredTrimmedStringSchema),
  status: z.enum(['supported', 'partial', 'unavailable']),
});

export const ReportEvidenceBundleSchema = z.object({
  schemaVersion: z.literal('veyviz.reportEvidence.v1'),
  sources: z.array(ReportEvidenceSourceSchema),
  claims: z.array(ReportEvidenceClaimSchema),
  coverage: z.object({
    supported: z.number().int().nonnegative(),
    partial: z.number().int().nonnegative(),
    unavailable: z.number().int().nonnegative(),
  }),
  warnings: z.array(z.string()),
});

export const ReportDemographicDistributionSchema = z.object({
  age: z.string(),
  pct: z.number(),
});

export const ReportDemographicsSchema = z.object({
  male: z.number().nonnegative().optional(),
  female: z.number().nonnegative().optional(),
  distribution: z.array(ReportDemographicDistributionSchema),
});

export const ReportTimeAnalysisPointSchema = z.object({
  time: z.string(),
  count: z.number().nonnegative(),
});

export const ReportTimeSegmentSchema = z.object({
  label: z.string(),
  avgOccupancy: z.number().nonnegative(),
  trend: z.string(),
});

export const ReportFloorPerformanceSegmentSchema = z.object({
  morning: z.number().nonnegative(),
  afternoon: z.number().nonnegative(),
  evening: z.number().nonnegative(),
});

export const ReportFloorPerformanceSchema = z.object({
  floor: z.string(),
  totalCount: z.number().nonnegative(),
  peakCount: z.number().nonnegative(),
  peakPeriod: z.string(),
  segments: ReportFloorPerformanceSegmentSchema,
  topZone: OptionalTrimmedStringSchema,
  lowZone: OptionalTrimmedStringSchema,
  alertCount: z.number().int().nonnegative().optional(),
  camerasOnline: z.number().int().nonnegative().optional(),
  camerasTotal: z.number().int().nonnegative().optional(),
  floorId: OptionalTrimmedStringSchema,
  sampleHours: z.number().int().nonnegative().optional(),
});

export const ReportCategoryCountSchema = z.object({
  category: z.string(),
  count: z.number().int().nonnegative(),
});

export const ReportTypeCountSchema = z.object({
  type: z.string(),
  label: z.string().optional(),
  testReplay: z.boolean().optional(),
  count: z.number().int().nonnegative(),
});

export const ReportZoneAlertCountSchema = z.object({
  zone: z.string(),
  floor: OptionalTrimmedStringSchema,
  count: z.number().int().nonnegative(),
});

export const ReportFloorAlertCountSchema = z.object({
  floor: z.string(),
  count: z.number().int().nonnegative(),
});

export const ReportQueueBreachSchema = z.object({
  alertType: OptionalTrimmedStringSchema,
  alertLabel: OptionalTrimmedStringSchema,
  cameraName: OptionalTrimmedStringSchema,
  testReplay: z.boolean().optional(),
  category: OptionalTrimmedStringSchema,
  severity: OptionalTrimmedStringSchema,
  cameraId: OptionalTrimmedStringSchema,
  zoneName: OptionalTrimmedStringSchema,
  occurredAt: z.string(),
  ruleId: OptionalTrimmedStringSchema,
  ruleName: OptionalTrimmedStringSchema,
  intent: OptionalTrimmedStringSchema,
  geometryId: OptionalTrimmedStringSchema,
  calibrationVersion: z.union([z.number(), z.string()]).optional(),
  criteriaHash: OptionalTrimmedStringSchema,
  criteriaSummary: OptionalTrimmedStringSchema,
  queueDepth: z.number().optional(),
  occupancy: z.number().optional(),
  subjectCount: z.number().optional(),
});

export const ReportAlertsSchema = z.object({
  total: z.number().int().nonnegative(),
  byCategory: z.array(ReportCategoryCountSchema),
  byType: z.array(ReportTypeCountSchema),
  byZone: z.array(ReportZoneAlertCountSchema),
  byFloor: z.array(ReportFloorAlertCountSchema).optional(),
  queueBreaches: z.array(ReportQueueBreachSchema).optional(),
});

export const ReportFootfallEntrySchema = z.object({
  location: z.string(),
  cameraId: z.string(),
  totalIn: z.number().nonnegative(),
  totalOut: z.number().nonnegative(),
  netTally: z.number(),
  busiestHour: OptionalTrimmedStringSchema,
  perimeterId: OptionalTrimmedStringSchema,
  totalFlow: z.number().nonnegative().optional(),
  busiestBucketStartIso: OptionalTrimmedStringSchema,
  sampleCount: z.number().int().nonnegative().optional(),
  category: OptionalTrimmedStringSchema,
});

export const ReportFootfallAnalyticsSchema = z.object({
  totalIn: z.number().nonnegative().optional(),
  totalOut: z.number().nonnegative().optional(),
  netTally: z.number().optional(),
  peakHour: OptionalTrimmedStringSchema,
  entries: z.array(ReportFootfallEntrySchema),
});

export const ReportPerimeterAnalyticsSchema = z.object({
  zone: z.string(),
  cameraId: z.string(),
  avgOccupancy: z.number().nonnegative(),
  maxOccupancy: z.number().nonnegative(),
  utilizationPct: z.number().optional(),
  perimeterId: OptionalTrimmedStringSchema,
  windowFlow: z.number().nonnegative().optional(),
  sampleCount: z.number().int().nonnegative().optional(),
});

export const ReportHourCountSchema = z.object({
  hour: z.string(),
  count: z.number().nonnegative(),
});

export const ReportAnomalySchema = z.object({
  message: z.string(),
  time: z.string(),
  severity: z.string(),
});

export const ReportConversionFunnelSchema = z.object({
  storeName: z.string(),
  captureRate: z.number(),
  fromPassage: z.string(),
  storeEntries: z.number().nonnegative(),
  passageTraffic: z.number().nonnegative(),
  storeId: OptionalTrimmedStringSchema,
  fromPassageId: OptionalTrimmedStringSchema,
  matchBasis: OptionalTrimmedStringSchema,
});

export const ReportLeaderboardEntrySchema = z.object({
  name: z.string(),
});

export const ReportLeaderboardsSchema = z.object({
  byVolume: z.array(ReportLeaderboardEntrySchema.extend({ entries: z.number().nonnegative() })),
  byDensity: z.array(ReportLeaderboardEntrySchema.extend({ count: z.number().nonnegative() })),
  byDwellTime: z.array(ReportLeaderboardEntrySchema.extend({ minutes: z.number().nonnegative() })),
});

export const ReportOfflineCameraSchema = z.object({
  cameraId: z.string(),
  location: z.string(),
  lastHeartbeat: z.string(),
});

export const ReportTopConversionStoreSchema = z.object({
  name: z.string(),
  rate: z.number(),
  passage: z.string(),
});

export const ReportAnalyticsSchema = z.object({
  footfall: ReportFootfallAnalyticsSchema,
  perimeters: z.array(ReportPerimeterAnalyticsSchema),
  hourlyFootfall: z.array(ReportHourCountSchema),
  occupancyCurve: z.array(ReportHourCountSchema),
  anomalies: z.array(ReportAnomalySchema),
  hotColdZones: z
    .object({
      hot: z.array(ReportZoneFlowEntrySchema),
      cold: z.array(ReportZoneFlowEntrySchema),
    })
    .optional(),
  conversionFunnel: z.array(ReportConversionFunnelSchema).optional(),
  leaderboards: ReportLeaderboardsSchema.optional(),
  offlineCameras: z.array(ReportOfflineCameraSchema).optional(),
  systemUptimePct: z.number().optional(),
  avgCaptureRate: z.number().optional(),
  topConversionStore: ReportTopConversionStoreSchema.optional(),
  hourlyFootfallHasData: z.boolean().optional(),
  occupancyCurveHasData: z.boolean().optional(),
  anomaliesHasData: z.boolean().optional(),
  offlineCamerasHasData: z.boolean().optional(),
});

export const ReportTemplateDataSchema = z.object({
  meta: ReportTemplateMetaSchema,
  summary: ReportSummaryTextSchema,
  dataQuality: ReportTemplateDataQualitySchema,
  kpis: ReportKpisSchema,
  demographics: ReportDemographicsSchema,
  timeAnalysis: z.object({
    hourly: z.array(ReportTimeAnalysisPointSchema),
    segments: z.array(ReportTimeSegmentSchema),
  }),
  floorPerformance: z.array(ReportFloorPerformanceSchema),
  alerts: ReportAlertsSchema,
  analytics: ReportAnalyticsSchema,
  topRisks: z.array(ReportTemplateRiskSchema),
  recommendedActions: z.array(ReportTemplateActionSchema),
  topAlertCategory: ReportTemplateNamedCountSchema.optional(),
  topEntryLocation: z
    .object({
      name: z.string(),
      totalIn: z.number().nonnegative(),
    })
    .optional(),
  trafficInsight: z.string(),
  occupancyInsight: z.string(),
  infrastructureNarrative: z.string(),
  alertTotals: ReportTemplateAlertTotalsSchema,
  alertTone: ReportTemplateToneSchema,
  cameraHealthBreakdown: ReportTemplateCameraHealthBreakdownSchema,
  zonePerformanceRows: z.array(ReportTemplateZonePerformanceRowSchema),
  charts: ReportTemplateChartsSchema,
  visibility: ReportTemplateVisibilitySchema,
  evidence: ReportEvidenceBundleSchema.optional(),
  operatorFacts: ReportOperatorFactsSchema.optional(),
  reportBusinessAnalysis: ReportBusinessAnalysisSchema.optional(),
});

export const ReportDataSchema = ReportTemplateDataSchema;

export const ReportOccupancyBucketSchema = z.object({
  _id: z.object({
    floorId: OptionalTrimmedStringSchema,
    hour: z.string(),
  }),
  avg: z.number(),
  peak: z.number(),
});

export const ReportAlertBucketSchema = z.object({
  _id: z.object({
    category: OptionalTrimmedStringSchema,
    severity: OptionalTrimmedStringSchema,
  }),
  count: z.number().int().nonnegative(),
});

export const ReportUptimeBucketSchema = z.object({
  _id: z.string(),
  count: z.number().int().nonnegative(),
});

export const ReportAgentSummarySchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  name: z.string(),
  siteId: z.string(),
  lastSeen: z.number().int().nonnegative(),
  version: OptionalTrimmedStringSchema,
  capacity: z.number().nonnegative().optional(),
  capabilities: z
    .object({
      codecs: z.array(z.string()).optional(),
      webrtc: z
        .object({
          stun: z.boolean(),
          turn: z.boolean(),
        })
        .optional(),
    })
    .optional(),
});

export const ReportAggregateSummarySchema = z.object({
  occupancy: z.array(ReportOccupancyBucketSchema),
  alerts: z.array(ReportAlertBucketSchema),
  uptime: z.array(ReportUptimeBucketSchema),
  recordings: z.number().int().nonnegative(),
  window: ReportWindowBoundsSchema,
  site: z.string(),
  mallCapacity: z.number().nonnegative(),
  agents: z.array(ReportAgentSummarySchema),
});

export const ReportSummaryDisplaySchema = z.object({
  locale: ReportLocaleSchema,
  direction: ReportDirectionSchema,
  status: z.string(),
  text: z.string(),
});

export const ReportSummaryResponseSchema = z.object({
  summary: ReportAggregateSummarySchema,
  window: ReportWindowBoundsSchema,
  site: z.string(),
  display: ReportSummaryDisplaySchema,
});

export const ReportTemplateDataResponseSchema = z.object({
  data: ReportDataSchema,
});

export const ReportRunResultSchema = z.object({
  filename: z.string(),
  link: z.string().nullable(),
  window: ReportWindowBoundsSchema,
  site: z.string(),
});

export const ReportStoreResultSchema = z.object({
  ok: z.literal(true),
  filename: z.string(),
  link: z.string().nullable(),
});

export const ReportUploadResultSchema = ReportStoreResultSchema;

export const ReportAttachmentSendResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    filename: z.string(),
  }),
  z.object({
    ok: z.literal(false),
    skipped: z.literal(true),
  }),
]);

export type ReportWindowOptions = z.infer<typeof ReportWindowOptionsSchema>;
export type ReportRecipients = z.infer<typeof ReportRecipientsSchema>;
export type ReportDeliveryOptions = z.infer<typeof ReportDeliveryOptionsSchema>;
export type ReportRunRequest = z.infer<typeof ReportRunRequestSchema>;
export type ReportSummaryRequest = z.infer<typeof ReportSummaryRequestSchema>;
export type ReportTemplateDataRequest = z.infer<typeof ReportTemplateDataRequestSchema>;
export type ReportUploadRequest = z.infer<typeof ReportUploadRequestSchema>;
export type ReportStoreRequest = z.infer<typeof ReportStoreRequestSchema>;
export type ReportZoneFlowEntry = z.infer<typeof ReportZoneFlowEntrySchema>;
export type ReportTemplateMeta = z.infer<typeof ReportTemplateMetaSchema>;
export type ReportSummaryText = z.infer<typeof ReportSummaryTextSchema>;
export type ReportKpis = z.infer<typeof ReportKpisSchema>;
export type ReportOperatorFactValue = z.infer<typeof ReportOperatorFactValueSchema>;
export type ReportOperatorFacts = z.infer<typeof ReportOperatorFactsSchema>;
export type ReportTemplateTone = z.infer<typeof ReportTemplateToneSchema>;
export type ReportTemplateNamedCount = z.infer<typeof ReportTemplateNamedCountSchema>;
export type ReportTemplateDataQuality = z.infer<typeof ReportTemplateDataQualitySchema>;
export type ReportTemplateRisk = z.infer<typeof ReportTemplateRiskSchema>;
export type ReportTemplateAction = z.infer<typeof ReportTemplateActionSchema>;
export type ReportTemplateAlertTotals = z.infer<typeof ReportTemplateAlertTotalsSchema>;
export type ReportTemplateCameraHealthBreakdown = z.infer<
  typeof ReportTemplateCameraHealthBreakdownSchema
>;
export type ReportTemplateZonePerformanceRow = z.infer<
  typeof ReportTemplateZonePerformanceRowSchema
>;
export type ReportTemplateCharts = z.infer<typeof ReportTemplateChartsSchema>;
export type ReportTemplateVisibility = z.infer<typeof ReportTemplateVisibilitySchema>;
export type ReportEvidenceSource = z.infer<typeof ReportEvidenceSourceSchema>;
export type ReportEvidenceClaim = z.infer<typeof ReportEvidenceClaimSchema>;
export type ReportEvidenceBundle = z.infer<typeof ReportEvidenceBundleSchema>;
export type ReportDemographics = z.infer<typeof ReportDemographicsSchema>;
export type ReportTimeAnalysisPoint = z.infer<typeof ReportTimeAnalysisPointSchema>;
export type ReportTimeSegment = z.infer<typeof ReportTimeSegmentSchema>;
export type ReportFloorPerformance = z.infer<typeof ReportFloorPerformanceSchema>;
export type ReportAlerts = z.infer<typeof ReportAlertsSchema>;
export type ReportAnalytics = z.infer<typeof ReportAnalyticsSchema>;
export type ReportFootfallEntry = z.infer<typeof ReportFootfallEntrySchema>;
export type ReportPerimeterAnalytics = z.infer<typeof ReportPerimeterAnalyticsSchema>;
export type ReportConversionFunnel = z.infer<typeof ReportConversionFunnelSchema>;
export type ReportOfflineCamera = z.infer<typeof ReportOfflineCameraSchema>;
export type ReportData = z.infer<typeof ReportDataSchema>;
export type ReportTemplateData = ReportData;
export type ReportOccupancyBucket = z.infer<typeof ReportOccupancyBucketSchema>;
export type ReportAlertBucket = z.infer<typeof ReportAlertBucketSchema>;
export type ReportUptimeBucket = z.infer<typeof ReportUptimeBucketSchema>;
export type ReportAgentSummary = z.infer<typeof ReportAgentSummarySchema>;
export type ReportAggregateSummary = z.infer<typeof ReportAggregateSummarySchema>;
export type ReportSummaryDisplay = z.infer<typeof ReportSummaryDisplaySchema>;
export type ReportSummaryResponse = z.infer<typeof ReportSummaryResponseSchema>;
export type ReportTemplateDataResponse = z.infer<typeof ReportTemplateDataResponseSchema>;
export type ReportRunResult = z.infer<typeof ReportRunResultSchema>;
export type ReportStoreResult = z.infer<typeof ReportStoreResultSchema>;
export type ReportUploadResult = z.infer<typeof ReportUploadResultSchema>;
export type ReportAttachmentSendResult = z.infer<typeof ReportAttachmentSendResultSchema>;
