import { LprSnapshotUploadRequestSchema } from './lpr-snapshot-upload-v1';
import { RecordingExportSelectedIntervalSchema, RecordingExportFrameBoundsSchema } from './recording-export-interval';
import { HistoricalSessionInternalSchemas } from './recording-historical-session';
import { RecordingRetentionCommandSchemas } from './recording-retention';
import { RECORDING_CATALOG_COMMANDS, CatalogRequestSchema, CatalogEventsRequestSchema, CatalogWindowEventsRequestSchema, CatalogReadRequestSchema, CatalogCoverageRequestSchema, CatalogSourceRequestSchema, CatalogAlertReadRequestSchema, CatalogAlertEventsRequestSchema } from './recording-catalog';
import { AlertIngestCameraPreflightRequestSchema, AlertIngestRequestSchema } from './alert-ingest-camera-admission-v1';
import { reportGenerationScopeSchema, reportGenerationQuerySchema } from './report-generation-scope';
import {IncidentTaskContextOwnerBodySchema,IncidentTaskStatusV2OwnerBodySchema,ResolveLedgerOpeningBodySchema} from './incident-task-context-v1';
import { z } from 'zod';
import { RecordingManualActorSchema } from './recording-deletion';
import { ManualIncidentCommandSchema } from './manual-incident-v1';
import { ManualGuestOwnerChoicesBodySchema, ManualGuestOwnerCreateBodySchema, ManualGuestOwnerListBodySchema, ManualGuestOwnerTransitionBodySchema } from './manual-guest-v1';
import { GuestIdentityPolicyOwnerWriteV2Schema, GuestIdentityOwnerCreateBodyV2Schema, GuestIdentityListV2Schema, GuestArrivalOwnerV2Schema } from './manual-guest-identity-v2';
import { RECORDING_SITE_ARCHIVE_COMMAND, RecordingsSiteArchiveRequestSchema } from './recording-site-archive';
export const ForensicsMediaPathSchema = z.array(z.string().min(1).max(80)
  .regex(/^[A-Za-z0-9_-]+$/)
  .refine(key => !['__proto__', 'prototype', 'constructor', 'rawSnapshot', 'storageKey'].includes(key)))
  .min(1).max(12);
export type ForensicsMediaPath = z.infer<typeof ForensicsMediaPathSchema>;
import { AiRouteIdSchema } from './ai-wakeup-v1';
import type { InternalCommandName } from './generated/internal-command-catalog';
import { isInternalCommandName } from './generated/internal-command-catalog';
import { internalRpcEnvelopeSchema } from './rpc-envelope';
import { reportBrowserSummaryRequestSchema } from './report-browser-summary';
import { alertMediaUploadRequestSchema, recordingMediaUploadRequestSchema } from './private-media';
import {
  MobileNotificationSourceEventSchema,
  MobileV1AlertQuerySchema,
  MobileV1AlertAggregateQuerySchema,
  MobileV1AnalyticsQuerySchema,
  MobileV1LprHistorySchema,
  MobileV1ListQuerySchema,
  MobileV1RecordingQuerySchema,
  MobileV1LprPlateHistorySchema,
  MobileV1LprSearchSchema,
  MobileV1LprTriageSchema,
  MobileV1NotificationListQuerySchema,
  MobileV1NotificationsReadAllSchema,
  MobileV1PreferencesUpdateSchema,
  MobileV1SelectedSiteUpdateSchema,
} from './mobile-v1';

const nonEmptyStringSchema = z.string().trim().min(1).max(1000);
const optionalStringSchema = z.string().trim().min(1).max(1000).optional();
const objectBodySchema = z.record(z.unknown());
const allowedCameraIdsSchema = z.array(nonEmptyStringSchema).max(500).optional();
const emailSchema = z
  .string()
  .trim()
  .email()
  .max(320)
  .transform((value) => value.toLowerCase());
const emailListSchema = z.array(emailSchema).max(100).optional();

const scopedEnvelopeSchema = internalRpcEnvelopeSchema.extend({
  allowedCameraIds: allowedCameraIdsSchema,
});

const queryEnvelopeSchema = internalRpcEnvelopeSchema.extend({
  query: z
    .record(z.union([z.string(), z.array(z.string()), z.boolean(), z.number(), z.undefined()]))
    .optional(),
});

const lprReadQuerySchema = z
  .object({
    siteId: optionalStringSchema,
    cameraId: optionalStringSchema,
    agentId: optionalStringSchema,
    plateText: optionalStringSchema,
    from: optionalStringSchema,
    to: optionalStringSchema,
    page: optionalStringSchema,
    limit: optionalStringSchema,
    allowedCameraIds: allowedCameraIdsSchema,
  })
  .passthrough();

const lprReadEnvelopeSchema = internalRpcEnvelopeSchema.extend(lprReadQuerySchema.shape);

const lprBodyEnvelopeSchema = scopedEnvelopeSchema.extend({
  id: optionalStringSchema,
  body: objectBodySchema,
  idempotencyKey: z.string().trim().min(8).max(200).optional(),
  // The authenticated gateway derives this value.  LPR mutations must never
  // infer an actor from a caller-controlled request body.
  principalId: optionalStringSchema,
});

const reportDeliverySchema = z
  .object({
    email: z
      .object({
        enabled: z.boolean().optional(),
        recipients: emailListSchema,
        useConfiguredRecipients: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .optional();

const reportContextSchema = z
  .object({
    source: optionalStringSchema,
    trigger: optionalStringSchema,
    reason: optionalStringSchema,
    requestedBy: optionalStringSchema,
  })
  .strict()
  .optional();

const reportWindowSchema = internalRpcEnvelopeSchema.extend({
  generationScope: reportGenerationScopeSchema.optional(),
  windowMs: z.number().int().positive().optional(),
  site: optionalStringSchema,
  locale: optionalStringSchema,
});
const reportTimezoneSchema = z.string().trim().min(1).max(120).refine(value => {
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true; }
  catch { return false; }
}, 'A valid IANA timezone is required').optional();

const reportPreviewSchema = reportWindowSchema.extend({
  timezone: reportTimezoneSchema,
  idempotencyKey: z.string().trim().min(8).max(200).optional(),
});
const reportTemplateDataSchema = reportPreviewSchema.extend({
  generationRequest: reportGenerationQuerySchema.optional(),
  browserSummary: reportBrowserSummaryRequestSchema.optional(),
}).refine(input => !(input.browserSummary && input.generationRequest), 'Generation requests cannot include a browser summary')
.refine(input => !input.browserSummary || Boolean(input.idempotencyKey), {
  message: 'Browser summary requires a report retry key', path: ['idempotencyKey'],
});

const reportRunSchema = internalRpcEnvelopeSchema
  .extend({
    generationScope: reportGenerationScopeSchema.optional(),
    timezone: reportTimezoneSchema,
    windowMs: z.number().int().positive().optional(),
    site: optionalStringSchema,
    email: z.boolean().optional(),
    recipients: emailListSchema,
    delivery: reportDeliverySchema,
    context: reportContextSchema,
    locale: optionalStringSchema,
  })
  .passthrough();

const reportAttachmentSchema = reportRunSchema.extend({
  filename: optionalStringSchema,
  pdfBase64: z.string().trim().min(10).optional(),
});

const reportUploadSchema = reportRunSchema.extend({
  filename: optionalStringSchema,
  pdfBase64: z.string().trim().min(10),
});

const forensicsCallbackStatusSchema = z.enum(['queued', 'running', 'done', 'error']);

export const ForensicsCancelRequestSchema = z
  .object({
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
export const ForensicsRetryRequestSchema = z
  .object({
    retryKey: z.string().trim().min(1).max(128),
  })
  .strict();

const forensicsSearchMutationSchema = internalRpcEnvelopeSchema.extend({
  id: nonEmptyStringSchema,
  internalToken: z.string().trim().min(1).max(8192),
});

const forensicsCallbackSchema = internalRpcEnvelopeSchema.extend({
  body: z
    .object({
      searchId: nonEmptyStringSchema,
      taskId: nonEmptyStringSchema.optional(),
      status: forensicsCallbackStatusSchema,
      results: z.array(objectBodySchema).max(500).optional(),
    })
    .passthrough(),
});

const forensicsStartSchema = internalRpcEnvelopeSchema.extend({
  body: z
    .object({
      request: z.union([z
        .object({
          personIds: z.array(nonEmptyStringSchema).min(1).max(100),
          source: objectBodySchema,
        })
        .passthrough(), z.object({ photoSubjectRef: nonEmptyStringSchema,
          source: objectBodySchema }).strict()]),
    })
    .strict(),
});

const forensicsExecutionConfigEnvelopeSchema = z
  .object({
    tenantId: internalRpcEnvelopeSchema.shape.tenantId,
    serviceClientId: AiRouteIdSchema,
    internalToken: z.string().trim().min(1).max(8192),
  })
  .strict();

const forensicsExecutionConfigRevisionBodySchema = z
  .object({
    state: z.enum(['active', 'disabled']),
    mode: z.enum(['live', 'mock']),
    recipeRef: AiRouteIdSchema,
    providerRef: AiRouteIdSchema,
    modelRef: AiRouteIdSchema,
  })
  .strict();

const forensicsSiteSummaryInstantSchema = z.string().datetime({ offset: true });
const forensicsSiteSummaryCountSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const forensicsSiteSummaryRangeMs = 366 * 24 * 60 * 60 * 1000;

export const ForensicsSiteSummaryPayloadSchema = z
  .object({
    tenantId: internalRpcEnvelopeSchema.shape.tenantId,
    siteRef: AiRouteIdSchema,
    // This is an exact scope list: [] means zero cameras. A site-wide caller
    // must resolve and pass every registered camera ID explicitly.
    cameraRefs: z.array(AiRouteIdSchema).max(100),
    from: forensicsSiteSummaryInstantSchema,
    to: forensicsSiteSummaryInstantSchema,
    internalToken: z.string().trim().min(1).max(8192),
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.cameraRefs).size !== value.cameraRefs.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'cameraRefs must not contain duplicates',
        path: ['cameraRefs'],
      });
    }
    const from = Date.parse(value.from);
    const to = Date.parse(value.to);
    if (from >= to) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'from must be earlier than to',
        path: ['to'],
      });
    } else if (to - from > forensicsSiteSummaryRangeMs) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'site summary range cannot exceed 366 days',
        path: ['to'],
      });
    }
  });

