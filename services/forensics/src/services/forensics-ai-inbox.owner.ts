import {
  Inject,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  AiForensicsFaceSearchInputSchema,
  AiForensicsPhotoSearchInputSchema,
  type AiInboxRequest,
  type AiInboxResult,
} from '@veyviz/contracts';
import { ForensicsDependencyClient } from '../dependencies/forensics-dependency.client';
import {
  aggregateForensicsStatus,
  flattenForensicsResults,
  ForensicsStore,
} from './forensics.store';
import type { AiInboxResultValidator, AiInboxSourceValidator } from './ai-inbox.runtime';
import type { ForensicsSearchRecord } from './forensics.types';
import { assertRecordingSourceUrl } from './processor-adapter.service';
import { forensicsFaceSearchSourceEpoch } from './forensics-ai-source';
import { FORENSICS_PHOTO_SEARCH_CAPABILITY, ForensicsPhotoAiOwner } from './forensics-photo-ai.owner';
import {
  ForensicsAiFaceSearchConfigurationSchema,
  type ForensicsAiFaceSearchConfigurationQuery,
  type ForensicsAiFaceSearchConfigurationReader,
} from '../domains/forensics/forensics.service';
export { forensicsFaceSearchSourceEpoch } from './forensics-ai-source';

export const FORENSICS_FACE_SEARCH_CAPABILITY = 'forensics.face_search.v1';

const FaceSearchFactsSchema = z
  .object({
    schemaVersion: z.literal('veyviz.forensics.face-search-result.v1'),
    matches: z
      .array(
        z
          .object({
            id: z
              .string()
              .trim()
              .min(1)
              .max(180)
              .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
            personId: z
              .string()
              .trim()
              .min(1)
              .max(180)
              .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
            cameraId: z
              .string()
              .trim()
              .min(1)
              .max(180)
              .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
            capturedAt: z.string().datetime({ offset: true }),
            confidence: z.number().min(0).max(1),
            evidenceRef: z
              .string()
              .trim()
              .min(1)
              .max(180)
              .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
          })
          .strict(),
      )
      .max(1000),
  })
  .strict();

@Injectable()
export class ForensicsAiInboxOwner implements AiInboxSourceValidator, AiInboxResultValidator {
  constructor(
    private readonly store: ForensicsStore,
    private readonly dependencies: ForensicsDependencyClient,
    @Optional()
    @Inject('FORENSICS_AI_FACE_SEARCH_CONFIGURATION_READER')
    private readonly configurationReader?: ForensicsAiFaceSearchConfigurationReader,
    @Optional() private readonly photoOwner?: ForensicsPhotoAiOwner,
  ) {}

  async assertCommittedSource(request: AiInboxRequest) {
    if (request.capability === FORENSICS_PHOTO_SEARCH_CAPABILITY) {
      if (!this.photoOwner) throw new ServiceUnavailableException('Photo search owner is unavailable');
      await this.photoOwner.authorize(request); return;
    }
    await this.authorizeCommittedSource(request);
  }

