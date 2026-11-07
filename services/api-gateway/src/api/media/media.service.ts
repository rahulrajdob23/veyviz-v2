import {expandPermissionAliases} from '../../auth/permission-aliases';
import {ALERT_INGEST_CAMERA_PREFLIGHT_COMMAND,AlertIngestCameraPreflightResultSchema} from '@veyviz/contracts/dist/alert-ingest-camera-admission-v1';
import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  Injectable,
  Optional,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import {
  AlertIngestInput,
  AlertMediaUploadUrlInput,
  RecordingIngestInput,
  RecordingMediaUploadUrlInput,
} from '../../dto/media.dto';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { sendNestTcpInternalRpc } from '../../common/internal-rpc-client';
import { throwRpcHttpException } from '../../common/rpc-http-error';
import { StorageService } from '../../services/storage.service';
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

type AlertMediaKind = 'preview' | 'clip' | 'download';
type LprSnapshotKind = 'entry' | 'exit';

type MediaMetadata = {
  id?: string;
  tenantId?: string;
  cameraId?: string;
  bucket?: string;
  objectKey?: string;
  contentType?: string;
  fileName?: string;
};

type MediaStreamInput = {
  tenantId: string;
  user?: RequestUser;
  sourceIp?: string;
  rangeHeader?: string;
};

type InternalMessage<T> = {
  tenantId: string;
  internalToken?: string;
  body: T;
  cameraAdmission?: import('@veyviz/contracts/dist/alert-ingest-camera-admission-v1').AlertIngestCameraAdmission;
};

@Injectable()
export class MediaService {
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
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['ALERTS_SERVICE_HOST'],
      portEnvKeys: ['ALERTS_SERVICE_PORT'],
      defaultHost: alertsHost,
    });

    this.lprClient = createInternalTcpClient({
      hostEnvKeys: ['LPR_SERVICE_HOST', 'LPR_HOST'],
      portEnvKeys: ['LPR_SERVICE_PORT', 'LPR_PORT'],
      defaultHost: 'lpr-service',
    });
  }

  async streamForensicsEvidence(input: MediaStreamInput & {searchId:string;mediaPath:ForensicsMediaPath}) {
    if (!this.forensicsService) throw new ServiceUnavailableException('Forensics media owner is unavailable');
    const metadata = await this.forensicsService.getEvidenceMetadata(input.searchId, input.mediaPath, input.tenantId, input.user, input.sourceIp);
    // Current job and result scope are checked by Forensics before returning this private reference.
    if (metadata.tenantId !== input.tenantId || !this.isTenantScopedObjectKey(input.tenantId, metadata.objectKey)) {
      throw new NotFoundException('Forensics evidence not found');
    }
    const result = await this.createPrivateMediaReadStream(metadata.bucket, metadata.objectKey, {rangeHeader:input.rangeHeader});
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

  async ingestAlert(dto:AlertIngestInput,tenantId:string,caller?:{user?:RequestUser;sourceIp?:string}) {
    let cameraAdmission:InternalMessage<AlertIngestInput>['cameraAdmission'];
    if(caller){const user=caller.user;if(!user||user.principalType!=='client'||user.authnMethod!=='service-client-mtls'||user.tenantId!==tenantId||!user.sub?.trim())throw new ForbiddenException('alert_ingest_forbidden');
      const inline=[dto.snapshot.publicUrl,dto.alertRecording?.publicUrl,dto.metadata?.snapshotUrl];
      if(inline.some(value=>typeof value==='string'&&value.trim().toLowerCase().startsWith('data:')))throw new BadRequestException('alert_ingest_inline_media_unavailable');
      let preflight:ReturnType<typeof AlertIngestCameraPreflightResultSchema.parse>;
      try{preflight=AlertIngestCameraPreflightResultSchema.parse(await sendNestTcpInternalRpc(this.alertsClient,{
        command:ALERT_INGEST_CAMERA_PREFLIGHT_COMMAND,tenantId,payload:withInternalToken({tenantId,body:dto}),
      },{timeoutMs:5000}));}catch{throw new ForbiddenException('alert_ingest_forbidden');}
      if(preflight.tenantId!==tenantId)throw new ForbiddenException('alert_ingest_forbidden');
      let permissions:string[];try{permissions=await this.permissionsResolver.resolvePermissions(tenantId,'client',user.sub,{cameraId:preflight.canonicalRegistryId,...(caller.sourceIp?{sourceIp:caller.sourceIp}:{})});}catch{throw new ForbiddenException('alert_ingest_forbidden');}
      if(!expandPermissionAliases(permissions).has('alerts.ingest.write'))throw new ForbiddenException('alert_ingest_forbidden');
      cameraAdmission={...preflight,principalType:'client',principalId:user.sub};
    }
    const payload:InternalMessage<AlertIngestInput>=withInternalToken({tenantId,body:dto,...(cameraAdmission?{cameraAdmission}:{})});
    if(caller){try{return await this.sendMediaIngest(this.alertsClient,{command:API_GATEWAY_INTERNAL_COMMANDS.alerts.ingest,tenantId,payload});}catch{throw new ForbiddenException('alert_ingest_forbidden');}}
    return this.sendMediaIngest(this.alertsClient,{command:API_GATEWAY_INTERNAL_COMMANDS.alerts.ingest,tenantId,payload});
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
    const mediaKind = input.kind === 'preview' ? 'snapshot' : 'alertRecording';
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
      tenantId,
      allowedCameraIds,
      rangeHeader: input.rangeHeader,
      dispositionType: input.kind === 'download' ? 'attachment' : 'inline',
      fallbackFileName:
        input.kind === 'preview'
          ? `${alertId}-snapshot.jpg`
          : input.kind === 'download'
            ? `${alertId}-alert-recording.mp4`
            : `${alertId}-clip.mp4`,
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
      tenantId,
      allowedCameraIds,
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
    return this.streamResolvedMedia(metadata, {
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
      dispositionType: 'inline' | 'attachment';
      fallbackFileName: string;
    },
  ) {
    if (metadata?.tenantId && metadata.tenantId !== options.tenantId) {
      throw new NotFoundException('media not found');
    }
    this.ensureCameraAllowed(metadata.cameraId, options.allowedCameraIds);
    if (!metadata.bucket?.trim() || !metadata.objectKey?.trim()) {
      throw new BadRequestException('media object metadata is incomplete');
    }
    const objectKey = metadata.objectKey
      .replace(/^\/+/, '')
      .replace(/^\.[/\\]+/, '');
    if (!this.isTenantScopedObjectKey(options.tenantId, objectKey)) {
      throw new BadRequestException('media object key is outside tenant scope');
    }
    const result = await this.createPrivateMediaReadStream(
      metadata.bucket,
      objectKey,
      { rangeHeader: options.rangeHeader },
    );
    const fileName = this.safeDownloadFileName(
      metadata.fileName ?? options.fallbackFileName,
    );
    const headers = {
      ...result.headers,
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    };
    return {
      ...result,
      headers,
      contentType:
        metadata.contentType ??
        result.contentType ??
        'application/octet-stream',
      contentDisposition: `${options.dispositionType}; filename="${fileName}"`,
    };
  }

  private async createPrivateMediaReadStream(
    bucket: string,
    objectKey: string,
    options: { rangeHeader?: string },
  ) {
    try {
      return await this.storageService.createReadStream(
        bucket,
        objectKey,
        options,
      );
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
