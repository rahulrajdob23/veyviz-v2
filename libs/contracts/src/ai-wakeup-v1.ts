import { z } from 'zod';
import { AiScopeKindSchema } from './ai-scope-v1';

/** Additive target contract. No route, broker ACL, provider or installed-box qualification implied. */
export const AI_WAKE_CONTRACT_STATUS = 'TARGET_NOT_DEPLOYED' as const;
export const AI_WAKE_MAX_BYTES = 2048;
export const AI_WAKE_MQTT_OPTIONS = Object.freeze({ qos: 1 as const, retain: false as const });
export const AiRouteIdSchema = z
  .string()
  .min(1)
  .max(180)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const instant = z.string().datetime({ offset: true });
const opaque = z.string().min(1).max(2048);
export const AiSyncFamilySchema = z.enum(['topology', 'watchlist', 'observation_configuration']);

const routing = {
  tenantId: AiRouteIdSchema,
  connectorAgentId: AiRouteIdSchema,
  serviceClientId: AiRouteIdSchema,
};
export const AiWakeRouteSchema = z.object(routing).strict();
export const AiConnectorAssociationSchema = z
  .object({
    ...routing,
    associationVersion: revision,
    enabled: z.boolean(),
  })
  .strict();
export type AiConnectorAssociation = z.infer<typeof AiConnectorAssociationSchema>;
/** Topology wake routing is owner-maintained independently of AI job admission. */
export const TopologySyncBindingSchema = z.object({
  connectorDeviceId: AiRouteIdSchema,
  connectorAgentId: AiRouteIdSchema,
  cameraRefs: z.array(AiRouteIdSchema).min(1).max(10000)
    .refine((refs) => new Set(refs).size === refs.length, 'duplicate topology camera'),
}).strict();
export const TopologySyncBindingChangeSchema = z.discriminatedUnion('action', [
  TopologySyncBindingSchema.extend({
    action: z.literal('enable'),
    expectedAssociationVersion: revision,
  }).strict(),
  z.object({ action: z.literal('unlink'), expectedAssociationVersion: revision }).strict(),
  z.object({ action: z.literal('select-transport'), transport: z.enum(['webhook', 'mqtt']),
    expectedAssociationVersion: revision }).strict(),
]);
/** Current owner-validated ACL projection; never accept raw service-client assignments here. */
export const AiWakeRuntimeAssociationSchema = z
  .object({
    ...routing,
    connectorDeviceId: AiRouteIdSchema,
    associationVersion: revision,
    enabled: z.literal(true),
    family: z.enum(['topology', 'watchlist']).optional(), // Omitted preserves the AI-job projection.
  })
  .strict();
export type AiWakeRuntimeAssociation = z.infer<typeof AiWakeRuntimeAssociationSchema>;
export const AiWakeRuntimeSnapshotSchema = z
  .object({
    aiWakeAssociations: z.array(AiWakeRuntimeAssociationSchema).max(10000),
  })
  .strict()
  .refine(
    (value) =>
      new Set(value.aiWakeAssociations.map((row) => `${row.tenantId}:${row.serviceClientId}:${row.family ?? 'jobs'}`))
        .size === value.aiWakeAssociations.length,
    'duplicate AI runtime association',
  );
const noticeBase = {
  schemaVersion: z.literal('veyviz.ai-wake.v1'),
  noticeId: AiRouteIdSchema,
  ...routing,
  associationVersion: revision,
  createdAt: instant,
  expiresAt: instant,
};
export const AiWakeNoticeSchema = z
  .discriminatedUnion('kind', [
    z.object({ ...noticeBase, kind: z.literal('ai.jobs.available') }).strict(),
    z
      .object({ ...noticeBase, kind: z.literal('ai.sync.changed'), family: AiSyncFamilySchema })
      .strict(),
  ])
  .refine((v) => Date.parse(v.expiresAt) > Date.parse(v.createdAt), {
    message: 'notice expiry must follow creation',
    path: ['expiresAt'],
  });
