import {GENERIC_OBSERVATION_COMMANDS,GenericObservationSignedRequestSchema,type GenericObservationSignedRequest} from '@veyviz/contracts/dist/generic-observation-checkpoint-v1';
import {expandPermissionAliases} from '../../auth/permission-aliases';
import { AlertIngestCameraPreflightResultSchema, type AlertIngestCameraPreflightResult } from '@veyviz/contracts/dist/alert-ingest-camera-admission-v1';
import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  HttpException,
  Injectable,
  Logger,
  Optional,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { Readable } from 'node:stream';
import { firstValueFrom, timeout, TimeoutError } from 'rxjs';
import {
  AlertIngestInput,
  AlertMediaUploadUrlInput,
  RecordingIngestInput,
  RecordingMediaUploadUrlInput,
} from '../../dto/media.dto';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { isTransientNestTcpError, sendNestTcpInternalRpc } from '../../common/internal-rpc-client';
import { throwRpcHttpException } from '../../common/rpc-http-error';
import { openRecordingOwnerMediaStream } from '../mobile/mobile-recording-export-proxy.service';
import type { StoredRecordingObject } from '@veyviz/data-authority/dist/storage/object-storage';
import { StorageService, MediaRangeNotSatisfiableException } from '../../services/storage.service';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import type { RequestUser } from '../../auth/types';
import {
  API_GATEWAY_INTERNAL_COMMANDS,
  type InternalCommandName,
  isInternalCommandName,
  parseApiGatewayCommandPayload,
} from '@veyviz/contracts';
import { withInternalToken } from '../../common/internal-payload';
import { getPrincipalIds } from '../../common/request-principal';
import { ForensicsService } from '../forensics/forensics.service';
import type { ForensicsMediaPath } from '@veyviz/contracts';

type PrivateMediaHeaders = Record<string, string> & {
  'cache-control': string;
  'referrer-policy': string;
  'x-content-type-options': string;
};

const ALERT_MEDIA_SOURCE = {
  preview: 'snapshot',
  thumbnail: 'thumbnail',
  clip: 'alertRecording',
  download: 'alertRecording',
} as const;

type AlertMediaKind = keyof typeof ALERT_MEDIA_SOURCE;
const MAX_THUMBNAIL_BASE64_LENGTH = 4 * Math.ceil((96 * 1024) / 3);
type LprSnapshotKind = 'entry' | 'exit';

type MediaMetadata = {
  id?: string;
  tenantId?: string;
  cameraId?: string;
  bucket?: string;
  objectKey?: string;
  storedObject?: StoredRecordingObject;
  ownerStream?: boolean;
  sizeBytes?: number;
  contentType?: string;
  fileName?: string;
  thumbnailJpegBase64?: string;
};

type MediaStreamInput = {
  tenantId: string;
  user?: RequestUser;
  sourceIp?: string;
  rangeHeader?: string;
  signal?: AbortSignal;
  headOnly?: boolean;
};

