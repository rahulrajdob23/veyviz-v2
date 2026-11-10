import { ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { AiInboxRequest, AiInboxResult } from '@veyviz/contracts';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { ForensicsDependencyClient } from '../dependencies/forensics-dependency.client';
import { ForensicsOwnerFacade } from '../domains/forensics/forensics-owner.facade';
import { ForensicsAiExecutionConfigService } from './forensics-ai-execution-config.service';
import { forensicsPhotoSearchSourceEpoch } from './forensics-ai-source';
import { ForensicsPhotoSubjectOwner } from './forensics-photo-subject.owner';
import { ForensicsPhotoSubjectStore } from './forensics-photo-subject.store';
import { aggregateForensicsStatus, flattenForensicsResults, ForensicsStore } from './forensics.store';
import { isTerminalInternalTaskStatus, normalizeInternalTaskStatus } from '../orchestrator/forensics-state-machine';

export const FORENSICS_PHOTO_SEARCH_CAPABILITY = 'forensics.photo_subject_search.v1';
const PhotoFacts = z.object({ schemaVersion: z.literal('veyviz.forensics.photo-search-result.v1'), matches: z.array(z.object({
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/), subjectRef: z.string().min(1).max(180),
  cameraId: z.string().min(1).max(180), capturedAt: z.string().datetime({ offset: true }),
  confidence: z.number().min(0).max(1), evidenceRef: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/),
}).strict()).max(1000) }).strict();
async function boundedOwnerRead<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ServiceUnavailableException('Photo authority timed out')), 8000);
    })]);
  } finally { if (timer) clearTimeout(timer); }
}

@Injectable()
export class ForensicsPhotoAiOwner {
  constructor(private readonly searches: ForensicsStore, private readonly subjects: ForensicsPhotoSubjectOwner,
    private readonly config: ForensicsAiExecutionConfigService, private readonly dependencies: ForensicsDependencyClient,
    private readonly subjectStore: ForensicsPhotoSubjectStore, private readonly facade: ForensicsOwnerFacade) {}