export type AiWakeNotice = z.infer<typeof AiWakeNoticeSchema>;

export function buildAiWakeTopic(route: z.infer<typeof AiWakeRouteSchema>): string {
  const v = AiWakeRouteSchema.parse(route);
  return `tenants/${v.tenantId}/agents/${v.connectorAgentId}/ai-notices/${v.serviceClientId}`;
}

export function parseAiWakeTopic(topic: string): z.infer<typeof AiWakeRouteSchema> | null {
  const parts = topic.split('/');
  if (
    parts.length !== 6 ||
    parts[0] !== 'tenants' ||
    parts[2] !== 'agents' ||
    parts[4] !== 'ai-notices'
  )
    return null;
  const parsed = AiWakeRouteSchema.safeParse({
    tenantId: parts[1],
    connectorAgentId: parts[3],
    serviceClientId: parts[5],
  });
  return parsed.success ? parsed.data : null;
}

/** Input must come from the current trusted association store, never notice JSON or MQTT user properties. */
export function validateAiWakeNotice(input: {
  topic: string;
  payload: string | Uint8Array;
  currentAssociation: AiConnectorAssociation;
  nowMs: number;
}): AiWakeNotice {
  if (!Number.isFinite(input.nowMs)) throw new Error('invalid validation time');
  const bytes =
    typeof input.payload === 'string' ? new TextEncoder().encode(input.payload) : input.payload;
  if (bytes.byteLength > AI_WAKE_MAX_BYTES) throw new Error('notice exceeds byte limit');
  const notice = AiWakeNoticeSchema.parse(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
  );
  const current = AiConnectorAssociationSchema.parse(input.currentAssociation);
  const topic = parseAiWakeTopic(input.topic);
  if (
    !topic ||
    !current.enabled ||
    notice.associationVersion !== current.associationVersion ||
    (Object.keys(routing) as (keyof typeof routing)[]).some(
      (key) => notice[key] !== current[key] || topic[key] !== current[key],
    )
  ) {
    throw new Error('notice does not match current enabled association');
  }
  if (Date.parse(notice.createdAt) > input.nowMs || Date.parse(notice.expiresAt) <= input.nowMs) {
    throw new Error('notice outside valid time window');
  }
  return notice;
}

/** Broker enforcement remains mandatory; this policy never authenticates a self-reported principal. */
export function isAiWakeTopicAuthorized(input: {
  action: 'publish' | 'subscribe';
  principal:
    | { kind: 'hub_publisher'; allowedTopics: readonly string[] }
    | { kind: 'connector'; tenantId: string; connectorAgentId: string };
  topic: string;
  currentAssociation: AiConnectorAssociation;
}): boolean {
  const association = AiConnectorAssociationSchema.safeParse(input.currentAssociation);
  if (!association.success || !association.data.enabled) return false;
  const expected = buildAiWakeTopic(
    AiWakeRouteSchema.parse({
      tenantId: association.data.tenantId,
      connectorAgentId: association.data.connectorAgentId,
      serviceClientId: association.data.serviceClientId,
    }),
  );
  if (input.topic !== expected) return false;
  return input.principal.kind === 'hub_publisher'
    ? input.action === 'publish' && input.principal.allowedTopics.includes(expected)
    : input.principal.kind === 'connector' &&
        input.action === 'subscribe' &&
        input.principal.tenantId === association.data.tenantId &&
        input.principal.connectorAgentId === association.data.connectorAgentId;
}

/** Manifest-selected IPC only. Wire notice has no path, URL, credentials or executable payload. */
export const AiLocalRelayManifestSchema = z
  .object({
    schemaVersion: z.literal('veyviz.ai-local-relay.v1.target'),
    association: AiConnectorAssociationSchema,
    transport: z.enum(['unix_domain_socket', 'windows_named_pipe', 'authenticated_loopback']),
    endpointRef: AiRouteIdSchema,
    allowedPeerRef: AiRouteIdSchema,
    accessControlRequired: z.literal(true),
  })
  .strict();

