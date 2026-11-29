import { z } from 'zod';
import { ForensicsEvidenceUploadGrantSchema } from '@veyviz/contracts';

const MAX_TEXT_LEN = 2_000;
const MAX_ID_LEN = 200;
const MAX_URL_LEN = 4_096;

const SecureUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_URL_LEN)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'https url required');
const EvidenceUrlSchema = z.union([SecureUrlSchema, z.string().max(MAX_URL_LEN).regex(/^veyviz-evidence:\/\/object\/[A-Za-z0-9._%:-]+\/tenants\/[A-Za-z0-9._-]+\/forensics\/uploads\//)]);

export const ForensicsStatusSchema = z.enum([
  'queued',
  'running',
  'done',
  'error',
]);

export const ForensicsTruthfulStatusSchema = z.enum([
  'queued',
  'running',
  'done',
  'error',
  'partial',
]);

export const ForensicsTaskLifecycleStatusSchema = z.enum([
  'accepted',
  'dispatch_pending',
  'submitted',
  'running',
  'completed',
  'failed',
  'timed_out',
  'cancelled',
]);

export const ForensicsAggregateOutcomeSchema = z.enum([
  'success',
  'partial',
  'failed',
  'running',
]);

export const ForensicsCallbackClientSchema = z
  .object({
    serviceName: z.string().trim().min(1).max(200).optional(),
    serviceVersion: z.string().trim().min(1).max(100).optional(),
    principalType: z.enum(['user', 'client', 'device']).optional(),
    sub: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    email: z.string().trim().min(1).max(320).optional(),
    sid: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    jti: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    requestId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    ipAddress: z.string().trim().min(1).max(128).optional(),
    forwardedFor: z.string().trim().min(1).max(1_000).optional(),
    userAgent: z.string().trim().min(1).max(1_000).optional(),
  })
  .strict();

export const ForensicsTaskErrorSchema = z
  .object({
    message: z.string().trim().min(1).max(MAX_TEXT_LEN),
    code: z.string().trim().min(1).max(100).optional(),
    category: z
      .enum([
        'validation',
        'transport',
        'processor',
        'callback',
        'storage',
        'unknown',
      ])
      .optional(),
    source: z.enum(['service', 'processor', 'callback', 'store']).optional(),
    retryable: z.boolean().optional(),
    taskId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    searchId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    eventId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    processorJobId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    details: z.unknown().optional(),
    at: z.string().trim().min(1).max(1_000).optional(),
  })
  .strict();

export const ForensicsEvidenceMetadataSchema = z
  .object({
    evidenceId: z.string().trim().min(1).max(MAX_ID_LEN),
    kind: z.enum([
      'frame',
      'snippet',
      'recording',
      'face',
      'sourceSnapshot',
      'rawPayload',
    ]),
    label: z.string().trim().min(1).max(200).optional(),
    url: EvidenceUrlSchema.optional(),
    storageKey: z.string().trim().min(1).max(1_000).optional(),
    contentType: z.string().trim().min(1).max(200).optional(),
    checksum: z.string().trim().min(1).max(200).optional(),
    capturedAt: z.string().trim().min(1).max(1_000).optional(),
    sourceId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    taskId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    resultId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    personId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    subjectRef: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    faceRefId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    snapshotUrl: EvidenceUrlSchema.optional(),
    notes: z.string().trim().max(MAX_TEXT_LEN).optional(),
  })
  .strict().refine(value => !(value.personId && value.subjectRef), 'Evidence subject kinds cannot be mixed');

export const ForensicsFaceRefSchema = z
  .object({
    faceRefId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    personId: z.string().trim().min(1).max(MAX_ID_LEN),
    personName: z.string().trim().min(1).max(200).optional(),
    faceUrl: SecureUrlSchema.optional(),
    label: z.string().trim().min(1).max(200).optional(),
    embeddingId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    storageKey: z.string().trim().min(1).max(1_000).optional(),
    similarity: z.number().min(0).max(1).optional(),
    source: z
      .enum(['search-request', 'callback-result', 'watchlist', 'operator'])
      .optional(),
  })
  .strict();

export const ForensicsSourceSnapshotSchema = z
  .object({
    sourceType: z.enum(['recording', 'approvedUrl']),
    recordingId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    url: SecureUrlSchema.optional(),
    label: z.string().trim().min(1).max(200).optional(),
    cameraId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    zoneId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    siteId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    capturedAt: z.string().trim().min(1).max(1_000).optional(),
    frameUrl: EvidenceUrlSchema.optional(),
    snippetUrl: EvidenceUrlSchema.optional(),
    recordingUrl: SecureUrlSchema.optional(),
    sourceId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
  })
  .strict();

export const ForensicsCallbackHistoryItemSchema = z
  .object({
    eventId: z.string().trim().min(1).max(MAX_ID_LEN),
    dedupeKey: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    taskId: z.string().trim().min(1).max(MAX_ID_LEN),
    status: ForensicsStatusSchema,
    outcome: z.enum(['accepted', 'rejected']).optional(),
    receivedAt: z.string().trim().min(1).max(1_000),
    processedAt: z.string().trim().min(1).max(1_000).optional(),
    processorJobId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    resultCount: z.number().int().nonnegative(),
    evidenceCount: z.number().int().nonnegative(),
    faceRefCount: z.number().int().nonnegative(),
    callbackClient: ForensicsCallbackClientSchema.optional(),
    requestId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    errorMessage: z.string().trim().max(MAX_TEXT_LEN).optional(),
    rejectionReason: z.string().trim().max(MAX_TEXT_LEN).optional(),
    taskError: ForensicsTaskErrorSchema.optional(),
    sourceSnapshot: ForensicsSourceSnapshotSchema.optional(),
    rawPayloadSnapshot: z.unknown().optional(),
  })
  .strict();

export const ForensicsCallbackHistorySummarySchema = z
  .object({
    total: z.number().int().nonnegative(),
    latestEventId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    latestReceivedAt: z.string().trim().min(1).max(1_000).optional(),
    latestStatus: ForensicsStatusSchema.optional(),
    hasPartialSuccess: z.boolean(),
    hasPartialFailure: z.boolean(),
    items: z.array(ForensicsCallbackHistoryItemSchema),
  })
  .strict();

export const ForensicsActivitySummarySchema = z
  .object({
    taskCount: z.number().int().nonnegative().optional(),
    queuedCount: z.number().int().nonnegative(),
    runningCount: z.number().int().nonnegative(),
    doneCount: z.number().int().nonnegative(),
    errorCount: z.number().int().nonnegative(),
    partialTaskCount: z.number().int().nonnegative().optional(),
    resultCount: z.number().int().nonnegative(),
    evidenceCount: z.number().int().nonnegative(),
    faceRefCount: z.number().int().nonnegative(),
    callbackCount: z.number().int().nonnegative(),
    hasPartialSuccess: z.boolean(),
    hasPartialFailure: z.boolean(),
  })
  .strict();

export const ForensicsTaskSummarySchema = ForensicsActivitySummarySchema;

export const ForensicsSearchSummarySchema = ForensicsActivitySummarySchema.extend(
  {
    taskCount: z.number().int().nonnegative(),
    aggregateOutcome: ForensicsAggregateOutcomeSchema,
  },
).strict();

export const ForensicsPublicStatusSchema = z
  .object({
    status: ForensicsStatusSchema,
    truthfulStatus: ForensicsTruthfulStatusSchema,
    aggregateOutcome: ForensicsAggregateOutcomeSchema.optional(),
    taskCount: z.number().int().nonnegative().optional(),
    resultCount: z.number().int().nonnegative(),
    evidenceCount: z.number().int().nonnegative(),
    faceRefCount: z.number().int().nonnegative(),
    callbackCount: z.number().int().nonnegative(),
    hasPartialSuccess: z.boolean(),
    hasPartialFailure: z.boolean(),
    message: z.string().trim().max(MAX_TEXT_LEN).optional(),
  })
  .strict();

export const ForensicsTaskListVisibilitySchema = z
  .object({
    mode: z.enum(['all', 'active', 'terminal', 'mixed']),
    showQueued: z.boolean(),
    showRunning: z.boolean(),
    showDone: z.boolean(),
    showError: z.boolean(),
    hasActiveTasks: z.boolean(),
    hasTerminalTasks: z.boolean(),
    hasPartialState: z.boolean(),
    taskCount: z.number().int().nonnegative(),
  })
  .strict();

export const ForensicsSearchSourceSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('recording'),
      recordingId: z.string().trim().min(1).max(MAX_ID_LEN),
      recordingInterval: z.object({ from: z.string().datetime(), to: z.string().datetime(), basis: z.literal('recordings_owner') })
        .strict().refine(interval => Date.parse(interval.from) < Date.parse(interval.to), 'Recording interval must increase').optional(),
      url: SecureUrlSchema.optional(),
      cameraId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
      zoneId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
      siteId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
      label: z.string().trim().min(1).max(200).optional(),
    })
    .passthrough(),
  z
    .object({
      type: z.literal('approvedUrl'),
      url: SecureUrlSchema,
      label: z.string().trim().min(1).max(200).optional(),
      cameraId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
      zoneId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
      siteId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    })
    .passthrough(),
]);

