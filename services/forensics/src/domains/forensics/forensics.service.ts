import { ForensicsEvidenceNativeInitializeSchema, ForensicsEvidenceNativeIssuedSchema, ForensicsEvidenceNativeBeginCompleteSchema, ForensicsEvidenceNativeReceiptSchema } from '@veyviz/contracts';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { forensicsPhotoSearchSourceEpoch } from '../../services/forensics-ai-source';
import { z } from 'zod';
import {
  AiInboxRequestSchema,
  AiObservedIntervalSchema,
  AiRouteIdSchema,
  ForensicsEvidenceUploadRequestSchema,
  ForensicsEvidenceUploadLookupSchema,
  ForensicsEvidenceObjectMetadataSchema,
  type ForensicsEvidenceUploadGrant,
  type AiInboxRequest,
  type AiResolvedAssignmentRoute,
} from '@veyviz/contracts';
import { aggregateForensicsStatus, flattenForensicsResults } from '../../services/forensics.store';
import {
  ForensicsDispatchOutboxStore,
  type ForensicsDispatchRequest,
} from '../../orchestrator/forensics-outbox.store';
import {
  mapInternalTaskStatusToPublicStatus,
  normalizeInternalTaskStatus,
} from '../../orchestrator/forensics-state-machine';
import {
  ForensicsProcessorAdapterService,
  assertRecordingSourceUrl,
} from '../../services/processor-adapter.service';
import {
  buildForensicsCallbackHistoryItem,
  buildForensicsCallbackDedupeKey,
  normalizeForensicsCallbackEvent,
  normalizeForensicsCallbackResults,
  normalizeTaskError,
} from '../../callbacks/forensics-callback-event';
import {
  buildForensicsCallbackHistorySummary,
  buildForensicsSearchReadModel,
} from '../../read-models/forensics-read-model';
import {
  ForensicsCallbackSchema,
  ForensicsSearchRecordSchema,
  ForensicsSearchStartSchema,
  type ForensicsCallback,
  type ForensicsCallbackEvent,
  type ForensicsCallbackHistoryItem,
  type ForensicsSearchPerson,
  type ForensicsSearchReadModel,
  type ForensicsSearchRecord as SearchRecord,
  type ForensicsSearchTask,
  type ForensicsTaskLifecycleStatus,
} from '../../services/forensics.types';
import { requireInternalServiceJwt, type InternalMessage } from '../internal-service-jwt';
import { ForensicsPhotoSubjectOwner } from '../../services/forensics-photo-subject.owner';
import { ForensicsPhotoPolicyService } from '../../services/forensics-photo-policy.service';
import type { InternalServiceJwtClaims } from '../internal-service-jwt';
import type { TenantPurgeResult } from '@veyviz/contracts';
import { ForensicsStore, retryablePersonIds, retryablePhotoSubjectRef } from '../../services/forensics.store';
import { reserveEvidenceUpload, lookupEvidenceUpload, completeEvidenceUpload, assertUploadedCallbackEvidence, initializeEvidenceNativeUpload, issueEvidenceNativeUpload, beginEvidenceNativeCompletion, settleEvidenceNativeCompletion, evidenceNativeMetadata } from '../../services/forensics-evidence-upload';
import { AiInboxStore } from '../../services/ai-inbox.store';
import { ForensicsTenantPurgeService } from './forensics-tenant-purge.service';
import { ForensicsDependencyClient } from '../../dependencies/forensics-dependency.client';
import {
  ForensicsAiExecutionConfigInputSchema,
  ForensicsAiExecutionConfigService,
} from '../../services/forensics-ai-execution-config.service';
import { AiInboxRuntimeAuthority } from '../../services/ai-inbox.runtime';
import { configuredForensicsDispatchTarget, forensicsAiInboxEnabled } from '../../common/ai-service-deployment-mode';
import { ForensicsProcessorConfigService } from '../../services/processor-config.service';
import {
  ForensicsOwnerFacade,
  type ForensicsPrincipalContext,
  type ForensicsPublicProjection,
} from './forensics-owner.facade';

export const FORENSICS_AI_FACE_SEARCH_CONFIGURATION_READER =
  'FORENSICS_AI_FACE_SEARCH_CONFIGURATION_READER';

const ForensicsAiReferenceSchema = AiRouteIdSchema;

export const ForensicsAiFaceSearchConfigurationSchema = z
  .object({
    tenantId: ForensicsAiReferenceSchema,
    serviceClientId: ForensicsAiReferenceSchema,
    recordingId: ForensicsAiReferenceSchema,
    cameraRef: ForensicsAiReferenceSchema,
    scopeKind: z.enum(['site', 'zone']),
    scopeRef: ForensicsAiReferenceSchema,
    subjectRef: ForensicsAiReferenceSchema,
    sourceEpoch: ForensicsAiReferenceSchema,
    configurationRevision: ForensicsAiReferenceSchema,
    recipeVersion: ForensicsAiReferenceSchema,
    providerVersion: ForensicsAiReferenceSchema,
    modelGeneration: ForensicsAiReferenceSchema,
    executionMode: z.enum(['live', 'mock']),
    requestedInterval: AiObservedIntervalSchema,
  })
  .strict();

export type ForensicsAiFaceSearchConfiguration = z.infer<
  typeof ForensicsAiFaceSearchConfigurationSchema
>;

export type ForensicsAiFaceSearchConfigurationQuery = Pick<
  ForensicsAiFaceSearchConfiguration,
  | 'tenantId'
  | 'serviceClientId'
  | 'recordingId'
  | 'cameraRef'
  | 'scopeKind'
  | 'scopeRef'
  | 'subjectRef'
> & { searchId: string; taskId: string; faceAttachmentId: string; faceUrl: string };

export interface ForensicsAiFaceSearchConfigurationReader {
  readCommitted(
    query: ForensicsAiFaceSearchConfigurationQuery,
  ): Promise<ForensicsAiFaceSearchConfiguration>;
  readRevision(
    query: ForensicsAiFaceSearchConfigurationQuery,
    configurationRevision: string,
  ): Promise<ForensicsAiFaceSearchConfiguration>;
}

/** No configuration owner is wired in this deployment; never invent revision values. */
export const unconfiguredForensicsAiFaceSearchConfigurationReader: ForensicsAiFaceSearchConfigurationReader =
  {
    async readCommitted() {
      throw new ServiceUnavailableException(
        'Forensics AI submission requires committed recipe, provider, model and configuration revisions',
      );
    },
    async readRevision() {
      throw new ServiceUnavailableException(
        'Forensics AI submission requires committed recipe, provider, model and configuration revisions',
      );
    },
  };

type StartSearchMessage = InternalMessage & {
  body?: unknown;
  requestId?: string;
  sourceIp?: string;
};

type SearchLookupMessage = InternalMessage & {
  id?: string;
  mediaPath?: unknown;
  searchId?: string;
  body?: { searchId?: string };
  authContext?: ForensicsPrincipalContext;
  sourceIp?: string;
  requestId?: string;
};

type CallbackMessage = InternalMessage & {
  body?: unknown;
  authContext?: ForensicsPrincipalContext;
  sourceIp?: string;
  requestId?: string;
};

type SearchMutationMessage = InternalMessage & {
  id?: string;
  body?: unknown;
  authContext?: ForensicsPrincipalContext;
  sourceIp?: string;
  requestId?: string;
};

const CancelSearchBodySchema = z.object({ reason: z.string().trim().min(1).max(500).optional() }).strict();
const RetrySearchBodySchema = z.object({ retryKey: z.string().trim().min(1).max(128) }).strict();

type TenantPurgeMessage = InternalMessage & {
  purgeId?: string;
};

type ExecutionConfigMessage = InternalMessage & {
  serviceClientId?: string;
  body?: unknown;
};

const ForensicsSiteSummaryQuerySchema = z
  .object({
    siteRef: z.string().trim().min(1).max(180),
    cameraRefs: z
      .array(ForensicsAiReferenceSchema)
      .max(100)
      .refine((values) => new Set(values).size === values.length, 'cameraRefs must be unique'),
    from: z.string().datetime({ offset: true }),
    to: z.string().datetime({ offset: true }),
  })
  .strict();

type ForensicsSiteSummaryMessage = InternalMessage & {
  siteRef?: string;
  cameraRefs?: string[];
  from?: string;
  to?: string;
};

