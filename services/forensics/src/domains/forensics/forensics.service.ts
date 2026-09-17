import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { aggregateForensicsStatus, flattenForensicsResults } from '../../services/forensics.store';
import { ForensicsDispatchOutboxStore } from '../../orchestrator/forensics-outbox.store';
import {
  mapInternalTaskStatusToPublicStatus,
  normalizeInternalTaskStatus,
} from '../../orchestrator/forensics-state-machine';
import { ForensicsProcessorAdapterService } from '../../services/processor-adapter.service';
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
  type ForensicsCallbackEvent,
  type ForensicsCallbackHistoryItem,
  type ForensicsSearchPerson,
  type ForensicsSearchReadModel,
  type ForensicsSearchRecord as SearchRecord,
  type ForensicsSearchTask,
  type ForensicsTaskLifecycleStatus,
} from '../../services/forensics.types';
import { requireInternalServiceJwt, type InternalMessage } from '../internal-service-jwt';
import type { InternalServiceJwtClaims } from '../internal-service-jwt';
import type { TenantPurgeResult } from '@veyviz/contracts';
import { ForensicsStore } from '../../services/forensics.store';
import { ForensicsTenantPurgeService } from './forensics-tenant-purge.service';
import {
  ForensicsOwnerFacade,
  type ForensicsPrincipalContext,
  type ForensicsPublicProjection,
} from './forensics-owner.facade';

type StartSearchMessage = InternalMessage & {
  body?: unknown;
  requestId?: string;
  sourceIp?: string;
};

type SearchLookupMessage = InternalMessage & {
  id?: string;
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

type TenantPurgeMessage = InternalMessage & {
  purgeId?: string;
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
  ) {}

  async startSearch(payload: StartSearchMessage): Promise<{ data: ForensicsPublicProjection }> {
    const claims = await requireInternalServiceJwt(payload, {
      expectedPurpose: 'forensics.searches.start',
    });
    const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
    const rawBody = payload.body;
    this.rejectPrincipalMismatch(extractStartPrincipal(rawBody), principal);
    const body = await this.prepareStartRequest(rawBody, tenantId, principal, payload);
    const searchId = this.store.createSearchId();
    const nowIso = new Date().toISOString();
    const search: SearchRecord = ForensicsSearchRecordSchema.parse({
      id: searchId,
      tenantId,
      status: 'queued',
      createdAt: nowIso,
      updatedAt: nowIso,
      requestId: body.requestId ?? payload.requestId,
      source: body.source,
      requestedBy: body.requestedBy,
      people: body.people,
      tasks: body.people.map((person) => this.buildTask(person, nowIso)),
      results: [],
      errors: [],
    });

    if (!this.processor.isEnabled()) {
      throw new ServiceUnavailableException(
        'Forensics processor integration is not configured yet.',
      );
    }

    const callbackUrl = this.processor.buildCallbackUrl();
    const dispatchRequests = search.people.map((person, index) => ({
      searchId: search.id,
      taskId: search.tasks[index]?.taskId ?? randomUUID(),
      tenantId,
      source: body.source,
      person,
      callbackUrl,
      requestId: body.requestId ?? payload.requestId,
    }));

    const persisted = await this.dispatchOutbox.persistSearchAndDispatches(
      search,
      dispatchRequests,
    );

    await this.store.updateSearch(tenantId, persisted.id, (record) => record, {
      auditEvent: {
        tenantId,
        actorId: body.requestedBy?.sub,
        actorType: 'requester',
        eventType: 'forensics.search.start',
        detail: { sourceType: body.source.type, personCount: body.people.length },
      },
    });
    const publicStatus = this.facade.project(persisted);
    await this.facade.recordPolicyAudit({
      tenantId,
      principal: body.requestedBy!,
      action: 'forensics.search.start',
      sourceIp: payload.sourceIp,
      requestId: payload.requestId,
      context: { searchId: persisted.id, sourceType: body.source.type },
    });
    await this.facade
      .publishSearch(persisted, publicStatus)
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
    const prepared = isOwnerStartInput(body)
      ? await this.facade.hydrateStart(tenantId, {
          request: body.request,
          principal,
          sourceIp: payload.sourceIp,
          requestId: payload.requestId,
        })
      : this.parseLegacyStart(body);
    try {
      this.processor.assertSourceAllowed(prepared.source);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'forensics source is not allowed',
      );
    }
    return prepared;
  }

  async getSearch(
    payload: SearchLookupMessage,
  ): Promise<{ data: ForensicsPublicProjection | null }> {
    const claims = await requireInternalServiceJwt(payload, {
      expectedPurpose: 'forensics.searches.get',
    });
    const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
    this.rejectPrincipalMismatch(payload.authContext, principal);
    const searchId = this.requireSearchId(payload);
    const record = await this.store.getSearch(tenantId, searchId);
    if (!record) return { data: null };
    const publicStatus = await this.facade.projectForRead(tenantId, record, {
      principal,
      sourceIp: payload.sourceIp,
      requestId: payload.requestId,
    });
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

  async ingestCallback(payload: CallbackMessage): Promise<{ data: ForensicsPublicProjection }> {
    const claims = await requireInternalServiceJwt(payload, {
      expectedPurpose: 'forensics.callbacks.ingest',
    });
    const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
    this.rejectPrincipalMismatch(payload.authContext, principal);
    const callbackPrincipal = this.facade.assertCallbackIdentity(tenantId, principal);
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

    const enrichedEvent = this.enrichCallbackEvent(rawEvent, current, task);
    const alreadyApplied = this.wasCallbackAlreadyApplied(task, enrichedEvent);
    if (alreadyApplied) {
      return {
        data: this.facade.project(current),
      };
    }

    await this.store.updateSearch(tenantId, body.searchId, (record) => record, {
      callbackEvent: enrichedEvent,
      auditEvent: {
        tenantId,
        actorId: 'forensics-callback',
        actorType: 'callback',
        eventType: 'forensics.callback.accepted',
        searchId: body.searchId,
        taskId,
        detail: {
          eventId: rawEvent.eventId,
          dedupeKey: rawEvent.dedupeKey,
          status: rawEvent.status,
          resultCount: rawEvent.results?.length ?? 0,
        },
      },
    });

    const projected = await this.store.updateSearch(
      tenantId,
      body.searchId,
      (record) => this.applyCallbackEvent(record, enrichedEvent),
      {
        auditEvent: {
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
        },
      },
    );

    if (!projected) {
      throw new NotFoundException(`Forensics search ${body.searchId} not found`);
    }

    const publicStatus = this.facade.project(projected);
    await this.facade.recordPolicyAudit({
      tenantId,
      principal: callbackPrincipal,
      action: 'forensics.callback.write',
      sourceIp: payload.sourceIp,
      requestId: payload.requestId,
      context: { searchId: body.searchId, taskId, status: body.status },
    });
    await this.facade
      .publishSearch(projected, publicStatus)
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
    return this.tenantPurge.purgeTenant(tenantId);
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

  private requireTenant(payload: InternalMessage): string {
    const tenantId = payload?.tenantId?.trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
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
    return ForensicsSearchStartSchema.parse(body);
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

  private enrichCallbackEvent(
    event: ForensicsCallbackEvent,
    record: SearchRecord,
    task: SearchRecord['tasks'][number],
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

    return {
      ...event,
      taskId: event.taskId ?? task.taskId,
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
    };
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

    const nowIso = event.processedAt ?? new Date().toISOString();
    const previousStatus = task.status;
    const previousInternalStatus = normalizeInternalTaskStatus(task);
    const incomingResults = normalizeForensicsCallbackResults(
      task,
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
