import { ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import {
  AI_WAKE_MQTT_OPTIONS,
  AiForensicsFaceSearchInputSchema,
  AiForensicsPhotoSearchInputSchema,
  PhotoSubjectFetchGrantSchema,
  AiJobClaimRequestSchema,
  AiJobLeaseRequestSchema,
  AiJobRejectRequestSchema,
  AiWorkerIdentitySchema,
  assertAiResultBinding,
  buildAiWakeTopic,
  AiRouteIdSchema,
} from '@veyviz/contracts';
import { EventEmitter } from 'node:events';
import { aiInboxHash, AiInboxStore, AiWakePublisher } from './ai-inbox.store';
import {
  AiInboxAuthority,
  AiInboxGrant,
  AiInboxGrantSchema,
  AiInboxRequest,
  AiInboxRequestSchema,
  AiInboxResultSchema,
  AiWorkerIdentity,
} from './ai-inbox.types';

export type AiInboxOptions = {
  enabled: boolean;
  leaseMs: number;
  noticeTtlMs: number;
  maxNoticeAttempts: number;
};
const FORENSICS_FACE_SEARCH_CAPABILITY = 'forensics.face_search.v1';
const FORENSICS_PHOTO_SEARCH_CAPABILITY = 'forensics.photo_subject_search.v1';
/** Owner application port. Deliberately no HTTP/RPC decorators until real machine guards are integrated. */
export class AiInboxService {
  private readonly work = new EventEmitter();
  private readonly polling = new Set<string>();
  constructor(
    private readonly store: AiInboxStore,
    private readonly authority: AiInboxAuthority,
    private readonly publisher: AiWakePublisher,
    private readonly options: AiInboxOptions,
    private readonly clock: () => Date = () => new Date(),
  ) {
    for (const [name, value] of Object.entries(options)) {
      if (name !== 'enabled' && (!Number.isSafeInteger(value) || Number(value) <= 0))
        throw new Error(`invalid AI inbox option ${name}`);
    }
    this.work.setMaxListeners(1024);
  }

  async submit(raw: unknown) {
    this.assertEnabled();
    const request = AiInboxRequestSchema.parse(raw);
    if ([FORENSICS_FACE_SEARCH_CAPABILITY, FORENSICS_PHOTO_SEARCH_CAPABILITY].includes(request.capability) && !request.binding.scopeKind) {
      throw new ForbiddenException('Forensics AI request requires a committed scope kind');
    }
    const now = this.clock();
    if (
      Date.parse(request.createdAt) > now.getTime() ||
      Date.parse(request.deadlineAt) <= now.getTime()
    )
      throw new ConflictException('AI job outside eligibility window');
    const grant = AiInboxGrantSchema.parse(await this.authority.authorizeSourceRequest(request));
    this.assertScope(grant, request);
    const saved = await this.store.enqueue(request, now, this.options.noticeTtlMs);
    // enqueue resolves only after the existing owner database transaction has committed.
    this.work.emit(this.key(grant));
    return saved;
  }

  async claim(rawIdentity: unknown, rawRequest: unknown) {
    this.assertEnabled();
    const identity = AiWorkerIdentitySchema.parse(rawIdentity);
    const request = AiJobClaimRequestSchema.parse(rawRequest);
    if (
      request.installationRef !== identity.installationRef ||
      request.sessionEpoch !== identity.sessionEpoch
    )
      throw new ForbiddenException('AI claim identity mismatch');
    let grant = await this.resolve(identity);
    const key = this.key(grant);
    if (this.polling.has(key))
      throw new ConflictException('AI worker already has a claim controller');
    this.polling.add(key);
    // Listen before querying to close the subscribe/commit race. Other replicas are discovered at bounded timeout.
    let wake: () => void = () => undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = new Promise<void>((resolve) => {
      wake = resolve;
      this.work.once(key, wake);
    });
    try {
      let jobs = await this.store.claim(grant, request, this.clock(), this.options.leaseMs);
      if (!jobs.length && request.waitSeconds > 0) {
        await Promise.race([
          changed,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, request.waitSeconds * 1000);
          }),
        ]);
        grant = await this.resolve(identity);
        jobs = await this.store.claim(grant, request, this.clock(), this.options.leaseMs);
      }
      const current = await this.resolve(identity); // Revocation/replacement during a held response must deny delivery.
      const delivered = [];
      for (const job of jobs) {
        this.assertScope(current, job);
        if (job.capability !== FORENSICS_FACE_SEARCH_CAPABILITY && job.capability !== FORENSICS_PHOTO_SEARCH_CAPABILITY) {
          delivered.push(job);
          continue;
        }
        if (!this.authority.getClaimInput) {
          throw new ServiceUnavailableException('Forensics AI input owner is not configured');
        }
        const savedRequest = await this.store.getRequest(identity.tenantId, job.jobId);
        this.assertScope(current, savedRequest);
        if (savedRequest.capability !== job.capability) {
          throw new ForbiddenException('AI claim capability changed');
        }
        const rawInput = savedRequest.capability === FORENSICS_PHOTO_SEARCH_CAPABILITY
          ? await this.authority.getClaimInput(savedRequest, job.lease.leaseUntil)
          : await this.authority.getClaimInput(savedRequest);
        if (!rawInput) {
          throw new ServiceUnavailableException('Forensics AI input is unavailable');
        }
        if (savedRequest.capability === FORENSICS_PHOTO_SEARCH_CAPABILITY) {
          const latestGrant = await this.resolve(identity);
          const checked = await this.store.verifyActiveLease(latestGrant, job.jobId, job.lease, this.clock());
          this.assertScope(latestGrant, checked.request);
          if (aiInboxHash(checked.request) !== aiInboxHash(savedRequest)) throw new ConflictException('Photo claim changed');
        }
        const input = savedRequest.capability === FORENSICS_PHOTO_SEARCH_CAPABILITY
          ? AiForensicsPhotoSearchInputSchema.parse(rawInput) : AiForensicsFaceSearchInputSchema.parse(rawInput);
        const subjectRef = input.schemaVersion === 'veyviz.forensics.photo-search-input.v1'
          ? input.subject.photoSubjectRef : input.subject.personRef;
        if (
          input.source.cameraRef !== savedRequest.binding.cameraRef ||
          input.source.scopeRef !== savedRequest.binding.scopeRef ||
          input.source.scopeKind !== savedRequest.binding.scopeKind ||
          subjectRef !== savedRequest.binding.subjectRef ||
          Date.parse(input.source.interval.from) !==
            Date.parse(savedRequest.requestedInterval.from) ||
          Date.parse(input.source.interval.to) !== Date.parse(savedRequest.requestedInterval.to)
        ) {
          throw new ForbiddenException('Forensics AI input does not match the committed request');
        }
        delivered.push({ ...job, input });
      }
      const latest = await this.resolve(identity); // Source retrieval can take long enough for an assignment revocation.
      for (const job of delivered) this.assertScope(latest, job);
      return { jobs: delivered };
    } finally {
      if (timer) clearTimeout(timer);
      this.work.removeListener(key, wake);
      this.polling.delete(key);
    }
  }

  async accept(identity: unknown, jobId: string, raw: unknown) {
    return this.changeLease(identity, jobId, raw, 'accept');
  }
  async renew(identity: unknown, jobId: string, raw: unknown) {
    return this.changeLease(identity, jobId, raw, 'renew');
  }
  async reject(identity: unknown, jobId: string, raw: unknown) {
    return this.changeLease(identity, jobId, raw, 'reject');
  }
  private async changeLease(
    rawIdentity: unknown,
    jobId: string,
    raw: unknown,
    action: 'accept' | 'renew' | 'reject',
  ) {
    this.assertEnabled();
    AiRouteIdSchema.parse(jobId);
    const identity = AiWorkerIdentitySchema.parse(rawIdentity);
    const payload =
      action === 'reject'
        ? AiJobRejectRequestSchema.parse(raw)
        : AiJobLeaseRequestSchema.parse(raw);
    const grant = await this.resolve(identity);
    this.assertScope(grant, await this.store.getRequest(identity.tenantId, jobId));
    return this.store.updateLease(
      grant,
      jobId,
      payload,
      action,
      this.clock(),
      this.options.leaseMs,
      'reason' in payload && typeof payload.reason === 'string' ? payload.reason : undefined,
    );
  }

  async result(rawIdentity: unknown, jobId: string, raw: unknown) {
    this.assertEnabled();
    AiRouteIdSchema.parse(jobId);
    const identity = AiWorkerIdentitySchema.parse(rawIdentity);
    const result = AiInboxResultSchema.parse(raw);
    const request = await this.store.getRequest(identity.tenantId, jobId);
    const grant = await this.resolve(identity);
    this.assertScope(grant, request);
    if (result.boundary.binding.jobId !== jobId)
      throw new ForbiddenException('AI result job mismatch');
    try {
      assertAiResultBinding(result.boundary.binding, request.binding);
    } catch {
      throw new ForbiddenException('AI result provenance mismatch');
    }
    if (
      Date.parse(result.boundary.observedInterval.from) <
        Date.parse(request.requestedInterval.from) ||
      Date.parse(result.boundary.observedInterval.to) > Date.parse(request.requestedInterval.to)
    )
      throw new ConflictException('AI result interval outside request');
    // Existing capability owner validates facts/evidence/consumer generation. Generic JSON cannot bypass it.
    await this.authority.validateResult(request, result);
    const current = await this.resolve(identity);
    this.assertScope(current, request);
    return this.store.recordResult(current, jobId, result, this.clock(), (client, savedRequest) =>
      this.authority.applyResult(savedRequest, result, client),
    );
  }

  async authorizePhotoFetch(rawIdentity: unknown, jobId: string, raw: unknown) {
    this.assertEnabled(); AiRouteIdSchema.parse(jobId);
    const identity = AiWorkerIdentitySchema.parse(rawIdentity), lease = AiJobLeaseRequestSchema.parse(raw);
    const grant = await this.resolve(identity);
    const first = await this.store.verifyActiveLease(grant, jobId, lease, this.clock());
    this.assertScope(grant, first.request);
    if (first.request.capability !== FORENSICS_PHOTO_SEARCH_CAPABILITY || !this.authority.getPhotoFetchGrant)
      throw new ForbiddenException('Photo fetch is unavailable');
    const ownerGrant = await this.authority.getPhotoFetchGrant(first.request);
    const current = await this.resolve(identity);
    const checked = await this.store.verifyActiveLease(current, jobId, lease, this.clock());
    this.assertScope(current, checked.request);
    const latestOwnerGrant = await this.authority.getPhotoFetchGrant(checked.request);
    const latest = await this.resolve(identity);
    const last = await this.store.verifyActiveLease(latest, jobId, lease, this.clock());
    this.assertScope(latest, last.request);
    if (aiInboxHash(first.request) !== aiInboxHash(last.request) || aiInboxHash(ownerGrant) !== aiInboxHash(latestOwnerGrant))
      throw new ConflictException('Photo job or subject changed');
    const value = PhotoSubjectFetchGrantSchema.parse({ ...(latestOwnerGrant as object), leaseUntil: last.leaseUntil });
    if (value.tenantId !== identity.tenantId || value.cameraId !== last.request.binding.cameraRef ||
        value.subjectRef !== last.request.binding.subjectRef) throw new ForbiddenException('Photo fetch binding changed');
    return value;
  }

  async publishNotices(limit = 32): Promise<{ published: number; failed: number }> {
    this.assertEnabled();
    if (!Number.isInteger(limit) || limit < 1 || limit > 128)
      throw new Error('invalid notice batch limit');
    let published = 0,
      failed = 0;
    for (let i = 0; i < limit; i++) {
      const item = await this.store.claimNotice(this.clock(), this.options.leaseMs);
      if (!item) break;
      const now = this.clock();
      if (
        Date.parse(item.notice.expiresAt) <= now.getTime() ||
        item.attempts > this.options.maxNoticeAttempts
      ) {
        await this.store.finishNotice(item, 'unavailable', now);
        failed++;
        continue;
      }
      try {
        const publishClientNotice = this.publisher.publishClientNotice?.bind(this.publisher);
        const routes = publishClientNotice
          ? await this.store.readWakeDestinations(item.notice, now)
          : { legacy: true, recipients: [] };
        let routeFailed = false;
        if (publishClientNotice) {
          for (const notice of routes.recipients) {
            try {
              await publishClientNotice(notice);
            } catch {
              routeFailed = true;
            }
          }
        }
        if (routes.legacy) {
          if (!(await this.authority.authorizeNotice(item.notice)))
            throw new ForbiddenException('AI notice association unavailable');
          const { tenantId, connectorAgentId, serviceClientId } = item.notice;
          await this.publisher.publish(
            buildAiWakeTopic({ tenantId, connectorAgentId, serviceClientId }),
            JSON.stringify(item.notice),
            AI_WAKE_MQTT_OPTIONS,
          );
        }
        if (!routes.legacy && !routes.recipients.length) {
          await this.store.finishNotice(item, 'unavailable', this.clock());
          continue;
        }
        if (routeFailed) throw new ServiceUnavailableException('AI client wake delivery unavailable');
        await this.store.finishNotice(item, 'published', this.clock());
        published++;
      } catch {
        failed++;
        await this.store.finishNotice(
          item,
          item.attempts >= this.options.maxNoticeAttempts ? 'unavailable' : 'pending',
          this.clock(),
          new Date(
            this.clock().getTime() + Math.min(60_000, 1000 * 2 ** Math.min(item.attempts - 1, 6)),
          ),
        );
      }
    }
    return { published, failed };
  }

  private async resolve(identity: AiWorkerIdentity): Promise<AiInboxGrant> {
    const grant = AiInboxGrantSchema.parse(await this.authority.resolveWorker(identity));
    if (
      !grant.association.enabled ||
      grant.association.tenantId !== identity.tenantId ||
      grant.association.serviceClientId !== identity.serviceClientId ||
      grant.installationRef !== identity.installationRef ||
      grant.sessionEpoch !== identity.sessionEpoch
    )
      throw new ForbiddenException('AI service identity revoked or replaced');
    return grant;
  }
  private assertScope(
    grant: AiInboxGrant,
    request: Pick<AiInboxRequest, 'binding' | 'capability' | 'kind'>,
  ) {
    const a = grant.association,
      b = request.binding;
    if (
      !a.enabled ||
      a.tenantId !== b.tenantId ||
      a.connectorAgentId !== b.connectorAgentId ||
      a.serviceClientId !== b.serviceClientId ||
      a.associationVersion !== b.associationVersion ||
      !Object.prototype.hasOwnProperty.call(grant.capabilities, request.capability) ||
      !grant.kinds.includes(request.kind) ||
      !grant.cameraRefs.includes(b.cameraRef) ||
      !grant.scopeRefs.includes(b.scopeRef)
    )
      throw new ForbiddenException('AI job outside current grant');
  }
  private key(grant: AiInboxGrant) {
    return JSON.stringify([grant.association.tenantId, grant.association.serviceClientId]);
  }
  private assertEnabled() {
    if (!this.options.enabled) throw new ServiceUnavailableException('AI inbox target is disabled');
  }
}