  async assertCommittedConfiguration(request: AiInboxRequest) {
    if (request.capability === FORENSICS_PHOTO_SEARCH_CAPABILITY) {
      if (!this.photoOwner) throw new ServiceUnavailableException('Photo search owner is unavailable');
      await this.photoOwner.authorize(request); return;
    }
    if (!this.configurationReader) {
      throw new ServiceUnavailableException('Forensics AI configuration owner is not configured');
    }
    const { search, task } = await this.loadSearchAndTask(request);
    if (search.source.type !== 'recording') {
      throw new ForbiddenException('AI source must be a tenant-owned registered recording');
    }
    const person = search.people.find((item) => item.personId === task.personId);
    const faceRefs = Array.isArray(person?.faceReferences)
      ? person.faceReferences.filter(isObject)
      : [];
    const face = faceRefs.find(
      (item) => typeof item.attachmentId === 'string' && typeof item.faceUrl === 'string',
    );
    if (!person || !face) {
      throw new ConflictException('Forensics search has no committed Watchlist face attachment');
    }
    const query: ForensicsAiFaceSearchConfigurationQuery = {
      tenantId: search.tenantId,
      serviceClientId: request.binding.serviceClientId,
      searchId: search.id,
      taskId: task.taskId,
      recordingId: search.source.recordingId,
      cameraRef: search.source.cameraId!,
      scopeKind: request.binding.scopeKind!,
      scopeRef: request.binding.scopeRef,
      subjectRef: person.personId,
      faceAttachmentId: face.attachmentId as string,
      faceUrl: face.faceUrl as string,
    };
    const configuration = ForensicsAiFaceSearchConfigurationSchema.parse(
      await this.configurationReader.readRevision(query, request.binding.configurationRevision),
    );
    if (
      configuration.tenantId !== query.tenantId ||
      configuration.serviceClientId !== query.serviceClientId ||
      configuration.recordingId !== query.recordingId ||
      configuration.cameraRef !== query.cameraRef ||
      configuration.scopeKind !== query.scopeKind ||
      configuration.scopeRef !== query.scopeRef ||
      configuration.subjectRef !== query.subjectRef ||
      configuration.sourceEpoch !== request.binding.sourceEpoch ||
      configuration.configurationRevision !== request.binding.configurationRevision ||
      configuration.recipeVersion !== request.binding.recipeVersion ||
      configuration.providerVersion !== request.binding.providerVersion ||
      configuration.modelGeneration !== request.binding.modelGeneration ||
      Date.parse(configuration.requestedInterval.from) !==
        Date.parse(request.requestedInterval.from) ||
      Date.parse(configuration.requestedInterval.to) !== Date.parse(request.requestedInterval.to)
    ) {
      throw new ConflictException('Pinned Forensics AI configuration does not match the request');
    }
  }