/** Authenticated HTTPS context supplied by the machine guard, never parsed from request body. */
export const AiWorkerIdentitySchema = z
  .object({
    kind: z.literal('service_client'),
    tenantId: AiRouteIdSchema,
    serviceClientId: AiRouteIdSchema,
    installationRef: AiRouteIdSchema,
    sessionEpoch: revision,
  })
  .strict();
export const AiJobClaimRequestSchema = z
  .object({
    waitSeconds: z.number().int().min(0).max(30),
    maxJobs: z.number().int().min(1).max(32),
    availableSlots: z
      .record(AiRouteIdSchema, z.number().int().min(0).max(32))
      .refine(
        (v) => Object.keys(v).length > 0 && Object.keys(v).length <= 64,
        'bounded capabilities required',
      ),
    installationRef: AiRouteIdSchema,
    sessionEpoch: revision,
  })
  .strict()
  .refine((v) => Object.values(v.availableSlots).reduce((a, b) => a + b, 0) >= v.maxJobs, {
    message: 'claim exceeds available slots',
    path: ['maxJobs'],
  });
export type AiJobClaimRequest = z.infer<typeof AiJobClaimRequestSchema>;
export const AiJobLeaseRequestSchema = z
  .object({
    leaseToken: opaque,
    leaseEpoch: revision,
    installationRef: AiRouteIdSchema,
    sessionEpoch: revision,
  })
  .strict();
export const AiJobRejectRequestSchema = AiJobLeaseRequestSchema.extend({
  reason: z.enum([
    'unavailable',
    'not_supported',
    'source_unavailable',
    'capacity',
    'configuration_unavailable',
  ]),
}).strict();

export const AiObservedIntervalSchema = z
  .object({ from: instant, to: instant })
  .strict()
  .refine((v) => Date.parse(v.from) <= Date.parse(v.to), 'interval must be ordered');
export const AiResultBindingSchema = z
  .object({
    ...routing,
    associationVersion: revision,
    jobId: AiRouteIdSchema,
    cameraRef: AiRouteIdSchema,
    scopeRef: AiRouteIdSchema,
    scopeKind: AiScopeKindSchema.optional(),
    subjectRef: AiRouteIdSchema.optional(),
    sourceEpoch: AiRouteIdSchema,
    configurationRevision: AiRouteIdSchema,
    recipeVersion: AiRouteIdSchema,
    providerVersion: AiRouteIdSchema,
    modelGeneration: AiRouteIdSchema,
  })
  .strict();
export type AiResultBinding = z.infer<typeof AiResultBindingSchema>;
export const AiJobResultBoundarySchema = z
  .object({
    schemaVersion: z.literal('veyviz.ai-job-result-boundary.v1.target'),
    resultId: AiRouteIdSchema,
    binding: AiResultBindingSchema,
    lease: AiJobLeaseRequestSchema,
    status: z.enum(['completed', 'unavailable']),
    observedInterval: AiObservedIntervalSchema,
    completeThrough: instant,
    coverageState: z.enum(['complete', 'partial', 'unavailable']),
    evidenceRefs: z.array(AiRouteIdSchema).max(64),
    unavailableReason: AiRouteIdSchema.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const through = Date.parse(v.completeThrough);
    if (
      through < Date.parse(v.observedInterval.from) ||
      through > Date.parse(v.observedInterval.to)
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['completeThrough'],
        message: 'complete-through outside observed interval',
      });
    if (v.coverageState === 'complete' && through !== Date.parse(v.observedInterval.to))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['coverageState'],
        message: 'complete coverage requires entire interval',
      });
    if ((v.status === 'unavailable' || v.coverageState === 'unavailable') && !v.unavailableReason)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['unavailableReason'],
        message: 'unavailability requires reason',
      });
    if (v.status === 'completed' && v.coverageState === 'unavailable')
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['status'],
        message: 'unavailable coverage cannot complete work',
      });
  });
