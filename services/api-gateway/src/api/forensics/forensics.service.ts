import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { issueInternalServiceJwt } from '../../common/internal-service-jwt';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { assertAllowedForensicsSourceUrl } from '../../common/outbound-target-policy';
import type {
  ForensicsEvidenceReference,
  ForensicsCallbackPayload,
  ForensicsSearchFaceReference,
  ForensicsSearchRequest,
  ForensicsSearchPersonSummary,
  ForensicsSearchSource,
  ForensicsSearchStatus,
  ForensicsSearchTaskCounts,
  WatchlistPerson,
} from '@veyviz/shared';
import type { RequestUser } from '../../auth/types';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { CamerasService } from '../cameras/cameras.service';
import { RecordingsService } from '../recordings/recordings.service';
import { WatchlistService } from '../watchlist/watchlist.service';
import { resolveTenantForensicsConfig } from '../../config/tenant-menu-config';
import { RealtimeWsService } from '../../ws/realtime-ws.service';
import {
  API_GATEWAY_INTERNAL_COMMANDS,
  type InternalCommandName,
  parseApiGatewayCommandPayload,
} from '@veyviz/contracts';
import {
  recordForensicsCallbackStatus,
  recordForensicsProcessorDisabled,
} from '../../common/production-observability';

type StartSearchMessage = {
  tenantId: string;
  body: {
    source: InternalForensicsSearchSource;
    people: OutboundForensicsSearchPerson[];
    requestedBy?: {
      sub: string;
      email?: string;
      principalType?: 'user' | 'client' | 'device';
      sid?: string;
      jti?: string;
    };
  };
  internalToken?: string;
};

type OutboundForensicsSearchPerson = {
  personId: string;
  personName: string;
  riskLevel?: WatchlistPerson['riskLevel'];
  similarityThreshold: number;
  faceUrl: string;
  faceLabel?: string;
  faceReferences: ForensicsSearchFaceReference[];
};

type StoredForensicsSearchPerson = {
  personId: string;
  personName: string;
  riskLevel?: WatchlistPerson['riskLevel'];
  similarityThreshold: number;
  faceUrl: string;
  faceLabel?: string;
  faceReferences?: ForensicsSearchFaceReference[];
};

type GetStatusMessage = {
  tenantId: string;
  id: string;
  internalToken?: string;
};

type CallbackUpdateMessage = {
  tenantId: string;
  body: ForensicsCallbackPayload;
  internalToken?: string;
};

type CameraRegistryItem = {
  id: string;
  cameraId?: string;
  zoneId?: string;
  site: string;
};

type InternalForensicsSearchSource =
  | (Extract<ForensicsSearchSource, { type: 'recording' }> & {
      url?: string;
    })
  | Extract<ForensicsSearchSource, { type: 'approvedUrl' }>;

type InternalForensicsSearchRecord = {
  id: string;
  status: 'queued' | 'running' | 'done' | 'error';
  createdAt: string;
  updatedAt: string;
  source: InternalForensicsSearchSource;
  requestedBy?: {
    sub?: string;
    email?: string;
    principalType?: 'user' | 'client' | 'device';
    sid?: string;
    jti?: string;
  };
  requestId?: string;
  callbackHistory?: InternalForensicsCallbackHistory;
  people?: StoredForensicsSearchPerson[];
  tasks?: Array<{
    taskId: string;
    personId: string;
    personName: string;
    status: 'queued' | 'running' | 'done' | 'error';
    internalStatus?: string;
    acceptedAt?: string;
    submittedAt: string;
    startedAt?: string;
    updatedAt: string;
    completedAt?: string;
    timedOutAt?: string;
    processorJobId?: string;
    callbackHistory?: InternalForensicsCallbackHistory;
    evidenceRefs?: ForensicsEvidenceReference[];
    sourceSnapshot?: Record<string, unknown>;
    publicStatus?: Record<string, unknown>;
    readStatus?: string;
    results?: Array<{
      id?: string;
      taskId?: string;
      personId: string;
      personName: string;
      confidence?: number;
      capturedAt?: string;
      cameraId?: string;
      cameraName?: string;
      zoneId?: string;
      siteId?: string;
      frameUrl?: string;
      snippetUrl?: string;
      recordingUrl?: string;
      description?: string;
      evidenceRefs?: ForensicsEvidenceReference[];
      sourceSnapshot?: Record<string, unknown>;
      callbackEventId?: string;
    }>;
    error?: string;
    errorDetail?: Record<string, unknown>;
  }>;
  results?: Array<{
    id?: string;
    taskId?: string;
    personId: string;
    personName: string;
    confidence?: number;
    capturedAt?: string;
    cameraId?: string;
    cameraName?: string;
    zoneId?: string;
    siteId?: string;
    frameUrl?: string;
    snippetUrl?: string;
    recordingUrl?: string;
    description?: string;
    evidenceRefs?: ForensicsEvidenceReference[];
    sourceSnapshot?: Record<string, unknown>;
    callbackEventId?: string;
  }>;
  errors?: Array<{
    taskId?: string;
    personId?: string;
    message: string;
  }>;
};