type InternalMessage<T> = {
  tenantId: string;
  internalToken?: string;
  body: T;
  cameraAdmission?: import('@veyviz/contracts/dist/alert-ingest-camera-admission-v1').AlertIngestCameraAdmission;
};

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);
  private readonly recordingsClient: ClientProxy;
  private readonly alertsClient: ClientProxy;
  private readonly lprClient: ClientProxy;

  constructor(
    private readonly storageService: StorageService,
    private readonly permissionsResolver: PermissionsResolverService,
    @Optional() private readonly forensicsService?: ForensicsService,
  ) {
    const recordingsHost = process.env.RECORDINGS_SERVICE_HOST?.trim();
    if (!recordingsHost) {
      throw new Error(
        'RECORDINGS_SERVICE_HOST is required for media ingest calls.',
      );
    }
    this.recordingsClient = createInternalTcpClient({
      hostEnvKeys: ['RECORDINGS_SERVICE_HOST'],
      portEnvKeys: ['RECORDINGS_SERVICE_PORT'],
      defaultHost: recordingsHost,
    });

    const alertsHost = process.env.ALERTS_SERVICE_HOST?.trim();
    if (!alertsHost) {
      throw new Error(
        'ALERTS_SERVICE_HOST is required for alert ingest calls.',
      );
    }
    this.alertsClient = this.createAlertsClient();

    this.lprClient = createInternalTcpClient({
      hostEnvKeys: ['LPR_SERVICE_HOST', 'LPR_HOST'],
      portEnvKeys: ['LPR_SERVICE_PORT', 'LPR_PORT'],
      defaultHost: 'lpr-service',
    });
  }

  private createAlertsClient() {
    return createInternalTcpClient({
      hostEnvKeys: ['ALERTS_SERVICE_HOST'],
      portEnvKeys: ['ALERTS_SERVICE_PORT'],
    });
  }

  private async readAlertCameraAdmission(tenantId: string, body: AlertIngestInput): Promise<{
    camera: AlertIngestCameraPreflightResult;
    freshClient?: ClientProxy;
  }> {
    const request = withInternalToken({ tenantId, body });
    const read = async (client: ClientProxy) => AlertIngestCameraPreflightResultSchema.parse(await firstValueFrom(client.send(
      { cmd: API_GATEWAY_INTERNAL_COMMANDS.alerts.ingestCameraPreflight }, request,
    ).pipe(timeout({ first: 3000 }))));
    try {
      return { camera: await read(this.alertsClient) };
    } catch (error) {
      if (!(error instanceof TimeoutError) && !isTransientNestTcpError(error)) throw error;
      // Re-subscribing to the shared proxy still uses its existing socket.
      const freshClient = this.createAlertsClient();
      const started = performance.now();
      try {
        const camera = await read(freshClient);
        this.logger.log({ event: 'alert_ingest_camera_preflight_fresh_connection_succeeded',
          elapsedMs: Math.round(performance.now() - started) });
        return { camera, freshClient };
      } catch (error) {
        freshClient.close();
        throw error;
      }
    }
  }

  async streamForensicsEvidence(input: MediaStreamInput & {searchId:string;mediaPath:ForensicsMediaPath}) {
    if (!this.forensicsService) throw new ServiceUnavailableException('Forensics media owner is unavailable');
    const metadata = await this.forensicsService.getEvidenceMetadata(input.searchId, input.mediaPath, input.tenantId, input.user, input.sourceIp);
    // Current job and result scope are checked by Forensics before returning this private reference.
    if (metadata.tenantId !== input.tenantId || !this.isTenantScopedObjectKey(input.tenantId, metadata.objectKey)) {
      throw new NotFoundException('Forensics evidence not found');
    }
    if (metadata.storedObject && (metadata.storedObject.owner !== 'forensics' ||
      metadata.storedObject.tenantId !== input.tenantId || !metadata.cameraId || metadata.storedObject.cameraId !== metadata.cameraId ||
      metadata.storedObject.objectKey !== metadata.objectKey || !metadata.objectKey.startsWith(`tenants/${input.tenantId}/forensics/uploads/`))) {
      throw new NotFoundException('Forensics evidence not found');
    }
    if (!metadata.storedObject && !metadata.bucket) throw new NotFoundException('Forensics evidence unavailable');
    const result = metadata.storedObject
      ? await this.createStoredMediaReadStream(metadata.storedObject, { expectedContentType: metadata.contentType, expectedSizeBytes: metadata.sizeBytes, rangeHeader: input.rangeHeader, signal: input.signal })
      : await this.createPrivateMediaReadStream(metadata.bucket!, metadata.objectKey, {rangeHeader:input.rangeHeader, signal: input.signal});
    const contentType = result.contentType?.split(';')[0].trim().toLowerCase();
    if (!contentType || !['image/jpeg','image/png','image/webp','video/mp4'].includes(contentType)) {
      result.stream.destroy();
      throw new GoneException('Forensics evidence content type is unavailable');
    }
    return {...result, contentType, headers:{...result.headers, 'cache-control':'private, no-store',
      'referrer-policy':'no-referrer', 'x-content-type-options':'nosniff'},
      contentDisposition:'inline'};
  }

  ingestRecording(dto: RecordingIngestInput, tenantId: string) {
    const payload: InternalMessage<RecordingIngestInput> = withInternalToken({
      tenantId,
      body: dto,
    });
    return this.sendMediaIngest(this.recordingsClient, {
      command: API_GATEWAY_INTERNAL_COMMANDS.recordings.ingest,
      tenantId,
      payload,
    });
  }

  async ingestObservation(raw:unknown,tenantId:string,caller:{user?:RequestUser;sourceIp?:string}) {
    const signed:GenericObservationSignedRequest=GenericObservationSignedRequestSchema.parse(raw),user=caller.user;
    if(!user||user.principalType!=='client'||user.authnMethod!=='service-client-mtls'||user.tenantId!==tenantId||!user.sub?.trim())throw new ForbiddenException('generic_observation_forbidden');
    if(signed.tenantId!==tenantId||signed.clientId!==user.sub)throw new ForbiddenException('generic_observation_forbidden');const registryId=signed.registryId;
    let permissions:string[];try{permissions=await this.permissionsResolver.resolvePermissions(tenantId,'client',user.sub,{cameraId:registryId,...(caller.sourceIp?{sourceIp:caller.sourceIp}:{})});}catch{throw new ForbiddenException('generic_observation_forbidden');}
    if(!expandPermissionAliases(permissions).has('alerts.ingest.write'))throw new ForbiddenException('generic_observation_forbidden');
    const payload=withInternalToken({version:1,tenantId,principalId:user.sub,signed});
    try{return await sendNestTcpInternalRpc(this.alertsClient,{command:GENERIC_OBSERVATION_COMMANDS.ingest,tenantId,payload});}catch{throw new ForbiddenException('generic_observation_forbidden');}
  }

  async ingestAlert(dto: AlertIngestInput, tenantId: string, caller?: { user?: RequestUser; sourceIp?: string }) {
    const command = API_GATEWAY_INTERNAL_COMMANDS.alerts.ingest;
    if (!caller) {
      const payload = withInternalToken({ tenantId, body: dto });
      return this.sendMediaIngest(this.alertsClient, { command, tenantId, payload });
    }
    const { user, sourceIp } = caller;
    if (!user || user.principalType !== 'client' || user.authnMethod !== 'service-client-mtls' ||
        user.tenantId !== tenantId || !user.sub?.trim()) throw new ForbiddenException('alert_ingest_forbidden');
    const inline = [dto.snapshot.publicUrl, dto.alertRecording?.publicUrl, dto.metadata?.snapshotUrl];
    if (inline.some(value => typeof value === 'string' && value.trim().toLowerCase().startsWith('data:'))) {
      throw new BadRequestException('alert_ingest_inline_media_unavailable');
    }
    let freshClient: ClientProxy | undefined;
    try {
      const started = performance.now();
      let camera: AlertIngestCameraPreflightResult;
      try {
        ({ camera, freshClient } = await this.readAlertCameraAdmission(tenantId, dto));
        if (camera.tenantId !== tenantId) throw new ForbiddenException('alert_ingest_forbidden');
      } catch (error) {
        this.logger.warn({ event: 'alert_ingest_camera_preflight_failed',
          reason: error instanceof TimeoutError ? 'timeout' : isTransientNestTcpError(error) ? 'transport' : 'refused',
          elapsedMs: Math.round(performance.now() - started) });
        throw new ForbiddenException('alert_ingest_forbidden');
      }
      let permissions: string[];
      try {
        permissions = await this.permissionsResolver.resolvePermissions(tenantId, 'client', user.sub,
          { cameraId: camera.canonicalRegistryId, ...(sourceIp ? { sourceIp } : {}) });
      } catch {
        this.logger.warn({ event: 'alert_ingest_iam_scope_failed' });
        throw new ForbiddenException('alert_ingest_forbidden');
      }
      if (!expandPermissionAliases(permissions).has('alerts.ingest.write')) {
        this.logger.warn({ event: 'alert_ingest_iam_scope_denied' });
        throw new ForbiddenException('alert_ingest_forbidden');
      }
      const cameraAdmission = { ...camera, principalType: 'client' as const, principalId: user.sub };
      const payload = withInternalToken({ tenantId, body: dto, cameraAdmission });
      try {
        return await this.sendMediaIngest(freshClient ?? this.alertsClient, { command, tenantId, payload });
      } catch {
        this.logger.warn({ event: 'alert_ingest_owner_write_failed' });
        throw new ForbiddenException('alert_ingest_forbidden');
      }
    } finally {
      freshClient?.close();
    }
  }

  async createAlertMediaUploadUrl(
    dto: AlertMediaUploadUrlInput,
    tenantId: string,
  ) {
    return this.sendMediaOwnerDecision(this.alertsClient, {
      command: API_GATEWAY_INTERNAL_COMMANDS.alerts.mediaUploadUrl,
      tenantId,
      body: dto,
    });
  }

  async createRecordingMediaUploadUrl(
    dto: RecordingMediaUploadUrlInput,
    tenantId: string,
  ) {
    return this.sendMediaOwnerDecision(this.recordingsClient, {
      command: API_GATEWAY_INTERNAL_COMMANDS.recordings.mediaUploadUrl,
      tenantId,
      body: dto,
    });
  }

  async streamAlertMedia(
    input: MediaStreamInput & { alertId: string; kind: AlertMediaKind },
  ) {
    const tenantId = this.requireObjectKeySegment(input.tenantId, 'tenant');
    const alertId = this.requireObjectKeySegment(input.alertId, 'alertId');
    const mediaKind = ALERT_MEDIA_SOURCE[input.kind];
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'alerts.alerts.read',
      input.user,
      input.sourceIp,
    );
    const metadata = await this.sendMediaMetadata<MediaMetadata>(
      this.alertsClient,
      {
        command: API_GATEWAY_INTERNAL_COMMANDS.alerts.mediaMetadata,
        tenantId,
        payload: withInternalToken({
          tenantId,
          id: alertId,
          kind: mediaKind,
          allowedCameraIds,
        }),
      },
    );
    return this.streamResolvedMedia(metadata, {
      signal: input.signal,
      tenantId,
      allowedCameraIds,
      rangeHeader: input.rangeHeader,
      sourceOwner: 'alerts',
      ...(input.kind === 'thumbnail' ? { thumbnailAlertId: alertId } : {}),
      dispositionType: input.kind === 'download' ? 'attachment' : 'inline',
      fallbackFileName:
        mediaKind !== 'alertRecording'
          ? `${alertId}-snapshot.jpg`
          : input.kind === 'download'
            ? `${alertId}-alert-recording.mp4`
            : `${alertId}-clip.mp4`,
    });
  }

  async streamLprRecognitionSnapshot(
    input: MediaStreamInput & { eventId: string },
  ) {
    const tenantId = this.requireObjectKeySegment(input.tenantId, 'tenant');
    const eventId = this.requireObjectKeySegment(input.eventId, 'eventId');
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'analytics.lnpr.read',
      input.user,
      input.sourceIp,
    );
    const metadata = await this.sendMediaMetadata<MediaMetadata>(
      this.lprClient,
      {
        command:
          API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.recognitionSnapshotMediaMetadata,
        tenantId,
        payload: withInternalToken({
          tenantId,
          id: eventId,
          allowedCameraIds,
        }),
      },
    );
    return this.streamResolvedMedia(metadata, {
      signal: input.signal,
      tenantId,
      allowedCameraIds,
      sourceOwner: 'lpr',
      dispositionType: 'inline',
      fallbackFileName: `${eventId}-snapshot.jpg`,
    });
  }

  async streamLprVisitSnapshot(
    input: MediaStreamInput & { visitId: string; kind: LprSnapshotKind },
  ) {
    const tenantId = this.requireObjectKeySegment(input.tenantId, 'tenant');
    const visitId = this.requireObjectKeySegment(input.visitId, 'visitId');
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'analytics.lnpr.read',
      input.user,
      input.sourceIp,
    );
    const metadata = await this.sendMediaMetadata<MediaMetadata>(
      this.lprClient,
      {
        command:
          API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitSnapshotMediaMetadata,
        tenantId,
        payload: withInternalToken({
          tenantId,
          id: visitId,
          kind: input.kind,
          allowedCameraIds,
        }),
      },
    );
    return this.streamResolvedMedia(metadata, {
      signal: input.signal,
      tenantId,
      allowedCameraIds,
      sourceOwner: 'lpr',
      dispositionType: 'inline',
      fallbackFileName: `${visitId}-${input.kind}-snapshot.jpg`,
    });
  }

  async streamRecordingClip(input: MediaStreamInput & { recordingId: string }) {
    const tenantId = this.requireObjectKeySegment(input.tenantId, 'tenant');
    const recordingId = this.requireObjectKeySegment(
      input.recordingId,
      'recordingId',
    );
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'recording.files.read',
      input.user,
      input.sourceIp,
    );
    const metadata = await this.sendMediaMetadata<MediaMetadata>(
      this.recordingsClient,
      {
        command: API_GATEWAY_INTERNAL_COMMANDS.recordings.mediaMetadata,
        tenantId,
        payload: withInternalToken({
          tenantId,
          id: recordingId,
          allowedCameraIds,
        }),
      },
    );
    if (metadata.ownerStream === true || input.headOnly) {
      if (metadata.tenantId !== tenantId || typeof metadata.id !== 'string' || !metadata.id || metadata.id.length > 256 || !metadata.cameraId ||
        !this.isTenantScopedObjectKey(tenantId, metadata.objectKey ?? '') ||
        (metadata.ownerStream === true && (!metadata.storedObject || metadata.storedObject.tenantId !== tenantId ||
          metadata.storedObject.cameraId !== metadata.cameraId || metadata.storedObject.objectKey !== metadata.objectKey)) ||
        (metadata.ownerStream !== true && !metadata.bucket)) {
        throw new NotFoundException('Recording source unavailable');
      }
      this.ensureCameraAllowed(metadata.cameraId, allowedCameraIds);
      const upstream = await openRecordingOwnerMediaStream({ tenantId, recordingId: metadata.id, cameraId: metadata.cameraId, range: input.headOnly ? undefined : input.rangeHeader, ...(input.signal ? { signal: input.signal } : {}), ...(input.headOnly ? { headOnly: true } : {}) });
      this.bindStreamAbort(upstream, input.signal);
      const status = upstream.statusCode;
      if (status !== 200 && status !== 206) {
        upstream.destroy();
        if (status === 404) throw new NotFoundException('Recording media unavailable');
        if (status === 416) {
          const value = upstream.headers['content-range'];
          const size = typeof value === 'string' ? /^bytes \*\/(\d+)$/.exec(value)?.[1] : undefined;
          if (size === undefined || !Number.isSafeInteger(Number(size))) throw new ServiceUnavailableException('Recording range unavailable');
          throw new MediaRangeNotSatisfiableException(Number(size));
        }
        throw new ServiceUnavailableException('Recording source unavailable');
      }
      if (upstream.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'video/mp4') {
        upstream.destroy(); throw new ServiceUnavailableException('Recording media format unavailable');
      }
      const length = upstream.headers['content-length'];
      if (typeof length !== 'string' || !/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)) || Number(length) <= 0) {
        upstream.destroy(); throw new ServiceUnavailableException('Recording media length unavailable');
      }
      try { this.validateRecordingOwnerRange(status, Number(length), upstream.headers, input.headOnly ? undefined : input.rangeHeader); }
      catch (error) { upstream.destroy(); throw error; }
      const headers: PrivateMediaHeaders = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
      for (const name of ['content-length', 'content-range', 'accept-ranges', 'etag']) {
        const value = upstream.headers[name]; if (typeof value === 'string') headers[name] = value;
      }
      return { stream: upstream, statusCode: status as 200 | 206, contentType: 'video/mp4',
        headers,
        contentLength: Number(length), contentDisposition: 'inline', headOnly: input.headOnly ?? false };
    }
    return this.streamResolvedMedia(metadata, {
      signal: input.signal,
      tenantId,
      allowedCameraIds,
      rangeHeader: input.rangeHeader,
      dispositionType: 'inline',
      fallbackFileName: `${recordingId}.mp4`,
    });
  }

  async streamRecordingThumbnail(
    input: MediaStreamInput & { recordingId: string },
  ) {
    const tenantId = this.requireObjectKeySegment(input.tenantId, 'tenant');
    const recordingId = this.requireObjectKeySegment(
      input.recordingId,
      'recordingId',
    );
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'recording.files.read',
      input.user,
      input.sourceIp,
    );
    const metadata = await this.sendMediaMetadata<MediaMetadata>(
      this.recordingsClient,
      {
        command: API_GATEWAY_INTERNAL_COMMANDS.recordings.thumbnailMetadata,
        tenantId,
        payload: withInternalToken({
          tenantId,
          id: recordingId,
          allowedCameraIds,
        }),
      },
    );
    return this.streamResolvedMedia(metadata, {
      signal: input.signal,
      sourceOwner: 'recordings',
      tenantId,
      allowedCameraIds,
      rangeHeader: undefined,
      dispositionType: 'inline',
      fallbackFileName: `${recordingId}-thumbnail.jpg`,
    });
  }
  private async sendMediaIngest<TResponse>(
    client: ClientProxy,
    request: {
      command: InternalCommandName;
      tenantId: string;
      payload: InternalMessage<AlertIngestInput | RecordingIngestInput>;
    },
  ): Promise<TResponse> {
    try {
      return await sendNestTcpInternalRpc<TResponse>(client, {
        ...request,
        payload: parseApiGatewayCommandPayload(
          request.command,
          request.payload,
        ) as InternalMessage<AlertIngestInput | RecordingIngestInput>,
      });
    } catch (error) {
      throwRpcHttpException(error, {
        badRequestMessagePattern:
          /(?:is required|is not registered|does not match|invalid|missing)/i,
        fallbackMessage: 'media ingest failed',
      });
    }
  }

  private async sendMediaMetadata<TResponse>(
    client: ClientProxy,
    request: {
      command: InternalCommandName | string;
      tenantId: string;
      payload: Record<string, unknown>;
    },
  ): Promise<TResponse> {
    try {
      return await sendNestTcpInternalRpc<TResponse>(client, {
        ...request,
        // A command reaches the generated catalog only when
        // `pnpm run contracts:catalog` runs; until then there is no registered
        // envelope schema to apply and the payload is sent as composed here.
        payload: isInternalCommandName(request.command)
          ? (parseApiGatewayCommandPayload(
              request.command,
              request.payload,
            ) as Record<string, unknown>)
          : request.payload,
      });
    } catch (error) {
      throwRpcHttpException(error, {
        badRequestMessagePattern:
          /(?:is required|does not match|invalid|missing|outside tenant scope)/i,
        notFoundMessagePattern:
          /(?:not found|not readable|thumbnail unavailable)/i,
        fallbackMessage: 'media metadata lookup failed',
      });
    }
  }

  private async sendMediaOwnerDecision<TResponse>(
    client: ClientProxy,
    request: {
      command: InternalCommandName;
      tenantId: string;
      body: AlertMediaUploadUrlInput | RecordingMediaUploadUrlInput;
    },
  ): Promise<TResponse> {
    const payload = withInternalToken({
      tenantId: request.tenantId,
      body: request.body,
    });
    try {
      return await sendNestTcpInternalRpc<TResponse>(client, {
        command: request.command,
        tenantId: request.tenantId,
        payload: parseApiGatewayCommandPayload(request.command, payload),
      });
    } catch (error) {
      throwRpcHttpException(error, {
        badRequestMessagePattern:
          /(?:is required|invalid|cannot be used|allowlist|outside tenant scope)/i,
        fallbackMessage: 'media upload URL request failed',
      });
    }
  }

  private async streamResolvedMedia(
    metadata: MediaMetadata,
    options: {
      tenantId: string;
      allowedCameraIds?: string[];
      rangeHeader?: string;
      signal?: AbortSignal;
      dispositionType: 'inline' | 'attachment';
      sourceOwner?: 'alerts' | 'recordings' | 'lpr';
      thumbnailAlertId?: string;
      fallbackFileName: string;
    },
  ) {
    if (metadata?.tenantId && metadata.tenantId !== options.tenantId) {
      throw new NotFoundException('media not found');
    }
    this.ensureCameraAllowed(metadata.cameraId, options.allowedCameraIds);
    if ((!metadata.storedObject && !metadata.bucket?.trim()) || !metadata.objectKey?.trim()) {
      throw new BadRequestException('media object metadata is incomplete');
    }
    const objectKey = metadata.objectKey
      .replace(/^\/+/, '')
      .replace(/^\.[/\\]+/, '');
    if (!this.isTenantScopedObjectKey(options.tenantId, objectKey)) {
      throw new BadRequestException('media object key is outside tenant scope');
    }
    if (metadata.storedObject && (!options.sourceOwner || metadata.storedObject.owner !== options.sourceOwner ||
      metadata.storedObject.tenantId !== options.tenantId || metadata.storedObject.cameraId !== metadata.cameraId ||
      metadata.storedObject.objectKey !== objectKey)) throw new NotFoundException('Media owner binding unavailable');
    const jpeg = options.thumbnailAlertId && metadata.id === options.thumbnailAlertId &&
      metadata.tenantId === options.tenantId && metadata.storedObject?.version && !options.rangeHeader
      ? this.decodeAlertThumbnail(metadata.thumbnailJpegBase64)
      : undefined;
    const result = jpeg
      ? { stream: Readable.from([jpeg]), contentLength: jpeg.length, statusCode: 200 as const, contentType: 'image/jpeg', headers: {} }
      : metadata.storedObject
      ? await this.createStoredMediaReadStream(metadata.storedObject, { expectedContentType: metadata.contentType,
        expectedSizeBytes: metadata.sizeBytes, rangeHeader: options.rangeHeader, signal: options.signal })
      : await this.createPrivateMediaReadStream(metadata.bucket!, objectKey, { rangeHeader: options.rangeHeader, signal: options.signal });
    const fileName = this.safeDownloadFileName(
      jpeg ? options.thumbnailAlertId + '-thumbnail.jpg' : metadata.fileName ?? options.fallbackFileName,
    );
    const headers: PrivateMediaHeaders = {
      ...result.headers,
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    };
    return {
      ...result,
      headers,
      contentType:
        jpeg ? 'image/jpeg' : metadata.contentType ?? result.contentType ?? 'application/octet-stream',
      contentDisposition: `${options.dispositionType}; filename="${fileName}"`,
    };
  }

  private decodeAlertThumbnail(base64?: string) {
    if (typeof base64 !== 'string' || base64.length > MAX_THUMBNAIL_BASE64_LENGTH) return;
    const jpeg = Buffer.from(base64, 'base64');
    if (
      jpeg.length > 4 && jpeg.readUInt16BE(0) === 0xffd8 &&
      jpeg.readUInt16BE(jpeg.length - 2) === 0xffd9 && jpeg.toString('base64') === base64
    ) return jpeg;
  }

  private assertStreamActive(signal?: AbortSignal) {
    if (signal?.aborted) throw Object.assign(new Error('Media request aborted'), { name: 'AbortError' });
  }
  private bindStreamAbort(stream: import('node:stream').Readable, signal?: AbortSignal) {
    if (!signal) return;
    const close = () => stream.destroy();
    const cleanup = () => signal.removeEventListener('abort', close);
    signal.addEventListener('abort', close, { once: true });
    stream.once('close', cleanup);
    if (signal.aborted) { close(); this.assertStreamActive(signal); }
  }
  private validateRecordingOwnerRange(status: 200 | 206, length: number, headers: import('node:http').IncomingHttpHeaders, requested?: string) {
    const fail = () => { throw new ServiceUnavailableException('Recording range unavailable'); };
    if (headers['accept-ranges'] !== 'bytes') return fail();
    const range = headers['content-range'];
    if (status === 200) { if (range !== undefined || requested?.trim()) return fail(); return; }
    if (typeof range !== 'string' || !requested || requested.length > 256) return fail();
    const matched = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
    const request = /^bytes=(\d*)-(\d*)$/.exec(requested);
    if (!matched || !request || !request[1] && !request[2]) return fail();
    const [start, end, total] = matched.slice(1).map(Number);
    if (![start, end, total].every(Number.isSafeInteger) || start < 0 || end < start || total <= end || end - start + 1 !== length) return fail();
    const first = request[1] ? Number(request[1]) : undefined, last = request[2] ? Number(request[2]) : undefined;
    if (first !== undefined && !Number.isSafeInteger(first) || last !== undefined && !Number.isSafeInteger(last)) return fail();
    const expectedStart = first ?? Math.max(0, total - last!);
    const expectedEnd = first === undefined || last === undefined ? total - 1 : Math.min(last, total - 1);
    if (start !== expectedStart || end !== expectedEnd || first === undefined && !last) return fail();
  }

  private async createStoredMediaReadStream(reference: StoredRecordingObject,
    options: { expectedContentType?: string; expectedSizeBytes?: number; rangeHeader?: string; signal?: AbortSignal }) {
    if (!options.expectedContentType || !['video/mp4', 'image/jpeg', 'image/png', 'image/webp'].includes(options.expectedContentType) ||
      !Number.isSafeInteger(options.expectedSizeBytes) || options.expectedSizeBytes! <= 0) {
      throw new ServiceUnavailableException('Media facts unavailable');
    }
    try {
      this.assertStreamActive(options.signal);
      const result = await this.storageService.openStoredObjectRead(reference, options);
      this.bindStreamAbort(result.stream, options.signal);
      return result;
    }
    catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Media source unavailable');
    }
  }

  private async createPrivateMediaReadStream(
    bucket: string,
    objectKey: string,
    options: { rangeHeader?: string; signal?: AbortSignal },
  ) {
    try {
      this.assertStreamActive(options.signal);
      const result = await this.storageService.createReadStream(bucket, objectKey, options);
      this.bindStreamAbort(result.stream, options.signal);
      return result;
    } catch (error) {
      if (this.isStorageReadDenied(error)) {
        // The object may well exist; this gateway is not allowed to read it.
        // Reporting that as "not found" tells the client there is no media,
        // which is a cause the storage layer never stated.
        throw new ServiceUnavailableException('media could not be read');
      }
      if (this.isStorageObjectAbsent(error)) {
        throw new NotFoundException('media not found');
      }
      throw error;
    }
  }

  private storageErrorParts(error: unknown) {
    const maybeError = error as {
      code?: unknown;
      statusCode?: unknown;
      message?: unknown;
    };
    return {
      code: maybeError?.code ?? maybeError?.statusCode,
      message:
        typeof maybeError?.message === 'string' ? maybeError.message : '',
    };
  }

  private isStorageReadDenied(error: unknown) {
    const { code, message } = this.storageErrorParts(error);
    if (code === 403) {
      return true;
    }
    if (code === 404) {
      return false;
    }
    return /(?:storage\.objects\.get|permission .*denied)/i.test(message);
  }

  private isStorageObjectAbsent(error: unknown) {
    const { code, message } = this.storageErrorParts(error);
    if (code === 404) {
      return true;
    }
    return /(?:not found|does not exist)/i.test(message);
  }

  private async resolveAllowedCameraIds(
    tenantId: string,
    permissionId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<string[]> {
    if (!user) {
      throw new NotFoundException('media not found');
    }
    const principalIds = getPrincipalIds(user);
    if (principalIds.length === 0) {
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

  private ensureCameraAllowed(
    cameraId: string | undefined,
    allowedCameraIds?: string[],
  ) {
    if (!Array.isArray(allowedCameraIds)) {
      throw new NotFoundException('media not found');
    }
    if (!cameraId) {
      throw new NotFoundException('media not found');
    }
    const allowed = new Set(allowedCameraIds.map((value) => value.trim()));
    if (!allowed.has(cameraId.trim())) {
      throw new NotFoundException('media not found');
    }
  }

  private isTenantScopedObjectKey(tenantId: string, objectKey: string) {
    return (
      objectKey.startsWith(`tenants/${tenantId}/`) ||
      objectKey.startsWith(`${tenantId}/`)
    );
  }

  private requireObjectKeySegment(value: string, label: string) {
    const trimmed = value?.trim();
    if (
      !trimmed ||
      /[/\\]/.test(trimmed) ||
      trimmed === '.' ||
      trimmed === '..'
    ) {
      throw new BadRequestException(
        `${label} cannot be used in a media object key`,
      );
    }
    return trimmed;
  }

  private safeDownloadFileName(fileName: string) {
    const lastSegment = fileName
      .trim()
      .split(/[/\\]+/)
      .filter(Boolean)
      .pop();
    const safe = (lastSegment || 'media.bin')
      .replace(/[^A-Za-z0-9_.-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120);
    return safe || 'media.bin';
  }
}
