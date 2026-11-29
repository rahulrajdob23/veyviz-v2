import { createHash, randomUUID } from 'node:crypto';
import type { StoredRecordingObject } from '@veyviz/data-authority/dist/storage/object-storage';
import { ForensicsNativeUploadCompletionSchema, PhotoSubjectRecordBaseSchema } from '@veyviz/contracts';
import type { ForensicsPhotoSubjectReserveInput, ForensicsPhotoPolicyRevisionInput, ForensicsPhotoSearchRequestInput } from '../../dto/forensics.dto';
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
import { firstValueFrom, timeout } from 'rxjs';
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
import { StorageService, ForensicsNativeUploadVerificationError } from '../../services/storage.service';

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

  async lastAiDeliveryResult(tenantId: string, serviceClientId: string, routeVersion: number, user: RequestUser) {
    const command = 'forensics.ai-delivery.last-job-result.v1';
    const payload = await this.withForensicsServiceJwt({ tenantId, serviceClientId, routeVersion }, command,
      this.requirePrincipal(user));
    const { data } = await firstValueFrom(this.client.send<{ data: unknown }>({ cmd: command }, payload).pipe(timeout(3000)));
    if (!data || typeof data !== 'object' || !('state' in data) || data.state !== 'job_completed' ||
        !('at' in data) || typeof data.at !== 'string' || !Number.isFinite(Date.parse(data.at))) return null;
    return { state: 'job_completed' as const, at: data.at };
  }

  private photoPrincipal(user?: RequestUser) {
    const principal = this.requirePrincipal(user);
    if (principal.principalType !== 'user') throw new ForbiddenException('Photo search requires a human principal');
    return principal;
  }

  private async photoCommand(operation: string, body: unknown, tenantId: string, principal: PrincipalContext, sourceIp?: string) {
    const command = `forensics.photo-subject.${operation}`;
    const payload = await this.withForensicsServiceJwt({ tenantId, body, sourceIp }, command, principal);
    try { return (await firstValueFrom(this.client.send<{ data?: unknown }>({ cmd: command }, payload))).data; }
    catch (error) { throwRpcHttpException(error, { fallbackMessage: 'Photo subject operation failed' }); }
  }

  private photoGrant(raw: unknown) {
    const grant = PhotoSubjectRecordBaseSchema.parse(raw);
    const expected = 'sha256:' + createHash('sha256').update(JSON.stringify([grant.request, grant.authority])).digest('hex');
    if (grant.bindingHash !== expected || grant.request.tenantId !== grant.authority.tenantId ||
        grant.request.actorId !== grant.authority.actorId || grant.request.recordingId !== grant.authority.recordingId ||
        grant.request.cameraId !== grant.authority.cameraId ||
        !grant.authority.objectKey.startsWith(`tenants/${grant.request.tenantId}/forensics/uploads/subjects/${grant.request.subjectRef}/`) ||
        (grant.session && grant.session.bindingHash !== grant.bindingHash) ||
        (grant.receipt && (!grant.session || grant.receipt.bindingHash !== grant.bindingHash || grant.receipt.sessionHash !== grant.session.sessionHash)))
      throw new ServiceUnavailableException('Photo subject binding is unavailable');
    return grant;
  }

  private photoReference(grant: ReturnType<ForensicsService['photoGrant']>, version?: string): StoredRecordingObject {
    return { owner: 'forensics', tenantId: grant.request.tenantId, cameraId: grant.request.cameraId,
      objectKey: grant.authority.objectKey, bindingId: grant.authority.storageBindingId,
      bindingRevision: grant.authority.storageBindingRevision, ...(version ? { version } : {}) };
  }

  async createPhotoSubject(input: ForensicsPhotoSubjectReserveInput, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principal = this.photoPrincipal(user); this.requireTenantForensics(tenantId, true);
    if (!this.storage) throw new ServiceUnavailableException('Photo subject storage is unavailable');
    const result = await this.photoCommand('reserve', input, tenantId, principal, sourceIp) as { subjectRef?: unknown; state?: unknown };
    if (typeof result?.subjectRef !== 'string') throw new ServiceUnavailableException('Photo subject reservation is unavailable');
    if (result.state === 'ready') return { subjectRef: result.subjectRef, state: 'ready' as const };
    if (result.state !== 'reserved') throw new ServiceUnavailableException('Photo upload is held for reconciliation');
    const attemptId = randomUUID();
    const grant = this.photoGrant(await this.photoCommand('initialize', { subjectRef: result.subjectRef, attemptId }, tenantId, principal, sourceIp));
    const signed = await this.storage.createForensicsPhotoNativeSession(grant, this.photoReference(grant));
    const issued = this.photoGrant(await this.photoCommand('issued', { subjectRef: result.subjectRef, attemptId, session: signed.session }, tenantId, principal, sourceIp));
    if (issued.state !== 'issued' || issued.session?.sessionHash !== signed.session.sessionHash)
      throw new ServiceUnavailableException('Photo upload is held for reconciliation');
    return { subjectRef: result.subjectRef, state: 'issued' as const, uploadUrl: signed.url, method: signed.method, headers: signed.headers, expiresAt: issued.authority.uploadExpiresAt };
  }

  async getPhotoSubject(subjectRef: string, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principal = this.photoPrincipal(user);
    const subject = this.photoGrant(await this.photoCommand('lookup', { subjectRef }, tenantId, principal, sourceIp));
    if (subject.state === 'ready') {
      try { await this.photoCommand('ready', { subjectRef }, tenantId, principal, sourceIp); }
      catch { return { subjectRef, recordingId: subject.request.recordingId, state: 'unavailable' as const }; }
    }
    return { subjectRef, recordingId: subject.request.recordingId, state: subject.state };
  }

  async completePhotoSubject(subjectRef: string, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principal = this.photoPrincipal(user); this.requireTenantForensics(tenantId, true);
    if (!this.storage) throw new ServiceUnavailableException('Photo subject storage is unavailable');
    let grant = this.photoGrant(await this.photoCommand('lookup', { subjectRef }, tenantId, principal, sourceIp));
    if (grant.state === 'ready') {
      await this.photoCommand('ready', { subjectRef }, tenantId, principal, sourceIp);
      return { subjectRef, state: 'ready' as const };
    }
    const operationId = grant.state === 'issued' ? randomUUID() : grant.operationId;
    if (!operationId || !['issued', 'completing'].includes(grant.state)) throw new ServiceUnavailableException('Photo upload is held for reconciliation');
    const reconcile = grant.state === 'completing';
    grant = this.photoGrant(await this.photoCommand('begin-complete', { subjectRef, operationId }, tenantId, principal, sourceIp));
    let receipt = grant.receipt;
    if (!receipt) {
      try { receipt = ForensicsNativeUploadCompletionSchema.parse(await this.storage.finishForensicsPhotoNativeSession(grant, this.photoReference(grant), reconcile)); }
      catch (error) {
        if (error instanceof ForensicsNativeUploadVerificationError)
          await this.photoCommand('settle', { subjectRef, operationId, receipt: error.nativeCompletion }, tenantId, principal, sourceIp);
        throw new ServiceUnavailableException('Photo upload is held for reconciliation');
      }
      grant = this.photoGrant(await this.photoCommand('settle', { subjectRef, operationId, receipt }, tenantId, principal, sourceIp));
    }
    const verified = await this.storage.verifyForensicsPhotoSubjectDigest(this.photoReference(grant, receipt.version), receipt, {
      tenantId, cameraId: grant.request.cameraId, objectKey: grant.authority.objectKey,
      storageBindingId: grant.authority.storageBindingId, storageBindingRevision: grant.authority.storageBindingRevision,
      bindingHash: grant.bindingHash, uploadExpiresAt: grant.authority.uploadExpiresAt,
    });
    await this.photoCommand('approve', { subjectRef, operationId, verified }, tenantId, principal, sourceIp);
    return { subjectRef, state: 'ready' as const };
  }

  async revokePhotoSubject(subjectRef: string, tenantId: string, user?: RequestUser, sourceIp?: string) {
    const principal = this.photoPrincipal(user);
    const revoked = await this.photoCommand('revoke', { subjectRef }, tenantId, principal, sourceIp) as { state?: unknown };
    if (revoked?.state === 'revoked') return { subjectRef, state: 'revoked' as const };
    if (!this.storage) return { subjectRef, state: 'reconciling' as const };
    try {
      let grant = this.photoGrant(await this.photoCommand('lookup', { subjectRef }, tenantId, principal, sourceIp));
      if (grant.state !== 'reconciling' || grant.reconciliationKind === 'initialization' || !grant.session)
        return { subjectRef, state: 'reconciling' as const };
      const operationId = grant.operationId ?? randomUUID();
      grant = this.photoGrant(await this.photoCommand('begin-revoke', { subjectRef, operationId }, tenantId, principal, sourceIp));
      if (grant.reconciliationKind === 'abort' && !grant.abortReceipt) {
        const receipt = await this.storage.abortForensicsPhotoNativeSession(grant, this.photoReference(grant));
        grant = this.photoGrant(await this.photoCommand('settle-abort', { subjectRef, operationId, receipt }, tenantId, principal, sourceIp));
      }
      if (grant.reconciliationKind === 'completion' && !grant.receipt) {
        let receipt;
        try { receipt = await this.storage.finishForensicsPhotoNativeSession(grant, this.photoReference(grant), true); }
        catch (error) {
          if (!(error instanceof ForensicsNativeUploadVerificationError)) throw error;
          receipt = error.nativeCompletion;
        }
        grant = this.photoGrant(await this.photoCommand('settle', { subjectRef, operationId, receipt }, tenantId, principal, sourceIp));
      }
      await this.storage.removeForensicsPhotoObject(grant, this.photoReference(grant), async () => {
        const current = this.photoGrant(await this.photoCommand('lookup', { subjectRef }, tenantId, principal, sourceIp));
        if (current.state !== 'reconciling' || current.operationId !== operationId || current.bindingHash !== grant.bindingHash ||
            current.session?.sessionHash !== grant.session?.sessionHash || current.receipt?.version !== grant.receipt?.version)
          throw new ServiceUnavailableException('Photo subject recovery binding changed');
      });
      return this.photoCommand('settle-revoke', { subjectRef, proof: { bindingHash: grant.bindingHash,
        nativeWriteSettled: true, objectAbsent: true, attemptId: grant.attemptId, operationId,
        sessionHash: grant.session?.sessionHash, ...(grant.receipt ? { version: grant.receipt.version } : {}) } }, tenantId, principal, sourceIp);
    } catch { return { subjectRef, state: 'reconciling' as const }; }
  }

  async revisePhotoPolicy(input: ForensicsPhotoPolicyRevisionInput, tenantId: string, user?: RequestUser) {
    const principal = this.photoPrincipal(user);
    const command = 'forensics.photo-policy.revise';
    const payload = await this.withForensicsServiceJwt({ tenantId, body: input }, command, principal);
    try { return (await firstValueFrom(this.client.send<{ data?: unknown }>({ cmd: command }, payload))).data; }
    catch (error) { throwRpcHttpException(error, { fallbackMessage: 'Photo policy configuration failed' }); }
  }

  async startSearch(
    input: ForensicsSearchRequest | ForensicsPhotoSearchRequestInput,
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
    const lookup = { searchId: request.searchId, taskId: request.taskId, requestId: request.requestId };
    const attemptId = randomUUID();
    const reserved = await this.sendEvidenceUpload('initialize', { lookup, attemptId }, tenantId, user);
    if (reserved.nativeInit?.attemptId !== attemptId || reserved.nativeInit.state !== 'reserved')
      throw new ServiceUnavailableException('Forensics native initialization reservation changed');
    const signed = await this.storage.createForensicsNativeUploadSession(reserved, this.evidenceObject(reserved), reserved.nativeInit.bindingHash);
    // A lost SDK response retains the one-init reservation. Never expose a second session for the key.
    const issued = await this.sendEvidenceUpload('issued', { lookup, attemptId, session: signed.session }, tenantId, user);
    if (issued.nativeSession?.sessionHash !== signed.session.sessionHash || issued.nativeInit?.state !== 'issued')
      throw new ServiceUnavailableException('Forensics native session was not durably bound');
    return { uploadUrl: signed.url, method: signed.method, headers: signed.headers, expiresAt: grant.expiresAt,
      completed: false, evidenceUrl: grant.locator, retentionPolicyRef: grant.retentionPolicyRef };
  }

  async completeEvidenceUpload(body: ForensicsEvidenceUploadLookup, tenantId: string, user?: RequestUser) {
    const lookup = ForensicsEvidenceUploadLookupSchema.parse(body);
    let grant = await this.sendEvidenceUpload('lookup', lookup, tenantId, user);
    if (grant.completedAt) return { completed: true, evidenceUrl: grant.locator, retentionPolicyRef: grant.retentionPolicyRef };
    if (!this.storage || !grant.nativeInit || !grant.nativeSession) throw new ServiceUnavailableException('Forensics native upload verification unavailable');
    let initiating = false;
    if (grant.nativeInit.state === 'issued') {
      const operationId = randomUUID();
      grant = await this.sendEvidenceUpload('begin-complete', { lookup, operationId }, tenantId, user);
      initiating = true;
    }
    if (grant.nativeInit?.state !== 'completing' || !grant.nativeInit.operationId || !grant.nativeSession)
      throw new ServiceUnavailableException('Forensics native upload is held for reconciliation');
    const operationId = grant.nativeInit.operationId;
    let receipt;
    try {
      receipt = await (initiating ? this.storage.completeForensicsNativeUploadSession(grant, this.evidenceObject(grant), grant.nativeSession, grant.nativeInit.bindingHash)
        : this.storage.reconcileForensicsNativeUploadSession(grant, this.evidenceObject(grant), grant.nativeSession, grant.nativeInit.bindingHash));
    } catch (error) {
      if (error instanceof ForensicsNativeUploadVerificationError) {
        await this.sendEvidenceUpload('settle', { lookup, operationId, receipt: ForensicsNativeUploadCompletionSchema.parse(error.nativeCompletion) }, tenantId, user);
      }
      throw new ServiceUnavailableException('Forensics native evidence remains unavailable');
    }
    const completed = await this.sendEvidenceUpload('complete', { lookup, operationId, receipt }, tenantId, user);
    return { completed: true, evidenceUrl: completed.locator, retentionPolicyRef: completed.retentionPolicyRef };
  }

  private evidenceObject(grant: ForensicsEvidenceUploadGrant): StoredRecordingObject {
    if (!grant.cameraId) throw new ServiceUnavailableException('Forensics evidence camera binding unavailable');
    return grant.storedObject ?? { provider: 'gcs', owner: 'forensics', tenantId: grant.tenantId,
      cameraId: grant.cameraId, bucketName: grant.bucket, objectKey: grant.objectKey };
  }

  private async sendEvidenceUpload(operation: 'reserve' | 'lookup' | 'initialize' | 'issued' | 'begin-complete' | 'settle' | 'complete', body: unknown,
    tenantId: string, user?: RequestUser): Promise<ForensicsEvidenceUploadGrant> {
    const principal = this.requirePrincipal(user);
    if (principal.principalType !== 'client') throw new ForbiddenException('Forensics evidence upload requires a client principal');
    this.requireTenantForensics(tenantId, false);
    const command = `forensics.evidence-upload.${operation}`;
    const payload = await this.withForensicsServiceJwt({ tenantId, body }, command, principal);
    try {
      const reply = await firstValueFrom(this.client.send<{ data?: unknown }>({ cmd: command }, payload));
      const grant = ForensicsEvidenceUploadGrantSchema.parse(reply?.data);
      const expected = operation === 'reserve' || operation === 'lookup' ? body as ForensicsEvidenceUploadLookup :
        (body as { lookup: ForensicsEvidenceUploadLookup }).lookup;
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
