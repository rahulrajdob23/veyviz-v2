import { BadGatewayException, HttpException, HttpStatus, Injectable, Optional } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { firstValueFrom } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import {
  API_GATEWAY_INTERNAL_COMMANDS,
  RECORDING_EXPORT_INTERNAL_COMMANDS,
  type InternalCommandName,
  parseApiGatewayCommandPayload,
  RecordingDeletionReceiptSchema,
  type RecordingManualActor,
  RECORDING_RETENTION_COMMAND,
  RecordingRetentionConfigureInputSchema,
  RecordingRetentionConfigureResponseSchema,
} from '@veyviz/contracts';
import { withInternalToken } from '../../common/internal-payload';
import { getPrincipalIds, requireTenant } from '../../common/request-principal';
import type { InternalMessage } from '../../common/internal-payload';
import { RtspAuthService } from '../../services/rtsp-auth.service';
import { recordingManualActor } from './recording-manual-actor';

type RecordingsListQuery = {
  siteId?: string;
  floorId?: string;
  zoneId?: string;
  page: number;
  limit: number;
  camera?: string;
  cameraId?: string;
  cameraIds?: string[];
  from?: number;
  to?: number;
  order?: 'startedAt_desc' | 'startedAt_asc';
};

type RecordingsListMessage = InternalMessage & {
  tenantId: string;
  query: RecordingsListQuery;
};

type RecordingSignedUrlMessage = InternalMessage & {
  tenantId: string;
  id: string;
  ttl?: number;
  allowedCameraIds?: string[];
};

type RecordingGetMessage = InternalMessage & {
  tenantId: string;
  id: string;
  allowedCameraIds?: string[];
};

type RecordingDeleteMessage = InternalMessage & {
  tenantId: string;
  id: string;
  actor: RecordingManualActor;
  allowedCameraIds?: string[];
};

@Injectable()
export class RecordingsService {
  constructor(
    private readonly permissionsResolver: PermissionsResolverService,
    @Optional() private readonly actionIssuer?: RtspAuthService,
  ) {}

  private createRecordingsClient() {
    return createInternalTcpClient({
      hostEnvKeys: ['RECORDINGS_SERVICE_HOST', 'RECORDINGS_HOST'],
      portEnvKeys: ['RECORDINGS_SERVICE_PORT', 'RECORDINGS_PORT'],
    });
  }

  private async sendRecordings<TResponse>(
    command: InternalCommandName,
    payload: Record<string, unknown>,
  ): Promise<TResponse> {
    const client = this.createRecordingsClient();
    try {
      return await firstValueFrom(
        client.send<TResponse>(
          { cmd: command },
          parseApiGatewayCommandPayload(command, payload),
        ),
      );
    } finally {
      await Promise.resolve(client.close?.()).catch(() => undefined);
    }
  }