export const ForensicsSearchPersonSchema = z
  .object({
    personId: z.string().trim().min(1).max(MAX_ID_LEN),
    personName: z.string().trim().min(1).max(200),
    faceUrl: SecureUrlSchema,
    faceLabel: z.string().trim().min(1).max(200).optional(),
    riskLevel: z.enum(['low', 'medium', 'high']).optional(),
    similarityThreshold: z.number().min(0).max(1).optional(),
  })
  .passthrough();

export const ForensicsSearchStartSchema = z
  .object({
    requestId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    source: ForensicsSearchSourceSchema,
    people: z.array(ForensicsSearchPersonSchema).min(1),
    requestedBy: z
      .object({
        sub: z.string().trim().min(1).max(MAX_ID_LEN),
        email: z.string().trim().min(1).max(320).optional(),
        principalType: z.enum(['user', 'client', 'device']).optional(),
        sid: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
        jti: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
      })
      .optional(),
  })
  .passthrough();

const ForensicsResultBaseSchema = z
  .object({
    id: z.string().trim().min(1).max(MAX_ID_LEN),
    personId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    personName: z.string().trim().min(1).max(200).optional(),
    subjectRef: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    confidence: z.number().min(0).max(1).optional(),
    capturedAt: z.string().trim().min(1).max(1000).optional(),
    cameraId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    cameraName: z.string().trim().min(1).max(200).optional(),
    zoneId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    siteId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    frameUrl: EvidenceUrlSchema.optional(),
    snippetUrl: EvidenceUrlSchema.optional(),
    recordingUrl: SecureUrlSchema.optional(),
    description: z.string().trim().max(MAX_TEXT_LEN).optional(),
    evidenceRefs: z.array(ForensicsEvidenceMetadataSchema).optional(),
    faceRefs: z.array(ForensicsFaceRefSchema).optional(),
    sourceSnapshot: ForensicsSourceSnapshotSchema.optional(),
    callbackEventId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    taskId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
  })
  .passthrough();