  async getClaimInput(request: AiInboxRequest, leaseUntil?: string) {
    if (request.capability === FORENSICS_PHOTO_SEARCH_CAPABILITY) {
      if (!this.photoOwner) throw new ServiceUnavailableException('Photo search owner is unavailable');
      const { search, source, subject } = await this.photoOwner.authorize(request);
      if (!subject.receipt || !subject.verifiedSha256) throw new ConflictException('Photo subject is unavailable');
      const remaining = Math.floor((Math.min(Date.parse(request.deadlineAt), Date.parse(leaseUntil ?? '')) - Date.now()) / 1000);
      if (!Number.isFinite(remaining) || remaining < 1) throw new ConflictException('Photo search lease expired');
      const signed = await this.dependencies.send<{ signedUrl?: unknown; signedUrlExp?: unknown; data?: { signedUrl?: unknown; signedUrlExp?: unknown } }>('recordings.signed_url',
        { tenantId: search.tenantId, id: source.recordingId, ttl: Math.min(300, remaining), allowedCameraIds: [source.cameraId] });
      const url = signed.signedUrl ?? signed.data?.signedUrl;
      const expires = signed.signedUrlExp ?? signed.data?.signedUrlExp;
      if (typeof url !== 'string' || typeof expires !== 'number' || !Number.isSafeInteger(expires) ||
          expires <= Date.now() || expires > Math.min(Date.parse(request.deadlineAt), Date.parse(leaseUntil ?? '')))
        throw new ServiceUnavailableException('Lease-bounded recording media URL is unavailable');
      const hosts = (process.env.FORENSICS_ALLOWED_SOURCE_HOSTS ?? '').split(',').map(host => host.trim()).filter(Boolean);
      try { assertRecordingSourceUrl(url, hosts); } catch { throw new ForbiddenException('Recording URL is outside approved hosts'); }
      const latest = await this.photoOwner.authorize(request);
      if (latest.subject.bindingHash !== subject.bindingHash || latest.subject.receipt?.version !== subject.receipt.version ||
          latest.subject.verifiedSha256 !== subject.verifiedSha256 || latest.source.recordingId !== source.recordingId ||
          latest.source.cameraId !== source.cameraId) throw new ConflictException('Photo claim source changed');
      return AiForensicsPhotoSearchInputSchema.parse({ schemaVersion: 'veyviz.forensics.photo-search-input.v1',
        source: { type: 'registered_recording', recordingId: source.recordingId, cameraRef: source.cameraId,
          scopeRef: request.binding.scopeRef, scopeKind: request.binding.scopeKind, url, interval: request.requestedInterval },
        subject: { photoSubjectRef: subject.request.subjectRef, objectVersion: subject.receipt.version,
          sha256: subject.verifiedSha256, contentType: subject.request.content.contentType,
          byteLength: subject.request.content.byteLength, policyRevision: subject.authority.policyRevision } });
    }
    const { search, source, person, selectedFace } = await this.authorizeCommittedSource(request);
    const hosts = (process.env.FORENSICS_ALLOWED_SOURCE_HOSTS ?? '')
      .split(',')
      .map((host) => host.trim())
      .filter(Boolean);
    const faceUrl = selectedFace.faceUrl;
    if (typeof faceUrl !== 'string') {
      throw new ConflictException('Forensics search has no authorized Watchlist face URL');
    }
    try {
      assertRecordingSourceUrl(faceUrl, hosts);
    } catch {
      throw new ForbiddenException('Watchlist face URL is outside the approved media hosts');
    }

    const signed = await this.dependencies.send<{
      signedUrl?: unknown;
      data?: { signedUrl?: unknown };
    }>('recordings.signed_url', {
      tenantId: search.tenantId,
      id: source.recordingId,
      ttl: 300,
      allowedCameraIds: [source.cameraId],
    });
    const url = signed.signedUrl ?? signed.data?.signedUrl;
    if (typeof url !== 'string') {
      throw new ServiceUnavailableException('Registered recording media URL is unavailable');
    }
    try {
      assertRecordingSourceUrl(url, hosts);
    } catch {
      throw new ForbiddenException('Registered recording URL is outside the approved media hosts');
    }

    return AiForensicsFaceSearchInputSchema.parse({
      schemaVersion: 'veyviz.forensics.face-search-input.v1',
      source: {
        type: 'registered_recording',
        recordingId: source.recordingId,
        cameraRef: source.cameraId,
        scopeRef: request.binding.scopeRef,
        scopeKind: request.binding.scopeKind,
        url,
        interval: request.requestedInterval,
      },
      subject: {
        personRef: person.personId,
        faceUrl,
        minimumConfidence: person.similarityThreshold ?? 0,
      },
    });
  }

  async getPhotoFetchGrant(request: AiInboxRequest) {
    if (request.capability !== FORENSICS_PHOTO_SEARCH_CAPABILITY || !this.photoOwner)
      throw new ServiceUnavailableException('Photo fetch owner is unavailable');
    const { subject } = await this.photoOwner.authorize(request);
    if (!subject.receipt || !subject.verifiedSha256) throw new ConflictException('Photo subject is unavailable');
    return { tenantId: subject.request.tenantId, cameraId: subject.request.cameraId, subjectRef: subject.request.subjectRef,
      storageBindingId: subject.authority.storageBindingId, storageBindingRevision: subject.authority.storageBindingRevision,
      bucket: subject.authority.bucket, objectKey: subject.authority.objectKey, version: subject.receipt.version,
      sha256: subject.verifiedSha256, contentType: subject.request.content.contentType, byteLength: subject.request.content.byteLength };
  }