  async list(
    query: RecordingsListQuery,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const limit = Math.min(query.limit, 100);
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'recording.files.read',
      user,
      sourceIp,
    );
    if (allowedCameraIds && (query.cameraId || query.camera)) {
      const requestedCameraId = (query.cameraId ?? query.camera)?.trim();
      if (requestedCameraId && !allowedCameraIds.includes(requestedCameraId)) {
        return {
          data: [],
          meta: {
            page: query.page,
            limit,
            total: 0,
            hasNext: false,
            hasNextPage: false,
          },
        };
      }
    }
    const payload: RecordingsListMessage = withInternalToken({
      tenantId: requireTenant(tenantId),
      query: {
        ...query,
        limit,
        cameraIds: allowedCameraIds,
      },
    });
    return this.sendRecordings(
      API_GATEWAY_INTERNAL_COMMANDS.recordings.list,
      payload,
    );
  }

  async getSignedUrl(
    id: string,
    tenantId: string,
    ttl?: number,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'recording.signed_urls.export',
      user,
      sourceIp,
    );
    const payload: RecordingSignedUrlMessage = withInternalToken({
      tenantId: requireTenant(tenantId),
      id,
      ttl,
      allowedCameraIds,
    });
    return this.sendRecordings(
      API_GATEWAY_INTERNAL_COMMANDS.recordings.signedUrl,
      payload,
    );
  }

  async getMetadataForForensics(
    id: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'recording.files.read',
      user,
      sourceIp,
    );
    const payload: RecordingGetMessage = withInternalToken({
      tenantId: requireTenant(tenantId),
      id,
      allowedCameraIds,
    });
    return this.sendRecordings(
      API_GATEWAY_INTERNAL_COMMANDS.recordings.get,
      payload,
    );
  }

  async getSignedUrlForForensics(
    id: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    ttl = 900,
  ) {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'recording.files.read',
      user,
      sourceIp,
    );
    const payload: RecordingSignedUrlMessage = withInternalToken({
      tenantId: requireTenant(tenantId),
      id,
      ttl,
      allowedCameraIds,
    });
    return this.sendRecordings(
      API_GATEWAY_INTERNAL_COMMANDS.recordings.signedUrl,
      payload,
    );
  }

  async delete(
    id: string, tenantId: string, user?: RequestUser, sourceIp?: string, idempotencyKey?: string,
  ) {
    const tenant = requireTenant(tenantId);
    const actor = await recordingManualActor(this.actionIssuer, user, tenant, id, 'recording.delete', sourceIp, idempotencyKey);
    const allowedCameraIds = await this.resolveAllowedCameraIds(tenant, 'recording.files.delete', user, sourceIp);
    const payload: RecordingDeleteMessage = withInternalToken({ tenantId: tenant, id, allowedCameraIds, actor });
    const response = await this.sendRecordings<unknown>(API_GATEWAY_INTERNAL_COMMANDS.recordings.delete, payload);
    const receipt = RecordingDeletionReceiptSchema.safeParse(response);
    if (!receipt.success) throw new BadGatewayException('Invalid recording deletion receipt');
    if (receipt.data.status !== 'completed') {
      throw new HttpException(receipt.data, receipt.data.status === 'blocked' ? HttpStatus.CONFLICT : HttpStatus.SERVICE_UNAVAILABLE);
    }
    return receipt.data;
  }

  async configureRetention(
    cameraId: string, input: unknown, tenantId: string, user?: RequestUser, sourceIp?: string, idempotencyKey?: string,
  ) {
    const tenant = requireTenant(tenantId);
    const policy = RecordingRetentionConfigureInputSchema.parse(input);
    const actor = await recordingManualActor(this.actionIssuer, user, tenant, cameraId, 'recording.retention.configure', sourceIp, idempotencyKey);
    const allowed = await this.resolveAllowedCameraIds(tenant, 'recording.retention.configure', user, sourceIp);
    if (!allowed?.includes(cameraId)) throw new HttpException('Camera not authorized', HttpStatus.FORBIDDEN);
    const response = await this.sendRecordings<unknown>(RECORDING_RETENTION_COMMAND,
      withInternalToken({ tenantId: tenant, cameraId, input: policy, actor }));
    const result = RecordingRetentionConfigureResponseSchema.safeParse(response);
    if (!result.success) throw new BadGatewayException('Invalid recording retention receipt');
    return result.data;
  }

  async requestExport(
    recordingId: string,
    idempotencyKey: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
    selectedInterval?: { from: number; to: number },
  ) {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'recording.signed_urls.export',
      user,
      sourceIp,
    );
    return this.sendRecordings(
      RECORDING_EXPORT_INTERNAL_COMMANDS.request,
      withInternalToken({
        tenantId: requireTenant(tenantId),
        principalId: user?.sub ?? '',
        recordingId,
        idempotencyKey,
        ...(selectedInterval ? { selectedInterval } : {}),
        allowedCameraIds: allowedCameraIds ?? [],
      }),
    );
  }

  async readExport(
    jobId: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'recording.signed_urls.export',
      user,
      sourceIp,
    );
    return this.sendRecordings(
      RECORDING_EXPORT_INTERNAL_COMMANDS.read,
      withInternalToken({
        tenantId: requireTenant(tenantId),
        principalId: user?.sub ?? '',
        jobId,
        allowedCameraIds: allowedCameraIds ?? [],
      }),
    );
  }

  private async resolveAllowedCameraIds(
    tenantId: string,
    permissionId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<string[] | undefined> {
    const principalIds = getPrincipalIds(user);
    if (!user) {
      return undefined;
    }
    if (principalIds.length === 0) {
      return [];
    }
    return this.permissionsResolver.resolveAllowedCameraIds(
      requireTenant(tenantId),
      user.principalType ?? 'user',
      principalIds,
      permissionId,
      sourceIp?.trim() || undefined,
    );
  }
}