export const ForensicsResultSchema = ForensicsResultBaseSchema.refine(taskIdentityValid, 'A result must have exactly one subject kind');

export const ForensicsCallbackResultSchema = z
  .object({
    id: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    externalId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    personId: z.string().trim().min(1).max(MAX_ID_LEN),
    personName: z.string().trim().min(1).max(200).optional(),
    confidence: z.number().min(0).max(1).optional(),
    capturedAt: z.string().trim().min(1).max(1000).optional(),
    cameraId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    cameraName: z.string().trim().min(1).max(200).optional(),
    zoneId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    siteId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    frameUrl: EvidenceUrlSchema.optional(),
    snippetUrl: EvidenceUrlSchema.optional(),
    recordingUrl: SecureUrlSchema.optional(),
    description: z.string().trim().max(MAX_TEXT_LEN).optional(),
    evidenceRefs: z.array(ForensicsEvidenceMetadataSchema).optional(),
    faceRefs: z.array(ForensicsFaceRefSchema).optional(),
    sourceSnapshot: ForensicsSourceSnapshotSchema.optional(),
    callbackEventId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    taskId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    rawSnapshot: z.unknown().optional(),
  })
  .passthrough();

export const ForensicsCallbackSchema = z
  .object({
    tenantId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    searchId: z.string().trim().min(1).max(MAX_ID_LEN),
    taskId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    opId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    job_id: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    status: ForensicsStatusSchema,
    results: z.array(ForensicsCallbackResultSchema).optional(),
    error: z.string().trim().min(1).max(MAX_TEXT_LEN).optional(),
    text: z.string().trim().min(1).max(MAX_TEXT_LEN).optional(),
    eventId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    dedupeKey: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    receivedAt: z.string().trim().min(1).max(1_000).optional(),
    processedAt: z.string().trim().min(1).max(1_000).optional(),
    payloadSnapshot: z.unknown().optional(),
    callbackClient: ForensicsCallbackClientSchema.optional(),
    requestSnapshot: z
      .object({
        source: ForensicsSearchSourceSchema.optional(),
        person: ForensicsSearchPersonSchema.optional(),
        requestId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
      })
      .passthrough()
      .optional(),
    sourceSnapshot: ForensicsSourceSnapshotSchema.optional(),
    resultRefs: z.array(ForensicsEvidenceMetadataSchema).optional(),
    evidenceRefs: z.array(ForensicsEvidenceMetadataSchema).optional(),
    faceRefs: z.array(ForensicsFaceRefSchema).optional(),
    taskError: ForensicsTaskErrorSchema.optional(),
    rawPayloadText: z.string().trim().min(1).max(MAX_TEXT_LEN).optional(),
  })
  .passthrough()
  .refine(
    (value) => Boolean(value.taskId || value.opId || value.job_id),
    'taskId, opId, or job_id is required',
  );