@Injectable()
export class ForensicsDomainService {
  private readonly logger = new Logger(ForensicsDomainService.name);
  constructor(
    private readonly store: ForensicsStore,
    private readonly processor: ForensicsProcessorAdapterService,
    private readonly dispatchOutbox: ForensicsDispatchOutboxStore,
    private readonly facade: ForensicsOwnerFacade,
    private readonly tenantPurge: ForensicsTenantPurgeService,
    @Optional()
    private readonly executionConfig?: ForensicsAiExecutionConfigService,
    @Optional()
    @Inject(AiInboxRuntimeAuthority)
    private readonly aiInboxAuthority?: Pick<AiInboxRuntimeAuthority, 'resolveRequestAssignment'>,
    @Optional()
    @Inject(FORENSICS_AI_FACE_SEARCH_CONFIGURATION_READER)
    private readonly aiFaceSearchConfigurationReader?: ForensicsAiFaceSearchConfigurationReader,
    @Optional()
    @Inject(ForensicsDependencyClient)
    private readonly dependencyClient?: ForensicsDependencyClient,
    @Optional()
    private readonly aiInboxStore?: AiInboxStore,
    @Optional() private readonly photoSubjectOwner?: ForensicsPhotoSubjectOwner,
    @Optional() private readonly photoPolicy?: ForensicsPhotoPolicyService,
    @Optional() private readonly processorConfig?: ForensicsProcessorConfigService,
  ) {}