const forensicsSiteSummaryCountGroupSchema = z
  .object({
    total: forensicsSiteSummaryCountSchema,
    queued: forensicsSiteSummaryCountSchema,
    running: forensicsSiteSummaryCountSchema,
    completed: forensicsSiteSummaryCountSchema,
    failed: forensicsSiteSummaryCountSchema,
  })
  .strict()
  .refine(
    (counts) => counts.total === counts.queued + counts.running + counts.completed + counts.failed,
    'search status counts must add up to total',
  );

const forensicsSiteSummaryTaskCountsSchema = z
  .object({
    total: forensicsSiteSummaryCountSchema,
    pending: forensicsSiteSummaryCountSchema,
    completed: forensicsSiteSummaryCountSchema,
    failed: forensicsSiteSummaryCountSchema,
    completedWithResults: forensicsSiteSummaryCountSchema,
    completedWithoutResults: forensicsSiteSummaryCountSchema,
  })
  .strict()
  .refine(
    (counts) => counts.total === counts.pending + counts.completed + counts.failed,
    'person task status counts must add up to total',
  )
  .refine(
    (counts) => counts.completed === counts.completedWithResults + counts.completedWithoutResults,
    'completed person task result counts must add up to completed',
  );

export const ForensicsSiteSummaryReplySchema = z
  .object({
    tenantId: internalRpcEnvelopeSchema.shape.tenantId,
    siteRef: AiRouteIdSchema,
    cameraRefs: z.array(AiRouteIdSchema).max(100),
    interval: z
      .object({
        from: forensicsSiteSummaryInstantSchema,
        to: forensicsSiteSummaryInstantSchema,
      })
      .strict()
      .refine((range) => Date.parse(range.from) < Date.parse(range.to), 'invalid summary interval')
      .refine(
        (range) => Date.parse(range.to) - Date.parse(range.from) <= forensicsSiteSummaryRangeMs,
        'site summary range cannot exceed 366 days',
      ),
    capturedAt: forensicsSiteSummaryInstantSchema,
    retainedCoverage: z
      .object({
        earliestEventAt: forensicsSiteSummaryInstantSchema.nullable(),
        latestEventAt: forensicsSiteSummaryInstantSchema.nullable(),
        basis: z.literal('retained_search_rows'),
        complete: z.literal(false),
      })
      .strict()
      .refine(
        (coverage) =>
          (coverage.earliestEventAt === null && coverage.latestEventAt === null) ||
          (coverage.earliestEventAt !== null &&
            coverage.latestEventAt !== null &&
            Date.parse(coverage.earliestEventAt) <= Date.parse(coverage.latestEventAt)),
        'retained coverage bounds must both be absent or ordered',
      ),
    searches: forensicsSiteSummaryCountGroupSchema,
    personTasks: forensicsSiteSummaryTaskCountsSchema,
    resultCount: forensicsSiteSummaryCountSchema,
  })
  .strict()
  .refine(
    (summary) => summary.resultCount >= summary.personTasks.completedWithResults,
    'resultCount must include at least one result for each completed task with results',
  );

export type ForensicsSiteSummaryPayload = z.infer<typeof ForensicsSiteSummaryPayloadSchema>;
export type ForensicsSiteSummaryReply = z.infer<typeof ForensicsSiteSummaryReplySchema>;

const operationDecisionSchema = scopedEnvelopeSchema.extend({
  exceptionId: nonEmptyStringSchema,
  body: objectBodySchema,
  sourceIp: optionalStringSchema,
});
const ledgerCommandIdentity = { commandId: z.string().trim().min(1).max(200),
  expectedVersion: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) };
const ledgerActor = { actorId: z.string().trim().min(1).max(200), actorRole: z.string().trim().min(1).max(200),
  requestId: z.string().trim().min(1).max(200).optional() };
const ledgerMutationEnvelope = scopedEnvelopeSchema.extend({ allowedCameraIds: z.array(nonEmptyStringSchema).max(500),
  sourceIp: optionalStringSchema });
const ledgerTaskActions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'] as const;
const ledgerRoleList = z.array(z.string().trim().min(1).max(200)).max(16).refine(values => new Set(values).size === values.length);
const ledgerEvidenceList = z.array(z.enum(['snapshotObjectId', 'clipObjectId', 'recordingId'])).max(3);
export const OperationsLedgerTaskPolicySchema = z.object({
  revision: z.string().trim().min(1).max(200), attendanceDueMs: z.number().int().positive().safe().max(31536000000),
  acceptanceDueMs: z.number().int().positive().safe().max(86400000).optional(), reminderMs: z.number().int().positive().safe().max(86400000).optional(),
  escalationRoleId: z.string().trim().min(1).max(200),
  transitionRoles: z.object(Object.fromEntries(ledgerTaskActions.map(action => [action, ledgerRoleList])) as Record<typeof ledgerTaskActions[number], typeof ledgerRoleList>).strict(),
  evidenceKinds: z.object(Object.fromEntries(ledgerTaskActions.map(action => [action, ledgerEvidenceList])) as Record<typeof ledgerTaskActions[number], typeof ledgerEvidenceList>).strict(),
}).strict().refine(value => value.evidenceKinds.resolve.length > 0 && value.evidenceKinds.verify.length > 0,
  { message: 'Resolve and verify require at least one permitted evidence kind' })
  .refine(value => value.reminderMs === undefined || value.acceptanceDueMs !== undefined, { message: 'Reminders require an acceptance deadline' })
  .refine(value => new Set([value.escalationRoleId, ...Object.values(value.transitionRoles).flat()]).size <= 16, { message: 'At most 16 distinct task roles are supported' });