export const ForensicsCallbackEventSchema = z
  .object({
    tenantId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    searchId: z.string().trim().min(1).max(MAX_ID_LEN),
    taskId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    opId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    job_id: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    dedupeKey: z.string().trim().min(1).max(MAX_ID_LEN),
    status: ForensicsStatusSchema,
    results: z.array(ForensicsCallbackResultSchema).optional(),
    error: z.string().trim().min(1).max(MAX_TEXT_LEN).optional(),
    text: z.string().trim().min(1).max(MAX_TEXT_LEN).optional(),
    eventId: z.string().trim().min(1).max(MAX_ID_LEN),
    receivedAt: z.string().trim().min(1).max(1_000),
    processedAt: z.string().trim().min(1).max(1_000).optional(),
    payloadSnapshot: z.unknown(),
    callbackClient: ForensicsCallbackClientSchema.optional(),
    requestSnapshot: z
      .object({
        source: ForensicsSearchSourceSchema.optional(),
        person: ForensicsSearchPersonSchema.optional(),
        requestId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
      })
      .passthrough()
      .optional(),
    resultRefs: z.array(ForensicsEvidenceMetadataSchema).optional(),
    evidenceRefs: z.array(ForensicsEvidenceMetadataSchema).optional(),
    faceRefs: z.array(ForensicsFaceRefSchema).optional(),
    taskError: ForensicsTaskErrorSchema.optional(),
    outcome: z.enum(['accepted', 'rejected']).optional(),
    rejectionReason: z.string().trim().max(MAX_TEXT_LEN).optional(),
    rawPayloadText: z.string().trim().min(1).max(MAX_TEXT_LEN).optional(),
  })
  .passthrough()
  .refine(
    (value) => Boolean(value.taskId || value.opId || value.job_id),
    'taskId, opId, or job_id is required',
  );