  async photoSubject(payload: CallbackMessage, operation: 'reserve' | 'lookup' | 'initialize' | 'issued' | 'begin-complete' | 'settle' | 'approve' | 'ready' | 'revoke' | 'begin-revoke' | 'settle-abort' | 'settle-revoke') {
    const claims = await requireInternalServiceJwt(payload, { expectedPurpose: `forensics.photo-subject.${operation}` });
    const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
    this.rejectPrincipalMismatch(payload.authContext, principal);
    if (principal.principalType !== 'user') throw new ForbiddenException('Photo subject requires a human principal');
    if (!this.photoSubjectOwner) throw new ServiceUnavailableException('Photo subject owner is unavailable');
    const context = { tenantId, principal, sourceIp: payload.sourceIp, requestId: payload.requestId };
    if (operation === 'reserve') return { data: await this.photoSubjectOwner.reserve(payload.body, context) };
    const body = z.object({ subjectRef: z.string().min(1).max(180), attemptId: z.string().uuid().optional(),
      operationId: z.string().uuid().optional(), session: z.unknown().optional(), receipt: z.unknown().optional(),
      verified: z.object({ version: z.string().min(1).max(2048), sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/) }).strict().optional(),
      proof: z.unknown().optional() }).strict().parse(payload.body);
    switch (operation) {
      case 'lookup': return { data: await this.photoSubjectOwner.lookup(body.subjectRef, context) };
      case 'initialize': return { data: await this.photoSubjectOwner.initialize(body.subjectRef, z.string().uuid().parse(body.attemptId), context) };
      case 'issued': return { data: await this.photoSubjectOwner.issued(body.subjectRef, z.string().uuid().parse(body.attemptId), body.session, context) };
      case 'begin-complete': return { data: await this.photoSubjectOwner.beginCompletion(body.subjectRef, z.string().uuid().parse(body.operationId), context) };
      case 'settle': return { data: await this.photoSubjectOwner.settleNative(body.subjectRef, z.string().uuid().parse(body.operationId), body.receipt, context) };
      case 'approve': return { data: await this.photoSubjectOwner.approve(body.subjectRef, z.string().uuid().parse(body.operationId), z.object({ version: z.string().min(1), sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/) }).parse(body.verified), context) };
      case 'ready': return { data: await this.photoSubjectOwner.readReady(body.subjectRef, context) };
      case 'revoke': return { data: await this.photoSubjectOwner.revoke(body.subjectRef, context) };
      case 'begin-revoke': return { data: await this.photoSubjectOwner.beginRevocation(body.subjectRef, z.string().uuid().parse(body.operationId), context) };
      case 'settle-abort': return { data: await this.photoSubjectOwner.settleAbort(body.subjectRef, z.string().uuid().parse(body.operationId), body.receipt, context) };
      case 'settle-revoke': return { data: await this.photoSubjectOwner.settleRevocation(body.subjectRef, body.proof, context) };
    }
  }

  async revisePhotoPolicy(payload: CallbackMessage) {
    const claims = await requireInternalServiceJwt(payload, { expectedPurpose: 'forensics.photo-policy.revise' });
    const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
    this.rejectPrincipalMismatch(payload.authContext, principal);
    if (principal.principalType !== 'user') throw new ForbiddenException('Photo policy requires a human administrator');
    if (!this.photoPolicy) throw new ServiceUnavailableException('Photo policy owner is unavailable');
    return { data: await this.photoPolicy.revise(tenantId, principal.sub, payload.body) };
  }

  async getAiExecutionConfig(payload: ExecutionConfigMessage) {
    const claims = await requireInternalServiceJwt(payload, {
      expectedPurpose: 'forensics.execution-config.current.get',
    });
    const { tenantId } = this.bindVerifiedContext(payload, claims);
    return {
      data: await this.requireExecutionConfigService().getCurrent(
        tenantId,
        this.requireServiceClientId(payload),
      ),
    };
  }

  async reviseAiExecutionConfig(payload: ExecutionConfigMessage) {
    const claims = await requireInternalServiceJwt(payload, {
      expectedPurpose: 'forensics.execution-config.revise',
    });
    const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
    return {
      data: await this.requireExecutionConfigService().revise(
        tenantId,
        this.requireServiceClientId(payload),
        ForensicsAiExecutionConfigInputSchema.parse(payload.body),
        principal.sub,
      ),
    };
  }

  async revokeAiExecutionConfig(payload: ExecutionConfigMessage) {
    const claims = await requireInternalServiceJwt(payload, {
      expectedPurpose: 'forensics.execution-config.revoke',
    });
    const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
    return {
      data: await this.requireExecutionConfigService().revoke(
        tenantId,
        this.requireServiceClientId(payload),
        principal.sub,
      ),
    };
  }

  async reportSiteSummary(payload: ForensicsSiteSummaryMessage) {
    const claims = await requireInternalServiceJwt(payload, {
      expectedPurpose: 'forensics.report.site-summary',
    });
    const { tenantId } = this.bindVerifiedContext(payload, claims);
    const query = ForensicsSiteSummaryQuerySchema.parse({
      siteRef: payload.siteRef,
      cameraRefs: payload.cameraRefs,
      from: payload.from,
      to: payload.to,
    });
    const from = new Date(query.from);
    const to = new Date(query.to);
    const span = to.getTime() - from.getTime();
    if (span <= 0 || span > 366 * 24 * 60 * 60 * 1000) {
      throw new BadRequestException('Forensics summary interval must be within 366 days');
    }
    await this.assertSummaryScopeExists(tenantId, query.siteRef, query.cameraRefs);
    return {
      data: await this.store.getSiteSummary({
        tenantId,
        siteRef: query.siteRef,
        cameraRefs: query.cameraRefs,
        from: from.toISOString(),
        to: to.toISOString(),
      }),
    };
  }

  async startSearch(payload: StartSearchMessage): Promise<{ data: ForensicsPublicProjection }> {
    const claims = await requireInternalServiceJwt(payload, {
      expectedPurpose: 'forensics.searches.start',
    });
    const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
    const photo = z.object({ request: z.object({ photoSubjectRef: z.string().min(1).max(180),
      source: z.object({ type: z.literal('recording'), recordingId: z.string().min(1).max(180) }).passthrough() }).strict() }).strict().safeParse(payload.body);
    if (photo.success) {
      return this.createPhotoSearch(photo.data.request, payload, tenantId, principal);
    }
    return this.createSearch(payload, tenantId, principal);
  }

  private async createPhotoSearch(input: { photoSubjectRef: string; source: { type: 'recording'; recordingId: string; [key: string]: unknown } },
    payload: StartSearchMessage, tenantId: string, principal: ForensicsPrincipalContext,
    retry?: { predecessorId: string; retryKey: string; actorId: string }): Promise<{ data: ForensicsPublicProjection }> {
    if (principal.principalType !== 'user' || !this.photoSubjectOwner || !this.executionConfig || !this.aiInboxAuthority || !this.dependencyClient ||
        !forensicsAiInboxEnabled())
      throw new ServiceUnavailableException('Photo search capability is unavailable');
    const subject = await this.photoSubjectOwner.authorizeSearch(input.photoSubjectRef, input.source.recordingId,
      { tenantId, principal, sourceIp: payload.sourceIp, requestId: payload.requestId });
    if (!subject.receipt || !subject.verifiedSha256) throw new ConflictException('Photo subject is unavailable');
    const reply = await this.dependencyClient.send<{ data?: Record<string, unknown> }>('recordings.get',
      { tenantId, id: input.source.recordingId, allowedCameraIds: [subject.request.cameraId] });
    const recording = reply.data;
    if (!recording || recording.tenantId !== tenantId || recording.id !== input.source.recordingId ||
        recording.cameraId !== subject.request.cameraId || recording.hasMedia !== true || typeof recording.vaultKey !== 'string' || !recording.vaultKey.trim())
      throw new NotFoundException('Recording is unavailable');
    const siteId = typeof recording.siteId === 'string' && recording.siteId ? recording.siteId : undefined;
    const zoneId = typeof recording.zoneId === 'string' && recording.zoneId ? recording.zoneId : undefined;
    const scopeRef = siteId ?? zoneId, scopeKind = siteId ? 'site' : 'zone';
    if (!scopeRef || ['cameraId', 'siteId', 'zoneId'].some(key => input.source[key] !== undefined && input.source[key] !== recording[key]))
      throw new ForbiddenException('Recording scope does not match the request');
    const from = recording.tStart, to = recording.tEnd;
    if (typeof from !== 'number' || typeof to !== 'number' || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from <= 0 || from >= to)
      throw new ServiceUnavailableException('Recording interval is unavailable');
    const assignment = await this.aiInboxAuthority.resolveRequestAssignment({ tenantId, cameraRef: subject.request.cameraId,
      scopeKind, scopeRef, capability: 'forensics.photo_subject_search.v1', kind: 'read_investigation' });
    if (assignment.tenantId !== tenantId) throw new ForbiddenException('Photo assignment tenant mismatch');
    const delivery = this.deliveryPin(assignment);
    if (assignment.aiDelivery ? assignment.aiDelivery.mode !== 'mqtt' : configuredForensicsDispatchTarget() !== 'ai_inbox')
      throw new ServiceUnavailableException('Photo search capability is unavailable for this delivery route');
    const config = await this.executionConfig.readCurrentPhotoCapability(tenantId, assignment.serviceClientId);
    if (!config.photoMaxRuntimeMs) throw new ServiceUnavailableException('Photo runtime budget is unavailable');
    const now = new Date(), nowIso = now.toISOString(), searchId = this.store.createSearchId(), taskId = randomUUID();
    if (now.getTime() + config.photoMaxRuntimeMs > Math.min(subject.authority.retentionUntil, subject.authority.authorizationValidUntil))
      throw new ServiceUnavailableException('Photo authorization expires before the configured search budget');
    const interval = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
    const source = { type: 'recording' as const, recordingId: input.source.recordingId, cameraId: subject.request.cameraId,
      siteId, zoneId, recordingInterval: { ...interval, basis: 'recordings_owner' as const } };
    const search = ForensicsSearchRecordSchema.parse({ id: searchId, tenantId, status: 'queued', createdAt: nowIso, updatedAt: nowIso,
      requestId: payload.requestId, predecessorSearchId: retry?.predecessorId, source, requestedBy: principal, people: [],
      tasks: [{ taskId, subjectRef: subject.request.subjectRef, target: 'ai_inbox', status: 'queued', submittedAt: nowIso, updatedAt: nowIso }], results: [], errors: [] });
    const aiRequest = AiInboxRequestSchema.parse({ schemaVersion: 'veyviz.ai-job.v1.target', requestId: `forensics-${taskId}`,
      kind: 'read_investigation', binding: { tenantId, serviceClientId: assignment.serviceClientId,
        connectorAgentId: assignment.connectorAgentId, associationVersion: assignment.associationVersion, jobId: taskId,
        cameraRef: subject.request.cameraId, scopeRef, scopeKind, subjectRef: subject.request.subjectRef,
        sourceEpoch: forensicsPhotoSearchSourceEpoch(recording, { subjectRef: subject.request.subjectRef, version: subject.receipt.version,
          sha256: subject.verifiedSha256, policyRevision: subject.authority.policyRevision }),
        configurationRevision: String(config.revision), recipeVersion: config.recipeRef, providerVersion: config.providerRef, modelGeneration: config.modelRef },
      capability: 'forensics.photo_subject_search.v1', requestedInterval: interval, createdAt: nowIso,
      deadlineAt: new Date(now.getTime() + config.photoMaxRuntimeMs).toISOString(), priority: 1,
      costBudget: { maxRuntimeMs: config.photoMaxRuntimeMs }, requester: { owner: 'forensics', referenceId: searchId, generation: 1 } });
    const saved = await this.dispatchOutbox.persistSearchAndDispatches(search, [{ target: 'ai_inbox', subjectKind: 'photo',
      subjectRef: subject.request.subjectRef, tenantId, searchId, taskId, source, requestId: payload.requestId, aiRequest,
      ...(delivery ? { delivery } : {}) }], retry);
    if (saved.id !== searchId) return { data: { ...this.facade.project(saved), canRetry: await this.store.canRetrySearch(saved) } };
    await this.facade.recordPolicyAudit({ tenantId, principal, action: 'forensics.search.start', sourceIp: payload.sourceIp,
      requestId: payload.requestId, context: { searchId, sourceType: 'recording' } });
    await this.facade.publishSearch(saved).catch(() => this.logger.debug(`forensics realtime publish dropped searchId=${saved.id}`));
    return { data: { ...this.facade.project(saved), canRetry: await this.store.canRetrySearch(saved) } };
  }

  private async createSearch(payload: StartSearchMessage, tenantId: string, principal: ForensicsPrincipalContext,
    retry?: { predecessorId: string; retryKey: string; actorId: string }): Promise<{ data: ForensicsPublicProjection }> {
    const rawBody = payload.body;
    const legacyTarget = configuredForensicsDispatchTarget();
    this.rejectPrincipalMismatch(extractStartPrincipal(rawBody), principal);
    const body = await this.prepareStartRequest(rawBody, tenantId, principal, payload);
    const source = body.source;
    let assignment: AiResolvedAssignmentRoute | null | undefined;
    if (source.type === 'recording' && source.cameraId && (source.siteId || source.zoneId) && this.aiInboxAuthority) {
      const lookup = { tenantId, cameraRef: source.cameraId, scopeKind: source.siteId ? 'site' : 'zone',
        scopeRef: source.siteId ?? source.zoneId, capability: 'forensics.face_search.v1', kind: 'read_investigation' };
      assignment = legacyTarget === 'processor'
        ? await this.aiInboxAuthority.resolveRequestAssignment(lookup, true)
        : await this.aiInboxAuthority.resolveRequestAssignment(lookup);
      if (assignment && assignment.tenantId !== tenantId)
        throw new ForbiddenException('AI assignment tenant does not match the committed search');
    }
    const delivery = this.deliveryPin(assignment);
    const target = assignment?.aiDelivery
      ? assignment.aiDelivery.mode === 'mqtt' ? 'ai_inbox' : 'processor'
      : legacyTarget;
    if (target === 'ai_inbox' && !forensicsAiInboxEnabled())
      throw new ServiceUnavailableException('Forensics AI Inbox delivery is unavailable');
    this.assertDispatchSourceAllowed(source, target);
    const searchId = this.store.createSearchId();
    const nowIso = new Date().toISOString();
    const search: SearchRecord = ForensicsSearchRecordSchema.parse({
      id: searchId,
      tenantId,
      status: 'queued',
      createdAt: nowIso,
      updatedAt: nowIso,
      requestId: body.requestId ?? payload.requestId,
      predecessorSearchId: retry?.predecessorId,
      source: body.source,
      requestedBy: body.requestedBy,
      people: body.people,
      tasks: body.people.map((person) => ({ ...this.buildTask(person, nowIso), target })),
      results: [],
      errors: [],
    });

    if (target === 'processor' && !this.processor.isEnabled()) {
      throw new ServiceUnavailableException(
        'Forensics processor integration is not configured yet.',
      );
    }

    const callbackUrl = target === 'processor' ? this.processor.buildCallbackUrl() : undefined;
    let processorDelivery: Extract<ForensicsDispatchRequest, { target: 'processor' }>['delivery'];
    if (target === 'processor' && delivery) {
      if (!this.processorConfig) throw new ServiceUnavailableException('Forensics processor configuration is unavailable');
      const endpoint = await this.processorConfig.requireAssignedEndpoint(tenantId, delivery.clientId);
      processorDelivery = { ...delivery, endpointVersion: endpoint.version };
    }
    const dispatchRequests: ForensicsDispatchRequest[] = await Promise.all(
      search.people.map(async (person, index) => {
        const task = search.tasks[index];
        if (!task) throw new Error('Forensics search task is missing for a selected person');
        const common = {
          searchId: search.id,
          taskId: task.taskId,
          tenantId,
          source: body.source,
          person,
          requestId: body.requestId ?? payload.requestId,
        };
        if (target === 'processor') {
          task.assignedCallbackClientId = delivery?.clientId ?? this.facade.configuredCallbackClient(tenantId);
          task.callbackAssignmentVersion = 1;
          return {
            ...common,
            target,
            callbackUrl: callbackUrl!,
            ...(processorDelivery ? { delivery: processorDelivery } : {}),
          };
        }
        return {
          ...common,
          target,
          aiRequest: await this.buildAiInboxRequest(search, task, person, nowIso, assignment),
          ...(delivery ? { delivery } : {}),
        };
      }),
    );

    const persisted = await this.dispatchOutbox.persistSearchAndDispatches(
      search,
      dispatchRequests,
      retry,
    );

    if (persisted.id !== search.id) return { data: { ...this.facade.project(persisted), canRetry: await this.store.canRetrySearch(persisted) } };

    await this.store.updateSearch(tenantId, persisted.id, (record) => record, {
      auditEvent: {
        tenantId,
        actorId: body.requestedBy?.sub,
        actorType: 'requester',
        eventType: 'forensics.search.start',
        detail: { sourceType: body.source.type, personCount: body.people.length },
      },
    });
    const publicStatus = { ...this.facade.project(persisted), canRetry: await this.store.canRetrySearch(persisted) };
    await this.facade.recordPolicyAudit({
      tenantId,
      principal: body.requestedBy!,
      action: 'forensics.search.start',
      sourceIp: payload.sourceIp,
      requestId: payload.requestId,
      context: { searchId: persisted.id, sourceType: body.source.type },
    });
    await this.facade
      .publishSearch(persisted)
      .catch(() =>
        this.logger.debug(`forensics realtime publish dropped searchId=${persisted.id}`),
      );

    return { data: publicStatus };
  }

  private async prepareStartRequest(
    body: unknown,
    tenantId: string,
    principal: ForensicsPrincipalContext,
    payload: StartSearchMessage,
  ) {
    return isOwnerStartInput(body)
      ? await this.facade.hydrateStart(tenantId, {
          request: body.request,
          principal,
          sourceIp: payload.sourceIp,
          requestId: payload.requestId,
        })
      : this.parseLegacyStart(body);
  }

  private assertDispatchSourceAllowed(source: SearchRecord['source'], target: 'processor' | 'ai_inbox') {
    try {
      if (target === 'ai_inbox') {
        if (source.type !== 'recording') {
          throw new Error('AI face search supports registered recordings only');
        }
        const allowedHosts = (process.env.FORENSICS_ALLOWED_SOURCE_HOSTS ?? '')
          .split(',')
          .map((host) => host.trim())
          .filter(Boolean);
        assertRecordingSourceUrl(source.url ?? '', allowedHosts);
      } else {
        this.processor.assertSourceAllowed(source);
      }
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'forensics source is not allowed',
      );
    }
  }

  private deliveryPin(assignment: AiResolvedAssignmentRoute | null | undefined) {
    if (!assignment?.aiDelivery) return undefined;
    if (!assignment.aiDelivery.enabled.forensics || !assignment.aiDeliveryVersion)
      throw new ForbiddenException('Forensics delivery is disabled or unavailable');
    return { clientId: assignment.serviceClientId, version: assignment.aiDeliveryVersion,
      associationVersion: assignment.associationVersion };
  }

  private async buildAiInboxRequest(
    search: SearchRecord,
    task: ForensicsSearchTask,
    person: ForensicsSearchPerson,
    createdAt: string,
    assignment: AiResolvedAssignmentRoute | null | undefined,
  ): Promise<AiInboxRequest> {
    const source = search.source;
    const scopeKind = source.type === 'recording' && source.siteId ? 'site' : 'zone';
    const scopeRef = source.type === 'recording' ? (source.siteId ?? source.zoneId) : undefined;
    const cameraRef = source.type === 'recording' ? source.cameraId : undefined;
    if (
      source.type !== 'recording' ||
      !source.recordingId ||
      !cameraRef ||
      !scopeRef ||
      !search.requestedBy?.sub ||
      (search.requestedBy.principalType && search.requestedBy.principalType !== 'user')
    ) {
      throw new ForbiddenException(
        'AI face search requires a user-owned, registered recording with committed camera scope',
      );
    }
    const faceRefs = Array.isArray(person.faceReferences)
      ? person.faceReferences.filter(isRecord)
      : [];
    const face = faceRefs.find(
      (item) => typeof item.attachmentId === 'string' && typeof item.faceUrl === 'string',
    );
    if (!face || typeof face.attachmentId !== 'string' || typeof face.faceUrl !== 'string') {
      throw new ForbiddenException('AI face search requires a committed Watchlist face attachment');
    }
    if (!assignment || !this.aiFaceSearchConfigurationReader) {
      throw new ServiceUnavailableException('Forensics AI owner configuration is not registered');
    }
    if (assignment.tenantId !== search.tenantId) {
      throw new ForbiddenException('AI assignment tenant does not match the committed search');
    }

    const query: ForensicsAiFaceSearchConfigurationQuery = {
      tenantId: search.tenantId,
      searchId: search.id,
      taskId: task.taskId,
      recordingId: source.recordingId,
      cameraRef,
      scopeKind,
      scopeRef,
      subjectRef: person.personId,
      faceAttachmentId: face.attachmentId,
      faceUrl: face.faceUrl,
      serviceClientId: assignment.serviceClientId,
    };
    let configuration: ForensicsAiFaceSearchConfiguration;
    try {
      configuration = ForensicsAiFaceSearchConfigurationSchema.parse(
        await this.aiFaceSearchConfigurationReader.readCommitted(query),
      );
    } catch {
      throw new ServiceUnavailableException(
        'Committed Forensics AI source and configuration references are unavailable or invalid',
      );
    }
    if (
      configuration.tenantId !== query.tenantId ||
      configuration.serviceClientId !== query.serviceClientId ||
      configuration.recordingId !== query.recordingId ||
      configuration.cameraRef !== query.cameraRef ||
      configuration.scopeKind !== query.scopeKind ||
      configuration.scopeRef !== query.scopeRef ||
      configuration.subjectRef !== query.subjectRef
    ) {
      throw new ForbiddenException('Committed AI configuration does not match the search source');
    }
    const recordingInterval = search.source.type === 'recording' ? search.source.recordingInterval : undefined;
    if (recordingInterval && (Date.parse(configuration.requestedInterval.from) < Date.parse(recordingInterval.from) ||
      Date.parse(configuration.requestedInterval.to) > Date.parse(recordingInterval.to))) {
      throw new BadRequestException('Committed AI interval is outside the recording owner interval');
    }

    const createdAtMs = Date.parse(createdAt);
    return AiInboxRequestSchema.parse({
      schemaVersion: 'veyviz.ai-job.v1.target',
      requestId: `forensics-${task.taskId}`,
      kind: 'read_investigation',
      binding: {
        tenantId: assignment.tenantId,
        serviceClientId: assignment.serviceClientId,
        connectorAgentId: assignment.connectorAgentId,
        associationVersion: assignment.associationVersion,
        jobId: task.taskId,
        cameraRef,
        scopeRef,
        scopeKind,
        subjectRef: person.personId,
        sourceEpoch: configuration.sourceEpoch,
        configurationRevision: configuration.configurationRevision,
        recipeVersion: configuration.recipeVersion,
        providerVersion: configuration.providerVersion,
        modelGeneration: configuration.modelGeneration,
      },
      capability: 'forensics.face_search.v1',
      requestedInterval: configuration.requestedInterval,
      createdAt,
      deadlineAt: new Date(createdAtMs + 60_000).toISOString(),
      priority: 1,
      costBudget: { maxRuntimeMs: 60_000 },
      requester: { owner: 'forensics', referenceId: search.id, generation: 1 },
    });
  }

  async getSearch(
    payload: SearchLookupMessage,
  ): Promise<{ data: ForensicsPublicProjection | null; media?: Awaited<ReturnType<ForensicsOwnerFacade['readEvidence']>> }> {
    const claims = await requireInternalServiceJwt(payload, {
      expectedPurpose: 'forensics.searches.get',
    });
    const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
    this.rejectPrincipalMismatch(payload.authContext, principal);
    const searchId = this.requireSearchId(payload);
    const record = await this.store.getSearch(tenantId, searchId);
    if (!record) return { data: null };
    if (payload.mediaPath !== undefined) {
      const media = await this.facade.readEvidence(tenantId, record, {
        principal, sourceIp: payload.sourceIp, requestId: payload.requestId,
      }, payload.mediaPath);
      return { data: null, media };
    }
    const publicStatus = await this.facade.projectForRead(tenantId, record, {
      principal,
      sourceIp: payload.sourceIp,
      requestId: payload.requestId,
    });
    publicStatus.canRetry = await this.store.canRetrySearch(record);
    await this.store.updateSearch(tenantId, searchId, (current) => current, {
      auditEvent: {
        tenantId,
        actorId: principal.sub,
        actorType: 'requester',
        eventType: 'forensics.search.read',
        detail: {
          status: record.status,
          itemCount: Array.isArray(publicStatus.items) ? publicStatus.items.length : 0,
        },
      },
    });
    await this.facade.recordPolicyAudit({
      tenantId,
      principal,
      action: 'forensics.search.read',
      sourceIp: payload.sourceIp,
      requestId: payload.requestId,
      context: { searchId, status: record.status },
    });
    return { data: publicStatus };
  }

  async readLastCompletedClientJob(payload: InternalMessage & { serviceClientId?: unknown; routeVersion?: unknown }) {
    const claims = await requireInternalServiceJwt(payload, {
      expectedPurpose: 'forensics.ai-delivery.last-job-result.v1',
    });
    const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
    if (principal.principalType !== 'user') throw new ForbiddenException('Forensics delivery readback requires a user');
    const route = z.object({
      tenantId: AiRouteIdSchema, serviceClientId: AiRouteIdSchema,
      routeVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      internalToken: z.string().min(1),
    }).strict().safeParse(payload);
    if (!route.success) throw new BadRequestException('Invalid Forensics delivery readback');
    if (!this.aiInboxStore) throw new ServiceUnavailableException('Forensics delivery readback is unavailable');
    return { data: await this.aiInboxStore.readLastCompletedClientJob(tenantId, route.data.serviceClientId, route.data.routeVersion) };
  }

  async retrySearch(payload: SearchMutationMessage): Promise<{ data: ForensicsPublicProjection }> {
    const claims = await requireInternalServiceJwt(payload, { expectedPurpose: 'forensics.searches.retry' });
    const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
    this.rejectPrincipalMismatch(payload.authContext, principal);
    if (principal.principalType !== 'user') throw new ForbiddenException('Forensics retry requires a human principal');
    const id = z.string().trim().min(1).max(200).safeParse(payload.id);
    const body = RetrySearchBodySchema.safeParse(payload.body);
    if (!id.success || !body.success) throw new BadRequestException('Invalid Forensics retry request');
    const previous = await this.store.getSearch(tenantId, id.data);
    if (!previous) throw new NotFoundException('Forensics search not found');
    await this.facade.authorizeMutation(tenantId, previous, { principal, sourceIp: payload.sourceIp, requestId: payload.requestId });
    const replay = await this.store.findRetrySearch(tenantId, id.data, body.data.retryKey, principal.sub);
    if (replay) {
      await this.facade.authorizeMutation(tenantId, replay, { principal, sourceIp: payload.sourceIp, requestId: payload.requestId });
      return { data: { ...this.facade.project(replay), canRetry: await this.store.canRetrySearch(replay) } };
    }
    if (previous.source.type !== 'recording') throw new ConflictException('Forensics retry requires a registered recording; legacy URL sources cannot be rehydrated');
    if (previous.tasks.some(task => task.subjectRef)) {
      const photoSubjectRef = retryablePhotoSubjectRef(previous);
      if (!this.aiInboxStore) throw new ServiceUnavailableException('Photo retry fencing is unavailable');
      await this.aiInboxStore.fencePhotoRetryJobs(tenantId, id.data, photoSubjectRef);
      return this.createPhotoSearch({ photoSubjectRef, source: { type: 'recording', recordingId: previous.source.recordingId } },
        payload, tenantId, principal, { predecessorId: id.data, retryKey: body.data.retryKey, actorId: principal.sub });
    }
    const personIds = retryablePersonIds(previous);
    return this.createSearch({ ...payload, body: { request: { personIds, source: { type: 'recording', recordingId: previous.source.recordingId } } } },
      tenantId, principal, { predecessorId: id.data, retryKey: body.data.retryKey, actorId: principal.sub });
  }

  async cancelSearch(payload: SearchMutationMessage): Promise<{ data: ForensicsPublicProjection }> {
    const claims = await requireInternalServiceJwt(payload, { expectedPurpose: 'forensics.searches.cancel' });
    const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
    this.rejectPrincipalMismatch(payload.authContext, principal);
    if (principal.principalType !== 'user') throw new ForbiddenException('Forensics cancellation requires a human principal');
    const id = z.string().trim().min(1).max(200).safeParse(payload.id);
    const body = CancelSearchBodySchema.safeParse(payload.body ?? {});
    if (!id.success || !body.success) throw new BadRequestException('Invalid Forensics cancellation request');
    const current = await this.store.getSearch(tenantId, id.data);
    if (!current) throw new NotFoundException('Forensics search not found');
    await this.facade.authorizeMutation(tenantId, current, { principal, sourceIp: payload.sourceIp, requestId: payload.requestId });
    const cancelled = await this.store.cancelSearch(tenantId, id.data, principal.sub, body.data.reason);
    if (!cancelled) throw new NotFoundException('Forensics search not found');
    // This cleanup never holds a search lock while acquiring AI-job locks.
    await this.aiInboxStore?.cancelSearchJobs(tenantId, id.data).catch(() => this.logger.warn('Forensics AI cancellation cleanup deferred to transaction fences'));
    const publicStatus = { ...this.facade.project(cancelled), canRetry: await this.store.canRetrySearch(cancelled) };
    await this.facade.recordPolicyAudit({ tenantId, principal, action: 'forensics.search.cancel',
      sourceIp: payload.sourceIp, requestId: payload.requestId, context: { searchId: id.data } });
    await this.facade.publishSearch(cancelled).catch(() => this.logger.debug('Forensics cancellation realtime publication deferred'));
    return { data: publicStatus };
  }

  async evidenceUpload(payload: CallbackMessage, operation: 'reserve' | 'lookup' | 'initialize' | 'issued' | 'begin-complete' | 'settle' | 'complete') {
    const claims = await requireInternalServiceJwt(payload, { expectedPurpose: `forensics.evidence-upload.${operation}` });
    const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
    this.rejectPrincipalMismatch(payload.authContext, principal);
    const parsed = operation === 'reserve' ? ForensicsEvidenceUploadRequestSchema.parse(payload.body) :
      operation === 'lookup' ? ForensicsEvidenceUploadLookupSchema.parse(payload.body) :
      operation === 'initialize' ? ForensicsEvidenceNativeInitializeSchema.parse(payload.body) :
      operation === 'issued' ? ForensicsEvidenceNativeIssuedSchema.parse(payload.body) :
      operation === 'begin-complete' ? ForensicsEvidenceNativeBeginCompleteSchema.parse(payload.body) : ForensicsEvidenceNativeReceiptSchema.parse(payload.body);
    const lookup = 'lookup' in parsed ? parsed.lookup : parsed;
    const current = await this.store.getSearch(tenantId, lookup.searchId);
    const task = current?.tasks.find((entry) => entry.taskId === lookup.taskId);
    if (!task) {
      this.facade.assertCallbackIdentity(tenantId, principal);
      throw new NotFoundException('Forensics search or task not found');
    }
    const clientId = await this.assertCallbackTaskClient(task, tenantId, principal, lookup.searchId);
    let grant: ForensicsEvidenceUploadGrant | undefined;
    const updated = await this.store.updateSearch(tenantId, lookup.searchId, record => {
      const lockedTask = record.tasks.find((entry) => entry.taskId === lookup.taskId);
      if (!lockedTask || this.callbackTaskClient(lockedTask, tenantId, principal) !== clientId)
        throw new ForbiddenException('Forensics callback task changed');
      grant = operation === 'reserve' ? reserveEvidenceUpload(record, ForensicsEvidenceUploadRequestSchema.parse(parsed), clientId)
        : lookupEvidenceUpload(record, lookup, clientId);
      if (operation === 'initialize') initializeEvidenceNativeUpload(grant, ForensicsEvidenceNativeInitializeSchema.parse(parsed).attemptId);
      if (operation === 'issued') {
        const input = ForensicsEvidenceNativeIssuedSchema.parse(parsed);
        issueEvidenceNativeUpload(grant, input.attemptId, input.session);
      }
      if (operation === 'begin-complete') beginEvidenceNativeCompletion(grant, ForensicsEvidenceNativeBeginCompleteSchema.parse(parsed).operationId);
      if (operation === 'settle' || operation === 'complete') {
        const input = ForensicsEvidenceNativeReceiptSchema.parse(parsed);
        settleEvidenceNativeCompletion(grant, input.operationId, input.receipt);
        if (operation === 'complete') completeEvidenceUpload(grant, evidenceNativeMetadata(grant));
      }
      return record;
    }, { evidenceWrite: true });
    if (!updated || !grant) throw new NotFoundException('Forensics search not found');
    return { data: grant };
  }

  async ingestCallback(payload: CallbackMessage): Promise<{ data: ForensicsPublicProjection }> {
    const claims = await requireInternalServiceJwt(payload, {
      expectedPurpose: 'forensics.callbacks.ingest',
    });
    const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
    this.rejectPrincipalMismatch(payload.authContext, principal);
    if (principal.principalType !== 'client')
      throw new ForbiddenException('Forensics callbacks require a client principal');
    const body = ForensicsCallbackSchema.parse(payload.body);
    const taskId = body.taskId ?? body.opId ?? body.job_id;
    if (!taskId) {
      throw new BadRequestException('taskId, opId, or job_id is required');
    }

    const nowIso = new Date().toISOString();
    const callbackEventId = buildForensicsCallbackDedupeKey({
      searchId: body.searchId,
      taskId,
      status: body.status,
      results: body.results,
      error: body.error,
      text: body.text,
      rawPayloadSnapshot: payload.body,
    });
    const rawEvent = normalizeForensicsCallbackEvent({
      searchId: body.searchId,
      taskId,
      callbackEventId,
      receivedAt: nowIso,
      rawPayloadSnapshot: payload.body,
      callback: body,
    });

    const current = await this.store.getSearch(tenantId, body.searchId);
    if (!current) {
      this.facade.assertCallbackIdentity(tenantId, principal);
      await this.store.withTransaction(async (client) => {
        await this.store.insertAuditEntryTx(client, {
          tenantId,
          actorId: 'forensics-callback',
          actorType: 'callback',
          eventType: 'forensics.callback.rejected',
          searchId: body.searchId,
          taskId,
          detail: {
            eventId: rawEvent.eventId,
            dedupeKey: rawEvent.dedupeKey,
            status: rawEvent.status,
            rejectionReason: `Forensics search ${body.searchId} not found`,
          },
        });
      });
      throw new NotFoundException(`Forensics search ${body.searchId} not found`);
    }

    const task = this.findCallbackTask(current.tasks, taskId, body.opId, body.job_id);
    if (!task) {
      this.facade.assertCallbackIdentity(tenantId, principal);
      const rejectionReason = `Forensics task ${taskId} not found for search ${body.searchId}`;
      const rejectedEvent: ForensicsCallbackEvent = {
        ...rawEvent,
        outcome: 'rejected',
        rejectionReason,
      };
      await this.store.updateSearch(
        tenantId,
        body.searchId,
        (record) =>
          appendCallbackHistoryToSearch(record, rejectedEvent, 'rejected', rejectionReason),
        {
          callbackEvent: rejectedEvent,
          auditEvent: {
            tenantId,
            actorId: 'forensics-callback',
            actorType: 'callback',
            eventType: 'forensics.callback.rejected',
            searchId: body.searchId,
            taskId,
            detail: {
              eventId: rejectedEvent.eventId,
              dedupeKey: rejectedEvent.dedupeKey,
              status: rejectedEvent.status,
              rejectionReason,
            },
          },
        },
      );
      throw new NotFoundException(`Forensics task ${taskId} not found for search ${body.searchId}`);
    }

    const callbackClientId = await this.assertCallbackTaskClient(task, tenantId, principal, current.id);
    this.assertCallbackCorrelation(body, current, task);
    assertUploadedCallbackEvidence(task, body);
    const enrichedEvent = this.enrichCallbackEvent(rawEvent, current, task, body);
    let duplicate = false;
    const projected = await this.store.updateSearch(
      tenantId,
      body.searchId,
      (record) => {
        const lockedTask = this.findCallbackTask(record.tasks, taskId, body.opId, body.job_id);
        if (!lockedTask) throw new NotFoundException('Forensics task no longer exists');
        if (lockedTask.internalStatus === 'cancelled') throw new ConflictException('Forensics task is cancelled');
        this.assertCallbackCorrelation(body, record, lockedTask);
        if (this.callbackTaskClient(lockedTask, tenantId, principal) !== callbackClientId)
          throw new ForbiddenException('Forensics callback task changed');
        assertUploadedCallbackEvidence(lockedTask, body);
        if (this.wasCallbackAlreadyApplied(lockedTask, enrichedEvent)) {
          duplicate = true;
          return null;
        }
        return this.applyCallbackEvent(record, enrichedEvent);
      },
      {
        skipIfNull: true,
        callbackEvent: enrichedEvent,
        auditEvents: [{
          tenantId, actorId: 'forensics-callback', actorType: 'callback',
          eventType: 'forensics.callback.accepted', searchId: body.searchId, taskId,
          detail: { eventId: rawEvent.eventId, dedupeKey: rawEvent.dedupeKey, status: rawEvent.status, resultCount: rawEvent.results?.length ?? 0 },
        }, {
          tenantId,
          actorId: 'forensics-callback',
          actorType: 'callback',
          eventType: 'forensics.callback.projected',
          searchId: body.searchId,
          taskId,
          detail: {
            eventId: rawEvent.eventId,
            status: rawEvent.status,
          },
        }],
      },
    );

    if (!projected) {
      throw new NotFoundException(`Forensics search ${body.searchId} not found`);
    }

    const publicStatus = { ...this.facade.project(projected), canRetry: await this.store.canRetrySearch(projected) };
    if (duplicate) return { data: publicStatus };
    await this.facade.recordPolicyAudit({
      tenantId,
      principal,
      action: 'forensics.callback.write',
      sourceIp: payload.sourceIp,
      requestId: payload.requestId,
      context: { searchId: body.searchId, taskId, status: body.status },
    });
    await this.facade
      .publishSearch(projected)
      .catch(() =>
        this.logger.debug(`forensics realtime publish dropped searchId=${projected.id}`),
      );
    return { data: publicStatus };
  }

  /**
   * `forensics.tenant.purge` — same guard as every other internal handler on this class: a signed
   * internal-service JWT, purpose-pinned, tenant-bound. `bindVerifiedContext` also requires a
   * verified `requestedBy` principal, exactly as `startSearch`/`getSearch`/`ingestCallback` do; this
   * command carries no human-facing body, so there is nothing else to validate once the tenant and
   * the principal are bound.
   */
  async purgeTenant(payload: TenantPurgeMessage): Promise<TenantPurgeResult> {
    const claims = await requireInternalServiceJwt(payload, {
      expectedPurpose: 'forensics.tenant.purge',
    });
    const { tenantId } = this.bindVerifiedContext(payload, claims);
    return this.tenantPurge.purgeTenant(tenantId, payload.purgeId);
  }

  private buildTask(person: ForensicsSearchPerson, nowIso: string): ForensicsSearchTask {
    return {
      taskId: randomUUID(),
      personId: person.personId,
      personName: person.personName,
      status: 'queued',
      internalStatus: 'dispatch_pending',
      acceptedAt: nowIso,
      submittedAt: nowIso,
      updatedAt: nowIso,
    };
  }

  private async assertCallbackTaskClient(
    task: ForensicsSearchTask, tenantId: string, principal: ForensicsPrincipalContext, searchId: string,
  ) {
    const clientId = this.callbackTaskClient(task, tenantId, principal);
    // Older inbox tasks were written without a target on the search record.
    if (!task.target && !task.assignedCallbackClientId) {
      const dispatch = await this.dispatchOutbox.readTaskDispatch?.(tenantId, searchId, task.taskId);
      if (dispatch?.target === 'ai_inbox')
        throw new ForbiddenException('Forensics inbox jobs do not accept processor callbacks');
    }
    return clientId;
  }

  private callbackTaskClient(task: ForensicsSearchTask, tenantId: string, principal: ForensicsPrincipalContext) {
    if (task.target === 'ai_inbox')
      throw new ForbiddenException('Forensics inbox jobs do not accept processor callbacks');
    this.facade.assertCallbackIdentity(tenantId, principal, task.assignedCallbackClientId);
    const clientId = task.assignedCallbackClientId ?? this.facade.configuredCallbackClient(tenantId);
    if (!clientId) throw new ForbiddenException('Forensics callback client is unavailable');
    return clientId;
  }

  private requireTenant(payload: InternalMessage): string {
    const tenantId = payload?.tenantId?.trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
  }

  private requireServiceClientId(payload: ExecutionConfigMessage): string {
    return AiRouteIdSchema.parse(payload.serviceClientId);
  }

  private requireExecutionConfigService(): ForensicsAiExecutionConfigService {
    if (!this.executionConfig) {
      throw new ServiceUnavailableException('Forensics AI configuration owner is unavailable');
    }
    return this.executionConfig;
  }

  private async assertSummaryScopeExists(tenantId: string, siteRef: string, cameraRefs: string[]) {
    if (!this.dependencyClient) {
      throw new ServiceUnavailableException('Forensics topology scope validation is unavailable');
    }
    const [sitesReply, camerasReply] = await Promise.all([
      this.dependencyClient.send<unknown>('sites.list', { tenantId }),
      this.dependencyClient.send<unknown>('cameras.registry', { tenantId }),
    ]);
    const sites = extractRecordArray(sitesReply, 'data');
    const cameras = extractRecordArray(camerasReply, 'items');
    if (
      siteRef !== 'all' &&
      !sites.some((site) => site.id === siteRef && site.tenantId === tenantId)
    ) {
      throw new NotFoundException('Forensics summary site was not found in this tenant');
    }
    const registered = new Map(
      cameras
        .filter((camera) => camera.tenantId === tenantId && typeof camera.id === 'string')
        .map((camera) => [camera.id as string, camera]),
    );
    for (const cameraRef of cameraRefs) {
      const camera = registered.get(cameraRef);
      if (!camera || (siteRef !== 'all' && camera.site !== siteRef)) {
        throw new NotFoundException(
          'Forensics summary camera was not found in this tenant and site',
        );
      }
    }
  }

  private bindVerifiedContext(payload: InternalMessage, claims: InternalServiceJwtClaims) {
    const tenantId = this.requireTenant(payload);
    if (claims.tenantId?.trim() !== tenantId) {
      throw new BadRequestException('verified tenant context is invalid');
    }
    const requestedBy = claims.requestedBy;
    if (!requestedBy?.sub?.trim()) {
      throw new BadRequestException('verified principal context is invalid');
    }
    return {
      tenantId,
      principal: normalizePrincipal(requestedBy),
    };
  }

  private rejectPrincipalMismatch(
    envelope: ForensicsPrincipalContext | undefined,
    verified: ForensicsPrincipalContext,
  ) {
    if (envelope && principalFingerprint(envelope) !== principalFingerprint(verified)) {
      throw new BadRequestException('principal context does not match verified internal JWT');
    }
  }

  private parseLegacyStart(body: unknown) {
    if (!allowLegacyPrehydratedStart()) {
      throw new BadRequestException('legacy pre-hydrated forensics start envelope is disabled');
    }
    const parsed = ForensicsSearchStartSchema.parse(body);
    // Legacy callers never supply recording time authority.
    if (parsed.source.type === 'recording') parsed.source.recordingInterval = undefined;
    return parsed;
  }

  private requireSearchId(payload: SearchLookupMessage): string {
    const searchId =
      payload.searchId?.trim() || payload.id?.trim() || payload.body?.searchId?.trim();
    if (!searchId) {
      throw new BadRequestException('searchId is required');
    }
    return searchId;
  }

  private findCallbackTask(
    tasks: SearchRecord['tasks'],
    taskId: string,
    opId?: string,
    jobId?: string,
  ): SearchRecord['tasks'][number] | undefined {
    return tasks.find((entry) => {
      const processorJobId = entry.processorJobId?.trim();
      return (
        entry.taskId === taskId ||
        (Boolean(processorJobId) &&
          (processorJobId === taskId ||
            (Boolean(jobId) && processorJobId === jobId) ||
            (Boolean(opId) && processorJobId === opId)))
      );
    });
  }

  private assertCallbackCorrelation(
    body: z.infer<typeof ForensicsCallbackSchema>,
    record: SearchRecord,
    task: ForensicsSearchTask,
  ) {
    const match = (value: unknown, expected: unknown, field: string) => {
      if (value !== undefined && value !== expected) {
        throw new BadRequestException(`Callback ${field} does not match the committed search`);
      }
    };
    const timestamp = (value: string | undefined) => {
      if (value !== undefined && !Number.isFinite(Date.parse(value))) {
        throw new BadRequestException('Callback capturedAt must be a valid timestamp');
      }
      const interval = record.source.type === 'recording' ? record.source.recordingInterval : undefined;
      if (value !== undefined && interval && (Date.parse(value) < Date.parse(interval.from) || Date.parse(value) >= Date.parse(interval.to))) {
        throw new BadRequestException('Callback capturedAt is outside the committed recording interval');
      }
    };
    const source = (value?: {
      sourceType?: string; type?: string; recordingId?: string; cameraId?: string;
      zoneId?: string; siteId?: string; capturedAt?: string;
    }) => {
      if (!value) return;
      match(value.sourceType, record.source.type, 'source type');
      match(value.type, record.source.type, 'source type');
      match(value.recordingId, record.source.type === 'recording' ? record.source.recordingId : undefined, 'recording');
      match(value.cameraId, record.source.cameraId, 'camera');
      match(value.zoneId, record.source.zoneId, 'zone');
      match(value.siteId, record.source.siteId, 'site');
      timestamp(value.capturedAt);
    };
    const evidence = (refs?: Array<{ personId?: string; taskId?: string; capturedAt?: string }>) => {
      for (const ref of refs ?? []) {
        match(ref.personId, task.personId, 'evidence person');
        match(ref.taskId, task.taskId, 'evidence task');
        timestamp(ref.capturedAt);
      }
    };
    const faces = (refs?: Array<{ personId: string }>) => {
      for (const ref of refs ?? []) match(ref.personId, task.personId, 'face person');
    };
    match(body.tenantId, record.tenantId, 'tenant');
    match(body.requestSnapshot?.person?.personId, task.personId, 'request person');
    const requestedSource = body.requestSnapshot?.source;
    if (requestedSource) {
      source({ type: requestedSource.type,
        recordingId: requestedSource.type === 'recording' ? requestedSource.recordingId : undefined,
        cameraId: requestedSource.cameraId, zoneId: requestedSource.zoneId, siteId: requestedSource.siteId });
    }
    source(body.sourceSnapshot);
    evidence(body.resultRefs);
    evidence(body.evidenceRefs);
    faces(body.faceRefs);
    for (const result of body.results ?? []) {
      match(result.personId, task.personId, 'person');
      match(result.taskId, task.taskId, 'task');
      source({ cameraId: result.cameraId, zoneId: result.zoneId, siteId: result.siteId, capturedAt: result.capturedAt });
      source(result.sourceSnapshot);
      evidence(result.evidenceRefs);
      faces(result.faceRefs);
    }
  }

  private enrichCallbackEvent(
    event: ForensicsCallbackEvent,
    record: SearchRecord,
    task: SearchRecord['tasks'][number],
    callback: ForensicsCallback,
  ): ForensicsCallbackEvent {
    const person = record.people.find((entry) => entry.personId === task.personId);
    const sourceSnapshot = {
      sourceType: record.source.type,
      recordingId: record.source.type === 'recording' ? record.source.recordingId : undefined,
      url: record.source.url,
      label: record.source.type === 'approvedUrl' ? record.source.label : undefined,
      cameraId: record.source.cameraId,
      zoneId: record.source.zoneId,
      siteId: record.source.siteId,
      capturedAt: event.receivedAt,
      sourceId: event.eventId,
    };

    return normalizeForensicsCallbackEvent({
      searchId: record.id,
      taskId: event.taskId ?? task.taskId,
      personId: task.personId,
      personName: task.personName,
      callbackEventId: event.eventId,
      receivedAt: event.receivedAt,
      rawPayloadSnapshot: event.payloadSnapshot,
      callback,
      requestSnapshot: {
        source: record.source,
        person: person
          ? {
              personId: person.personId,
              personName: person.personName,
              faceUrl: person.faceUrl,
            }
          : undefined,
        requestId: record.requestId,
      },
      sourceSnapshot,
    });
  }

  private wasCallbackAlreadyApplied(
    task: SearchRecord['tasks'][number],
    event: ForensicsCallbackEvent,
  ): boolean {
    return (
      task.callbackHistory?.items.some(
        (item) =>
          item.eventId === event.eventId || (item.dedupeKey && item.dedupeKey === event.dedupeKey),
      ) ?? false
    );
  }

  // Returns a read model on every path except the unknown-task branch below,
  // which hands back the untouched record. SearchRecord is the honest common
  // type; do not narrow it to ForensicsSearchReadModel without rebuilding that
  // branch too.
  private applyCallbackEvent(current: SearchRecord, event: ForensicsCallbackEvent): SearchRecord {
    const next = cloneSearchRecord(current);
    const task = this.findCallbackTask(
      next.tasks,
      event.taskId ?? event.opId ?? event.job_id ?? event.searchId,
      event.opId,
      event.job_id,
    );
    if (!task) {
      return next;
    }
    if (task.subjectRef || !task.personId || !task.personName) {
      throw new ForbiddenException('Processor callbacks require a Watchlist task');
    }

    const nowIso = event.processedAt ?? new Date().toISOString();
    const previousStatus = task.status;
    const previousInternalStatus = normalizeInternalTaskStatus(task);
    const incomingResults = normalizeForensicsCallbackResults(
      { ...task, personId: task.personId, personName: task.personName },
      event.results,
      event.text,
      event.eventId,
    );
    task.updatedAt = nowIso;
    task.processorJobId = task.processorJobId ?? event.opId ?? event.job_id;
    task.results = mergeForensicsResults(task.results ?? [], incomingResults);
    task.errorDetail = mergeTaskErrorDetail(
      task.errorDetail,
      event,
      nowIso,
      current.id,
      task.taskId,
    );
    task.error = mergeTaskErrorMessage(task.error, task.errorDetail, event, previousStatus);
    task.callbackHistory = buildForensicsCallbackHistorySummary(
      appendHistoryItem(task.callbackHistory?.items ?? [], event, 'accepted', nowIso),
      task.taskId,
      task.processorJobId,
    );

    const nextStatus = resolveMonotonicTaskStatus(
      previousStatus,
      event.status,
      previousInternalStatus,
    );
    const nextInternalStatus = resolveNextInternalTaskStatus(previousInternalStatus, nextStatus);
    task.status = mapInternalTaskStatusToPublicStatus(nextInternalStatus);
    task.internalStatus = nextInternalStatus;
    task.acceptedAt = task.acceptedAt ?? task.submittedAt ?? current.createdAt;
    if (nextInternalStatus === 'running') {
      task.startedAt = task.startedAt ?? nowIso;
    }
    if (previousStatus !== 'done' && previousStatus !== 'error') {
      if (task.status === 'done' || task.status === 'error') {
        task.completedAt = nowIso;
      } else if (task.status === 'queued' || task.status === 'running') {
        task.completedAt = undefined;
      }
    } else if (event.status === 'error' && !task.errorDetail) {
      task.errorDetail = mergeTaskErrorDetail(
        task.errorDetail,
        event,
        nowIso,
        current.id,
        task.taskId,
      );
    }

    next.results = flattenForensicsResults(next.tasks);
    next.errors = collectSearchErrors(next.tasks);
    next.status = aggregateForensicsStatus(next.tasks.map((entry) => entry.status));
    next.callbackHistory = buildForensicsCallbackHistorySummary(
      appendHistoryItem(next.callbackHistory?.items ?? [], event, 'accepted', nowIso),
      next.id,
      event.job_id ?? event.opId,
    );
    next.summary = undefined;
    next.publicStatus = undefined;
    next.readStatus = undefined;
    next.taskListVisibility = undefined;
    next.updatedAt = nowIso;
    return buildForensicsSearchReadModel(next);
  }
}

