import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  ForensicsCancelRequestSchema,
  ForensicsRetryRequestSchema,
} from '@veyviz/contracts';
export { ForensicsCancelRequestSchema, ForensicsRetryRequestSchema };
export type ForensicsCancelRequestInput = z.infer<
  typeof ForensicsCancelRequestSchema
>;
export type ForensicsRetryRequestInput = z.infer<
  typeof ForensicsRetryRequestSchema
>;
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { IdSchema } from '@veyviz/shared/dist/domain/ids';

const ForensicsSearchSourceRecordingSchema = z
  .object({
    type: z.literal('recording'),
    recordingId: IdSchema,
    cameraId: z.string().min(1).optional(),
    zoneId: z.string().min(1).optional(),
    siteId: z.string().min(1).optional(),
  })
  .strict();

const ForensicsSearchSourceApprovedUrlSchema = z
  .object({
    type: z.literal('approvedUrl'),
    url: z.string().url(),
    label: z.string().min(1).optional(),
    cameraId: z.string().min(1).optional(),
    zoneId: z.string().min(1).optional(),
    siteId: z.string().min(1).optional(),
  })
  .strict()
  .refine(
    (value) => Boolean(value.cameraId),
    'approvedUrl searches require cameraId',
  );

export const ForensicsSearchSourceSchema = z.union([
  ForensicsSearchSourceRecordingSchema,
  ForensicsSearchSourceApprovedUrlSchema,
]);

const ForensicsPublicSourceSchema = z.union([
  ForensicsSearchSourceRecordingSchema.extend({
    recordingInterval: z.object({
      from: z.string().datetime(),
      to: z.string().datetime(),
      basis: z.literal('recordings_owner'),
    }).strict().refine(value => Date.parse(value.from) < Date.parse(value.to), 'Recording interval must be positive').optional(),
  }),
  ForensicsSearchSourceApprovedUrlSchema,
]);

export const ForensicsSearchRequestSchema = z
  .object({
    personIds: z.array(IdSchema).min(1),
    source: ForensicsSearchSourceSchema,
  })
  .strict();

export type ForensicsSearchRequestInput = z.infer<
  typeof ForensicsSearchRequestSchema
>;

export const ForensicsSearchParamsSchema = z
  .object({
    id: IdSchema,
  })
  .strict();

export type ForensicsSearchParams = z.infer<typeof ForensicsSearchParamsSchema>;