const ForensicsSearchTaskBaseSchema = z
  .object({
    assignedCallbackClientId: z.string().min(1).max(MAX_ID_LEN).optional(),
    callbackAssignmentVersion: z.literal(1).optional(),
    target: z.enum(['processor', 'ai_inbox']).optional(),
    evidenceUploads: z.array(ForensicsEvidenceUploadGrantSchema).max(1000).optional(),
    taskId: z.string().trim().min(1).max(MAX_ID_LEN),
    personId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    personName: z.string().trim().min(1).max(200).optional(),
    subjectRef: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    status: ForensicsStatusSchema,
    internalStatus: ForensicsTaskLifecycleStatusSchema.optional(),
    acceptedAt: z.string().trim().min(1).max(1_000).optional(),
    submittedAt: z.string().trim().min(1).max(1000),
    updatedAt: z.string().trim().min(1).max(1000),
    completedAt: z.string().trim().min(1).max(1000).optional(),
    startedAt: z.string().trim().min(1).max(1_000).optional(),
    timedOutAt: z.string().trim().min(1).max(1_000).optional(),
    cancelledAt: z.string().trim().min(1).max(1_000).optional(),
    cancelledBy: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    cancellationReason: z.string().trim().min(1).max(500).optional(),
    processorJobId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    results: z.array(ForensicsResultSchema).optional(),
    error: z.string().trim().min(1).max(MAX_TEXT_LEN).optional(),
    errorDetail: ForensicsTaskErrorSchema.optional(),
    summary: ForensicsTaskSummarySchema.optional(),
    publicStatus: ForensicsPublicStatusSchema.optional(),
    readStatus: ForensicsTruthfulStatusSchema.optional(),
    callbackHistory: ForensicsCallbackHistorySummarySchema.optional(),
    evidenceRefs: z.array(ForensicsEvidenceMetadataSchema).optional(),
    faceRefs: z.array(ForensicsFaceRefSchema).optional(),
    sourceSnapshot: ForensicsSourceSnapshotSchema.optional(),
  })
  .passthrough();

function taskIdentityValid(value: { personId?: string; personName?: string; subjectRef?: string }) {
  return value.subjectRef ? !value.personId && !value.personName : !!value.personId && !!value.personName;
}
export const ForensicsSearchTaskSchema = ForensicsSearchTaskBaseSchema.refine(taskIdentityValid, 'A task must have exactly one subject kind');

export const ForensicsSearchErrorSchema = z
  .object({
    personId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    taskId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    eventId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    status: ForensicsStatusSchema.optional(),
    code: z.string().trim().min(1).max(100).optional(),
    message: z.string().trim().min(1).max(MAX_TEXT_LEN),
    errorDetail: ForensicsTaskErrorSchema.optional(),
  })
  .passthrough();

export const ForensicsSearchRecordSchema = z
  .object({
    predecessorSearchId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    id: z.string().trim().min(1).max(MAX_ID_LEN),
    tenantId: z.string().trim().min(1).max(MAX_ID_LEN),
    status: ForensicsStatusSchema,
    aggregateOutcome: ForensicsAggregateOutcomeSchema.optional(),
    canRetry: z.boolean().optional(),
    createdAt: z.string().trim().min(1).max(1000),
    updatedAt: z.string().trim().min(1).max(1000),
    requestId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    source: ForensicsSearchSourceSchema,
    requestedBy: z
      .object({
        sub: z.string().trim().min(1).max(MAX_ID_LEN),
        email: z.string().trim().min(1).max(320).optional(),
        principalType: z.enum(['user', 'client', 'device']).optional(),
        sid: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
        jti: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
      })
      .optional(),
    people: z.array(ForensicsSearchPersonSchema),
    tasks: z.array(ForensicsSearchTaskSchema),
    results: z.array(ForensicsResultSchema),
    errors: z.array(ForensicsSearchErrorSchema),
    summary: ForensicsSearchSummarySchema.optional(),
    publicStatus: ForensicsPublicStatusSchema.optional(),
    readStatus: ForensicsTruthfulStatusSchema.optional(),
    taskListVisibility: ForensicsTaskListVisibilitySchema.optional(),
    callbackHistory: ForensicsCallbackHistorySummarySchema.optional(),
    evidenceRefs: z.array(ForensicsEvidenceMetadataSchema).optional(),
    faceRefs: z.array(ForensicsFaceRefSchema).optional(),
  })
  .passthrough();

export const ForensicsResultReadModelSchema = ForensicsResultBaseSchema.extend({
  evidenceRefs: z.array(ForensicsEvidenceMetadataSchema),
  faceRefs: z.array(ForensicsFaceRefSchema),
  sourceSnapshot: ForensicsSourceSnapshotSchema.optional(),
  readStatus: ForensicsTruthfulStatusSchema.optional(),
}).passthrough().refine(taskIdentityValid, 'A result must have exactly one subject kind');