  private async authorizeCommittedSource(request: AiInboxRequest) {
    const search = await this.loadSearch(request);
    const { source, task } = this.assertSearchBinding(search, request);
    const principal = search.requestedBy;
    if (!principal?.sub || (principal.principalType && principal.principalType !== 'user')) {
      throw new ForbiddenException('Forensics search requester is not an authorized user');
    }
    const person = search.people.find((item) => item.personId === task.personId);
    const snapshotRefs = Array.isArray(person?.faceReferences)
      ? person.faceReferences.filter(isObject)
      : [];
    const selectedFace = snapshotRefs.find(
      (item) => typeof item.attachmentId === 'string' && typeof item.faceUrl === 'string',
    );
    if (!person || !selectedFace) {
      throw new ConflictException('Forensics search has no versioned Watchlist face attachment');
    }
    const watchlistReply = await this.dependencies.send<{ data?: Record<string, unknown> }>(
      'watchlist.get',
      { tenantId: search.tenantId, id: task.personId },
    );
    const attachments = Array.isArray(watchlistReply.data?.attachments)
      ? watchlistReply.data.attachments.filter(isObject)
      : [];
    if (
      !attachments.some(
        (item) => item.id === selectedFace.attachmentId && item.url === selectedFace.faceUrl,
      )
    ) {
      throw new ConflictException('Watchlist face attachment changed after the search was queued');
    }

    const permissions = await Promise.all(
      ['forensics.searches.execute', 'recording.files.read'].map(async (permissionId) => {
        const reply = await this.dependencies.send<{ data?: unknown }>(
          'iam.allowed_cameras.resolve',
          {
            tenantId: search.tenantId,
            body: {
              principalType: 'user',
              principalIds: [principal.sub],
              permissionId,
            },
          },
        );
        return Array.isArray(reply.data) && reply.data.includes(source.cameraId);
      }),
    );
    if (permissions.some((allowed) => !allowed)) {
      throw new ForbiddenException('Forensics recording access is no longer authorized');
    }

    const reply = await this.dependencies.send<{ data?: Record<string, unknown> }>(
      'recordings.get',
      {
        tenantId: search.tenantId,
        id: source.recordingId,
        allowedCameraIds: [source.cameraId],
      },
    );
    const recording = reply.data;
    if (
      !recording ||
      recording.tenantId !== search.tenantId ||
      recording.id !== source.recordingId ||
      recording.cameraId !== source.cameraId ||
      recording.hasMedia !== true ||
      typeof recording.vaultKey !== 'string' ||
      !recording.vaultKey.trim()
    ) {
      throw new NotFoundException('Registered recording is unavailable');
    }
    if (
      (source.siteId &&
        typeof recording.siteId === 'string' &&
        source.siteId !== recording.siteId) ||
      (source.zoneId && typeof recording.zoneId === 'string' && source.zoneId !== recording.zoneId)
    ) {
      throw new ConflictException('Registered recording scope changed');
    }

    const from = timestamp(recording.tStart);
    const to = timestamp(recording.tEnd);
    const requestedFrom = Date.parse(request.requestedInterval.from);
    const requestedTo = Date.parse(request.requestedInterval.to);
    if (
      from === undefined ||
      to === undefined ||
      from <= 0 ||
      from >= to ||
      requestedFrom < from ||
      requestedTo > to
    ) {
      throw new ConflictException('AI request interval is outside the registered recording');
    }
    const sourceEpoch = forensicsFaceSearchSourceEpoch(recording, selectedFace.attachmentId);
    if (request.binding.sourceEpoch !== sourceEpoch) {
      throw new ConflictException('Registered recording changed after the search was queued');
    }
    if (task.personId !== request.binding.subjectRef) {
      throw new ForbiddenException('AI request subject does not match the committed search');
    }
    return { search, source, task, person, selectedFace, recording };
  }

  private assertOwnerInterval(source: ForensicsSearchRecord['source'], matches: Array<{ capturedAt: string }>) {
    const interval = source.type === 'recording' ? source.recordingInterval : undefined;
    if (interval && matches.some(match => Date.parse(match.capturedAt) < Date.parse(interval.from) || Date.parse(match.capturedAt) >= Date.parse(interval.to))) {
      throw new BadRequestException('AI face-search match is outside the committed recording interval');
    }
  }

