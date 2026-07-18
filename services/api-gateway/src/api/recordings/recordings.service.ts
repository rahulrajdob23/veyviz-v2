import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { firstValueFrom } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import {
  API_GATEWAY_INTERNAL_COMMANDS,
  RECORDING_EXPORT_INTERNAL_COMMANDS,
  type InternalCommandName,
  parseApiGatewayCommandPayload,
} from '@veyviz/contracts';

type InternalMessage = {
  internalToken?: string;
};

type RecordingsListQuery = {
  page: number;
  limit: number;
  camera?: string;
  cameraId?: string;
  cameraIds?: string[];
  from?: number;
  to?: number;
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
  allowedCameraIds?: string[];
};

@Injectable()
export class RecordingsService {
  constructor(
    private readonly permissionsResolver: PermissionsResolverService,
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

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }
    return {
      ...payload,
      internalToken: token,
    } as T;
  }

  async list(
    query: RecordingsListQuery,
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
    if (allowedCameraIds && (query.cameraId || query.camera)) {
      const requestedCameraId = (query.cameraId ?? query.camera)?.trim();
      if (requestedCameraId && !allowedCameraIds.includes(requestedCameraId)) {
        return {
          data: [],
          meta: {
            page: query.page,
            limit: query.limit,
            total: 0,
          },
        };
      }
    }
    const payload: RecordingsListMessage = this.withInternalToken({
      tenantId: this.requireTenant(tenantId),
      query: {
        ...query,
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
    const payload: RecordingSignedUrlMessage = this.withInternalToken({
      tenantId: this.requireTenant(tenantId),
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
    const payload: RecordingGetMessage = this.withInternalToken({
      tenantId: this.requireTenant(tenantId),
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
    const payload: RecordingSignedUrlMessage = this.withInternalToken({
      tenantId: this.requireTenant(tenantId),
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
    id: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'recording.files.delete',
      user,
      sourceIp,
    );
    const payload: RecordingDeleteMessage = this.withInternalToken({
      tenantId: this.requireTenant(tenantId),
      id,
      allowedCameraIds,
    });
    return this.sendRecordings(
      API_GATEWAY_INTERNAL_COMMANDS.recordings.delete,
      payload,
    );
  }

  async requestExport(
    recordingId: string,
    idempotencyKey: string,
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
      RECORDING_EXPORT_INTERNAL_COMMANDS.request,
      this.withInternalToken({
        tenantId: this.requireTenant(tenantId),
        principalId: user?.sub ?? '',
        recordingId,
        idempotencyKey,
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
      this.withInternalToken({
        tenantId: this.requireTenant(tenantId),
        principalId: user?.sub ?? '',
        jobId,
        allowedCameraIds: allowedCameraIds ?? [],
      }),
    );
  }

  private requireTenant(tenantId: string) {
    const resolvedTenantId = tenantId?.trim();
    if (!resolvedTenantId) {
      throw new UnauthorizedException('tenantId is required');
    }
    return resolvedTenantId;
  }

  private async resolveAllowedCameraIds(
    tenantId: string,
    permissionId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<string[] | undefined> {
    const principalIds = this.getPrincipalIds(user);
    if (!user) {
      return undefined;
    }
    if (principalIds.length === 0) {
      return [];
    }
    return this.permissionsResolver.resolveAllowedCameraIds(
      this.requireTenant(tenantId),
      user.principalType ?? 'user',
      principalIds,
      permissionId,
      sourceIp?.trim() || undefined,
    );
  }

  private getPrincipalIds(user?: RequestUser): string[] {
    if (!user) return [];
    return Array.from(
      new Set(
        [user.sub, ...(user.principalIds ?? [])]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
  }
}