export const ForensicsTaskReadModelSchema = ForensicsSearchTaskBaseSchema.extend({
  summary: ForensicsTaskSummarySchema,
  publicStatus: ForensicsPublicStatusSchema,
  readStatus: ForensicsTruthfulStatusSchema,
  callbackHistory: ForensicsCallbackHistorySummarySchema,
  evidenceRefs: z.array(ForensicsEvidenceMetadataSchema),
  faceRefs: z.array(ForensicsFaceRefSchema),
}).passthrough().refine(taskIdentityValid, 'A task must have exactly one subject kind');

export const ForensicsSearchReadModelSchema = ForensicsSearchRecordSchema.extend(
  {
    tasks: z.array(ForensicsTaskReadModelSchema),
    results: z.array(ForensicsResultReadModelSchema),
    summary: ForensicsSearchSummarySchema,
    publicStatus: ForensicsPublicStatusSchema,
    readStatus: ForensicsTruthfulStatusSchema,
    taskListVisibility: ForensicsTaskListVisibilitySchema,
    callbackHistory: ForensicsCallbackHistorySummarySchema,
    evidenceRefs: z.array(ForensicsEvidenceMetadataSchema),
    faceRefs: z.array(ForensicsFaceRefSchema),
  },
).passthrough();

export type ForensicsStatus = z.infer<typeof ForensicsStatusSchema>;
export type ForensicsTruthfulStatus = z.infer<
  typeof ForensicsTruthfulStatusSchema
>;
export type ForensicsTaskLifecycleStatus = z.infer<
  typeof ForensicsTaskLifecycleStatusSchema
>;
export type ForensicsAggregateOutcome = z.infer<
  typeof ForensicsAggregateOutcomeSchema
>;
export type ForensicsSearchStatus = ForensicsStatus;
export type ForensicsCallbackClient = z.infer<
  typeof ForensicsCallbackClientSchema
>;
export type ForensicsTaskError = z.infer<typeof ForensicsTaskErrorSchema>;
export type ForensicsEvidenceMetadata = z.infer<
  typeof ForensicsEvidenceMetadataSchema
>;
export type ForensicsFaceRef = z.infer<typeof ForensicsFaceRefSchema>;
export type ForensicsSourceSnapshot = z.infer<
  typeof ForensicsSourceSnapshotSchema
>;
export type ForensicsSearchSource = z.infer<typeof ForensicsSearchSourceSchema>;
export type ForensicsSearchPerson = z.infer<typeof ForensicsSearchPersonSchema>;
export type ForensicsSearchStart = z.infer<typeof ForensicsSearchStartSchema>;
export type ForensicsResult = z.infer<typeof ForensicsResultSchema>;
export type ForensicsCallbackResult = z.infer<
  typeof ForensicsCallbackResultSchema
>;
export type ForensicsCallback = z.infer<typeof ForensicsCallbackSchema>;
export type ForensicsCallbackEvent = z.infer<typeof ForensicsCallbackEventSchema>;
export type ForensicsCallbackHistoryItem = z.infer<
  typeof ForensicsCallbackHistoryItemSchema
>;
export type ForensicsCallbackHistorySummary = z.infer<
  typeof ForensicsCallbackHistorySummarySchema
>;
export type ForensicsTaskSummary = z.infer<typeof ForensicsTaskSummarySchema>;
export type ForensicsSearchSummary = z.infer<
  typeof ForensicsSearchSummarySchema
>;
export type ForensicsPublicStatus = z.infer<typeof ForensicsPublicStatusSchema>;
export type ForensicsTaskListVisibility = z.infer<
  typeof ForensicsTaskListVisibilitySchema
>;
export type ForensicsSearchTask = z.infer<typeof ForensicsSearchTaskSchema>;
export type ForensicsSearchError = z.infer<typeof ForensicsSearchErrorSchema>;
export type ForensicsSearchRecord = z.infer<typeof ForensicsSearchRecordSchema>;
export type ForensicsResultReadModel = z.infer<
  typeof ForensicsResultReadModelSchema
>;
export type ForensicsTaskReadModel = z.infer<typeof ForensicsTaskReadModelSchema>;
export type ForensicsSearchReadModel = z.infer<
  typeof ForensicsSearchReadModelSchema
>;
