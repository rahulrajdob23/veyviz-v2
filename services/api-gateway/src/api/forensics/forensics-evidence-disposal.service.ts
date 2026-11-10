import { ConflictException, ForbiddenException, Injectable, ServiceUnavailableException, type OnModuleDestroy } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { ForensicsNativeDisposeRequestSchema, ForensicsNativeDisposeResponseSchema, PhotoSubjectPurgeDisposeRequestSchema } from '@veyviz/contracts';
import { createHash } from 'node:crypto';
import type { StoredRecordingObject } from '@veyviz/data-authority/dist/storage/object-storage';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ForensicsNativeUploadVerificationError, StorageService } from '../../services/storage.service';

@Injectable()
export class ForensicsEvidenceDisposalService implements OnModuleDestroy {
  private tenancy?: ClientProxy;
  constructor(private readonly storage: StorageService) {}

  async dispose(input: unknown) {
    const request = ForensicsNativeDisposeRequestSchema.parse(input);
    const { tenantId, purgeId, grant, action } = request;
    const init = grant.nativeInit, session = grant.nativeSession;
    if (grant.tenantId !== tenantId || !grant.cameraId || !init || !session || init.bindingHash !== session.bindingHash ||
        !grant.objectKey.startsWith(`tenants/${tenantId}/forensics/uploads/${grant.request.searchId}/${grant.request.taskId}/${grant.request.resultId}/`)) {
      throw new ForbiddenException('Forensics disposal binding denied');
    }
    if (action === 'abort' && init.state !== 'aborting' || action === 'reconcile' && init.state !== 'completing' ||
        action !== 'delete' && !init.operationId ||
        action === 'delete' && !(init.state === 'completed' && grant.nativeCompletion || init.state === 'aborted' && grant.nativeAbort)) {
      throw new ConflictException('Forensics disposal state pending');
    }
    if (grant.storedObject?.version && grant.nativeCompletion && grant.storedObject.version !== grant.nativeCompletion.version) {
      throw new ConflictException('Forensics disposal version changed');
    }
    const reference: StoredRecordingObject = grant.storedObject
      ? { ...grant.storedObject, ...(grant.nativeCompletion ? { version: grant.nativeCompletion.version } : {}) }
      : { provider: 'gcs', tenantId, cameraId: grant.cameraId, owner: 'forensics', bucketName: grant.bucket, objectKey: grant.objectKey,
          ...(grant.nativeCompletion ? { version: grant.nativeCompletion.version } : {}) };
    // This is current operator/phase authority, not the original uploader's enrollment or JWT.
    await this.assertPurgeAllowed(tenantId, purgeId);
    try {
      if (action === 'abort') {
        const receipt = await this.storage.abortForensicsNativeUploadSession(grant, reference, session, init.bindingHash);
        return this.receipt(request, receipt.outcome === 'completed'
          ? { action: 'settled', nativeCompletion: receipt.completion }
          : { action: 'aborted', nativeAbort: receipt });
      }
      if (action === 'reconcile') {
        let nativeCompletion;
        try { nativeCompletion = await this.storage.reconcileForensicsNativeUploadSession(grant, reference, session, init.bindingHash); }
        catch (error) {
          if (!(error instanceof ForensicsNativeUploadVerificationError)) throw error;
          nativeCompletion = error.nativeCompletion;
        }
        // Settled native bytes are cleanup facts; they do not approve display or set completedAt.
        return this.receipt(request, { action: 'settled', nativeCompletion });
      }
      return this.receipt(request, { action: await this.storage.removeForensicsEvidence(grant, reference, () => this.assertPurgeAllowed(tenantId, purgeId)) });
    } catch {
      throw new ConflictException('Forensics native disposal held');
    }
  }