/** Capability-specific facts remain under their existing owner validator; this validates shared provenance only. */
export function assertAiResultBinding(actual: unknown, expected: AiResultBinding): AiResultBinding {
  const parsed = AiResultBindingSchema.parse(actual);
  const required = AiResultBindingSchema.parse(expected);
  if (
    (Object.keys(required) as (keyof AiResultBinding)[]).some(
      (key) => parsed[key] !== required[key],
    ) ||
    parsed.subjectRef !== required.subjectRef
  )
    throw new Error('AI result provenance mismatch');
  return parsed;
}

export const AiConfigurationReadRequestSchema = z
  .object({
    family: AiSyncFamilySchema,
    cursor: opaque.optional(), // Omitted means authorized snapshot. Opaque cursors cannot be incremented.
    limit: z.number().int().min(1).max(1000),
  })
  .strict();
export const AiConfigurationAppliedRequestSchema = z
  .object({
    ...routing,
    associationVersion: revision,
    family: AiSyncFamilySchema,
    revision: AiRouteIdSchema,
    cursor: opaque,
    status: z.enum(['applied', 'rejected']),
    reason: AiRouteIdSchema.optional(),
  })
  .strict()
  .refine((v) => v.status !== 'rejected' || Boolean(v.reason), 'rejection requires reason');

export const AiReadinessObservationSchema = z
  .object({
    state: z.enum(['ready', 'waiting', 'unavailable', 'unknown']),
    observedAt: instant.nullable(),
    staleAfterMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    reason: AiRouteIdSchema.optional(),
  })
  .strict()
  .refine(
    (v) => v.state !== 'ready' || v.observedAt !== null,
    'readiness requires observation time',
  );
export const AiAssignmentReadinessSchema = z
  .object({
    association: AiConnectorAssociationSchema,
    connector: AiReadinessObservationSchema,
    mqttSubscription: AiReadinessObservationSchema,
    localRelay: AiReadinessObservationSchema,
    aiWorker: AiReadinessObservationSchema,
    cameraInput: AiReadinessObservationSchema,
    appliedConfiguration: AiReadinessObservationSchema,
    result: AiReadinessObservationSchema,
    evidence: AiReadinessObservationSchema,
    pendingJobs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    effectiveMode: z.enum(['mqtt_wakeup', 'https_fallback', 'unavailable']),
  })
  .strict();

/** Generic durable job contract; capability facts still require the existing owner validator. */
export const AiInboxRequestSchema = z
  .object({
    schemaVersion: z.literal('veyviz.ai-job.v1.target'),
    requestId: AiRouteIdSchema,
    kind: z.enum(['observation_analysis', 'read_investigation']),
    binding: AiResultBindingSchema,
    capability: AiRouteIdSchema,
    requestedInterval: AiObservedIntervalSchema,
    createdAt: instant,
    deadlineAt: instant,
    priority: z.number().int().min(0).max(10),
    costBudget: z.object({ maxRuntimeMs: z.number().int().min(1).max(3_600_000) }).strict(),
    requester: z
      .object({
        owner: z.enum(['alerts', 'forensics', 'topology']),
        referenceId: AiRouteIdSchema,
        generation: revision,
      })
      .strict(),
  })
  .strict()
  .refine(
    (v) => Date.parse(v.createdAt) < Date.parse(v.deadlineAt),
    'deadline must follow creation',
  );
export type AiInboxRequest = z.infer<typeof AiInboxRequestSchema>;
export type AiWorkerIdentity = z.infer<typeof AiWorkerIdentitySchema>;
export type AiWorkerLease = z.infer<typeof AiJobLeaseRequestSchema>;
export const AiInboxGrantSchema = z
  .object({
    association: AiConnectorAssociationSchema,
    installationRef: AiRouteIdSchema,
    sessionEpoch: revision,
    capabilities: z
      .record(AiRouteIdSchema, z.number().int().min(1).max(32))
      .refine(
        (v) => Object.keys(v).length > 0 && Object.keys(v).length <= 64,
        'bounded grant capabilities required',
      ),
    cameraRefs: z.array(AiRouteIdSchema).min(1).max(10000),
    scopeRefs: z.array(AiRouteIdSchema).min(1).max(10000),
    kinds: z
      .array(z.enum(['observation_analysis', 'read_investigation']))
      .min(1)
      .max(2),
  })
  .strict();