const ForensicsResultItemSchema = z
  .object({
    id: z.string().min(1),
    taskId: z.string().min(1).optional(),
    personId: z.string().min(1),
    personName: z.string().min(1),
    confidence: z.number().min(0).max(1).optional(),
    capturedAt: z.string().min(1).optional(),
    cameraId: z.string().min(1).optional(),
    cameraName: z.string().min(1).optional(),
    zoneId: z.string().min(1).optional(),
    siteId: z.string().min(1).optional(),
    frameUrl: z.string().url().optional(),
    snippetUrl: z.string().url().optional(),
    recordingUrl: z.string().url().optional(),
    description: z.string().min(1).optional(),
    sourceSnapshot: z.record(z.unknown()).optional(),
    callbackEventId: z.string().min(1).optional(),
    evidenceRefs: z
      .array(
        z
          .object({
            kind: z.enum([
              'face',
              'frame',
              'snippet',
              'recording',
              'sourceSnapshot',
              'rawPayload',
            ]),
            url: z.string().url(),
            label: z.string().min(1).optional(),
            personId: z.string().min(1).optional(),
            taskId: z.string().min(1).optional(),
            capturedAt: z.string().min(1).optional(),
            cameraId: z.string().min(1).optional(),
            source: z.enum(['watchlist', 'processor', 'gateway']).optional(),
            attachmentId: z.string().min(1).optional(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

const ForensicsFaceReferenceSchema = z
  .object({
    attachmentId: z.string().min(1).optional(),
    faceUrl: z.string().url(),
    faceLabel: z.string().min(1).optional(),
    snapshotUrl: z.string().url().optional(),
    uploadedAt: z.string().min(1).optional(),
    uploadedBy: z.string().min(1).optional(),
  })
  .strict();

const ForensicsPersonSummarySchema = z
  .object({
    personId: z.string().min(1),
    personName: z.string().min(1),
    riskLevel: z.enum(['low', 'medium', 'high']).optional(),
    similarityThreshold: z.number().min(0).max(1),
    faceUrl: z.string().url(),
    faceLabel: z.string().min(1).optional(),
    faceReferences: z.array(ForensicsFaceReferenceSchema),
  })
  .strict();

const ForensicsTaskCountsSchema = z
  .object({
    total: z.number().int().nonnegative(),
    queued: z.number().int().nonnegative(),
    running: z.number().int().nonnegative(),
    done: z.number().int().nonnegative(),
    error: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
  })
  .strict();

const ForensicsEvidenceReferenceSchema = z
  .object({
    kind: z.enum([
      'face',
      'frame',
      'snippet',
      'recording',
      'sourceSnapshot',
      'rawPayload',
    ]),
    url: z.string().url(),
    label: z.string().min(1).optional(),
    personId: z.string().min(1).optional(),
    taskId: z.string().min(1).optional(),
    capturedAt: z.string().min(1).optional(),
    cameraId: z.string().min(1).optional(),
    source: z.enum(['watchlist', 'processor', 'gateway']).optional(),
    attachmentId: z.string().min(1).optional(),
  })
  .strict();

const ForensicsProcessorContractSchema = z
  .object({
    enabled: z.boolean(),
    configured: z.boolean(),
    status: z.enum([
      'enabled',
      'processor_disabled',
      'processor_not_configured',
    ]),
    submitted: z.boolean().optional(),
    callbackStatus: z
      .enum(['queued', 'running', 'done', 'error', 'not_configured'])
      .optional(),
    provenance: z.literal('external_ai_processor').optional(),
    message: z.string().min(1).optional(),
  })
  .strict();

const ForensicsCallbackClientSummarySchema = z
  .object({
    serviceName: z.string().min(1).optional(),
    serviceVersion: z.string().min(1).optional(),
    principalType: z.enum(['user', 'client', 'device']).optional(),
    sub: z.string().min(1).optional(),
    email: z.string().min(1).optional(),
    sid: z.string().min(1).optional(),
    jti: z.string().min(1).optional(),
    requestId: z.string().min(1).optional(),
  })
  .strict();

const ForensicsCallbackHistorySummarySchema = z
  .object({
    total: z.number().int().nonnegative(),
    latestEventId: z.string().min(1).optional(),
    latestReceivedAt: z.string().min(1).optional(),
    latestStatus: z.enum(['queued', 'running', 'done', 'error']).optional(),
    hasPartialSuccess: z.boolean().optional(),
    hasPartialFailure: z.boolean().optional(),
    items: z
      .array(
        z
          .object({
            eventId: z.string().min(1),
            dedupeKey: z.string().min(1).optional(),
            taskId: z.string().min(1),
            status: z.enum(['queued', 'running', 'done', 'error']),
            outcome: z.enum(['accepted', 'rejected']).optional(),
            receivedAt: z.string().min(1),
            processedAt: z.string().min(1).optional(),
            processorJobId: z.string().min(1).optional(),
            resultCount: z.number().int().nonnegative().optional(),
            evidenceCount: z.number().int().nonnegative().optional(),
            faceRefCount: z.number().int().nonnegative().optional(),
            callbackClient: ForensicsCallbackClientSummarySchema.optional(),
            requestId: z.string().min(1).optional(),
            errorMessage: z.string().min(1).optional(),
            rejectionReason: z.string().min(1).optional(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

const ForensicsTaskProcessorProvenanceSchema = z
  .object({
    jobId: z.string().min(1).optional(),
    submitted: z.boolean().optional(),
    callbackStatus: z.enum(['queued', 'running', 'done', 'error']).optional(),
    callbackClient: ForensicsCallbackClientSummarySchema.optional(),
    provenance: z.literal('external_ai_processor').optional(),
  })
  .strict();

const ForensicsSearchTaskStatusSchema = z
  .object({
    taskId: z.string().min(1),
    personId: z.string().min(1),
    personName: z.string().min(1),
    status: z.enum(['queued', 'running', 'done', 'error']),
    internalStatus: z.string().min(1).optional(),
    acceptedAt: z.string().min(1).optional(),
    submittedAt: z.string().min(1),
    startedAt: z.string().min(1).optional(),
    updatedAt: z.string().min(1).optional(),
    completedAt: z.string().min(1).optional(),
    timedOutAt: z.string().min(1).optional(),
    processorJobId: z.string().min(1).optional(),
    processor: ForensicsTaskProcessorProvenanceSchema.optional(),
    callbackHistory: ForensicsCallbackHistorySummarySchema.optional(),
    publicStatus: z.record(z.unknown()).optional(),
    readStatus: z.string().min(1).optional(),
    error: z.string().min(1).optional(),
    errorDetail: z.record(z.unknown()).optional(),
    results: z.array(ForensicsResultItemSchema).optional(),
    evidenceRefs: z.array(ForensicsEvidenceReferenceSchema).optional(),
    sourceSnapshot: z.record(z.unknown()).optional(),
  })
  .strict();

const ForensicsRequestedBySchema = z
  .object({
    sub: z.string().min(1),
    email: z.string().min(1).optional(),
    principalType: z.enum(['user', 'client', 'device']).optional(),
    sid: z.string().min(1).optional(),
    jti: z.string().min(1).optional(),
  })
  .strict();

export const ForensicsSearchStatusSchema = z
  .object({
    id: z.string().min(1),
    status: z.enum(['queued', 'running', 'done', 'error']),
    submittedAt: z.string().min(1),
    createdAt: z.string().min(1).optional(),
    updatedAt: z.string().min(1).optional(),
    requestId: z.string().min(1).optional(),
    completedAt: z.string().min(1).optional(),
    cancellation: z
      .object({
        code: z.literal('user_cancelled'),
        cancelledAt: z.string().datetime(),
        cancelledBy: z.string().min(1),
        reason: z.string().min(1).max(500).optional(),
        cancelledTaskCount: z.number().int().nonnegative(),
      })
      .strict()
      .optional(),
    predecessorSearchId: z.string().min(1).optional(),
    source: ForensicsPublicSourceSchema,
    requestedBy: ForensicsRequestedBySchema.optional(),
    people: z.array(ForensicsPersonSummarySchema).optional(),
    taskCounts: ForensicsTaskCountsSchema.optional(),
    partialFailure: z.boolean().optional(),
    evidenceRefs: z.array(ForensicsEvidenceReferenceSchema).optional(),
    processor: ForensicsProcessorContractSchema.optional(),
    callbackHistory: ForensicsCallbackHistorySummarySchema.optional(),
    tasks: z.array(ForensicsSearchTaskStatusSchema).optional(),
    items: z.array(ForensicsResultItemSchema),
    errors: z
      .array(
        z
          .object({
            taskId: z.string().min(1).optional(),
            personId: z.string().min(1).optional(),
            message: z.string().min(1),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

export class ForensicsSearchStatusDto extends createZodDto(
  ForensicsSearchStatusSchema,
) {}

const ForensicsCallbackResultSchema = z
  .object({
    id: z.string().min(1).optional(),
    externalId: z.string().min(1).optional(),
    personId: z.string().min(1),
    personName: z.string().min(1).optional(),
    confidence: z.number().min(0).max(1).optional(),
    capturedAt: z.string().min(1).optional(),
    cameraId: z.string().min(1).optional(),
    cameraName: z.string().min(1).optional(),
    zoneId: z.string().min(1).optional(),
    siteId: z.string().min(1).optional(),
    frameUrl: z.string().url().optional(),
    snippetUrl: z.string().url().optional(),
    description: z.string().min(1).optional(),
  })
  .passthrough();

export const ForensicsCallbackSchema = z
  .object({
    searchId: IdSchema,
    taskId: z.string().min(1).optional(),
    opId: z.string().min(1).optional(),
    job_id: z.string().min(1).optional(),
    status: z.enum(['queued', 'running', 'done', 'error']),
    results: z.array(ForensicsCallbackResultSchema).optional(),
    error: z.string().min(1).optional(),
    text: z.string().min(1).optional(),
  })
  .passthrough()
  .refine(
    (value) => Boolean(value.taskId || value.opId || value.job_id),
    'taskId, opId, or job_id is required',
  );

export type ForensicsCallbackInput = z.infer<typeof ForensicsCallbackSchema>;