type InternalForensicsCallbackHistory = {
  total: number;
  latestEventId?: string;
  latestReceivedAt?: string;
  latestStatus?: 'queued' | 'running' | 'done' | 'error';
  hasPartialSuccess?: boolean;
  hasPartialFailure?: boolean;
  items?: Array<{
    eventId: string;
    dedupeKey?: string;
    taskId: string;
    status: 'queued' | 'running' | 'done' | 'error';
    outcome?: 'accepted' | 'rejected';
    receivedAt: string;
    processedAt?: string;
    processorJobId?: string;
    resultCount?: number;
    evidenceCount?: number;
    faceRefCount?: number;
    callbackClient?: {
      serviceName?: string;
      serviceVersion?: string;
      principalType?: 'user' | 'client' | 'device';
      sub?: string;
      email?: string;
      sid?: string;
      jti?: string;
      requestId?: string;
    };
    requestId?: string;
    errorMessage?: string;
    rejectionReason?: string;
  }>;
};

@Injectable()
export class ForensicsService {
  private readonly client: ClientProxy;

  constructor(
    private readonly camerasService: CamerasService,
    private readonly recordingsService: RecordingsService,
    private readonly watchlistService: WatchlistService,
    private readonly permissionsResolver: PermissionsResolverService,
    private readonly realtimeWs: RealtimeWsService,
  ) {
    this.client = createInternalTcpClient({
      hostEnvKeys: ['FORENSICS_SERVICE_HOST', 'FORENSICS_HOST'],
      portEnvKeys: ['FORENSICS_SERVICE_PORT', 'FORENSICS_PORT'],
    });
  }

