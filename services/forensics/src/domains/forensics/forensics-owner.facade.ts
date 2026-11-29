import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { z } from 'zod';
import { deriveForensicsRecordingUrl, protectForensicsEvidence, readForensicsEvidence } from './forensics-evidence';
import { ForensicsDependencyClient } from '../../dependencies/forensics-dependency.client';
import type { ForensicsSearchRecord, ForensicsSearchStart } from '../../services/forensics.types';
import {
  prepareForensicsSearchRequest,
  type CameraRegistryItem,
  type ForensicsFacadeStartInput,
} from './forensics-request.facade';

export type ForensicsPrincipalContext = {
  sub: string;
  email?: string;
  principalType?: 'user' | 'client' | 'device';
  principalIds?: string[];
  sid?: string;
  jti?: string;
};

type OwnerRequestContext = {
  principal?: ForensicsPrincipalContext;
  sourceIp?: string;
  requestId?: string;
};

type StartOwnerInput = OwnerRequestContext & {
  request: ForensicsFacadeStartInput['request'];
};

const TenantForensicsFeatureMapSchema = z.record(
  z.string().min(1),
  z
    .object({
      topLevel: z.object({ forensics: z.boolean().optional() }).passthrough().optional(),
      forensicsFeatures: z.object({ search: z.boolean().optional() }).passthrough().optional(),
    })
    .passthrough(),
);

export type ForensicsPublicProjection = Record<string, unknown> & {
  canRetry?: boolean;
  items: Array<Record<string, unknown> & { id: string }>;
  tasks: Array<Record<string, unknown>>;
  errors: Array<{ taskId?: string; personId?: string; message: string }>;
};

@Injectable()
export class ForensicsOwnerFacade {
  private readonly logger = new Logger(ForensicsOwnerFacade.name);
  constructor(private readonly dependencies: ForensicsDependencyClient) {}

  async authorizePhotoRecording(tenantId: string, recordingId: string, context: OwnerRequestContext) {
    const principal = this.requirePrincipal(context.principal);
    if (principal.principalType !== 'user' || !this.isSearchEnabled(tenantId))
      throw new ForbiddenException('Photo search requires an authorized human');
    const [executeIds, readIds] = await Promise.all([
      this.resolveAllowedCameraIds(tenantId, principal, 'forensics.searches.execute', context.sourceIp, context.requestId),
      this.resolveAllowedCameraIds(tenantId, principal, 'recording.files.read', context.sourceIp, context.requestId),
    ]);
    const reply = await this.send<{ data?: Record<string, unknown> }>('recordings.get', {
      tenantId, id: recordingId, allowedCameraIds: readIds,
    });
    const cameraId = text(reply.data?.cameraId);
    if (reply.data?.tenantId !== tenantId || reply.data?.id !== recordingId || reply.data?.hasMedia !== true || !cameraId ||
        !executeIds.some(id => comparable(id) === comparable(cameraId)) ||
        !readIds.some(id => comparable(id) === comparable(cameraId)))
      throw new NotFoundException('Recording is unavailable');
    return { recordingId, cameraId };
  }

  async hydrateStart(tenantId: string, input: StartOwnerInput): Promise<ForensicsSearchStart> {
    const principal = this.requirePrincipal(input.principal);
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      principal,
      'forensics.searches.execute',
      input.sourceIp,
      input.requestId,
    );
    const watchlistPeople = await Promise.all(
      unique(input.request.personIds).map(async (id) => {
        const response = await this.send<{ data?: Record<string, unknown> }>('watchlist.get', {
          tenantId,
          id,
        });
        return response.data;
      }),
    );