export const OperationsLedgerTaskPolicyListPayloadSchema = scopedEnvelopeSchema.extend({ allowedCameraIds: z.array(nonEmptyStringSchema).max(500), body: z.object({ ...ledgerActor, cursor: z.string().min(1).max(1024).optional(), limit: z.number().int().min(1).max(10).optional() }).strict() }).strict();
export const OperationsLedgerTaskPolicyReadPayloadSchema = scopedEnvelopeSchema.extend({ body: z.object({ ...ledgerActor, workflowId: z.string().trim().min(1).max(200).optional(), eventId: z.string().trim().min(1).max(200).optional(), scopedQueue: z.literal(true).optional() }).strict().refine(body => !body.scopedQueue || Boolean(body.workflowId && !body.eventId)) }).strict();
export const OperationsLedgerTaskPolicyWritePayloadSchema = scopedEnvelopeSchema.extend({ body: z.object({ ...ledgerActor,
  commandId: z.string().trim().min(1).max(200), expectedRevision: z.string().trim().min(1).max(200).nullable(),
  policy: OperationsLedgerTaskPolicySchema, workflowId: z.string().trim().min(1).max(200).optional(), name: z.string().trim().min(1).max(100).optional(), cameraIds: z.array(z.string().trim().min(1).max(200)).min(1).max(64).optional() }).strict().refine(body => body.workflowId ? Boolean(body.name && body.cameraIds?.length && new Set(body.cameraIds).size === body.cameraIds.length) : body.name === undefined && body.cameraIds === undefined) }).strict();
export const OperationsLedgerTaskPolicyWriteV3PayloadSchema = scopedEnvelopeSchema.extend({
  allowedCameraIds: z.array(nonEmptyStringSchema).min(1).max(500),
  body: z.object({
    ...ledgerActor,
    commandId: z.string().trim().min(1).max(200),
    expectedRevision: z.string().trim().min(1).max(200).nullable(),
    policy: OperationsLedgerTaskPolicySchema,
    workflowId: z.string().trim().min(1).max(200),
    name: z.string().trim().min(1).max(100),
    cameraIds: z.array(z.string().trim().min(1).max(200)).min(1).max(64)
      .refine(ids => new Set(ids).size === ids.length),
    ticketingClosure: z.object({ verificationRequired: z.boolean() }).strict(),
  }).strict().refine(({ policy, ticketingClosure }) =>
    Boolean(policy.acceptanceDueMs && (!ticketingClosure.verificationRequired || policy.transitionRoles.verify?.length)),
    { path: ['ticketingClosure'], message: 'Ticketing requires an acceptance deadline and a role for any required verification' },
  ),
}).strict();
export const OperationsLedgerRoleQueueListPayloadSchema = scopedEnvelopeSchema.extend({ roleId: z.string().trim().min(1).max(200), workflowId: z.string().trim().min(1).max(200).optional(),
  allowedCameraIds: z.array(nonEmptyStringSchema).max(500) }).strict();
export const OperationsLedgerRoleQueueAckPayloadSchema = ledgerMutationEnvelope.extend({ eventId: nonEmptyStringSchema,
  escalationId: nonEmptyStringSchema, body: z.object({ ...ledgerCommandIdentity, actorId: z.string().trim().min(1).max(200),
    roleId: z.string().trim().min(1).max(200) }).strict() }).strict();
export const OperationsLedgerTaskCapabilitiesPayloadSchema = ledgerMutationEnvelope.extend({ eventId: nonEmptyStringSchema,
  body: z.object({ ...ledgerActor, workflowId: z.string().trim().min(1).max(200).optional() }).strict() }).strict();
export const OperationsLedgerReviewV2PayloadSchema = ledgerMutationEnvelope.extend({ eventId: nonEmptyStringSchema,
  body: z.object({ ...ledgerCommandIdentity, ...ledgerActor,
    status: z.enum(['reviewing', 'authorized', 'escalated', 'resolved', 'false_positive']),
    note: z.string().trim().max(1000).optional() }).strict() }).strict();
export const OperationsLedgerDecisionV2PayloadSchema = ledgerMutationEnvelope.extend({ exceptionId: nonEmptyStringSchema,
  body: z.object({ ...ledgerCommandIdentity, ...ledgerActor,
    decision: z.enum(['assigned_action', 'authorized', 'resolved', 'false_alert', 'incident_locked']),
    note: z.string().trim().max(1000).optional(), assignToUserId: z.string().trim().max(160).optional() }).strict() }).strict();
