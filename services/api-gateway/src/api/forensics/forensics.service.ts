import {
  ForbiddenException,
  Injectable,
  Optional,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import {
  API_GATEWAY_INTERNAL_COMMANDS,
  type InternalCommandName,
  parseApiGatewayCommandPayload,
  ForensicsEvidenceUploadRequestSchema,
  ForensicsEvidenceUploadLookupSchema,
  ForensicsEvidenceUploadGrantSchema,
  type ForensicsEvidenceUploadRequest,
  type ForensicsEvidenceUploadLookup,
  type ForensicsEvidenceUploadGrant,
} from '@veyviz/contracts';
import type {
  ForensicsCallbackPayload,
  ForensicsCancelRequest,
  ForensicsRetryRequest,
  ForensicsSearchRequest,
  ForensicsSearchStatus,
} from '@veyviz/shared';
import { firstValueFrom } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { issueInternalServiceJwt } from '../../common/internal-service-jwt';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import {
  recordForensicsCallbackStatus,
  recordForensicsProcessorDisabled,
} from '../../common/production-observability';
import { resolveTenantForensicsConfig } from '../../config/tenant-menu-config';
import { throwRpcHttpException } from '../../common/rpc-http-error';
import type { ForensicsMediaPath } from '@veyviz/contracts';
import { StorageService } from '../../services/storage.service';

type PrincipalContext = {
  sub: string;
  email?: string;
  principalType?: 'user' | 'client' | 'device';
  principalIds?: string[];
  sid?: string;
  jti?: string;
};

const REPORTS_SERVICE_PRINCIPAL: PrincipalContext = {
  sub: 'reports-service',
  principalType: 'client',
};

@Injectable()
export class ForensicsService {
  private readonly client: ClientProxy;

  constructor(@Optional() private readonly storage?: StorageService) {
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
  ): Promise<ForensicsSearchStatus> {
    const principal = this.requirePrincipal(user);
    this.requireTenantForensics(tenantId, true);
    const payload = await this.withForensicsServiceJwt(
      {
        tenantId,
        sourceIp: sourceIp?.trim() || undefined,
        body: {
          request: input,
        },
      },
      API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesStart,
      principal,
    );

    try {
      return await this.sendPublicStatus(
        API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesStart,
        payload,
      );
    } catch (error) {
      if (isForensicsProcessorNotConfiguredError(error)) {
        recordForensicsProcessorDisabled('start_search');
        throw buildForensicsProcessorNotConfiguredException();
      }
      throw error;
    }
  }

  async getStatus(
    id: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<ForensicsSearchStatus> {
    const principal = this.requirePrincipal(user);
    this.requireTenantForensics(tenantId, true);
    const payload = await this.withForensicsServiceJwt(
      {
        tenantId,
        id,
        sourceIp: sourceIp?.trim() || undefined,
      },
      API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesGet,
      principal,
    );
    try {
      return await this.sendPublicStatus(
        API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesGet,
        payload,
      );
    } catch (error) {
      if (isForensicsSearchNotFoundError(error)) {
        throw new NotFoundException(`Forensics search ${id} not found`);
      }
      throw error;
    }
  }

  async getEvidenceMetadata(id: string, mediaPath: ForensicsMediaPath, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principal = this.requirePrincipal(user);
    if (principal.principalType !== 'user') throw new ForbiddenException('Forensics evidence requires a human principal');
    this.requireTenantForensics(tenantId, true);
    const command = API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesGet;
    const payload = await this.withForensicsServiceJwt({tenantId, id, mediaPath, sourceIp}, command, principal);
    try {
      const response = await firstValueFrom(this.client.send<{media?: {tenantId:string;bucket?:string;objectKey:string;cameraId?:string;storedObject?: import('@veyviz/data-authority/dist/storage/object-storage').StoredRecordingObject;contentType?:string;sizeBytes?:number}}>(
        {cmd:command}, parseApiGatewayCommandPayload(command, payload)));
      if (!response?.media) throw new NotFoundException('Forensics evidence not found');
      return response.media;
    } catch (error) { throwRpcHttpException(error); }
  }

  async cancelSearch(
    id: string,
    body: ForensicsCancelRequest,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<ForensicsSearchStatus> {
    return this.mutateSearch(
      API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesCancel,
      id,
      body,
      tenantId,
      user,
      sourceIp,
    );
  }

  async retrySearch(
    id: string,
    body: ForensicsRetryRequest,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<ForensicsSearchStatus> {
    return this.mutateSearch(
      API_GATEWAY_INTERNAL_COMMANDS.forensics.searchesRetry,
      id,
      body,
      tenantId,
      user,
      sourceIp,
    );
  }

  private async mutateSearch(
    command: InternalCommandName,
    id: string,
    body: ForensicsCancelRequest | ForensicsRetryRequest,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<ForensicsSearchStatus> {
    const principal = this.requirePrincipal(user);
    if (principal.principalType !== 'user') {
      throw new ForbiddenException(
        'A human user is required to cancel or retry a search.',
      );
    }
    this.requireTenantForensics(tenantId, true);
    const payload = await this.withForensicsServiceJwt(
      { tenantId, id, body, sourceIp: sourceIp?.trim() || undefined },
      command,
      principal,
    );
    try {
      return await this.sendPublicStatus(command, payload);
    } catch (error) {
      if (isForensicsSearchNotFoundError(error)) {
        throw new NotFoundException('Forensics search record not found');
      }
      throw error;
    }
  }

  async handleCallback(
    body: ForensicsCallbackPayload,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<ForensicsSearchStatus> {
    const principal = this.requirePrincipal(user);
    this.requireTenantForensics(tenantId, false);
    const payload = await this.withForensicsServiceJwt(
      {
        tenantId,
        body,
        sourceIp: sourceIp?.trim() || undefined,
      },
      API_GATEWAY_INTERNAL_COMMANDS.forensics.callbacksIngest,
      principal,
    );
    const status = await this.sendPublicStatus(
      API_GATEWAY_INTERNAL_COMMANDS.forensics.callbacksIngest,
      payload,
    );
    recordForensicsCallbackStatus(body.status, 'accepted');
    return status;
  }

  async createEvidenceUpload(body: ForensicsEvidenceUploadRequest, tenantId: string, user?: RequestUser) {
    const request = ForensicsEvidenceUploadRequestSchema.parse(body);
    const grant = await this.sendEvidenceUpload('reserve', request, tenantId, user);
    if (grant.completedAt) return { completed: true, evidenceUrl: grant.locator, retentionPolicyRef: grant.retentionPolicyRef };
    if (!this.storage) throw new ServiceUnavailableException('Forensics storage signer unavailable');
    const signed = await this.storage.createForensicsEvidenceUploadUrl(grant);
    return { ...signed, completed: false, evidenceUrl: grant.locator, retentionPolicyRef: grant.retentionPolicyRef };
  }

  async completeEvidenceUpload(body: ForensicsEvidenceUploadLookup, tenantId: string, user?: RequestUser) {
    const lookup = ForensicsEvidenceUploadLookupSchema.parse(body);
    const grant = await this.sendEvidenceUpload('lookup', lookup, tenantId, user);
    if (grant.completedAt) return { completed: true, evidenceUrl: grant.locator, retentionPolicyRef: grant.retentionPolicyRef };
    if (!this.storage) throw new ServiceUnavailableException('Forensics storage verification unavailable');
    const metadata = await this.storage.inspectForensicsEvidenceObject(grant);
    const completed = await this.sendEvidenceUpload('complete', { lookup, metadata }, tenantId, user);
    return { completed: true, evidenceUrl: completed.locator, retentionPolicyRef: completed.retentionPolicyRef };
  }

  private async sendEvidenceUpload(operation: 'reserve' | 'lookup' | 'complete', body: unknown,
    tenantId: string, user?: RequestUser): Promise<ForensicsEvidenceUploadGrant> {
    const principal = this.requirePrincipal(user);
    if (principal.principalType !== 'client') throw new ForbiddenException('Forensics evidence upload requires a client principal');
    this.requireTenantForensics(tenantId, false);
    const command = `forensics.evidence-upload.${operation}`;
    const payload = await this.withForensicsServiceJwt({ tenantId, body }, command, principal);
    try {
      const reply = await firstValueFrom(this.client.send<{ data?: unknown }>({ cmd: command }, payload));
      const grant = ForensicsEvidenceUploadGrantSchema.parse(reply?.data);
      const expected = operation === 'complete' ? (body as { lookup: ForensicsEvidenceUploadLookup }).lookup :
        body as ForensicsEvidenceUploadLookup;
      if (grant.tenantId !== tenantId || grant.request.searchId !== expected.searchId ||
          grant.request.taskId !== expected.taskId || grant.request.requestId !== expected.requestId)
        throw new ServiceUnavailableException('Forensics owner returned an invalid evidence reservation');
      return grant;
    } catch (error) { throwRpcHttpException(error, { fallbackMessage: 'Forensics evidence upload failed' }); }
  }

  async getAiExecutionConfig(
    serviceClientId: string,
    tenantId: string,
    user?: RequestUser,
  ): Promise<unknown> {
    const principal = this.requirePrincipal(user);
    const command =
      API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.currentGet;
    const payload = await this.withForensicsServiceJwt(
      { tenantId, serviceClientId },
      command,
      principal,
    );
    const validated = parseApiGatewayCommandPayload(command, payload);
    return this.sendExecutionConfigResponse(
      firstValueFrom(
        this.client.send<unknown>(
          {
            cmd: API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig
              .currentGet,
          },
          validated,
        ),
      ),
    );
  }

  async reviseAiExecutionConfig(
    serviceClientId: string,
    tenantId: string,
    body: Record<string, unknown>,
    user?: RequestUser,
  ): Promise<unknown> {
    const principal = this.requirePrincipal(user);
    const command =
      API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.revise;
    const payload = await this.withForensicsServiceJwt(
      { tenantId, serviceClientId, body },
      command,
      principal,
    );
    const validated = parseApiGatewayCommandPayload(command, payload);
    return this.sendExecutionConfigResponse(
      firstValueFrom(
        this.client.send<unknown>(
          {
            cmd: API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.revise,
          },
          validated,
        ),
      ),
    );
  }

  async revokeAiExecutionConfig(
    serviceClientId: string,
    tenantId: string,
    user?: RequestUser,
  ): Promise<unknown> {
    const principal = this.requirePrincipal(user);
    const command =
      API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.revoke;
    const payload = await this.withForensicsServiceJwt(
      { tenantId, serviceClientId },
      command,
      principal,
    );
    const validated = parseApiGatewayCommandPayload(command, payload);
    return this.sendExecutionConfigResponse(
      firstValueFrom(
        this.client.send<unknown>(
          {
            cmd: API_GATEWAY_INTERNAL_COMMANDS.forensics.executionConfig.revoke,
          },
          validated,
        ),
      ),
    );
  }

  async reportSiteSummary(input: {
    tenantId: string;
    siteRef: string;
    cameraRefs: string[];
    from: string;
    to: string;
  }): Promise<unknown> {
    this.requireTenantForensics(input.tenantId, false);
    const command = API_GATEWAY_INTERNAL_COMMANDS.forensics.siteSummary;
    const payload = await this.withForensicsServiceJwt(
      input,
      command,
      REPORTS_SERVICE_PRINCIPAL,
    );
    const validated = parseApiGatewayCommandPayload(command, payload);
    const response = (await firstValueFrom(
      this.client.send<unknown>(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.forensics.siteSummary },
        validated,
      ),
    )) as { data?: unknown } | null;
    if (!response || response.data === undefined || response.data === null) {
      throw new ServiceUnavailableException(
        'Forensics report summary owner returned no aggregate data',
      );
    }
    return response.data;
  }

  private async sendPublicStatus(
    command: InternalCommandName,
    payload: Record<string, unknown>,
  ): Promise<ForensicsSearchStatus> {
    const validated = parseApiGatewayCommandPayload(command, payload);
    const response = (await firstValueFrom(
      this.client.send<unknown>({ cmd: command }, validated),
    )) as { data?: ForensicsSearchStatus | null };
    if (!response.data) {
      throw new NotFoundException('Forensics search record not found');
    }
    return response.data;
  }

  private async sendExecutionConfigResponse(
    operation: Promise<unknown>,
  ): Promise<unknown> {
    const response = (await operation) as { data?: unknown } | null;
    return response?.data ?? null;
  }

  private async withForensicsServiceJwt<T extends Record<string, unknown>>(
    payload: T,
    purpose: string,
    principalOverride?: PrincipalContext,
  ): Promise<T & { internalToken: string }> {
    const principal = principalOverride ?? this.extractPrincipal(payload);
    const token = await issueInternalServiceJwt({
      audience:
        process.env.FORENSICS_SERVICE_JWT_AUDIENCE?.trim() ||
        'veyviz-forensics-service',
      purpose,
      claims: {
        tenantId:
          typeof payload.tenantId === 'string' ? payload.tenantId : undefined,
        requestedBy: principal,
      },
      subject:
        process.env.FORENSICS_SERVICE_JWT_SUBJECT?.trim() || 'api-gateway',
      issuer: process.env.FORENSICS_SERVICE_JWT_ISSUER?.trim() || undefined,
      ttlSeconds: readPositiveInteger(
        process.env.FORENSICS_SERVICE_JWT_TTL_SEC,
      ),
    });
    return { ...payload, internalToken: token };
  }

  private requirePrincipal(user?: RequestUser): PrincipalContext {
    if (!user?.sub?.trim()) {
      throw new UnauthorizedException('user context is required');
    }
    return {
      sub: user.sub.trim(),
      email: user.email?.trim() || undefined,
      principalType: user.principalType,
      principalIds: user.principalIds,
      sid: user.sid?.trim() || undefined,
      jti: user.jti?.trim() || undefined,
    };
  }

  private requireTenantForensics(
    tenantId: string,
    requireSearch: boolean,
  ): void {
    const config = resolveTenantForensicsConfig(process.env, tenantId);
    if (!config.topLevelEnabled || (requireSearch && !config.searchEnabled)) {
      throw new ForbiddenException('Forensics is disabled for this tenant.');
    }
  }

  private extractPrincipal(
    payload: Record<string, unknown>,
  ): PrincipalContext | undefined {
    const body = payload.body as { requestedBy?: PrincipalContext } | undefined;
    const authContext = payload.authContext as PrincipalContext | undefined;
    return body?.requestedBy ?? authContext;
  }
}

function readPositiveInteger(value: string | undefined): number | undefined {
  const parsed = Number(value);
  return value?.trim() && Number.isFinite(parsed) && parsed > 0
    ? Math.floor(parsed)
    : undefined;
}

function isForensicsSearchNotFoundError(error: unknown): boolean {
  if (error instanceof NotFoundException) return true;
  const candidate = error as
    | {
        status?: unknown;
        statusCode?: unknown;
        message?: unknown;
        response?: { statusCode?: unknown; message?: unknown };
      }
    | undefined;
  const status =
    candidate?.statusCode ??
    candidate?.status ??
    candidate?.response?.statusCode;
  const message = String(
    candidate?.message ?? candidate?.response?.message ?? '',
  );
  return status === 404 || /forensics search .*not found/i.test(message);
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
  const value =
    error instanceof ServiceUnavailableException ? error.getResponse() : error;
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
    | undefined;
  const status =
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
    status === 503 &&
    (code === 'FORENSICS_PROCESSOR_NOT_CONFIGURED' ||
      processorStatus === 'processor_disabled' ||
      /forensics processor integration is not configured/i.test(message))
  );
}