    let recording: ForensicsFacadeStartInput['recording'];
    if (input.request.source.type === 'recording') {
      const recordingReadCameraIds = await this.resolveAllowedCameraIds(
        tenantId,
        principal,
        'recording.files.read',
        input.sourceIp,
        input.requestId,
      );
      const id = input.request.source.recordingId;
      const [metadata, signed, registry] = await Promise.all([
        this.send<{ data?: Record<string, unknown> }>('recordings.get', {
          tenantId,
          id,
          allowedCameraIds: recordingReadCameraIds,
        }),
        this.send<{ signedUrl?: string; data?: { signedUrl?: string } }>('recordings.signed_url', {
          tenantId,
          id,
          ttl: 900,
          allowedCameraIds: recordingReadCameraIds,
        }),
        this.send<{ items?: CameraRegistryItem[]; data?: CameraRegistryItem[] }>(
          'cameras.registry',
          {
            tenantId,
            query: {},
            authContext: this.authContext(principal, 'camera.registry.read', input.sourceIp),
          },
        ).catch((): { items?: CameraRegistryItem[]; data?: CameraRegistryItem[] } => ({})),
      ]);
      if (!metadata.data) {
        throw new NotFoundException(`Recording ${id} not found`);
      }
      recording = {
        recordingId: id,
        cameraId: text(metadata.data.cameraId),
        zoneId: text(metadata.data.zoneId),
        tStart: metadata.data.tStart,
        tEnd: metadata.data.tEnd,
        meta: isObject(metadata.data.meta) ? metadata.data.meta : undefined,
        signedUrl: signed.signedUrl ?? signed.data?.signedUrl,
        cameraRegistry: registry.items ?? registry.data ?? [],
      };
    }