export type AiInboxGrant = z.infer<typeof AiInboxGrantSchema>;
export const AiInboxResultSchema = z
  .object({
    boundary: AiJobResultBoundarySchema,
    facts: z.unknown().refine((v) => v !== undefined, 'facts required'),
  })
  .strict();
export type AiInboxResult = z.infer<typeof AiInboxResultSchema>;

const aiWorkerMediaUrl = z
  .string()
  .trim()
  .url()
  .max(4096)
  .refine((value) => {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  }, 'AI media input must be an HTTPS URL without credentials');

/** Optional owner-authorized source material; wake notices and generic jobs never carry media. */
export const AiForensicsFaceSearchInputSchema = z
  .object({
    schemaVersion: z.literal('veyviz.forensics.face-search-input.v1'),
    source: z
      .object({
        type: z.literal('registered_recording'),
        recordingId: AiRouteIdSchema,
        cameraRef: AiRouteIdSchema,
        scopeRef: AiRouteIdSchema,
        scopeKind: AiScopeKindSchema,
        url: aiWorkerMediaUrl,
        interval: AiObservedIntervalSchema,
      })
      .strict(),
    subject: z
      .object({
        personRef: AiRouteIdSchema,
        faceUrl: aiWorkerMediaUrl,
        minimumConfidence: z.number().min(0).max(1),
      })
      .strict(),
  })
  .strict();
export type AiForensicsFaceSearchInput = z.infer<typeof AiForensicsFaceSearchInputSchema>;

/** A photo subject is fetched through the authenticated owner, not a public object URL. */
export const AiForensicsPhotoSearchInputSchema = z.object({
  schemaVersion: z.literal('veyviz.forensics.photo-search-input.v1'),
  source: AiForensicsFaceSearchInputSchema.shape.source,
  subject: z.object({
    photoSubjectRef: AiRouteIdSchema,
    objectVersion: z.string().min(1).max(2048),
    sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
    byteLength: z.number().int().positive().max(25 * 1024 * 1024),
    policyRevision: z.string().trim().min(1).max(500),
  }).strict(),
}).strict();
export type AiForensicsPhotoSearchInput = z.infer<typeof AiForensicsPhotoSearchInputSchema>;

export type AiClaimedJob = {
  schemaVersion: 'veyviz.ai-job.v1.target';
  jobId: string;
  kind: AiInboxRequest['kind'];
  binding: AiInboxRequest['binding'];
  capability: string;
  requestedInterval: AiInboxRequest['requestedInterval'];
  deadlineAt: string;
  costBudget: AiInboxRequest['costBudget'];
  lease: AiWorkerLease & { leaseUntil: string };
  /** Present only for owner-authorized capabilities that need source media. */
  input?: AiForensicsFaceSearchInput | AiForensicsPhotoSearchInput;
};
export const AiWorkerResolveRequestSchema = z
  .object({ tenantId: AiRouteIdSchema, identity: AiWorkerIdentitySchema })
  .strict()
  .refine((v) => v.tenantId === v.identity.tenantId, 'worker tenant mismatch');
export const AiSourceRequestAuthorizeSchema = z
  .object({ tenantId: AiRouteIdSchema, request: AiInboxRequestSchema })
  .strict()
  .refine((v) => v.tenantId === v.request.binding.tenantId, 'request tenant mismatch');
export const AiNoticeAuthorizeRequestSchema = z
  .object({ tenantId: AiRouteIdSchema, notice: AiWakeNoticeSchema })
  .strict()
  .refine((v) => v.tenantId === v.notice.tenantId, 'notice tenant mismatch');