  async startSearch(
    input: ForensicsSearchRequest,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    this.assertSearchEnabled(tenantId);
    if (!user) {
      throw new UnauthorizedException('user context is required');
    }

    const uniquePersonIds = Array.from(
      new Set(
        input.personIds
          .map((value) => this.normalizeId(value))
          .filter((value): value is string => Boolean(value)),
      ),
    );
    if (!uniquePersonIds.length) {
      throw new BadRequestException('At least one personId is required');
    }

    const hydratedPeople = await Promise.all(
      uniquePersonIds.map(async (personId) => {
        const response = (await this.watchlistService.getById(
          tenantId,
          personId,
        )) as { data?: WatchlistPerson };
        return response.data;
      }),
    );

    const usablePeople = hydratedPeople
      .filter((person): person is WatchlistPerson => Boolean(person))
      .map((person): OutboundForensicsSearchPerson | null => {
        const faceReferences = this.buildFaceReferences(person);
        const primaryFace = faceReferences[0];
        if (!primaryFace) {
          return null;
        }
        return {
          personId: person.id,
          personName: person.name,
          riskLevel: person.riskLevel,
          similarityThreshold: person.similarityThreshold,
          faceUrl: primaryFace.faceUrl,
          faceLabel: primaryFace.faceLabel,
          faceReferences,
        };
      })
      .filter((item): item is OutboundForensicsSearchPerson => item !== null);

    if (!usablePeople.length) {
      throw new BadRequestException(
        'None of the selected watchlist people has a usable face attachment',
      );
    }

    const source = await this.resolveSearchSource(
      input.source,
      tenantId,
      user,
      sourceIp,
    );

    const payload: StartSearchMessage = await this.withForensicsServiceJwt(
      {
        tenantId,
        body: {
          source,
          people: usablePeople,
          requestedBy: {
            sub: user.sub,
            email: user.email,
            principalType: user.principalType,
            sid: user.sid,
            jti: user.jti,
          },
        },
      },
      API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesStart,
    );
    const validatedPayload = this.parseContractPayload(
      API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesStart,
      payload,
    );

    const response = (await firstValueFrom(
      this.client.send(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesStart },
        validatedPayload,
      ),
    ).catch((error) => {
      if (isForensicsProcessorNotConfiguredError(error)) {
        recordForensicsProcessorDisabled('start_search');
        throw buildForensicsProcessorNotConfiguredException();
      }
      throw error;
    })) as { data?: InternalForensicsSearchRecord };
    const mapped = this.mapSearchRecordToStatus(response.data);
    await this.publishSearchUpdate(mapped, tenantId, {
      principalSub: user.sub,
      sessionSid: user.sid,
      sessionJti: user.jti,
    });
    await this.recordForensicsAudit({
      tenantId,
      actorId: user.sub,
      action: 'forensics.search.start',
      decision: 'allow',
      context: {
        sourceType: source.type,
        recordingId:
          source.type === 'recording' ? source.recordingId : undefined,
        cameraId: source.cameraId,
        zoneId: source.zoneId,
        siteId: source.siteId,
        personCount: usablePeople.length,
        faceReferenceCount: usablePeople.reduce(
          (total, person) => total + person.faceReferences.length,
          0,
        ),
      },
      sourceIp,
    });
    return mapped;
  }

  async getStatus(
    id: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<ForensicsSearchStatus> {
    if (!user) {
      throw new UnauthorizedException('user context is required');
    }

    const payload: GetStatusMessage = await this.withForensicsServiceJwt(
      {
        tenantId,
        id,
      },
      API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesGet,
    );
    const validatedPayload = this.parseContractPayload(
      API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesGet,
      payload,
    );

    const response = (await firstValueFrom(
      this.client.send(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesGet },
        validatedPayload,
      ),
    ).catch((error) => {
      if (isForensicsSearchNotFoundError(error)) {
        throw new NotFoundException(`Forensics search ${id} not found`);
      }
      throw error;
    })) as { data?: InternalForensicsSearchRecord | null };

    if (!response.data) {
      throw new NotFoundException(`Forensics search ${id} not found`);
    }
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      user,
      sourceIp,
      'forensics.searches.read',
    );
    await this.assertSearchReadAccess(
      response.data,
      tenantId,
      user,
      sourceIp,
      allowedCameraIds,
    );
    const status = this.mapSearchRecordToStatus(response.data);

    const filtered = await this.filterStatusByScope(
      status,
      tenantId,
      user,
      sourceIp,
      allowedCameraIds,
    );
    await this.recordForensicsAudit({
      tenantId,
      actorId: user.sub,
      action: 'forensics.search.read',
      decision: 'allow',
      context: {
        searchId: filtered.id,
        status: filtered.status,
        itemCount: filtered.items.length,
        sourceCameraId: filtered.source.cameraId,
        taskCount: filtered.taskCounts?.total,
        partialFailure: filtered.partialFailure,
      },
      sourceIp,
    });
    return filtered;
  }

  async handleCallback(
    body: ForensicsCallbackPayload,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    if (!user) {
      throw new UnauthorizedException('user context is required');
    }
    if (user.principalType !== 'client') {
      throw new ForbiddenException(
        'forensics callbacks require a client principal',
      );
    }

    const expectedClientId = process.env.FORENSICS_CALLBACK_CLIENT_ID?.trim();
    if (!expectedClientId) {
      throw new ForbiddenException('FORENSICS_CALLBACK_CLIENT_ID is required');
    }
    const principalIds = new Set(
      [user.sub, ...(user.principalIds ?? [])]
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value)),
    );
    if (!principalIds.has(expectedClientId)) {
      throw new ForbiddenException('unexpected callback client identity');
    }

    const payload: CallbackUpdateMessage = await this.withForensicsServiceJwt(
      {
        tenantId,
        body,
      },
      API_GATEWAY_INTERNAL_COMMANDS.forensics.callbacksIngest,
    );
    const validatedPayload = this.parseContractPayload(
      API_GATEWAY_INTERNAL_COMMANDS.forensics.callbacksIngest,
      payload,
    );

    const response = (await firstValueFrom(
      this.client.send(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.forensics.callbacksIngest },
        validatedPayload,
      ),
    )) as { data?: InternalForensicsSearchRecord };
    let mappedResponse: ForensicsSearchStatus | undefined;
    if (response.data) {
      mappedResponse = this.mapSearchRecordToStatus(response.data);
      await this.publishSearchUpdate(mappedResponse, tenantId, {
        principalSub: response.data.requestedBy?.sub,
        sessionSid: response.data.requestedBy?.sid,
        sessionJti: response.data.requestedBy?.jti,
      });
    }
    await this.recordForensicsAudit({
      tenantId,
      actorId: user.sub,
      action: 'forensics.callback.write',
      decision: 'allow',
      context: {
        searchId: body.searchId,
        taskId: body.taskId,
        status: body.status,
        resultCount: body.results?.length ?? 0,
      },
      sourceIp,
    });
    recordForensicsCallbackStatus(body.status, 'accepted');
    return mappedResponse ?? response;
  }

  private assertSearchEnabled(tenantId: string) {
    const config = resolveTenantForensicsConfig(
      process.env as Record<string, string | undefined>,
      tenantId,
    );
    if (!config.topLevelEnabled || !config.searchEnabled) {
      throw new ForbiddenException(
        `Forensics search is disabled for tenant "${tenantId}"`,
      );
    }
  }

  private async withForensicsServiceJwt<T extends Record<string, unknown>>(
    payload: T,
    purpose: InternalCommandName,
  ): Promise<T & { internalToken: string }> {
    const token = await issueInternalServiceJwt({
      audience:
        process.env.FORENSICS_SERVICE_JWT_AUDIENCE?.trim() ||
        'veyviz-forensics-service',
      purpose,
      claims: {
        tenantId: (payload as { tenantId?: string }).tenantId,
        requestedBy: this.extractRequestedByClaim(payload),
      },
      subject:
        process.env.FORENSICS_SERVICE_JWT_SUBJECT?.trim() || 'api-gateway',
      issuer: process.env.FORENSICS_SERVICE_JWT_ISSUER?.trim() || undefined,
      ttlSeconds: readPositiveInteger(
        process.env.FORENSICS_SERVICE_JWT_TTL_SEC,
      ),
    });
    return {
      ...payload,
      internalToken: token,
    };
  }

  private parseContractPayload<T>(command: InternalCommandName, payload: T): T {
    return parseApiGatewayCommandPayload(command, payload) as T;
  }

  private async resolveSearchSource(
    source: ForensicsSearchSource,
    tenantId: string,
    user: RequestUser,
    sourceIp?: string,
  ): Promise<InternalForensicsSearchSource> {
    if (source.type === 'recording') {
      const recordingResponse =
        (await this.recordingsService.getMetadataForForensics(
          source.recordingId,
          tenantId,
          user,
          sourceIp,
        )) as {
          data?: {
            cameraId?: string;
            zoneId?: string;
            meta?: Record<string, unknown>;
          };
        };
      const recording = recordingResponse.data;
      if (!recording) {
        throw new NotFoundException(
          `Recording ${source.recordingId} not found`,
        );
      }

      let registry: {
        items?: CameraRegistryItem[];
        data?: CameraRegistryItem[];
      } = {};
      try {
        registry = (await this.camerasService.registry(
          tenantId,
          user,
          sourceIp,
        )) as { items?: CameraRegistryItem[]; data?: CameraRegistryItem[] };
      } catch {
        registry = {};
      }
      const camera = this.findCameraRecord(
        registry.items ?? registry.data ?? [],
        recording.cameraId ?? '',
      );
      const actualCameraId = this.normalizeReference(
        camera?.id ?? recording.cameraId ?? camera?.cameraId,
      );
      const actualZoneId = this.normalizeReference(
        recording.zoneId ?? camera?.zoneId,
      );
      const actualSiteId = this.normalizeReference(
        camera?.site ?? this.extractSiteId(recording.meta),
      );
      const providedCameraId = this.normalizeReference(source.cameraId);
      const providedZoneId = this.normalizeReference(source.zoneId);
      const providedSiteId = this.normalizeReference(source.siteId);

      this.assertSourceContextMatches({
        providedCameraId,
        providedZoneId,
        providedSiteId,
        actualCameraId,
        actualZoneId,
        actualSiteId,
      });

      await this.assertSearchExecuteCameraAccess(
        actualCameraId ?? providedCameraId,
        tenantId,
        user,
        sourceIp,
      );

      const signed = (await this.recordingsService.getSignedUrlForForensics(
        source.recordingId,
        tenantId,
        user,
        sourceIp,
      )) as { signedUrl: string };

      return {
        type: 'recording',
        recordingId: source.recordingId,
        cameraId: actualCameraId ?? providedCameraId,
        zoneId: actualZoneId ?? providedZoneId,
        siteId: actualSiteId ?? providedSiteId,
        url: signed.signedUrl,
      };
    }

    this.assertApprovedUrlContext(source);
    this.assertApprovedExternalUrl(source.url);
    await this.assertSearchExecuteCameraAccess(
      source.cameraId,
      tenantId,
      user,
      sourceIp,
    );
    return source;
  }

  private async assertSearchExecuteCameraAccess(
    cameraId: string | undefined,
    tenantId: string,
    user: RequestUser,
    sourceIp?: string,
  ) {
    const sourceCameraId = this.normalizeComparableReference(cameraId);
    if (!sourceCameraId) {
      throw new ForbiddenException(
        'forensics source camera context is required',
      );
    }
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      user,
      sourceIp,
      'forensics.searches.execute',
    );
    const normalizedAllowed = new Set(
      allowedCameraIds
        .map((value) => this.normalizeComparableReference(value))
        .filter((value): value is string => Boolean(value)),
    );
    if (!normalizedAllowed.has(sourceCameraId)) {
      throw new ForbiddenException('forensics source camera access denied');
    }
  }

  private async filterStatusByScope(
    status: ForensicsSearchStatus,
    tenantId: string,
    user: RequestUser,
    sourceIp?: string,
    allowedCameraIds?: string[],
  ): Promise<ForensicsSearchStatus> {
    const resolvedAllowedCameraIds =
      allowedCameraIds ??
      (await this.resolveAllowedCameraIds(
        tenantId,
        user,
        sourceIp,
        'forensics.searches.read',
      ));
    const normalizedAllowed = new Set(
      resolvedAllowedCameraIds
        .map((value) => this.normalizeComparableReference(value))
        .filter((value): value is string => Boolean(value)),
    );
    const sourceCameraId = this.normalizeComparableReference(
      status.source.cameraId,
    );
    if (sourceCameraId && !normalizedAllowed.has(sourceCameraId)) {
      throw new NotFoundException(`Forensics search ${status.id} not found`);
    }

    const items = status.items.filter((item) => {
      if (!item.cameraId) {
        return true;
      }
      const cameraId = this.normalizeComparableReference(item.cameraId);
      return Boolean(cameraId && normalizedAllowed.has(cameraId));
    });
    const evidenceRefs = status.evidenceRefs?.filter((ref) => {
      if (!ref.cameraId) {
        return true;
      }
      const cameraId = this.normalizeComparableReference(ref.cameraId);
      return Boolean(cameraId && normalizedAllowed.has(cameraId));
    });
    return { ...status, items, evidenceRefs };
  }

  private async assertSearchReadAccess(
    record: InternalForensicsSearchRecord,
    tenantId: string,
    user: RequestUser,
    sourceIp?: string,
    allowedCameraIds?: string[],
  ): Promise<void> {
    const sourceCameraId = this.normalizeReference(record.source.cameraId);
    if (!sourceCameraId) {
      throw new NotFoundException(`Forensics search ${record.id} not found`);
    }

    const resolvedAllowedCameraIds =
      allowedCameraIds ??
      (await this.resolveAllowedCameraIds(
        tenantId,
        user,
        sourceIp,
        'forensics.searches.read',
      ));
    const normalizedAllowed = new Set(
      resolvedAllowedCameraIds
        .map((value) => this.normalizeComparableReference(value))
        .filter((value): value is string => Boolean(value)),
    );

    if (
      !normalizedAllowed.has(this.normalizeComparableReference(sourceCameraId)!)
    ) {
      throw new NotFoundException(`Forensics search ${record.id} not found`);
    }
  }

  private async resolveAllowedCameraIds(
    tenantId: string,
    user: RequestUser,
    sourceIp: string | undefined,
    permissionId: string,
  ): Promise<string[]> {
    const principalIds = Array.from(
      new Set(
        [user.sub, ...(user.principalIds ?? [])]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
    if (!principalIds.length) {
      return [];
    }
    return this.permissionsResolver.resolveAllowedCameraIds(
      tenantId,
      user.principalType ?? 'user',
      principalIds,
      permissionId,
      sourceIp?.trim() || undefined,
    );
  }

  private assertApprovedExternalUrl(rawUrl: string) {
    const allowedHosts = (process.env.FORENSICS_ALLOWED_SOURCE_HOSTS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (!allowedHosts.length) {
      throw new ForbiddenException(
        'FORENSICS_ALLOWED_SOURCE_HOSTS must be configured',
      );
    }

    try {
      assertAllowedForensicsSourceUrl(rawUrl, {
        label: 'forensics source',
        allowedHosts,
      });
    } catch (error) {
      throw new BadRequestException((error as Error).message);
    }
  }

  private assertApprovedUrlContext(
    source: Extract<ForensicsSearchSource, { type: 'approvedUrl' }>,
  ) {
    if (this.normalizeReference(source.cameraId)) {
      return;
    }
    throw new BadRequestException(
      'approvedUrl searches require cameraId context',
    );
  }

  private assertSourceContextMatches(input: {
    providedCameraId?: string;
    providedZoneId?: string;
    providedSiteId?: string;
    actualCameraId?: string;
    actualZoneId?: string;
    actualSiteId?: string;
  }) {
    if (
      input.providedCameraId &&
      input.actualCameraId &&
      this.normalizeComparableReference(input.providedCameraId) !==
        this.normalizeComparableReference(input.actualCameraId)
    ) {
      throw new BadRequestException(
        'cameraId does not match the selected recording',
      );
    }
    if (
      input.providedZoneId &&
      input.actualZoneId &&
      this.normalizeComparableReference(input.providedZoneId) !==
        this.normalizeComparableReference(input.actualZoneId)
    ) {
      throw new BadRequestException(
        'zoneId does not match the selected recording',
      );
    }
    if (
      input.providedSiteId &&
      input.actualSiteId &&
      this.normalizeComparableReference(input.providedSiteId) !==
        this.normalizeComparableReference(input.actualSiteId)
    ) {
      throw new BadRequestException(
        'siteId does not match the selected recording',
      );
    }
  }

  private findCameraRecord(
    cameras: CameraRegistryItem[],
    recordingCameraId: string,
  ): CameraRegistryItem | undefined {
    const normalized = this.normalizeComparableReference(recordingCameraId);
    if (!normalized) {
      return undefined;
    }
    return cameras.find((camera) => {
      const cameraId = this.normalizeComparableReference(camera.id);
      const legacyCameraId = this.normalizeComparableReference(camera.cameraId);
      return cameraId === normalized || legacyCameraId === normalized;
    });
  }

  private extractSiteId(
    meta: Record<string, unknown> | undefined,
  ): string | undefined {
    const value = meta?.siteId;
    return this.normalizeReference(value);
  }

  private normalizeReference(value: unknown): string | undefined {
    if (typeof value !== 'string') {
      return undefined;
    }
    const trimmed = value.trim();
    return trimmed || undefined;
  }

  private normalizeComparableReference(value: unknown): string | undefined {
    const normalized = this.normalizeReference(value);
    return normalized?.toLowerCase();
  }

  private normalizeId(value: unknown): string | undefined {
    if (typeof value !== 'string') {
      return undefined;
    }
    const trimmed = value.trim();
    return trimmed || undefined;
  }

  private buildFaceReferences(
    person: WatchlistPerson,
  ): ForensicsSearchFaceReference[] {
    const attachments = person.attachments ?? [];
    const references = attachments.map((attachment) => {
      const faceUrl = this.normalizeReference(attachment.url);
      if (!faceUrl) {
        return null;
      }
      const reference: ForensicsSearchFaceReference = {
        faceUrl,
      };
      const attachmentId = this.normalizeReference(attachment.id);
      if (attachmentId) {
        reference.attachmentId = attachmentId;
      }
      const faceLabel = this.normalizeReference(attachment.label);
      if (faceLabel) {
        reference.faceLabel = faceLabel;
      }
      const snapshotUrl = this.extractSnapshotUrl(attachment.meta);
      if (snapshotUrl) {
        reference.snapshotUrl = snapshotUrl;
      }
      const uploadedAt = this.normalizeReference(attachment.uploadedAt);
      if (uploadedAt) {
        reference.uploadedAt = uploadedAt;
      }
      const uploadedBy = this.normalizeReference(attachment.uploadedBy);
      if (uploadedBy) {
        reference.uploadedBy = uploadedBy;
      }
      return reference;
    });

    return references.filter(
      (item): item is ForensicsSearchFaceReference => item !== null,
    );
  }

  private extractSnapshotUrl(
    meta: Record<string, unknown> | undefined,
  ): string | undefined {
    const snapshotCandidates = [
      meta?.snapshotUrl,
      meta?.snapshot_url,
      meta?.imageUrl,
      meta?.image_url,
    ];
    for (const candidate of snapshotCandidates) {
      const value = this.normalizeReference(candidate);
      if (value) {
        return value;
      }
    }
    return undefined;
  }

  private extractRequestedByClaim(payload: Record<string, unknown>) {
    const body = payload.body as
      | { requestedBy?: Record<string, unknown> }
      | undefined;
    const requestedBy = body?.requestedBy;
    if (!requestedBy || typeof requestedBy !== 'object') {
      return undefined;
    }
    const sub = this.normalizeReference(requestedBy.sub);
    if (!sub) {
      return undefined;
    }
    return {
      sub,
      email: this.normalizeReference(requestedBy.email),
      principalType:
        requestedBy.principalType === 'user' ||
        requestedBy.principalType === 'client' ||
        requestedBy.principalType === 'device'
          ? requestedBy.principalType
          : undefined,
      sid: this.normalizeReference(requestedBy.sid),
      jti: this.normalizeReference(requestedBy.jti),
    };
  }

  private mapSearchPeople(
    people: InternalForensicsSearchRecord['people'],
  ): ForensicsSearchPersonSummary[] | undefined {
    if (!people?.length) {
      return undefined;
    }

    const mapped = people
      .map((person): ForensicsSearchPersonSummary | null => {
        const faceReferences =
          person.faceReferences?.filter((ref) =>
            Boolean(this.normalizeReference(ref.faceUrl)),
          ) ?? [];
        const primaryFace = faceReferences[0];
        const faceUrl =
          this.normalizeReference(person.faceUrl) ||
          primaryFace?.faceUrl ||
          undefined;
        if (!faceUrl) {
          return null;
        }
        const normalizedFaceReferences =
          faceReferences.length > 0
            ? faceReferences.map((ref) => ({
                attachmentId: this.normalizeReference(ref.attachmentId),
                faceUrl: this.normalizeReference(ref.faceUrl) ?? ref.faceUrl,
                faceLabel: this.normalizeReference(ref.faceLabel),
                snapshotUrl: this.normalizeReference(ref.snapshotUrl),
                uploadedAt: this.normalizeReference(ref.uploadedAt),
                uploadedBy: this.normalizeReference(ref.uploadedBy),
              }))
            : [
                {
                  faceUrl,
                  faceLabel: this.normalizeReference(person.faceLabel),
                },
              ];

        return {
          personId: person.personId,
          personName: person.personName,
          riskLevel: person.riskLevel,
          similarityThreshold: person.similarityThreshold,
          faceUrl,
          faceLabel: person.faceLabel ?? primaryFace?.faceLabel,
          faceReferences: normalizedFaceReferences,
        };
      })
      .filter((item): item is ForensicsSearchPersonSummary => item !== null);

    return mapped;
  }

  private mapTaskCounts(
    tasks: InternalForensicsSearchRecord['tasks'],
  ): ForensicsSearchTaskCounts | undefined {
    if (!tasks?.length) {
      return undefined;
    }

    const counts: ForensicsSearchTaskCounts = {
      total: tasks.length,
      queued: 0,
      running: 0,
      done: 0,
      error: 0,
      completed: 0,
    };

    for (const task of tasks) {
      counts[task.status] += 1;
      if (task.status === 'done' || task.status === 'error') {
        counts.completed += 1;
      }
    }

    return counts;
  }

  private isPartialFailure(
    record: InternalForensicsSearchRecord,
    taskCounts: ForensicsSearchTaskCounts | undefined,
  ): boolean | undefined {
    if (taskCounts) {
      return taskCounts.error > 0 && taskCounts.error < taskCounts.total;
    }

    if (record.status === 'error') {
      return undefined;
    }
    return Boolean((record.errors ?? []).length);
  }

  private collectEvidenceReferences(
    record: InternalForensicsSearchRecord,
  ): ForensicsEvidenceReference[] | undefined {
    const refs: ForensicsEvidenceReference[] = [];

    for (const person of record.people ?? []) {
      const faceReferences: ForensicsSearchFaceReference[] =
        person.faceReferences && person.faceReferences.length > 0
          ? person.faceReferences
          : person.faceUrl
            ? [
                {
                  faceUrl: person.faceUrl,
                  faceLabel: person.faceLabel,
                },
              ]
            : [];
      for (const ref of faceReferences) {
        const url = this.normalizeReference(ref.faceUrl);
        if (!url) {
          continue;
        }
        refs.push({
          kind: 'face',
          url,
          label: this.normalizeReference(ref.faceLabel),
          personId: person.personId,
          source: 'watchlist',
          attachmentId: this.normalizeReference(ref.attachmentId),
        });
      }
    }

    for (const item of record.results ?? []) {
      const capturedAt = this.normalizeReference(item.capturedAt);
      const common = {
        personId: item.personId,
        taskId: item.taskId,
        capturedAt,
        cameraId: this.normalizeReference(item.cameraId),
      } as const;
      const frameUrl = this.normalizeReference(item.frameUrl);
      if (frameUrl) {
        refs.push({
          kind: 'frame',
          url: frameUrl,
          label: this.normalizeReference(item.cameraName) || undefined,
          source: 'processor',
          ...common,
        });
      }
      const snippetUrl = this.normalizeReference(item.snippetUrl);
      if (snippetUrl) {
        refs.push({
          kind: 'snippet',
          url: snippetUrl,
          label: this.normalizeReference(item.description) || undefined,
          source: 'processor',
          ...common,
        });
      }
      const recordingUrl = this.normalizeReference(item.recordingUrl);
      if (recordingUrl) {
        refs.push({
          kind: 'recording',
          url: recordingUrl,
          label: this.normalizeReference(item.cameraName) || undefined,
          source: 'processor',
          ...common,
        });
      }
      for (const ref of item.evidenceRefs ?? []) {
        const url = this.normalizeReference(ref.url);
        if (!url) {
          continue;
        }
        refs.push({
          kind: ref.kind,
          url,
          label: this.normalizeReference(ref.label),
          personId: ref.personId ?? item.personId,
          taskId: ref.taskId ?? item.taskId,
          capturedAt: this.normalizeReference(ref.capturedAt) ?? capturedAt,
          cameraId: this.normalizeReference(ref.cameraId) ?? common.cameraId,
          source: ref.source ?? 'processor',
          attachmentId: this.normalizeReference(ref.attachmentId),
        });
      }
    }

    return dedupeEvidenceReferences(refs);
  }

  private mapSearchRecordToStatus(
    record: InternalForensicsSearchRecord | undefined | null,
  ): ForensicsSearchStatus {
    if (!record) {
      throw new NotFoundException('Forensics search record not found');
    }

    const source =
      record.source.type === 'recording'
        ? {
            type: 'recording' as const,
            recordingId: record.source.recordingId,
            cameraId: record.source.cameraId,
            zoneId: record.source.zoneId,
            siteId: record.source.siteId,
          }
        : {
            type: 'approvedUrl' as const,
            url: record.source.url,
            label: record.source.label,
            cameraId: record.source.cameraId,
            zoneId: record.source.zoneId,
            siteId: record.source.siteId,
          };
    const taskCounts = this.mapTaskCounts(record.tasks);
    const evidenceRefs = this.collectEvidenceReferences(record);

    return {
      id: record.id,
      status: record.status,
      submittedAt: record.createdAt,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      requestId: this.normalizeReference(record.requestId),
      completedAt:
        record.status === 'done' || record.status === 'error'
          ? record.updatedAt
          : undefined,
      source,
      requestedBy:
        this.normalizeReference(record.requestedBy?.sub) && record.requestedBy
          ? {
              sub: this.normalizeReference(record.requestedBy.sub)!,
              email: this.normalizeReference(record.requestedBy.email),
              principalType: record.requestedBy.principalType,
              sid: this.normalizeReference(record.requestedBy.sid),
              jti: this.normalizeReference(record.requestedBy.jti),
            }
          : undefined,
      people: this.mapSearchPeople(record.people),
      taskCounts,
      partialFailure: this.isPartialFailure(record, taskCounts),
      evidenceRefs,
      processor: this.buildSearchProcessorStatus(record),
      callbackHistory: record.callbackHistory,
      tasks: this.mapSearchTasks(record.tasks),
      items: (record.results ?? []).map((item, index) => ({
        id: item.id ?? `${record.id}:${index + 1}`,
        taskId: item.taskId,
        personId: item.personId,
        personName: item.personName,
        confidence: item.confidence,
        capturedAt: item.capturedAt,
        cameraId: item.cameraId,
        cameraName: item.cameraName,
        zoneId: item.zoneId,
        siteId: item.siteId,
        frameUrl: item.frameUrl,
        snippetUrl: item.snippetUrl,
        recordingUrl: item.recordingUrl,
        description: item.description,
        evidenceRefs: item.evidenceRefs,
        sourceSnapshot: item.sourceSnapshot,
        callbackEventId: item.callbackEventId,
      })),
      errors: (record.errors ?? []).map((error) => ({
        taskId: error.taskId,
        personId: error.personId,
        message: error.message,
      })),
    };
  }

  private mapSearchTasks(
    tasks: InternalForensicsSearchRecord['tasks'],
  ): ForensicsSearchStatus['tasks'] {
    if (!tasks?.length) {
      return undefined;
    }

    return tasks.map((task) => ({
      taskId: task.taskId,
      personId: task.personId,
      personName: task.personName,
      status: task.status,
      internalStatus: task.internalStatus,
      acceptedAt: task.acceptedAt,
      submittedAt: task.submittedAt,
      startedAt: task.startedAt,
      updatedAt: task.updatedAt,
      completedAt: task.completedAt,
      timedOutAt: task.timedOutAt,
      processorJobId: task.processorJobId,
      callbackHistory: task.callbackHistory,
      processor: this.buildTaskProcessorStatus(task),
      publicStatus: task.publicStatus,
      readStatus: task.readStatus,
      results: task.results?.map((item, index) => ({
        id: item.id ?? `${task.taskId}:${index + 1}`,
        taskId: item.taskId ?? task.taskId,
        personId: item.personId,
        personName: item.personName,
        confidence: item.confidence,
        capturedAt: item.capturedAt,
        cameraId: item.cameraId,
        cameraName: item.cameraName,
        zoneId: item.zoneId,
        siteId: item.siteId,
        frameUrl: item.frameUrl,
        snippetUrl: item.snippetUrl,
        recordingUrl: item.recordingUrl,
        description: item.description,
        evidenceRefs: item.evidenceRefs,
        sourceSnapshot: item.sourceSnapshot,
        callbackEventId: item.callbackEventId,
      })),
      evidenceRefs: task.evidenceRefs,
      sourceSnapshot: task.sourceSnapshot,
      error: task.error,
      errorDetail: task.errorDetail,
    }));
  }

  private buildSearchProcessorStatus(record: InternalForensicsSearchRecord) {
    const submitted = Boolean(
      record.tasks?.some(
        (task) =>
          task.processorJobId ||
          task.internalStatus === 'submitted' ||
          task.internalStatus === 'running' ||
          task.acceptedAt,
      ),
    );
    return {
      enabled: true,
      configured: true,
      status: 'enabled' as const,
      submitted,
      callbackStatus: record.callbackHistory?.latestStatus,
      provenance: 'external_ai_processor' as const,
    };
  }

  private buildTaskProcessorStatus(
    task: NonNullable<InternalForensicsSearchRecord['tasks']>[number],
  ) {
    const latestCallback = task.callbackHistory?.items?.at(-1);
    const submitted = Boolean(
      task.processorJobId ||
        task.internalStatus === 'submitted' ||
        task.internalStatus === 'running' ||
        task.acceptedAt,
    );
    return {
      jobId: task.processorJobId,
      submitted,
      callbackStatus: task.callbackHistory?.latestStatus,
      callbackClient: latestCallback?.callbackClient,
      provenance: 'external_ai_processor' as const,
    };
  }

  private async recordForensicsAudit(input: {
    tenantId: string;
    actorId: string;
    action: string;
    decision: 'allow' | 'deny';
    context?: Record<string, unknown>;
    sourceIp?: string;
  }) {
    await this.permissionsResolver.recordAuditEvent({
      tenantId: input.tenantId,
      actorId: input.actorId,
      action: input.action,
      decision: input.decision,
      context: input.context,
      sourceIp: input.sourceIp,
      writeSource: 'api-gateway-forensics',
    });
  }

  private async publishSearchUpdate(
    status: ForensicsSearchStatus,
    tenantId: string,
    target: {
      principalSub?: string;
      sessionSid?: string;
      sessionJti?: string;
    },
  ) {
    if (!target.principalSub && !target.sessionSid && !target.sessionJti) {
      return;
    }

    await this.realtimeWs.publishForensicsSearch(
      status as unknown as Record<string, unknown>,
      {
        tenantId,
        principalSub: target.principalSub,
        sessionSid: target.sessionSid,
        sessionJti: target.sessionJti,
      },
    );
  }
}

function readPositiveInteger(value: string | undefined): number | undefined {
  if (!value?.trim()) {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return undefined;
  }
  return Math.floor(parsed);
}

function dedupeEvidenceReferences(
  refs: ForensicsEvidenceReference[],
): ForensicsEvidenceReference[] {
  const seen = new Set<string>();
  return refs.filter((ref) => {
    const key = [
      ref.kind,
      ref.url.trim().toLowerCase(),
      ref.personId ?? '',
      ref.taskId ?? '',
      ref.attachmentId ?? '',
    ].join('|');
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function isForensicsSearchNotFoundError(error: unknown): boolean {
  if (error instanceof NotFoundException) {
    return true;
  }
  const candidate = error as
    | {
        status?: unknown;
        statusCode?: unknown;
        message?: unknown;
        response?: { statusCode?: unknown; message?: unknown; error?: unknown };
      }
    | null
    | undefined;
  const statusCode =
    candidate?.statusCode ??
    candidate?.status ??
    candidate?.response?.statusCode;
  if (statusCode === 404) {
    return true;
  }
  const message = String(
    candidate?.message ?? candidate?.response?.message ?? '',
  );
  return /forensics search .*not found/i.test(message);
}

function buildForensicsProcessorNotConfiguredException() {
  return new ServiceUnavailableException({
    statusCode: 503,
    error: 'Service Unavailable',
    code: 'FORENSICS_PROCESSOR_NOT_CONFIGURED',
    message:
      'Processor not configured: external AI processor is disabled, so no forensics job was submitted.',
    processor: {
      enabled: false,
      configured: false,
      status: 'processor_disabled',
      submitted: false,
      callbackStatus: 'not_configured',
      provenance: 'external_ai_processor',
    },
  });
}

function isForensicsProcessorNotConfiguredError(error: unknown): boolean {
  if (error instanceof ServiceUnavailableException) {
    const response = error.getResponse();
    return isProcessorNotConfiguredPayload(response);
  }
  return isProcessorNotConfiguredPayload(error);
}

function isProcessorNotConfiguredPayload(value: unknown): boolean {
  const candidate = value as
    | {
        status?: unknown;
        statusCode?: unknown;
        code?: unknown;
        message?: unknown;
        response?: {
          statusCode?: unknown;
          code?: unknown;
          message?: unknown;
          processor?: { status?: unknown };
        };
        processor?: { status?: unknown };
      }
    | null
    | undefined;
  const statusCode =
    candidate?.statusCode ??
    candidate?.status ??
    candidate?.response?.statusCode;
  const code = candidate?.code ?? candidate?.response?.code;
  const processorStatus =
    candidate?.processor?.status ?? candidate?.response?.processor?.status;
  const message = String(
    candidate?.message ?? candidate?.response?.message ?? '',
  );

  return (
    statusCode === 503 &&
    (code === 'FORENSICS_PROCESSOR_NOT_CONFIGURED' ||
      processorStatus === 'processor_disabled' ||
      /forensics processor integration is not configured/i.test(message))
  );
}