    return prepareForensicsSearchRequest({
      featureEnabled: this.isSearchEnabled(tenantId),
      request: input.request,
      requestedBy: principal,
      allowedCameraIds,
      watchlistPeople: watchlistPeople.filter(isObject),
      recording,
    });
  }

  private isSearchEnabled(tenantId: string): boolean {
    const raw = process.env.VV_TENANT_MENU_CONFIG_JSON?.trim();
    if (!raw) {
      if (process.env.NODE_ENV === 'production') {
        throw new ServiceUnavailableException('Forensics tenant feature configuration is required');
      }
      return true;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new BadRequestException('VV_TENANT_MENU_CONFIG_JSON must contain valid JSON');
    }
    const config = TenantForensicsFeatureMapSchema.safeParse(parsed);
    if (!config.success) {
      throw new BadRequestException('VV_TENANT_MENU_CONFIG_JSON is invalid');
    }
    const tenant = config.data[tenantId.trim()];
    const defaults = config.data.default;
    if (!tenant && !defaults && process.env.NODE_ENV === 'production') {
      throw new ServiceUnavailableException('Forensics tenant feature configuration is missing');
    }
    const topLevelEnabled = tenant?.topLevel?.forensics ?? defaults?.topLevel?.forensics ?? true;
    const searchEnabled =
      tenant?.forensicsFeatures?.search ?? defaults?.forensicsFeatures?.search ?? true;
    return topLevelEnabled && searchEnabled;
  }

  async projectForRead(
    tenantId: string,
    record: ForensicsSearchRecord,
    context: OwnerRequestContext,
  ): Promise<ForensicsPublicProjection> {
    return this.project(record, await this.authorizeRead(tenantId, record, context));
  }

  async readEvidence(tenantId: string, record: ForensicsSearchRecord, context: OwnerRequestContext, mediaPath: unknown) {
    const allowed = await this.authorizeRead(tenantId, record, context);
    const grants = record.tasks.flatMap(task => task.evidenceUploads ?? []).filter(grant => grant.storedObject && allowed.has(comparable(grant.storedObject.cameraId) ?? ''));
    return readForensicsEvidence(this.projectScoped(record, allowed), mediaPath, tenantId, grants);
  }

  private async authorizeRead(tenantId: string, record: ForensicsSearchRecord, context: OwnerRequestContext) {
    const principal = this.requirePrincipal(context.principal);
    if (principal.principalType !== 'user') throw new ForbiddenException('Forensics read requires a human principal');
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      principal,
      'forensics.searches.read',
      context.sourceIp,
      context.requestId,
    );
    const allowed = new Set(
      allowedCameraIds.map(comparable).filter((value): value is string => Boolean(value)),
    );
    const sourceCameraId = comparable(record.source.cameraId);
    if (!sourceCameraId || !allowed.has(sourceCameraId)) {
      throw new NotFoundException(`Forensics search ${record.id} not found`);
    }
    return allowed;
  }

  async authorizeMutation(tenantId: string, record: ForensicsSearchRecord, context: OwnerRequestContext) {
    const principal = this.requirePrincipal(context.principal);
    if (principal.principalType !== 'user') throw new ForbiddenException('Forensics mutation requires a human principal');
    const allowed = await this.resolveAllowedCameraIds(tenantId, principal, 'forensics.searches.execute', context.sourceIp, context.requestId);
    const cameraId = comparable(record.source.cameraId);
    if (!cameraId || !allowed.some((id) => comparable(id) === cameraId)) {
      throw new NotFoundException(`Forensics search ${record.id} not found`);
    }
  }

  project(
    record: ForensicsSearchRecord,
    allowedCameraIds?: Set<string>,
  ): ForensicsPublicProjection {
    return protectForensicsEvidence(this.projectScoped(record, allowedCameraIds), record.id, record) as ForensicsPublicProjection;
  }

  private projectScoped(record: ForensicsSearchRecord, allowedCameraIds?: Set<string>): ForensicsPublicProjection {
    const isVisible = (cameraId: unknown) =>
      !cameraId || !allowedCameraIds || allowedCameraIds.has(comparable(cameraId) ?? '');
    const items = record.results
      .filter((item) => isVisible(item.cameraId))
      .map((item, index) => ({ ...item, recordingUrl: deriveForensicsRecordingUrl(record, item), id: item.id ?? `${record.id}:${index + 1}` }));
    const visibleResultIds = new Set(items.map((item) => item.id));
    const evidenceRefs = record.evidenceRefs?.filter(
      (ref) => Boolean(ref.url) && (!ref.resultId || visibleResultIds.has(ref.resultId)),
    );
    const counts = record.tasks.reduce(
      (value, task) => {
        value[task.status] += 1;
        if (task.status === 'done' || task.status === 'error') value.completed += 1;
        return value;
      },
      { total: record.tasks.length, queued: 0, running: 0, done: 0, error: 0, completed: 0 },
    );
    const source =
      record.source.type === 'recording' ? { ...record.source, url: undefined } : record.source;
    const cancelled = record.tasks.filter((task) => task.internalStatus === 'cancelled');
    const cancellation = cancelled.length && cancelled[0].cancelledAt && cancelled[0].cancelledBy ? { code: 'user_cancelled',
      cancelledAt: cancelled[0].cancelledAt, cancelledBy: cancelled[0].cancelledBy,
      reason: cancelled[0].cancellationReason, cancelledTaskCount: cancelled.length } : undefined;
    return {
      id: record.id,
      status: record.status,
      submittedAt: record.createdAt,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      completedAt:
        record.status === 'done' || record.status === 'error' ? record.updatedAt : undefined,
      requestId: record.requestId,
      predecessorSearchId: record.predecessorSearchId,
      source,
      requestedBy: record.requestedBy,
      people: record.people,
      taskCounts: counts,
      partialFailure: counts.error > 0 && counts.error < counts.total,
      cancellation,
      evidenceRefs,
      callbackHistory: record.callbackHistory,
      processor: {
        enabled: true,
        configured: true,
        status: 'enabled',
        submitted: record.tasks.some((task) => Boolean(task.processorJobId || task.acceptedAt)),
        callbackStatus: record.callbackHistory?.latestStatus,
        provenance: 'external_ai_processor',
      },
      tasks: record.tasks.map((task) => {
        const { evidenceUploads: _uploads, assignedCallbackClientId: _client, callbackAssignmentVersion: _version,
          target: _target, ...publicTask } = task;
        const taskResults = task.results
          ?.filter((item) => isVisible(item.cameraId))
          .map((item, index) => ({
            ...item,
            recordingUrl: deriveForensicsRecordingUrl(record, item),
            id: item.id ?? `${task.taskId}:${index + 1}`,
          }));
        const taskResultIds = new Set(taskResults?.map((item) => item.id) ?? []);
        return {
          ...publicTask,
          results: taskResults,
          evidenceRefs: task.evidenceRefs?.filter(
            (ref) => Boolean(ref.url) && (!ref.resultId || taskResultIds.has(ref.resultId)),
          ),
          processor: {
            jobId: task.processorJobId,
            submitted: Boolean(task.processorJobId || task.acceptedAt),
            callbackStatus: task.callbackHistory?.latestStatus,
            callbackClient: task.callbackHistory?.items.at(-1)?.callbackClient,
            provenance: 'external_ai_processor',
          },
        };
      }),
      items,
      errors: record.errors.map((error) => ({
        taskId: error.taskId,
        personId: error.personId,
        message: error.message,
      })),
    };
  }

  assertCallbackIdentity(tenantId: string, principal: ForensicsPrincipalContext | undefined, assignedClient?: string) {
    const resolved = this.requirePrincipal(principal);
    if (resolved.principalType !== 'client') {
      throw new ForbiddenException('forensics callbacks require a client principal');
    }
    if (assignedClient) {
      if (resolved.sub !== assignedClient) throw new ForbiddenException('unexpected callback client identity');
      return resolved;
    }
    const expected = this.configuredCallbackClient(tenantId);
    if (!expected) {
      throw new ForbiddenException('forensics callback client identity is not configured for tenant');
    }
    const ids = new Set([resolved.sub, ...(resolved.principalIds ?? [])].map(text).filter(Boolean));
    if (!ids.has(expected)) throw new ForbiddenException('unexpected callback client identity');
    return resolved;
  }

  configuredCallbackClient(tenantId: string): string | undefined {
    const mapped = process.env.FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON?.trim();
    let expected = process.env.FORENSICS_CALLBACK_CLIENT_ID?.trim();
    if (mapped) {
      try {
        const parsed = JSON.parse(mapped) as Record<string, unknown>;
        expected = text(parsed[tenantId]);
      } catch {
        throw new ForbiddenException('FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON is invalid');
      }
    }
    return expected;
  }

  async recordPolicyAudit(input: {
    tenantId: string;
    principal: ForensicsPrincipalContext;
    action: string;
    sourceIp?: string;
    requestId?: string;
    context?: Record<string, unknown>;
  }) {
    await this.send('iam.audit.record', {
      tenantId: input.tenantId,
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      writeSource: 'forensics-service',
      body: {
        actorId: input.principal.sub,
        action: input.action,
        decision: 'allow',
        context: input.context,
      },
    }).catch(() =>
      this.logger.warn(
        `iam audit record dropped action=${input.action} searchId=${String(
          input.context?.searchId ?? 'unknown',
        )}`,
      ),
    );
  }

  async publishSearch(record: ForensicsSearchRecord) {
    if (![record.requestedBy?.sub, record.requestedBy?.sid, record.requestedBy?.jti].some(text)) return;
    await this.send('forensics.realtime.publish', {
      kind: 'forensics.search',
      tenantId: record.tenantId,
      sid: record.requestedBy?.sid ?? null,
      jti: record.requestedBy?.jti ?? null,
      sub: record.requestedBy?.sub ?? null,
      // A browser must re-read through the owner guard using its current camera grants.
      payload: { id: record.id },
    });
  }

  private async resolveAllowedCameraIds(
    tenantId: string,
    principal: ForensicsPrincipalContext,
    permissionId: string,
    sourceIp?: string,
    requestId?: string,
  ): Promise<string[]> {
    const response = await this.send<{ data?: unknown }>('iam.allowed_cameras.resolve', {
      tenantId,
      requestId,
      body: {
        principalType: principal.principalType ?? 'user',
        principalIds: unique([principal.sub, ...(principal.principalIds ?? [])]),
        permissionId,
        sourceIp,
      },
    });
    return Array.isArray(response.data)
      ? response.data.filter((value): value is string => typeof value === 'string')
      : [];
  }

  private async send<T = unknown>(command: string, payload: Record<string, unknown>) {
    return this.dependencies.send<T>(command, payload);
  }

  private authContext(
    principal: ForensicsPrincipalContext,
    permissionId: string,
    sourceIp?: string,
  ) {
    return {
      principalType: principal.principalType ?? 'user',
      principalIds: unique([principal.sub, ...(principal.principalIds ?? [])]),
      permissionId,
      sourceIp,
    };
  }

  private requirePrincipal(principal?: ForensicsPrincipalContext) {
    if (!text(principal?.sub)) throw new ForbiddenException('principal context is required');
    return principal as ForensicsPrincipalContext;
  }
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function comparable(value: unknown): string | undefined {
  return text(value)?.toLowerCase();
}

function unique(values: unknown[]): string[] {
  return Array.from(new Set(values.map(text).filter((value): value is string => Boolean(value))));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
