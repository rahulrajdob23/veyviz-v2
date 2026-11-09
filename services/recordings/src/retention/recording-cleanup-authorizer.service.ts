import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { RecordingHumanActionVerifier } from './recording-human-action-verifier.service';

export type RecordingManualActionActor = {
  principalId: string;
  principalIds?: string[];
  sourceIp?: string;
  authorizedUntil: number;
  idempotencyKey?: string;
  assertion: string;
};

export class RecordingCleanupAuthorizationError extends Error {
  constructor(readonly code: 'ACTION_AUTHORIZATION_EXPIRED' | 'ACTION_NOT_AUTHORIZED' | 'ACTION_AUTHORIZATION_UNAVAILABLE') { super(code); }
}

@Injectable()
export class RecordingCleanupAuthorizer implements OnModuleDestroy {
  private iam?: ClientProxy;
  private tenancy?: ClientProxy;
  constructor(private readonly humanProof: RecordingHumanActionVerifier) {}

  assertActor(actor?: RecordingManualActionActor) {
    if (!actor || typeof actor.assertion !== 'string' || !actor.assertion || actor.assertion.length > 8192 || typeof actor.principalId !== 'string' || !actor.principalId.trim() || actor.principalId.length > 512 ||
      !Number.isSafeInteger(actor.authorizedUntil) || actor.authorizedUntil <= Date.now() || actor.authorizedUntil > Date.now() + 30_000 ||
      (actor.sourceIp !== undefined && (typeof actor.sourceIp !== 'string' || !actor.sourceIp.trim() || actor.sourceIp.length > 128)) ||
      (actor.idempotencyKey !== undefined && (typeof actor.idempotencyKey !== 'string' || !actor.idempotencyKey.trim() || actor.idempotencyKey.length > 128)) ||
      (actor.principalIds !== undefined && (!Array.isArray(actor.principalIds) || actor.principalIds.length > 64 || actor.principalIds.some(id => typeof id !== 'string' || !id.trim() || id.length > 512)))) {
      throw new RecordingCleanupAuthorizationError('ACTION_AUTHORIZATION_EXPIRED');
    }
  }

  async assertAllowed(tenantId: string, cameraId: string, actor: RecordingManualActionActor | undefined, permissionId = 'recording.files.delete', resourceId = cameraId) {
    this.assertActor(actor);
    try {
      await this.humanProof.verify(actor!, tenantId, resourceId, permissionId === 'recording.retention.configure' ? 'recording.retention.configure' : 'recording.delete');
      this.iam ??= createInternalTcpClient({ hostEnvKeys: ['IAM_SERVICE_HOST'], portEnvKeys: ['IAM_SERVICE_PORT'], defaultHost: 'iam-service', defaultPort: 7013 });
      const internalToken = this.token('IAM_INTERNAL_SERVICE_TOKEN');
      const reply = await firstValueFrom(this.iam.send({ cmd: 'iam.allowed_cameras.resolve' }, {
        tenantId, internalToken,
        body: { principalType: 'user', principalIds: [...new Set([actor!.principalId, ...(actor!.principalIds ?? [])])], permissionId, ...(actor!.sourceIp ? { sourceIp: actor!.sourceIp } : {}) },
      }).pipe(timeout(2_000)));
      this.assertActor(actor);
      if (!reply || !Array.isArray(reply.data) || reply.data.some((id: unknown) => typeof id !== 'string')) throw new RecordingCleanupAuthorizationError('ACTION_AUTHORIZATION_UNAVAILABLE');
      if (!reply.data.includes(cameraId)) throw new RecordingCleanupAuthorizationError('ACTION_NOT_AUTHORIZED');
    } catch (error) {
      if (error instanceof RecordingCleanupAuthorizationError) throw error;
      throw new RecordingCleanupAuthorizationError('ACTION_AUTHORIZATION_UNAVAILABLE');
    }
  }

  async assertPurgeAllowed(tenantId: string, purgeId?: string) {
    if (!purgeId || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(purgeId)) throw new RecordingCleanupAuthorizationError('ACTION_NOT_AUTHORIZED');
    try {
      if (!process.env.TENANCY_SERVICE_HOST?.trim() || !process.env.TENANCY_SERVICE_PORT?.trim()) throw new RecordingCleanupAuthorizationError('ACTION_AUTHORIZATION_UNAVAILABLE');
      this.tenancy ??= createInternalTcpClient({ hostEnvKeys: ['TENANCY_SERVICE_HOST'], portEnvKeys: ['TENANCY_SERVICE_PORT'] });
      const reply = await firstValueFrom(this.tenancy.send({ cmd: 'tenancy.tenant.purge_authorize_owner' }, {
        tenantId: 'platform', targetTenantId: tenantId, purgeId, owner: 'recordings', internalToken: this.token('INTERNAL_SERVICE_TOKEN'),
      }).pipe(timeout(2_000)));
      if (!reply || reply.allowed !== true || !Number.isSafeInteger(reply.authorizedUntil) || reply.authorizedUntil <= Date.now() || reply.authorizedUntil > Date.now() + 30_000) throw new RecordingCleanupAuthorizationError('ACTION_NOT_AUTHORIZED');
    } catch (error) {
      if (error instanceof RecordingCleanupAuthorizationError) throw error;
      throw new RecordingCleanupAuthorizationError('ACTION_AUTHORIZATION_UNAVAILABLE');
    }
  }

  async assertTenantWriteAllowed(tenantId: string) {
    try {
      if (!process.env.TENANCY_SERVICE_HOST?.trim() || !process.env.TENANCY_SERVICE_PORT?.trim()) throw new RecordingCleanupAuthorizationError('ACTION_AUTHORIZATION_UNAVAILABLE');
      this.tenancy ??= createInternalTcpClient({ hostEnvKeys: ['TENANCY_SERVICE_HOST'], portEnvKeys: ['TENANCY_SERVICE_PORT'] });
      const reply = await firstValueFrom(this.tenancy.send({ cmd: 'tenancy.tenant.recording_write_authorize' }, {
        tenantId: 'platform', targetTenantId: tenantId, internalToken: this.token('INTERNAL_SERVICE_TOKEN'),
      }).pipe(timeout(2_000)));
      if (!reply || reply.allowed !== true || reply.state !== 'ACTIVE' || !Number.isSafeInteger(reply.authorizedUntil) || reply.authorizedUntil <= Date.now() || reply.authorizedUntil > Date.now() + 30_000) throw new RecordingCleanupAuthorizationError('ACTION_NOT_AUTHORIZED');
    } catch (error) {
      if (error instanceof RecordingCleanupAuthorizationError) throw error;
      throw new RecordingCleanupAuthorizationError('ACTION_AUTHORIZATION_UNAVAILABLE');
    }
  }

  private token(name: string) {
    const file = process.env[`${name}_FILE`]?.trim();
    const token = file ? readFileSync(file, 'utf8').trim() : process.env[name]?.trim();
    if (!token) throw new RecordingCleanupAuthorizationError('ACTION_AUTHORIZATION_UNAVAILABLE');
    return token;
  }

  onModuleDestroy() { this.iam?.close(); this.tenancy?.close(); }
}