  async disposePhoto(input: unknown) {
    const request = PhotoSubjectPurgeDisposeRequestSchema.parse(input);
    const { tenantId, purgeId, subject, action } = request;
    const digest = 'sha256:' + createHash('sha256').update(JSON.stringify([subject.request, subject.authority])).digest('hex');
    if (subject.request.tenantId !== tenantId || subject.authority.tenantId !== tenantId || subject.bindingHash !== digest ||
        subject.state !== 'reconciling' || !subject.session || !subject.operationId ||
        !subject.authority.objectKey.startsWith(`tenants/${tenantId}/forensics/uploads/subjects/${subject.request.subjectRef}/`) ||
        (action === 'abort' && subject.reconciliationKind !== 'abort') ||
        (action === 'reconcile' && subject.reconciliationKind !== 'completion') ||
        (action === 'delete' && !(subject.receipt || subject.abortReceipt?.outcome === 'aborted')))
      throw new ForbiddenException('Photo purge binding denied');
    const reference: StoredRecordingObject = { owner: 'forensics', tenantId, cameraId: subject.request.cameraId,
      bindingId: subject.authority.storageBindingId, bindingRevision: subject.authority.storageBindingRevision,
      bucketName: subject.authority.bucket, objectKey: subject.authority.objectKey };
    await this.assertPurgeAllowed(tenantId, purgeId);
    try {
      if (action === 'abort') {
        const receipt = await this.storage.abortForensicsPhotoNativeSession(subject, reference);
        return ForensicsNativeDisposeResponseSchema.parse(receipt.outcome === 'completed'
          ? { action: 'settled', nativeCompletion: receipt.completion } : { action: 'aborted', nativeAbort: receipt });
      }
      if (action === 'reconcile') {
        let receipt;
        try { receipt = await this.storage.finishForensicsPhotoNativeSession(subject, reference, true); }
        catch (error) { if (!(error instanceof ForensicsNativeUploadVerificationError)) throw error; receipt = error.nativeCompletion; }
        return ForensicsNativeDisposeResponseSchema.parse({ action: 'settled', nativeCompletion: receipt });
      }
      return ForensicsNativeDisposeResponseSchema.parse({ action: await this.storage.removeForensicsPhotoObject(subject, reference,
        () => this.assertPurgeAllowed(tenantId, purgeId)) });
    } catch { throw new ConflictException('Photo native disposal held'); }
  }

  private receipt(request: ReturnType<typeof ForensicsNativeDisposeRequestSchema.parse>, value: unknown) {
    const result = ForensicsNativeDisposeResponseSchema.parse(value);
    const receipt = result.nativeCompletion ?? result.nativeAbort;
    const session = request.grant.nativeSession!;
    if (receipt && (receipt.bindingHash !== session.bindingHash || receipt.sessionHash !== session.sessionHash || receipt.protocol !== session.protocol)) {
      throw new ConflictException('Forensics disposal receipt changed');
    }
    return result;
  }

  private async assertPurgeAllowed(tenantId: string, purgeId: string) {
    if (!process.env.TENANCY_SERVICE_HOST?.trim() || !process.env.TENANCY_SERVICE_PORT?.trim()) {
      throw new ServiceUnavailableException('Forensics purge authority unavailable');
    }
    try {
      const file = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
      const internalToken = file ? readFileSync(file, 'utf8').trim() : process.env.INTERNAL_SERVICE_TOKEN?.trim();
      if (!internalToken) throw new Error('missing authority');
      this.tenancy ??= createInternalTcpClient({ hostEnvKeys: ['TENANCY_SERVICE_HOST'], portEnvKeys: ['TENANCY_SERVICE_PORT'] });
      const reply = await firstValueFrom(this.tenancy.send({ cmd: 'tenancy.tenant.purge_authorize_owner' }, {
        tenantId: 'platform', targetTenantId: tenantId, purgeId, owner: 'forensics', internalToken,
      }).pipe(timeout(2000)));
      if (!reply || reply.allowed !== true || !Number.isSafeInteger(reply.authorizedUntil) || reply.authorizedUntil <= Date.now() || reply.authorizedUntil > Date.now() + 30_000) {
        throw new ForbiddenException('Forensics purge authority denied');
      }
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      throw new ServiceUnavailableException('Forensics purge authority unavailable');
    }
  }

  onModuleDestroy() { this.tenancy?.close(); }
}