function isOwnerStartInput(value: unknown): value is {
  request: Parameters<ForensicsOwnerFacade['hydrateStart']>[1]['request'];
  requestedBy?: ForensicsPrincipalContext;
} {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const record = value as Record<string, unknown>;
  return Boolean(record.request);
}

function extractStartPrincipal(value: unknown): ForensicsPrincipalContext | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const requestedBy = (value as { requestedBy?: unknown }).requestedBy;
  return requestedBy && typeof requestedBy === 'object' && !Array.isArray(requestedBy)
    ? (requestedBy as ForensicsPrincipalContext)
    : undefined;
}

function normalizePrincipal(
  principal: NonNullable<InternalServiceJwtClaims['requestedBy']>,
): ForensicsPrincipalContext {
  return {
    sub: principal.sub.trim(),
    email: principal.email?.trim() || undefined,
    principalType: principal.principalType,
    principalIds: uniqueStrings(principal.principalIds),
    sid: principal.sid?.trim() || undefined,
    jti: principal.jti?.trim() || undefined,
  };
}

function principalFingerprint(principal: ForensicsPrincipalContext): string {
  return JSON.stringify({
    sub: principal.sub?.trim() || '',
    email: principal.email?.trim() || '',
    principalType: principal.principalType ?? '',
    principalIds: (uniqueStrings(principal.principalIds) ?? []).sort(),
    sid: principal.sid?.trim() || '',
    jti: principal.jti?.trim() || '',
  });
}