export const OperationsLedgerTaskActionPayloadSchema = ledgerMutationEnvelope.extend({ eventId: nonEmptyStringSchema,
  body: z.object({ ...ledgerCommandIdentity, ...ledgerActor,
    action: z.enum(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen']),
    workflowId: z.string().trim().min(1).max(200).optional(), expectedPolicyRevision: z.string().trim().min(1).max(200).optional(), assigneeId: z.string().trim().min(1).max(200).optional(), evidenceRefs: z.object({
      snapshotObjectId: z.string().trim().min(1).max(512).optional(), clipObjectId: z.string().trim().min(1).max(512).optional(),
      recordingId: z.string().trim().min(1).max(512).optional() }).strict().optional() }).strict() }).strict();

const operationEventsSchema = scopedEnvelopeSchema
  .extend({
    siteId: optionalStringSchema,
    areaId: optionalStringSchema,
    status: optionalStringSchema,
    limit: z.union([z.string(), z.number()]).optional(),
  })
  .passthrough();

export const OperationsLedgerAlertTriageListPayloadSchema = internalRpcEnvelopeSchema.extend({
  incidentId: z.string().trim().min(1).max(200),
  permissionId: z.literal('operations.ledger.read'),
  allowedCameraIds: z.array(nonEmptyStringSchema).max(500),
  limit: z.number().int().min(1).max(200).optional(),
}).strict();

export const OperationsLedgerReportDataPayloadSchema = scopedEnvelopeSchema.extend({
  siteId: optionalStringSchema,
  areaId: optionalStringSchema,
  section: z.literal('alerts_triage').optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  cursor: z.string().min(1).max(8192).optional(),
  limit: z.number().int().min(1).max(200).optional(),
}).superRefine((value, context) => {
  if (value.section === 'alerts_triage') {
    if (!Array.isArray(value.allowedCameraIds)) {
      context.addIssue({ code: 'custom', path: ['allowedCameraIds'], message: 'Explicit camera scope is required for alert triage reports' });
    }
    if (!value.from || !value.to || Date.parse(value.from) > Date.parse(value.to)) {
      context.addIssue({ code: 'custom', path: ['from'], message: 'A valid from/to window is required for alert triage reports' });
    }
    if (value.areaId) {
      context.addIssue({ code: 'custom', path: ['areaId'], message: 'Operational areas cannot filter alert triage' });
    }
  }
});

const operationCalibrationPublishedSchema = internalRpcEnvelopeSchema.extend({
  registryId: nonEmptyStringSchema,
  cameraId: nonEmptyStringSchema,
  siteId: nonEmptyStringSchema,
  zoneId: optionalStringSchema,
  calibrationVersion: z.number().int().positive(),
  lineIds: z.array(nonEmptyStringSchema).max(500).optional(),
  polygonIds: z.array(nonEmptyStringSchema).max(500).optional(),
  ignoreRegionIds: z.array(nonEmptyStringSchema).max(500).optional(),
  actorId: optionalStringSchema,
});

const notificationDeliveryMutationSchema = internalRpcEnvelopeSchema.extend({
  sourceDomain: z.enum(['alerts', 'reports']),
  sourceId: nonEmptyStringSchema,
  sourceIds: z.never().optional(),
  channel: optionalStringSchema,
  provider: optionalStringSchema,
  status: optionalStringSchema,
});

const notificationDeliveryListSchema = notificationDeliveryMutationSchema.extend({
  sourceId: nonEmptyStringSchema.optional(),
  sourceIds: z.array(z.string().min(1).max(200).regex(/^[A-Za-z0-9_.:-]+$/)).min(1).max(500).optional(),
}).refine(value => (value.sourceId !== undefined) !== (value.sourceIds !== undefined), {
  message: 'Exactly one delivery source selector is required',
}).refine(value => value.sourceIds === undefined || value.sourceDomain === 'alerts', {
  message: 'Multiple delivery sources are supported only by the Alerts owner',
});

const mediaIngestSchema = internalRpcEnvelopeSchema.extend({
  body: objectBodySchema,
});

// Trusted internal callers retain their existing body contract; bound clients require the full parsed body.
const alertIngestSchema = z.union([
  mediaIngestSchema.extend({ cameraAdmission: z.undefined() }),
  AlertIngestRequestSchema,
]);

const mediaMetadataSchema = scopedEnvelopeSchema.extend({
  id: nonEmptyStringSchema,
  kind: optionalStringSchema,
});

const alertMediaUploadSchema = internalRpcEnvelopeSchema.extend({
  body: alertMediaUploadRequestSchema,
});

const recordingMediaUploadSchema = internalRpcEnvelopeSchema.extend({
  body: recordingMediaUploadRequestSchema,
});

const recordingsListSchema = internalRpcEnvelopeSchema.extend({
  query: z
    .object({
      page: z.number().int().min(1).max(10_000),
      limit: z.number().int().min(1).max(100),
      siteId: nonEmptyStringSchema.optional(),
      floorId: nonEmptyStringSchema.optional(),
      zoneId: nonEmptyStringSchema.optional(),
      cameraResourceId: nonEmptyStringSchema.optional(),
      camera: nonEmptyStringSchema.optional(),
      cameraId: nonEmptyStringSchema.optional(),
      cameraIds: z.array(nonEmptyStringSchema).max(2_000).optional(),
      from: z.number().int().nonnegative().max(8_640_000_000_000_000).optional(),
      to: z.number().int().nonnegative().max(8_640_000_000_000_000).optional(),
      order: z.enum(['startedAt_desc', 'startedAt_asc']).default('startedAt_desc'),
    })
    .strict()
    .refine(query => query.from === undefined || query.to === undefined || query.from <= query.to, {
      message: '`from` must be less than or equal to `to`', path: ['from'],
    }),
});

const recordingsRecordSchema = scopedEnvelopeSchema.extend({
  id: nonEmptyStringSchema,
  ttl: z.number().int().positive().optional(),
});

const recordingsDeleteSchema = recordingsRecordSchema.extend({ actor: RecordingManualActorSchema });

const liveCamerasSchema = internalRpcEnvelopeSchema
  .extend({
    siteId: optionalStringSchema,
    page: z.object({
      limit: z.number().int().min(1).max(1000).optional(),
      cursor: z.string().min(1).max(4096).optional(),
    }).strict().optional(),
    authContext: objectBodySchema.optional(),
  })
  .passthrough();

const alertPayloadSchema = internalRpcEnvelopeSchema
  .extend({
    body: objectBodySchema.optional(),
    query: objectBodySchema.optional(),
    locale: optionalStringSchema,
  })
  .passthrough();

const metaWebhookVerifySchema = z
  .object({
    internalToken: z.string().trim().min(1).max(8_192),
    mode: optionalStringSchema,
    token: optionalStringSchema,
    challenge: optionalStringSchema,
  })
  .strict();
const metaWebhookIngestSchema = z
  .object({
    internalToken: z.string().trim().min(1).max(8_192),
    rawBodyBase64: z
      .string()
      .min(4)
      .max(90_000)
      .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
    signature: z.string().regex(/^sha256=[0-9a-f]{64}$/i),
  })
  .strict();

const alertObjectScopeSchema = scopedEnvelopeSchema.extend({
  id: z.string().trim().min(1).max(200),
  permissionId: z.enum(['alerts.alerts.read', 'alerts.alerts.write']),
  allowedCameraIds: z.array(nonEmptyStringSchema).max(500),
});

const alertAcknowledgeSchema = alertObjectScopeSchema.extend({
  permissionId: z.literal('alerts.alerts.write'),
  idempotencyKey: z.string().trim().min(1).max(200),
  actorId: z.string().trim().min(1).max(200),
  actorType: z.enum(['user', 'client', 'device']).optional(),
  actorRole: z.string().trim().min(1).max(160).optional(),
  requestId: z.string().trim().min(1).max(200).optional(),
  sourceIp: z.string().trim().min(1).max(160).optional(),
  userAgent: z.string().trim().min(1).max(500).optional(),
  note: z.string().trim().min(1).max(1000).optional(),
});

const recordingExportPrincipalSchema = scopedEnvelopeSchema.extend({
  principalId: z.string().trim().min(1).max(512),
  allowedCameraIds: z.array(nonEmptyStringSchema).max(500),
});

const recordingExportRequestSchema = recordingExportPrincipalSchema.extend({
  recordingId: z.string().trim().min(1).max(512),
  idempotencyKey: z.string().trim().min(1).max(512),
  selectedInterval: RecordingExportSelectedIntervalSchema.optional(),
});

const recordingExportReadSchema = recordingExportPrincipalSchema.extend({
  jobId: z.string().trim().min(1).max(128),
});

const recordingExportWorkerSchema = internalRpcEnvelopeSchema.extend({
  workerId: z.string().trim().min(1).max(512),
});

const recordingExportWorkerJobSchema = recordingExportWorkerSchema.extend({
  jobId: z.string().trim().min(1).max(128),
  claimToken: z.string().trim().min(1).max(512),
});

const mobileExperiencePrincipalSchema = z
  .object({
    tenantId: nonEmptyStringSchema,
    sub: nonEmptyStringSchema,
    principalType: z.enum(['user', 'client', 'device']),
    principalIds: z.array(nonEmptyStringSchema).min(1).max(500),
    email: emailSchema.optional(),
    roles: z.array(nonEmptyStringSchema).max(500),
    permissions: z.array(nonEmptyStringSchema).max(2_000),
    scopedPermissions: z.array(nonEmptyStringSchema).max(2_000),
    allowedCameraIds: z.array(nonEmptyStringSchema).max(2_000),
    permissionCameraIds: z.record(z.array(nonEmptyStringSchema).max(2_000)).default({}),
    accessRevision: z.string().trim().min(16).max(128).optional(),
    sessionId: z.string().trim().min(1).max(256).optional(),
    sessionExpiresAt: z.string().datetime().optional(),
  })
  .strict();

const mobileExperienceBaseSchema = internalRpcEnvelopeSchema
  .extend({
    internalToken: z.string().trim().min(1).max(8_192),
    principal: mobileExperiencePrincipalSchema,
    sourceIp: z.string().trim().min(1).max(160).optional(),
    requestId: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
const mobileExperienceListSchema = mobileExperienceBaseSchema.extend({
  query: MobileV1ListQuerySchema,
});
const mobileExperienceAlertsSchema = mobileExperienceBaseSchema.extend({
  query: MobileV1AlertQuerySchema,
});
const mobileExperienceAlertAggregateSchema = mobileExperienceBaseSchema.extend({
  query: MobileV1AlertAggregateQuerySchema,
});
const mobileExperienceRecordingsSchema = mobileExperienceBaseSchema.extend({
  query: MobileV1RecordingQuerySchema,
});
const mobileExperienceLprListSchema = mobileExperienceBaseSchema.extend({
  query: MobileV1LprSearchSchema,
});
const mobileExperienceLprHistorySchema = mobileExperienceBaseSchema.extend({
  id: nonEmptyStringSchema,
  query: MobileV1LprHistorySchema,
});
const mobileExperienceLprPlateHistorySchema = mobileExperienceBaseSchema.extend({
  query: MobileV1LprPlateHistorySchema,
});
const mobileExperienceObjectSchema = mobileExperienceBaseSchema.extend({
  id: nonEmptyStringSchema,
});

export const ALERTS_OBJECT_INTERNAL_COMMANDS = {
  detail: 'alerts.detail',
  acknowledge: 'alerts.acknowledge',
  metaWebhookVerify: 'alerts.meta-webhook.verify',
  metaWebhookIngest: 'alerts.meta-webhook.ingest',
} as const;

export const RECORDING_EXPORT_INTERNAL_COMMANDS = {
  request: 'recordings.export.request',
  read: 'recordings.export.read',
  status: 'recordings.export.status',
  claim: 'recordings.export.worker.claim',
  renew: 'recordings.export.worker.renew',
  complete: 'recordings.export.worker.complete',
  fail: 'recordings.export.worker.fail',
  expire: 'recordings.export.worker.expire',
} as const;

export const MOBILE_EXPERIENCE_INTERNAL_COMMANDS = {
  me: 'mobile.v1.me',
  sites: 'mobile.v1.sites.list',
  cameras: 'mobile.v1.cameras.list',
  alerts: 'mobile.v1.alerts.list',
  alertAggregate: 'mobile.v1.alerts.aggregate',
  alertDetail: 'mobile.v1.alerts.detail',
  alertAcknowledge: 'mobile.v1.alerts.acknowledge',
  recordings: 'mobile.v1.recordings.list',
  recordingDetail: 'mobile.v1.recordings.detail',
  recordingExportRequest: 'mobile.v1.recording_exports.request',
  recordingExportRead: 'mobile.v1.recording_exports.read',
  lprVisits: 'mobile.v1.lpr.visits.list',
  lprVisit: 'mobile.v1.lpr.visits.detail',
  lprVisitHistory: 'mobile.v1.lpr.visits.history',
  lprPlateHistory: 'mobile.v1.lpr.plates.history',
  lprTriage: 'mobile.v1.lpr.visits.triage',
  dashboard: 'mobile.v1.dashboard',
  analytics: 'mobile.v1.analytics',
  pushDevicesList: 'mobile.v1.push_devices.list',
  pushDeviceRegister: 'mobile.v1.push_devices.register',
  pushDeviceUnregister: 'mobile.v1.push_devices.unregister',
  notificationsIngest: 'mobile.v1.notifications.ingest',
  notificationsList: 'mobile.v1.notifications.list',
  notificationsRead: 'mobile.v1.notifications.read',
  notificationsReadAll: 'mobile.v1.notifications.read_all',
  notificationsResolve: 'mobile.v1.notifications.resolve',
  preferencesGet: 'mobile.v1.preferences.get',
  preferencesUpdate: 'mobile.v1.preferences.update',
  preferencesSelectSite: 'mobile.v1.preferences.select_site',
  capabilityAuthorize: 'mobile.v1.capability.authorize',
} as const;

export const API_GATEWAY_INTERNAL_COMMANDS = {
  analytics: {
    operatorFactsCurrent: 'analytics.operator_facts.current',
    queueBreaches: 'analytics.queue_breaches',
    lnprEvents: 'analytics.lnpr_events',
    lnprStats: 'analytics.lnpr_stats',
    lprVisitSessions: 'analytics.lpr_visit_sessions',
    lprVisitSession: 'analytics.lpr_visit_session',
    lprVisitSummary: 'analytics.lpr_visit_summary',
    lprVehiclePolicies: {
      list: 'analytics.lpr_vehicle_policies.list',
      upsert: 'analytics.lpr_vehicle_policies.upsert',
      delete: 'analytics.lpr_vehicle_policies.delete',
    },
    lprPurposes: {
      list: 'analytics.lpr_purposes.list',
      replace: 'analytics.lpr_purposes.replace',
    },
    lprRecognitionsIngest: 'analytics.lpr_recognitions.ingest',
    lprVisitSessionsVisitorLog: 'analytics.lpr_visit_sessions.visitor_log',
    lprVisitSessionsDecision: 'analytics.lpr_visit_sessions.decision',
    lprVisitSessionsAuthorityFlag: 'analytics.lpr_visit_sessions.authority_flag',
    lprVisitSessionsRebuild: 'analytics.lpr_visit_sessions.rebuild',
  },
  nativeLpr: {
    lnprEvents: 'lpr.lnpr_events',
    lnprStats: 'lpr.lnpr_stats',
    visitSessions: 'lpr.visit_sessions',
    visitSession: 'lpr.visit_session',
    // Only reachable once `pnpm run contracts:catalog` lists this command.
    // Add `[...visitSnapshotMediaMetadata]: mediaMetadataSchema` to
    // payloadSchemas in that same change; `satisfies` rejects it until then.
    visitSnapshotMediaMetadata: 'lpr.visit_session.media_metadata',
    recognitionSnapshotMediaMetadata: 'lpr.lnpr_event.media_metadata',
    snapshotUpload: 'lpr.snapshot-uploads.issue.v1',
    visitSummary: 'lpr.visit_summary',
    vehiclePolicies: {
      list: 'lpr.vehicle_policies.list',
      upsert: 'lpr.vehicle_policies.upsert',
      delete: 'lpr.vehicle_policies.delete',
    },
    purposes: {
      list: 'lpr.purposes.list',
      replace: 'lpr.purposes.replace',
    },
    recognitionsIngest: 'lpr.recognitions.ingest',
    visitorLog: 'lpr.visit_sessions.visitor_log',
    decision: 'lpr.visit_sessions.decision',
    authorityFlag: 'lpr.visit_sessions.authority_flag',
    rebuild: 'lpr.visit_sessions.rebuild',
  },
  operationsLedger: {
    visitFollowUpBindingRead: 'operations.ledger.visit-follow-up.binding.read.v1',
    visitFollowUpReceiptRead: 'operations.ledger.visit-follow-up.receipt.read.v1',
    visitsChoices: 'operations.ledger.visits.choices.v1',
    visitsCreate: 'operations.ledger.visits.create.v1',
    visitsList: 'operations.ledger.visits.list.v1',
    visitsTransition: 'operations.ledger.visits.transition.v1',
    guestIdentityPolicyRead: 'operations.ledger.guest-identity-policy.read.v2',
    guestIdentityPolicyWrite: 'operations.ledger.guest-identity-policy.write.v2',
    guestVisitsCreate: 'operations.ledger.guest-visits.create.v2',
    guestVisitsList: 'operations.ledger.guest-visits.list.v2',
    guestVisitsArrive: 'operations.ledger.guest-visits.arrive.v2',
    alertTriageList: 'operations.ledger.alert-triage.list.v1',
    reportData: 'operations.ledger.report_data',
    exceptionsDecision: 'operations.ledger.exceptions.decision',
    events: 'operations.ledger.events',
    eventsReview: 'operations.ledger.events.review',
    eventsReviewV2: 'operations.ledger.events.review.v2',
    exceptionsDecisionV2: 'operations.ledger.exceptions.decision.v2',
    roleQueueList: 'operations.ledger.role-queue.list.v1',
    roleQueueAck: 'operations.ledger.role-queue.ack.v1',
    tasksAction: 'operations.ledger.tasks.action.v1',
    incidentTaskContext: 'operations.ledger.incidents.task-context.v1',
    incidentTaskStatusV2: 'operations.ledger.incidents.task-status.v2',
    tasksCapabilities: 'operations.ledger.tasks.capabilities.v1',
    taskPolicyList: 'operations.ledger.task-policy.list.v1',
    taskPolicyRead: 'operations.ledger.task-policy.read.v1',
    taskPolicyWrite: 'operations.ledger.task-policy.write.v1',
    taskPolicyWriteV3: 'operations.ledger.task-policy.write.v3',
    calibrationPublished: 'operations.ledger.calibration_published',
  },
  forensics: {
    photoSubject: {
      reserve: 'forensics.photo-subject.reserve', lookup: 'forensics.photo-subject.lookup',
      initialize: 'forensics.photo-subject.initialize', issued: 'forensics.photo-subject.issued',
      beginComplete: 'forensics.photo-subject.begin-complete', settle: 'forensics.photo-subject.settle',
      approve: 'forensics.photo-subject.approve', ready: 'forensics.photo-subject.ready',
      revoke: 'forensics.photo-subject.revoke', beginRevoke: 'forensics.photo-subject.begin-revoke',
      settleAbort: 'forensics.photo-subject.settle-abort', settleRevoke: 'forensics.photo-subject.settle-revoke',
    },
    photoPolicyRevise: 'forensics.photo-policy.revise',
    searchesStart: 'forensics.searches.start',
    searchesGet: 'forensics.searches.get',
    searchesCancel: 'forensics.searches.cancel',
    searchesRetry: 'forensics.searches.retry',
    callbacksIngest: 'forensics.callbacks.ingest',
    executionConfig: {
      currentGet: 'forensics.execution-config.current.get',
      revise: 'forensics.execution-config.revise',
      revoke: 'forensics.execution-config.revoke',
    },
    siteSummary: 'forensics.report.site-summary',
  },
  reports: {
    run: 'reports.run',
    sendAttachment: 'reports.send_attachment',
    summary: 'reports.summary',
    templateData: 'reports.template_data',
    templateHtml: 'reports.template_html',
    upload: 'reports.upload',
  },
  alerts: {
    visitFollowUpBindingRead: 'alerts.visit-follow-up.binding.read.v1',
    visitFollowUpBindingChoices: 'alerts.visit-follow-up.binding.choices.v1',
    visitFollowUpCreate: 'alerts.visit-follow-up.create.v1',
    create: 'alerts.create',
    manualIncidentCreate: 'alerts.incidents.manual.create.v1',
    detail: ALERTS_OBJECT_INTERNAL_COMMANDS.detail,
    acknowledge: ALERTS_OBJECT_INTERNAL_COMMANDS.acknowledge,
    notify: 'alerts.notify',
    ingest: 'alerts.ingest',
    ingestCameraPreflight: 'alerts.ingest.camera.preflight.v1',
    mediaMetadata: 'alerts.media_metadata',
    mediaUploadUrl: 'alerts.media_upload_url',
  },
  notificationDeliveries: {
    list: 'notification-deliveries.list',
    retry: 'notification-deliveries.retry',
    resend: 'notification-deliveries.resend',
  },
  recordings: {
    list: 'recordings.list',
    signedUrl: 'recordings.signed_url',
    get: 'recordings.get',
    delete: 'recordings.delete',
    ingest: 'recordings.ingest',
    mediaMetadata: 'recordings.media_metadata',
    thumbnailMetadata: 'recordings.thumbnail_metadata',
    mediaUploadUrl: 'recordings.media_upload_url',
    exportRequest: RECORDING_EXPORT_INTERNAL_COMMANDS.request,
    exportRead: RECORDING_EXPORT_INTERNAL_COMMANDS.read,
  },
  live: {
    cameras: 'live.cameras',
  },
} as const;

export const CRITICAL_API_GATEWAY_COMMANDS = [
  API_GATEWAY_INTERNAL_COMMANDS.analytics.operatorFactsCurrent,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.queueBreaches,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprEvents,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprStats,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessions,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSession,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSummary,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.list,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.upsert,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.delete,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprPurposes.list,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprPurposes.replace,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprRecognitionsIngest,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsVisitorLog,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsDecision,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsAuthorityFlag,
  API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsRebuild,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.lnprEvents,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.lnprStats,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSessions,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSession,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSummary,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.list,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.upsert,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.delete,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.purposes.list,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.purposes.replace,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.recognitionsIngest,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.snapshotUpload,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitorLog,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.decision,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.authorityFlag,
  API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.rebuild,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.exceptionsDecision,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.events,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsChoices,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsCreate,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsList,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsTransition,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestIdentityPolicyRead,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestIdentityPolicyWrite,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestVisitsCreate,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestVisitsList,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestVisitsArrive,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.eventsReview,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.eventsReviewV2,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.exceptionsDecisionV2,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.roleQueueList,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.roleQueueAck,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.tasksAction,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.incidentTaskContext,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.incidentTaskStatusV2,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.tasksCapabilities,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyList,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyRead,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyWrite,
  API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.calibrationPublished,
  API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesStart,
  ...Object.values(API_GATEWAY_INTERNAL_COMMANDS.forensics.photoSubject),
  API_GATEWAY_INTERNAL_COMMANDS.forensics.photoPolicyRevise,
  API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesGet,
  API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesCancel,
  API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesRetry,
  API_GATEWAY_INTERNAL_COMMANDS.forensics.callbacksIngest,
  API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.currentGet,
  API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.revise,
  API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.revoke,
  API_GATEWAY_INTERNAL_COMMANDS.forensics.siteSummary,
  API_GATEWAY_INTERNAL_COMMANDS.reports.run,
  API_GATEWAY_INTERNAL_COMMANDS.reports.sendAttachment,
  API_GATEWAY_INTERNAL_COMMANDS.reports.summary,
  API_GATEWAY_INTERNAL_COMMANDS.reports.templateData,
  API_GATEWAY_INTERNAL_COMMANDS.reports.templateHtml,
  API_GATEWAY_INTERNAL_COMMANDS.reports.upload,
  API_GATEWAY_INTERNAL_COMMANDS.alerts.create,
  API_GATEWAY_INTERNAL_COMMANDS.alerts.manualIncidentCreate,
  API_GATEWAY_INTERNAL_COMMANDS.alerts.detail,
  API_GATEWAY_INTERNAL_COMMANDS.alerts.acknowledge,
  API_GATEWAY_INTERNAL_COMMANDS.alerts.notify,
  API_GATEWAY_INTERNAL_COMMANDS.alerts.ingest,
  API_GATEWAY_INTERNAL_COMMANDS.alerts.ingestCameraPreflight,
  API_GATEWAY_INTERNAL_COMMANDS.alerts.mediaMetadata,
  API_GATEWAY_INTERNAL_COMMANDS.alerts.mediaUploadUrl,
  API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list,
  API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.retry,
  API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.resend,
  API_GATEWAY_INTERNAL_COMMANDS.recordings.list,
  API_GATEWAY_INTERNAL_COMMANDS.recordings.signedUrl,
  API_GATEWAY_INTERNAL_COMMANDS.recordings.get,
  API_GATEWAY_INTERNAL_COMMANDS.recordings.delete,
  API_GATEWAY_INTERNAL_COMMANDS.recordings.ingest,
  API_GATEWAY_INTERNAL_COMMANDS.recordings.mediaMetadata,
  API_GATEWAY_INTERNAL_COMMANDS.recordings.thumbnailMetadata,
  API_GATEWAY_INTERNAL_COMMANDS.recordings.mediaUploadUrl,
  API_GATEWAY_INTERNAL_COMMANDS.recordings.exportRequest,
  API_GATEWAY_INTERNAL_COMMANDS.recordings.exportRead,
  API_GATEWAY_INTERNAL_COMMANDS.live.cameras,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.me,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.sites,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.cameras,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alerts,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertAggregate,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertDetail,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertAcknowledge,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordings,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordingDetail,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordingExportRequest,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordingExportRead,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprVisits,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprVisit,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprVisitHistory,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.dashboard,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.analytics,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesGet,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesUpdate,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesSelectSite,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.pushDevicesList,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.pushDeviceRegister,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.pushDeviceUnregister,
  MOBILE_EXPERIENCE_INTERNAL_COMMANDS.capabilityAuthorize,
] as const satisfies readonly InternalCommandName[];

export type CriticalApiGatewayCommandName = (typeof CRITICAL_API_GATEWAY_COMMANDS)[number];

const payloadSchemas = {
  ...HistoricalSessionInternalSchemas,
  ...RecordingRetentionCommandSchemas,
  [RECORDING_CATALOG_COMMANDS.list]: CatalogRequestSchema,
  [RECORDING_CATALOG_COMMANDS.events]: CatalogEventsRequestSchema,
  [RECORDING_CATALOG_COMMANDS.windowEvents]: CatalogWindowEventsRequestSchema,
  [RECORDING_CATALOG_COMMANDS.read]: CatalogReadRequestSchema,
  [RECORDING_CATALOG_COMMANDS.coverage]: CatalogCoverageRequestSchema,
  [RECORDING_CATALOG_COMMANDS.alertClips]: CatalogSourceRequestSchema,
  [RECORDING_CATALOG_COMMANDS.alertRead]: CatalogAlertReadRequestSchema,
  [RECORDING_CATALOG_COMMANDS.alertEvents]: CatalogAlertEventsRequestSchema,
  ['tenancy.tenant.recording_write_authorize']: z.object({
    tenantId: z.literal('platform'), targetTenantId: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/),
    internalToken: z.string().min(1).max(8192),
  }).strict(),
  ['tenancy.tenant.purge_authorize_owner']: z.object({
    tenantId: z.literal('platform'), targetTenantId: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/),
    purgeId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/), owner: z.enum(['recordings', 'alerts', 'forensics']),
    internalToken: z.string().min(1).max(8192),
  }).strict(),

  [ALERTS_OBJECT_INTERNAL_COMMANDS.metaWebhookVerify]: metaWebhookVerifySchema,
  [ALERTS_OBJECT_INTERNAL_COMMANDS.metaWebhookIngest]: metaWebhookIngestSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.operatorFactsCurrent]: scopedEnvelopeSchema.extend({
    siteId: nonEmptyStringSchema,
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.queueBreaches]: queryEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprEvents]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprStats]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessions]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSession]: scopedEnvelopeSchema.extend({
    id: nonEmptyStringSchema,
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSummary]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.list]: queryEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.upsert]:
    internalRpcEnvelopeSchema.extend({ body: objectBodySchema }),
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.delete]:
    internalRpcEnvelopeSchema.extend({ id: nonEmptyStringSchema }),
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprPurposes.list]: internalRpcEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprPurposes.replace]: internalRpcEnvelopeSchema.extend({
    items: z.array(objectBodySchema).max(500),
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprRecognitionsIngest]: internalRpcEnvelopeSchema.extend(
    { body: objectBodySchema },
  ),
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsVisitorLog]: lprBodyEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsDecision]: lprBodyEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsAuthorityFlag]: lprBodyEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsRebuild]:
    internalRpcEnvelopeSchema.extend({ body: objectBodySchema }),
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.lnprEvents]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.lnprStats]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSessions]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSession]: scopedEnvelopeSchema.extend({
    id: nonEmptyStringSchema,
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSummary]: lprReadEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.list]: queryEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.upsert]:
    internalRpcEnvelopeSchema.extend({ body: objectBodySchema }),
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.delete]:
    internalRpcEnvelopeSchema.extend({ id: nonEmptyStringSchema }),
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.purposes.list]: internalRpcEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.purposes.replace]: internalRpcEnvelopeSchema.extend({
    items: z.array(objectBodySchema).max(500),
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.recognitionsIngest]: internalRpcEnvelopeSchema.extend({
    body: objectBodySchema, uploader: z.object({ principalId: nonEmptyStringSchema }).strict().optional(),
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.snapshotUpload]: internalRpcEnvelopeSchema.extend({
    body: LprSnapshotUploadRequestSchema, uploader: z.object({ principalId: nonEmptyStringSchema }).strict(),
  }).strict(),
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.recognitionSnapshotMediaMetadata]: mediaMetadataSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSnapshotMediaMetadata]: mediaMetadataSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitorLog]: lprBodyEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.decision]: lprBodyEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.authorityFlag]: lprBodyEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.rebuild]: internalRpcEnvelopeSchema.extend({
    body: objectBodySchema,
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.exceptionsDecision]: operationDecisionSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.events]: operationEventsSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsTransition]: scopedEnvelopeSchema.extend({
    allowedCameraIds: z.array(nonEmptyStringSchema).min(1).max(500), body: ManualGuestOwnerTransitionBodySchema }).strict(),
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsList]: scopedEnvelopeSchema.extend({
    allowedCameraIds: z.array(nonEmptyStringSchema).min(1).max(500), body: ManualGuestOwnerListBodySchema }).strict(),
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsChoices]: scopedEnvelopeSchema.extend({
    allowedCameraIds: z.array(nonEmptyStringSchema).min(1).max(500), body: ManualGuestOwnerChoicesBodySchema }).strict(),
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.visitsCreate]: scopedEnvelopeSchema.extend({
    allowedCameraIds: z.array(nonEmptyStringSchema).min(1).max(500), body: ManualGuestOwnerCreateBodySchema }).strict(),
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestIdentityPolicyRead]: scopedEnvelopeSchema.strict(),
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestIdentityPolicyWrite]: scopedEnvelopeSchema.extend({ body: GuestIdentityPolicyOwnerWriteV2Schema }).strict(),
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestVisitsCreate]: scopedEnvelopeSchema.extend({ allowedCameraIds: z.array(nonEmptyStringSchema).min(1).max(500), body: GuestIdentityOwnerCreateBodyV2Schema }).strict(),
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestVisitsList]: scopedEnvelopeSchema.extend({ allowedCameraIds: z.array(nonEmptyStringSchema).min(1).max(500), body: GuestIdentityListV2Schema }).strict(),
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.guestVisitsArrive]: scopedEnvelopeSchema.extend({ allowedCameraIds: z.array(nonEmptyStringSchema).min(1).max(500), body: GuestArrivalOwnerV2Schema }).strict(),
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.alertTriageList]: OperationsLedgerAlertTriageListPayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.reportData]: OperationsLedgerReportDataPayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.eventsReview]: operationDecisionSchema
    .omit({ exceptionId: true })
    .extend({
      eventId: nonEmptyStringSchema,
    }),
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.eventsReviewV2]: OperationsLedgerReviewV2PayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.exceptionsDecisionV2]: OperationsLedgerDecisionV2PayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.roleQueueList]: OperationsLedgerRoleQueueListPayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.roleQueueAck]: OperationsLedgerRoleQueueAckPayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.tasksAction]: OperationsLedgerTaskActionPayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.incidentTaskContext]: internalRpcEnvelopeSchema
    .pick({tenantId:true,internalToken:true})
    .extend({internalToken:z.string().min(1).max(4096),allowedCameraIds:ResolveLedgerOpeningBodySchema.shape.allowedCameraIds,
      body:IncidentTaskContextOwnerBodySchema}).strict(),
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.incidentTaskStatusV2]: internalRpcEnvelopeSchema.pick({tenantId:true,internalToken:true})
    .extend({internalToken:z.string().min(1).max(4096),allowedCameraIds:ResolveLedgerOpeningBodySchema.shape.allowedCameraIds,body:IncidentTaskStatusV2OwnerBodySchema}).strict(),
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.tasksCapabilities]: OperationsLedgerTaskCapabilitiesPayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyList]: OperationsLedgerTaskPolicyListPayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyRead]: OperationsLedgerTaskPolicyReadPayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyWrite]: OperationsLedgerTaskPolicyWritePayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.taskPolicyWriteV3]: OperationsLedgerTaskPolicyWriteV3PayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.calibrationPublished]:
    operationCalibrationPublishedSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesStart]: forensicsStartSchema,
  ...Object.fromEntries([...Object.values(API_GATEWAY_INTERNAL_COMMANDS.forensics.photoSubject),
    API_GATEWAY_INTERNAL_COMMANDS.forensics.photoPolicyRevise].map(command => [command, internalRpcEnvelopeSchema.extend({ body: objectBodySchema })])),
  [API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesGet]: internalRpcEnvelopeSchema.extend({
    id: nonEmptyStringSchema,
    mediaPath: ForensicsMediaPathSchema.optional(),
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesCancel]: forensicsSearchMutationSchema.extend({
    body: ForensicsCancelRequestSchema,
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesRetry]: forensicsSearchMutationSchema.extend({
    body: ForensicsRetryRequestSchema,
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.forensics.callbacksIngest]: forensicsCallbackSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.currentGet]:
    forensicsExecutionConfigEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.revise]:
    forensicsExecutionConfigEnvelopeSchema.extend({
      body: forensicsExecutionConfigRevisionBodySchema,
    }),
  [API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.revoke]:
    forensicsExecutionConfigEnvelopeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.forensics.siteSummary]: ForensicsSiteSummaryPayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.reports.run]: reportRunSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.reports.sendAttachment]: reportAttachmentSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.reports.summary]: reportWindowSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.reports.templateData]: reportTemplateDataSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.reports.templateHtml]: reportPreviewSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.reports.upload]: reportUploadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.alerts.create]: alertPayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.alerts.manualIncidentCreate]: ManualIncidentCommandSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.alerts.detail]: alertObjectScopeSchema.extend({
    permissionId: z.literal('alerts.alerts.read'),
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.alerts.acknowledge]: alertAcknowledgeSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.alerts.notify]: alertPayloadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.alerts.ingest]: alertIngestSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.alerts.ingestCameraPreflight]: AlertIngestCameraPreflightRequestSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.alerts.mediaMetadata]: mediaMetadataSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.alerts.mediaUploadUrl]: alertMediaUploadSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list]: notificationDeliveryListSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.retry]: notificationDeliveryMutationSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.resend]: notificationDeliveryMutationSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.recordings.list]: recordingsListSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.recordings.signedUrl]: recordingsRecordSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.recordings.get]: recordingsRecordSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.recordings.delete]: recordingsDeleteSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.recordings.ingest]: mediaIngestSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.recordings.mediaMetadata]: mediaMetadataSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.recordings.thumbnailMetadata]: mediaMetadataSchema,
  [API_GATEWAY_INTERNAL_COMMANDS.recordings.mediaUploadUrl]: recordingMediaUploadSchema,
  [RECORDING_SITE_ARCHIVE_COMMAND]: RecordingsSiteArchiveRequestSchema,
  [RECORDING_EXPORT_INTERNAL_COMMANDS.request]: recordingExportRequestSchema,
  [RECORDING_EXPORT_INTERNAL_COMMANDS.read]: recordingExportReadSchema,
  [RECORDING_EXPORT_INTERNAL_COMMANDS.status]: recordingExportReadSchema,
  [RECORDING_EXPORT_INTERNAL_COMMANDS.claim]: recordingExportWorkerSchema,
  [RECORDING_EXPORT_INTERNAL_COMMANDS.renew]: recordingExportWorkerJobSchema,
  [RECORDING_EXPORT_INTERNAL_COMMANDS.complete]: recordingExportWorkerJobSchema.extend({
    nativeWriteState: z.enum(['not_started', 'confirmed', 'unknown']).optional(),
    sizeBytes: z.number().int().positive(),
    actualFrameBounds: RecordingExportFrameBoundsSchema.optional(),
    durationMs: z.number().positive().max(900_100).optional(),
    checksumSha256: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{64}$/)
      .optional(),
  }),
  [RECORDING_EXPORT_INTERNAL_COMMANDS.fail]: recordingExportWorkerJobSchema.extend({
    nativeWriteState: z.enum(['not_started', 'confirmed', 'unknown']).optional(),
    retryable: z.boolean(),
    code: z.string().trim().min(1).max(200).optional(),
    message: z.string().trim().min(1).max(1000).optional(),
  }),
  [RECORDING_EXPORT_INTERNAL_COMMANDS.expire]: recordingExportWorkerSchema.extend({
    limit: z.number().int().min(1).max(100).optional(),
  }),
  [API_GATEWAY_INTERNAL_COMMANDS.live.cameras]: liveCamerasSchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.me]: mobileExperienceBaseSchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.sites]: mobileExperienceBaseSchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.cameras]: mobileExperienceListSchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alerts]: mobileExperienceAlertsSchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertAggregate]: mobileExperienceAlertAggregateSchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertDetail]: mobileExperienceObjectSchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertAcknowledge]: mobileExperienceObjectSchema.extend({
    idempotencyKey: z.string().trim().min(8).max(200),
    note: z.string().trim().min(1).max(1000).optional(),
    requestId: z.string().trim().min(1).max(200).optional(),
    userAgent: z.string().trim().min(1).max(500).optional(),
  }),
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordings]: mobileExperienceRecordingsSchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordingDetail]: mobileExperienceObjectSchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordingExportRequest]: mobileExperienceBaseSchema.extend({
    recordingId: nonEmptyStringSchema,
    selectedInterval: RecordingExportSelectedIntervalSchema.optional(),
    idempotencyKey: z.string().trim().min(8).max(512),
  }),
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.recordingExportRead]: mobileExperienceObjectSchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprVisits]: mobileExperienceLprListSchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprVisit]: mobileExperienceObjectSchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprVisitHistory]: mobileExperienceLprHistorySchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprPlateHistory]: mobileExperienceLprPlateHistorySchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprTriage]: mobileExperienceObjectSchema
    .extend(MobileV1LprTriageSchema.shape)
    .strict(),
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.dashboard]: mobileExperienceListSchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.analytics]: mobileExperienceBaseSchema.extend({
    query: MobileV1AnalyticsQuerySchema,
  }),
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsIngest]: internalRpcEnvelopeSchema
    .extend({ event: MobileNotificationSourceEventSchema })
    .strict(),
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsList]: mobileExperienceBaseSchema
    .extend({ query: MobileV1NotificationListQuerySchema })
    .strict(),
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsRead]: mobileExperienceBaseSchema
    .extend({
      notificationIds: z.array(z.string().trim().min(1).max(200)).min(1).max(100),
    })
    .strict(),
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsReadAll]: mobileExperienceBaseSchema
    .extend(MobileV1NotificationsReadAllSchema.shape)
    .strict(),
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsResolve]: mobileExperienceBaseSchema
    .extend({ notificationId: z.string().trim().min(1).max(200) })
    .strict(),
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesGet]: mobileExperienceBaseSchema,
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesUpdate]: mobileExperienceBaseSchema
    .extend(MobileV1PreferencesUpdateSchema.shape)
    .strict(),
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesSelectSite]: mobileExperienceBaseSchema
    .extend(MobileV1SelectedSiteUpdateSchema.shape)
    .strict(),
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.pushDevicesList]: mobileExperienceBaseSchema.extend({
    limit: z.number().int().min(1).max(50),
  }),
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.pushDeviceRegister]: mobileExperienceBaseSchema.extend({
    device: z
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
      .strict(),
  }),
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.pushDeviceUnregister]: mobileExperienceBaseSchema.extend({
    deviceId: z.string().trim().min(16).max(200),
  }),
  [MOBILE_EXPERIENCE_INTERNAL_COMMANDS.capabilityAuthorize]: mobileExperienceBaseSchema.extend({
    capability: z.enum(['streamToken', 'recordingExport', 'lnpr', 'push']),
  }),
} satisfies Partial<Record<InternalCommandName, z.ZodTypeAny>>;

export function parseApiGatewayCommandPayload(
  command: InternalCommandName,
  payload: unknown,
): unknown {
  if (!isInternalCommandName(command)) {
    throw new Error(`Unknown internal command: ${command}`);
  }
  const schema =
    (payloadSchemas as Partial<Record<InternalCommandName, z.ZodTypeAny>>)[command] ??
    internalRpcEnvelopeSchema;
  return schema.parse(payload);
}