  async validate(request: AiInboxRequest, result: AiInboxResult) {
    if (request.capability === FORENSICS_PHOTO_SEARCH_CAPABILITY) {
      if (!this.photoOwner) throw new ServiceUnavailableException('Photo search owner is unavailable');
      return this.photoOwner.validate(request, result);
    }
    await this.assertCommittedSource(request);
    const { search, task } = await this.loadSearchAndTask(request);
    const facts = FaceSearchFactsSchema.parse(result.facts);
    this.assertOwnerInterval(search.source, facts.matches);
    const evidence = new Set(result.boundary.evidenceRefs);
    const person = search.people.find((item) => item.personId === task.personId);
    const threshold = person?.similarityThreshold ?? 0;
    const matchIds = new Set<string>();
    for (const match of facts.matches) {
      if (
        match.personId !== task.personId ||
        match.cameraId !== search.source.cameraId ||
        Date.parse(match.capturedAt) < Date.parse(result.boundary.observedInterval.from) ||
        Date.parse(match.capturedAt) > Date.parse(result.boundary.completeThrough) ||
        Date.parse(match.capturedAt) < Date.parse(request.requestedInterval.from) ||
        Date.parse(match.capturedAt) > Date.parse(request.requestedInterval.to) ||
        match.confidence < threshold ||
        !evidence.has(match.evidenceRef) ||
        matchIds.has(match.id)
      ) {
        throw new BadRequestException('AI face-search result is outside its authorized evidence');
      }
      matchIds.add(match.id);
    }
    if (
      result.boundary.status === 'unavailable' &&
      (result.boundary.coverageState !== 'unavailable' ||
        facts.matches.length > 0 ||
        result.boundary.evidenceRefs.length > 0)
    ) {
      throw new BadRequestException('Unavailable AI result cannot contain face matches');
    }
  }

  async apply(request: AiInboxRequest, result: AiInboxResult, client: PoolClient) {
    if (request.capability === FORENSICS_PHOTO_SEARCH_CAPABILITY) {
      if (!this.photoOwner) throw new ServiceUnavailableException('Photo search owner is unavailable');
      return this.photoOwner.apply(request, result, client);
    }
    this.assertCapabilityRequest(request);
    const search = await this.store.getSearchForUpdateTx(
      client,
      request.binding.tenantId,
      request.requester.referenceId,
    );
    if (!search) throw new NotFoundException('Forensics search no longer exists');
    const { source, task } = this.assertSearchBinding(search, request);
    if (task.internalStatus === 'cancelled') throw new ConflictException('Forensics task is cancelled');
    const facts = FaceSearchFactsSchema.parse(result.facts);
    this.assertOwnerInterval(search.source, facts.matches);
    const now = new Date().toISOString();
    const unavailable = result.boundary.status === 'unavailable';
    const partial = result.boundary.coverageState === 'partial';
    const reason = result.boundary.unavailableReason;
    const matches = facts.matches.map((match) => ({
      id: match.id,
      personId: task.personId,
      personName: task.personName,
      confidence: match.confidence,
      capturedAt: match.capturedAt,
      cameraId: source.cameraId,
      zoneId: source.zoneId,
      siteId: source.siteId,
      taskId: task.taskId,
      evidenceRefs: [
        {
          evidenceId: match.evidenceRef,
          kind: 'frame' as const,
          label: 'Matched frame in registered recording',
          capturedAt: match.capturedAt,
          sourceId: source.recordingId,
          taskId: task.taskId,
          resultId: match.id,
          personId: task.personId,
        },
      ],
      sourceSnapshot: {
        sourceType: 'recording' as const,
        recordingId: source.recordingId,
        cameraId: source.cameraId,
        zoneId: source.zoneId,
        siteId: source.siteId,
        capturedAt: match.capturedAt,
        sourceId: request.binding.sourceEpoch,
      },
    }));

    task.results = mergeResults(task.results ?? [], matches);
    task.updatedAt = now;
    task.completedAt = now;
    task.internalStatus = unavailable || partial ? 'failed' : 'completed';
    task.status = unavailable || partial ? 'error' : 'done';
    task.error = unavailable
      ? `AI search unavailable (${reason})`
      : partial
        ? `AI search returned partial coverage through ${result.boundary.completeThrough}`
        : undefined;
    task.errorDetail = task.error
      ? {
          message: task.error,
          code: unavailable ? 'ai_result_unavailable' : 'ai_result_partial',
          category: 'processor',
          source: 'service',
          retryable: false,
          taskId: task.taskId,
          searchId: search.id,
          at: now,
        }
      : undefined;
    task.sourceSnapshot = {
      sourceType: 'recording',
      recordingId: source.recordingId,
      cameraId: source.cameraId,
      zoneId: source.zoneId,
      siteId: source.siteId,
      sourceId: request.binding.sourceEpoch,
    };
    search.errors = search.errors.filter((error) => error.taskId !== task.taskId);
    if (task.error) {
      search.errors.push({
        taskId: task.taskId,
        personId: task.personId,
        status: 'error',
        code: unavailable ? 'ai_result_unavailable' : 'ai_result_partial',
        message: task.error,
        errorDetail: task.errorDetail,
      });
    }
    search.results = flattenForensicsResults(search.tasks);
    search.status = aggregateForensicsStatus(search.tasks.map((item) => item.status));
    search.updatedAt = now;
    await this.store.saveSearchTx(client, search);
  }