function uniqueStrings(values: unknown): string[] | undefined {
  if (!Array.isArray(values)) return undefined;
  return Array.from(
    new Set(
      values
        .filter((value): value is string => typeof value === 'string')
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  );
}

function allowLegacyPrehydratedStart(): boolean {
  if (process.env.NODE_ENV === 'production') return false;
  return process.env.FORENSICS_ALLOW_LEGACY_PREHYDRATED_START?.trim().toLowerCase() === 'true';
}

function appendCallbackHistoryToSearch(
  record: SearchRecord,
  event: ForensicsCallbackEvent,
  outcome: 'accepted' | 'rejected',
  rejectionReason?: string,
): ForensicsSearchReadModel {
  const next = cloneSearchRecord(record);
  const items = next.callbackHistory?.items ?? [];
  const updatedItems = appendHistoryItem(
    items,
    event,
    outcome,
    event.processedAt ?? event.receivedAt,
    rejectionReason,
  );
  if (updatedItems === items) {
    return buildForensicsSearchReadModel(next);
  }

  next.callbackHistory = buildForensicsCallbackHistorySummary(
    updatedItems,
    next.id,
    event.job_id ?? event.opId,
  );
  next.updatedAt = event.processedAt ?? event.receivedAt;
  return buildForensicsSearchReadModel(next);
}

function appendHistoryItem(
  items: ForensicsCallbackHistoryItem[],
  event: ForensicsCallbackEvent,
  outcome: 'accepted' | 'rejected',
  processedAt: string,
  rejectionReason?: string,
): ForensicsCallbackHistoryItem[] {
  const historyItem = buildForensicsCallbackHistoryItem(event, {
    outcome,
    processedAt,
    rejectionReason,
  });
  const exists = items.some(
    (item) =>
      item.eventId === historyItem.eventId ||
      (item.dedupeKey && item.dedupeKey === historyItem.dedupeKey),
  );
  if (exists) {
    return items;
  }
  return [...items, historyItem];
}

function resolveMonotonicTaskStatus(
  current: SearchRecord['tasks'][number]['status'],
  incoming: SearchRecord['tasks'][number]['status'],
  currentInternalStatus?: ForensicsTaskLifecycleStatus,
): SearchRecord['tasks'][number]['status'] {
  if (currentInternalStatus === 'timed_out') {
    if (incoming === 'done' || incoming === 'running' || incoming === 'queued') {
      return incoming;
    }
  }
  const currentRank = rankTaskStatus(current);
  const incomingRank = rankTaskStatus(incoming);
  if (incomingRank > currentRank) {
    return incoming;
  }
  if (incomingRank < currentRank) {
    return current;
  }
  return current;
}

function resolveNextInternalTaskStatus(
  current: ForensicsTaskLifecycleStatus,
  incoming: SearchRecord['tasks'][number]['status'],
): ForensicsTaskLifecycleStatus {
  switch (incoming) {
    case 'queued':
      return current === 'accepted' || current === 'dispatch_pending' ? 'submitted' : current;
    case 'running':
      if (current === 'completed' || current === 'cancelled') {
        return current;
      }
      return 'running';
    case 'done':
      if (current === 'cancelled') {
        return current;
      }
      return 'completed';
    case 'error':
      if (current === 'completed' || current === 'cancelled') {
        return current;
      }
      return 'failed';
    default:
      return current;
  }
}

function rankTaskStatus(status: SearchRecord['tasks'][number]['status']): number {
  switch (status) {
    case 'queued':
      return 0;
    case 'running':
      return 1;
    case 'done':
    case 'error':
      return 2;
    default:
      return 0;
  }
}

function cloneSearchRecord(record: SearchRecord): SearchRecord {
  return JSON.parse(JSON.stringify(record)) as SearchRecord;
}

function mergeForensicsResults(
  existing: SearchRecord['results'],
  incoming: SearchRecord['results'],
): SearchRecord['results'] {
  return flattenForensicsResults([{ results: existing ?? [] }, { results: incoming ?? [] }]);
}

function mergeTaskErrorDetail(
  current: SearchRecord['tasks'][number]['errorDetail'] | undefined,
  event: ForensicsCallbackEvent,
  processedAt: string,
  searchId: string,
  taskId: string,
): SearchRecord['tasks'][number]['errorDetail'] | undefined {
  const candidate =
    event.taskError ??
    (event.status === 'error' || event.error || event.text
      ? normalizeTaskError(
          {
            message: event.error ?? event.text ?? 'forensics task failed',
            source: 'callback',
            eventId: event.eventId,
            searchId,
            taskId,
            at: processedAt,
          },
          event.eventId,
          searchId,
          taskId,
        )
      : undefined);

  return candidate ?? current;
}

function mergeTaskErrorMessage(
  current: string | undefined,
  errorDetail: SearchRecord['tasks'][number]['errorDetail'] | undefined,
  event: ForensicsCallbackEvent,
  previousStatus: SearchRecord['tasks'][number]['status'],
): string | undefined {
  const candidate = event.taskError?.message ?? event.error ?? event.text ?? errorDetail?.message;
  if (candidate) {
    return candidate;
  }
  if (previousStatus === 'done' || previousStatus === 'error') {
    return current;
  }
  return undefined;
}

function collectSearchErrors(tasks: SearchRecord['tasks']): SearchRecord['errors'] {
  const errors: SearchRecord['errors'] = [];
  const seen = new Set<string>();
  for (const task of tasks) {
    const message = task.errorDetail?.message ?? task.error;
    if (!message) {
      continue;
    }
    const entry = {
      taskId: task.taskId,
      personId: task.personId,
      message,
      errorDetail: task.errorDetail,
    };
    const key = `${entry.taskId ?? ''}:${entry.personId ?? ''}:${entry.message}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    errors.push(entry);
  }
  return errors;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function extractRecordArray(value: unknown, key: string): Record<string, unknown>[] {
  if (!isRecord(value) || !Array.isArray(value[key])) return [];
  return value[key].filter(isRecord);
}