  async authorize(request: AiInboxRequest) {
    if (request.capability !== FORENSICS_PHOTO_SEARCH_CAPABILITY || request.kind !== 'read_investigation' ||
        request.requester.owner !== 'forensics' || request.requester.generation !== 1 || !request.binding.subjectRef)
      throw new ForbiddenException('Photo search capability denied');
    const search = await this.searches.getSearch(request.binding.tenantId, request.requester.referenceId);
    const task = search?.tasks.find(value => value.taskId === request.binding.jobId);
    if (!search || search.tenantId !== request.binding.tenantId || search.source.type !== 'recording' ||
        !task || task.subjectRef !== request.binding.subjectRef || task.personId || task.internalStatus === 'cancelled' ||
        !search.requestedBy?.sub || search.requestedBy.principalType !== 'user')
      throw new ForbiddenException('Photo search binding denied');
    const lifecycle = normalizeInternalTaskStatus(task);
    if (isTerminalInternalTaskStatus(lifecycle) && lifecycle !== 'completed' &&
        !(lifecycle === 'failed' && ['ai_result_unavailable', 'ai_result_partial'].includes(task.errorDetail?.code ?? '')))
      throw new ConflictException('Photo task is no longer active');
    const source = search.source;
    if (!source.cameraId || !(source.siteId || source.zoneId) || request.binding.cameraRef !== source.cameraId ||
        request.binding.scopeRef !== (source.siteId ?? source.zoneId) || request.binding.scopeKind !== (source.siteId ? 'site' : 'zone'))
      throw new ForbiddenException('Photo recording scope changed');
    const subject = await this.subjects.authorizeSearch(task.subjectRef, source.recordingId,
      { tenantId: search.tenantId, principal: search.requestedBy });
    if (!subject.receipt || !subject.verifiedSha256) throw new ConflictException('Photo subject is not ready');
    const config = await this.config.readCurrentPhotoCapability(search.tenantId, request.binding.serviceClientId,
      request.binding.configurationRevision);
    if (config.recipeRef !== request.binding.recipeVersion || config.providerRef !== request.binding.providerVersion ||
        config.modelRef !== request.binding.modelGeneration) throw new ConflictException('Photo search configuration changed');
    const reply = await this.dependencies.send<{ data?: Record<string, unknown> }>('recordings.get',
      { tenantId: search.tenantId, id: source.recordingId, allowedCameraIds: [source.cameraId] });
    const recording = reply.data;
    if (!recording || recording.tenantId !== search.tenantId || recording.id !== source.recordingId ||
        recording.cameraId !== source.cameraId || recording.hasMedia !== true || typeof recording.vaultKey !== 'string' || !recording.vaultKey.trim() ||
        (source.siteId && recording.siteId !== source.siteId) || (source.zoneId && recording.zoneId !== source.zoneId))
      throw new NotFoundException('Photo recording is unavailable');
    const from = recording.tStart, to = recording.tEnd;
    if (typeof from !== 'number' || typeof to !== 'number' || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) ||
        from <= 0 || from >= to || Date.parse(request.requestedInterval.from) < from || Date.parse(request.requestedInterval.to) > to)
      throw new ConflictException('Photo search recording interval changed');
    const epoch = forensicsPhotoSearchSourceEpoch(recording, { subjectRef: task.subjectRef, version: subject.receipt.version,
      sha256: subject.verifiedSha256, policyRevision: subject.authority.policyRevision });
    if (epoch !== request.binding.sourceEpoch) throw new ConflictException('Photo search source changed');
    return { search, task, source, subject, recording, config };
  }

  async validate(request: AiInboxRequest, result: AiInboxResult) {
    const current = await this.authorize(request);
    const facts = PhotoFacts.parse(result.facts), evidence = new Set(result.boundary.evidenceRefs), ids = new Set<string>();
    for (const match of facts.matches) {
      const at = Date.parse(match.capturedAt);
      if (match.subjectRef !== current.task.subjectRef || match.cameraId !== current.source.cameraId ||
          at < Date.parse(request.requestedInterval.from) || at >= Date.parse(request.requestedInterval.to) ||
          at < Date.parse(result.boundary.observedInterval.from) || at > Date.parse(result.boundary.completeThrough) ||
          !evidence.has(match.evidenceRef) || ids.has(match.id)) throw new ForbiddenException('Photo result is outside the authorized source');
      ids.add(match.id);
    }
    if ((result.boundary.status === 'unavailable' || result.boundary.coverageState === 'unavailable') && (result.boundary.coverageState !== 'unavailable' ||
        facts.matches.length || result.boundary.evidenceRefs.length)) throw new ConflictException('Unavailable photo result contains evidence');
  }

  async apply(request: AiInboxRequest, result: AiInboxResult, client: PoolClient) {
    if (request.capability !== FORENSICS_PHOTO_SEARCH_CAPABILITY || request.kind !== 'read_investigation' ||
        request.requester.owner !== 'forensics' || request.requester.generation !== 1)
      throw new ForbiddenException('Photo search capability denied');
    const search = await this.searches.getSearchForUpdateTx(client, request.binding.tenantId, request.requester.referenceId);
    const task = search?.tasks.find(value => value.taskId === request.binding.jobId);
    if (!search || !task || !task.subjectRef || task.subjectRef !== request.binding.subjectRef ||
        isTerminalInternalTaskStatus(normalizeInternalTaskStatus(task)) ||
        search.source.type !== 'recording' || !search.source.cameraId || !search.requestedBy?.sub ||
        search.requestedBy.principalType !== 'user' || search.source.cameraId !== request.binding.cameraRef ||
        (search.source.siteId ?? search.source.zoneId) !== request.binding.scopeRef ||
        (search.source.siteId ? 'site' : 'zone') !== request.binding.scopeKind)
      throw new ConflictException('Photo task changed before result commit');
    const source = search.source;
    const liveActorScope = await boundedOwnerRead(this.facade.authorizePhotoRecording(search.tenantId, source.recordingId,
      { principal: search.requestedBy }));
    if (liveActorScope.cameraId !== source.cameraId) throw new ForbiddenException('Photo actor scope changed');
    const subject = await this.subjectStore.assertReadyTx(client, search.tenantId, search.requestedBy.sub, task.subjectRef);
    await boundedOwnerRead(this.subjects.assertCurrentAuthorization(subject));
    if (subject.request.recordingId !== search.source.recordingId || subject.request.cameraId !== search.source.cameraId || !subject.receipt || !subject.verifiedSha256)
      throw new ConflictException('Photo subject binding changed before commit');
    const config = await this.config.readCurrentPhotoCapabilityTx(client, search.tenantId, request.binding.serviceClientId, request.binding.configurationRevision);
    if (config.recipeRef !== request.binding.recipeVersion || config.providerRef !== request.binding.providerVersion ||
        config.modelRef !== request.binding.modelGeneration) throw new ConflictException('Photo configuration changed before commit');
    const reply = await boundedOwnerRead(this.dependencies.send<{ data?: Record<string, unknown> }>('recordings.get',
      { tenantId: search.tenantId, id: search.source.recordingId, allowedCameraIds: [search.source.cameraId] }));
    const recording = reply.data;
    if (!recording || recording.tenantId !== search.tenantId || recording.id !== search.source.recordingId ||
        recording.cameraId !== search.source.cameraId || recording.hasMedia !== true ||
        (source.siteId && recording.siteId !== source.siteId) || (source.zoneId && recording.zoneId !== source.zoneId) ||
        forensicsPhotoSearchSourceEpoch(recording, { subjectRef: task.subjectRef, version: subject.receipt.version,
          sha256: subject.verifiedSha256, policyRevision: subject.authority.policyRevision }) !== request.binding.sourceEpoch)
      throw new ConflictException('Photo recording changed before commit');
    const facts = PhotoFacts.parse(result.facts), now = new Date().toISOString();
    const evidence = new Set(result.boundary.evidenceRefs), ids = new Set<string>();
    for (const match of facts.matches) {
      const at = Date.parse(match.capturedAt);
      if (match.subjectRef !== task.subjectRef || match.cameraId !== search.source.cameraId ||
          at < Date.parse(request.requestedInterval.from) || at >= Date.parse(request.requestedInterval.to) ||
          at < Date.parse(result.boundary.observedInterval.from) || at > Date.parse(result.boundary.completeThrough) ||
          !evidence.has(match.evidenceRef) || ids.has(match.id)) throw new ForbiddenException('Photo result is outside the authorized source');
      ids.add(match.id);
    }
    if ((result.boundary.status === 'unavailable' || result.boundary.coverageState === 'unavailable') && (result.boundary.coverageState !== 'unavailable' ||
        facts.matches.length || result.boundary.evidenceRefs.length)) throw new ConflictException('Unavailable photo result contains evidence');
    const unavailable = result.boundary.status === 'unavailable' || result.boundary.coverageState !== 'complete';
    task.results = facts.matches.map(match => ({ id: match.id, subjectRef: task.subjectRef!, taskId: task.taskId,
      confidence: match.confidence, capturedAt: match.capturedAt, cameraId: source.cameraId,
      zoneId: source.zoneId, siteId: source.siteId,
      evidenceRefs: [{ evidenceId: match.evidenceRef, kind: 'frame' as const, subjectRef: task.subjectRef,
        taskId: task.taskId, resultId: match.id, capturedAt: match.capturedAt, sourceId: source.recordingId }] }));
    task.updatedAt = now; task.completedAt = now; task.internalStatus = unavailable ? 'failed' : 'completed';
    task.status = unavailable ? 'error' : 'done';
    task.error = unavailable ? 'Photo search returned unavailable or partial coverage' : undefined;
    task.errorDetail = task.error ? { message: task.error,
      code: result.boundary.status === 'unavailable' || result.boundary.coverageState === 'unavailable' ? 'ai_result_unavailable' : 'ai_result_partial',
      category: 'processor', source: 'service', retryable: false, taskId: task.taskId, searchId: search.id, at: now } : undefined;
    search.errors = search.errors.filter(error => error.taskId !== task.taskId);
    if (task.error) search.errors.push({ taskId: task.taskId, status: 'error', message: task.error });
    search.results = flattenForensicsResults(search.tasks);
    search.status = aggregateForensicsStatus(search.tasks.map(value => value.status)); search.updatedAt = now;
    await this.searches.saveSearchTx(client, search);
  }
}