  private async loadSearch(request: AiInboxRequest) {
    this.assertCapabilityRequest(request);
    const search = await this.store.getSearch(
      request.binding.tenantId,
      request.requester.referenceId,
    );
    if (!search) throw new NotFoundException('Forensics search no longer exists');
    this.assertSearchBinding(search, request);
    return search;
  }

  private assertCapabilityRequest(request: AiInboxRequest) {
    if (
      request.requester.owner !== 'forensics' ||
      request.requester.generation !== 1 ||
      request.capability !== FORENSICS_FACE_SEARCH_CAPABILITY ||
      request.kind !== 'read_investigation'
    ) {
      throw new ForbiddenException('AI request is outside the Forensics face-search capability');
    }
  }

  private async loadSearchAndTask(request: AiInboxRequest) {
    const search = await this.loadSearch(request);
    const { task } = this.assertSearchBinding(search, request);
    return { search, task };
  }

  private assertSearchBinding(search: ForensicsSearchRecord, request: AiInboxRequest) {
    if (search.tenantId !== request.binding.tenantId || search.source.type !== 'recording') {
      throw new ForbiddenException('AI source must be a tenant-owned registered recording');
    }
    const source = search.source;
    const task = search.tasks.find((item) => item.taskId === request.binding.jobId);
    const person = task && search.people.find((item) => item.personId === task.personId);
    if (
      !task ||
      !person ||
      !task.personId ||
      !task.personName ||
      !!task.subjectRef ||
      !source.recordingId ||
      !source.cameraId ||
      !(source.siteId || source.zoneId) ||
      request.binding.cameraRef !== source.cameraId ||
      request.binding.scopeRef !== (source.siteId ?? source.zoneId) ||
      request.binding.scopeKind !== (source.siteId ? 'site' : source.zoneId ? 'zone' : undefined) ||
      request.binding.subjectRef !== task.personId
    ) {
      throw new ForbiddenException('AI request does not match the committed Forensics task');
    }
    return { source, task: task as typeof task & { personId: string; personName: string } };
  }
}

function timestamp(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
}

function mergeResults<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const byId = new Map(existing.map((item) => [item.id, item]));
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
