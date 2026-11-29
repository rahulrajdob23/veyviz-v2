import { ForbiddenException, HttpException, Injectable, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { z, ZodError } from 'zod';
import Redis from 'ioredis';
import { existsSync, readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import {
  AiNoticeAuthorizeRequestSchema,
  AiRequestAssignmentResolveSchema,
  AiSourceRequestAuthorizeSchema,
  AiWorkerResolveRequestSchema,
  ForensicsNativeDisposeRequestSchema,
  ForensicsNativeDisposeResponseSchema,
  PhotoSubjectPurgeDisposeRequestSchema,
  SERVICE_CLIENT_IDENTITY_COMMANDS,
} from '@veyviz/contracts';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { verifyForensicsDependencyJwt } from './dependency-auth';
import { publishAiClientWakeToBridge, publishAiWakeToBridge } from './ai-wake-bridge-publisher';

const ALLOWED_COMMANDS = new Set([
  'iam.allowed_cameras.resolve',
  'iam.audit.record',
  'integration.subscription.active',
  SERVICE_CLIENT_IDENTITY_COMMANDS.integrationSubscriptionGet,
  'integration.subscriptions.forensics-delivery.acquire',
  'integration.subscriptions.forensics-delivery.release',
  'watchlist.get',
  'recordings.get',
  'recordings.signed_url',
  'cameras.registry',
  'sites.list',
  'forensics.realtime.publish',
  'device_identity.ai-worker.resolve',
  'device_identity.ai-request.resolve',
  'device_identity.ai-request.authorize',
  'device_identity.ai-notice.authorize',
  'mqtt.ai-notices.publish',
  'mqtt.ai-client-notices.publish',
  'forensics.evidence.native-dispose',
  'forensics.photo.native-dispose',
  'tenancy.tenant.purge_authorize_owner',
]);

const PurgeProofRequestSchema = z.object({
  tenantId: z.literal('platform'), targetTenantId: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/),
  purgeId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/), owner: z.literal('forensics'),
}).strict();
const PurgeProofSchema = z.object({ allowed: z.boolean(), authorizedUntil: z.number().int().optional() }).strict();

type DependencyRequest = {
  tenantId?: string;
  command?: string;
  payload?: Record<string, unknown>;
  internalToken?: string;
};

@Injectable()
export class ForensicsDependencyFacadeService implements OnModuleDestroy {
  private readonly iam = createInternalTcpClient({
    hostEnvKeys: ['IAM_SERVICE_HOST'],
    portEnvKeys: ['IAM_SERVICE_PORT'],
    defaultHost: 'iam-service',
    defaultPort: 7013,
  });
  private readonly topology = createInternalTcpClient({
    hostEnvKeys: ['TOPOLOGY_SERVICE_HOST'],
    portEnvKeys: ['TOPOLOGY_SERVICE_PORT'],
    defaultHost: 'topology-service',
  });
  private readonly watchlist = createInternalTcpClient({
    hostEnvKeys: ['WATCHLIST_SERVICE_HOST'],
    portEnvKeys: ['WATCHLIST_SERVICE_PORT'],
    defaultHost: 'watchlist-service',
  });
  private readonly recordings = createInternalTcpClient({
    hostEnvKeys: ['RECORDINGS_SERVICE_HOST'],
    portEnvKeys: ['RECORDINGS_SERVICE_PORT'],
    defaultHost: 'recordings-service',
  });
  private readonly policyAudit = createInternalTcpClient({
    hostEnvKeys: ['POLICY_AUDIT_SERVICE_HOST'],
    portEnvKeys: ['POLICY_AUDIT_SERVICE_PORT'],
    defaultHost: 'policy-audit-service',
  });
  private readonly deviceIdentity = createInternalTcpClient({
    hostEnvKeys: ['DEVICE_IDENTITY_SERVICE_HOST'],
    portEnvKeys: ['DEVICE_IDENTITY_SERVICE_PORT'],
    defaultHost: 'device-identity-service',
    defaultPort: 7012,
  });
  private redis?: Redis;
  private tenancy?: ClientProxy;

  async onModuleDestroy() {
    await Promise.all([
      this.iam.close(),
      this.topology.close(),
      this.watchlist.close(),
      this.recordings.close(),
      this.policyAudit.close(),
      this.deviceIdentity.close(),
      this.tenancy?.close(),
      this.redis?.quit() ?? Promise.resolve(),
    ]);
  }

  async execute(request: DependencyRequest) {
    const tenantId = request.tenantId?.trim() || '';
    const command = request.command?.trim() || '';
    if (!ALLOWED_COMMANDS.has(command)) throw new ForbiddenException('dependency command denied');
    await verifyForensicsDependencyJwt({
      token: request.internalToken?.trim() || '',
      command,
      tenantId,
    }).catch(() => {
      throw new ForbiddenException('invalid forensics dependency token');
    });

    const payload = request.payload && typeof request.payload === 'object' ? request.payload : {};
    if (command === 'forensics.evidence.native-dispose' || command === 'forensics.photo.native-dispose' || command === 'tenancy.tenant.purge_authorize_owner') {
      try {
        if (command === 'tenancy.tenant.purge_authorize_owner') {
          const bound = PurgeProofRequestSchema.parse(payload);
          if (tenantId !== 'platform') throw new ForbiddenException('purge authority tenant mismatch');
          return await this.purgeProof(bound.targetTenantId, bound.purgeId);
        }
        const bound = command === 'forensics.photo.native-dispose'
          ? PhotoSubjectPurgeDisposeRequestSchema.parse(payload) : ForensicsNativeDisposeRequestSchema.parse(payload);
        if (bound.tenantId !== tenantId) throw new ForbiddenException('disposal authority tenant mismatch');
        const base = process.env.FORENSICS_DISPOSAL_GATEWAY_BASE?.trim().replace(/\/$/, '');
        if (base !== 'http://api-gateway-core:3001') throw new ServiceUnavailableException('disposal target unavailable');
        const token = readPlatformToken();
        const proof = await this.purgeProof(tenantId, bound.purgeId);
        if (!proof.allowed) throw new ForbiddenException('purge authority denied');
        // The Gateway authenticates the core token and independently rereads current owner authority.
        const endpoint = command === 'forensics.photo.native-dispose' ? 'photo-disposal' : 'evidence-disposal';
        const response = await fetch(`${base}/api/internal/forensics/${endpoint}`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': token },
          body: JSON.stringify(bound), redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12_000),
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw new HttpException('disposal refused', [400, 403, 409].includes(response.status) ? response.status : 503);
        }
        const reader = response.body?.getReader();
        if (!reader) throw new Error('missing disposal receipt');
        const chunks: Uint8Array[] = []; let bytes = 0;
        try {
          for (;;) {
            const next = await reader.read();
            if (next.done) break;
            bytes += next.value.byteLength;
            if (bytes > 32_768) { await reader.cancel(); throw new Error('disposal receipt limit'); }
            chunks.push(next.value);
          }
        } finally { reader.releaseLock(); }
        const result = ForensicsNativeDisposeResponseSchema.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        if (!result.success) throw new Error('invalid disposal receipt');
        return result.data;
      } catch (error) {
        const status = error instanceof ZodError ? 400 : error instanceof HttpException ? error.getStatus() : 503;
        throw new RpcException({ statusCode: [400, 403, 409].includes(status) ? status : 503, message: 'Forensics disposal unavailable or held' });
      }
    }
    if (command === 'forensics.realtime.publish') {
      return this.publishRealtime(tenantId, payload);
    }
    if (command === 'mqtt.ai-notices.publish' || command === 'mqtt.ai-client-notices.publish' ||
        command.startsWith('device_identity.ai-')) {
      try {
        return await this.executeAi(command, tenantId, payload);
      } catch (error) {
        const remote =
          error &&
          typeof error === 'object' &&
          'statusCode' in error &&
          typeof error.statusCode === 'number'
            ? error.statusCode
            : 503;
        const status =
          error instanceof ZodError
            ? 400
            : error instanceof HttpException
              ? error.getStatus()
              : remote;
        const messages: Record<number, string> = {
          400: 'Invalid AI dependency request',
          403: 'AI dependency access denied',
          409: 'AI dependency state conflict',
          429: 'AI dependency capacity unavailable',
          503: 'AI dependency unavailable',
        };
        throw new RpcException({
          statusCode: messages[status] ? status : 503,
          message: messages[status] ?? messages[503],
        });
      }
    }
    if (command === SERVICE_CLIENT_IDENTITY_COMMANDS.integrationSubscriptionGet) {
      const route = z.object({
        tenantId: z.string().min(1),
        clientId: z.string().min(1).max(180),
        domain: z.literal('forensics'),
      }).strict().parse(payload);
      if (route.tenantId !== tenantId)
        throw new ForbiddenException('Forensics processor route tenant mismatch');
      return firstValueFrom(
        this.deviceIdentity
          .send({ cmd: command }, { ...route, internalToken: readDeviceIdentityToken() })
          .pipe(timeout(5000)),
      );
    }
    if (command === 'integration.subscriptions.forensics-delivery.acquire' ||
        command === 'integration.subscriptions.forensics-delivery.release') {
      const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
      const bodySchema = command === 'integration.subscriptions.forensics-delivery.acquire'
        ? z.object({ routeVersion: version, associationVersion: version, endpointVersion: z.string().datetime({ offset: true }) }).strict()
        : z.object({ leaseId: z.string().min(1).max(180) }).strict();
      const route = z.object({
        tenantId: z.string().min(1),
        clientId: z.string().min(1).max(180),
        body: bodySchema,
      }).strict().parse(payload);
      if (route.tenantId !== tenantId)
        throw new ForbiddenException('Forensics processor route tenant mismatch');
      return firstValueFrom(
        this.deviceIdentity
          .send({ cmd: command }, { ...route, internalToken: readDeviceIdentityToken() })
          .pipe(timeout(5000)),
      );
    }
    const sanitized = {
      ...payload,
      tenantId,
      internalToken:
        command === 'iam.allowed_cameras.resolve'
          ? readSecretValue('IAM_INTERNAL_SERVICE_TOKEN', 'IAM_INTERNAL_SERVICE_TOKEN_FILE')
          : command === 'integration.subscription.active'
            ? readDeviceIdentityToken()
            : readPlatformToken(),
    };
    return firstValueFrom(this.clientFor(command).send({ cmd: command }, sanitized));
  }

  private async executeAi(command: string, tenantId: string, payload: Record<string, unknown>) {
    if (command === 'mqtt.ai-client-notices.publish') {
      return publishAiClientWakeToBridge(tenantId, payload);
    }
    if (command === 'mqtt.ai-notices.publish') {
      const bound = AiNoticeAuthorizeRequestSchema.parse({ tenantId, notice: payload.notice });
      const current = await firstValueFrom(
        this.deviceIdentity
          .send(
            { cmd: 'device_identity.ai-notice.authorize' },
            { ...bound, internalToken: readDeviceIdentityToken() },
          )
          .pipe(timeout(5000)),
      );
      if (current?.data?.authorized !== true)
        throw new ForbiddenException('AI wake association denied');
      return publishAiWakeToBridge(tenantId, payload);
    }
    if (command.startsWith('device_identity.ai-')) {
      // Parse original outer tenant too: silently replacing one must not hide a forged nested identity.
      const schema =
        command === 'device_identity.ai-worker.resolve'
          ? AiWorkerResolveRequestSchema
          : command === 'device_identity.ai-request.resolve'
            ? AiRequestAssignmentResolveSchema
            : command === 'device_identity.ai-request.authorize'
              ? AiSourceRequestAuthorizeSchema
              : AiNoticeAuthorizeRequestSchema;
      const validated = schema.parse(payload);
      if (validated.tenantId !== tenantId)
        throw new ForbiddenException('AI authority tenant mismatch');
      return firstValueFrom(
        this.deviceIdentity
          .send({ cmd: command }, { ...validated, internalToken: readDeviceIdentityToken() })
          .pipe(timeout(5000)),
      );
    }
  }

  private async purgeProof(targetTenantId: string, purgeId: string) {
    if (!process.env.TENANCY_SERVICE_HOST?.trim() || !process.env.TENANCY_SERVICE_PORT?.trim()) throw new ServiceUnavailableException('purge authority unavailable');
    this.tenancy ??= createInternalTcpClient({ hostEnvKeys: ['TENANCY_SERVICE_HOST'], portEnvKeys: ['TENANCY_SERVICE_PORT'] });
    const parsed = PurgeProofSchema.safeParse(await firstValueFrom(this.tenancy.send({ cmd: 'tenancy.tenant.purge_authorize_owner' }, {
      tenantId: 'platform', targetTenantId, purgeId, owner: 'forensics', internalToken: readPlatformToken(),
    }).pipe(timeout(2000))));
    if (!parsed.success) throw new ServiceUnavailableException('purge authority invalid');
    const proof = parsed.data;
    if (proof.allowed && (!Number.isSafeInteger(proof.authorizedUntil) || proof.authorizedUntil! <= Date.now() || proof.authorizedUntil! > Date.now() + 30_000)) {
      throw new ForbiddenException('purge authority expired');
    }
    return proof;
  }

  private async publishRealtime(tenantId: string, payload: Record<string, unknown>) {
    if (payload.tenantId !== tenantId) {
      throw new ForbiddenException('realtime event tenant mismatch');
    }
    const serialized = JSON.stringify(payload);
    if (Buffer.byteLength(serialized, 'utf8') > 1_000_000) {
      throw new ForbiddenException('realtime event exceeds size limit');
    }
    this.redis ??= new Redis(readSecretValue('REDIS_URL', 'REDIS_URL_FILE'), {
      lazyConnect: true,
    });
    if (this.redis.status === 'wait') await this.redis.connect();
    const receivers = await this.redis.publish(
      process.env.FORENSICS_EVENT_CHANNEL?.trim() || 'forensics:realtime',
      serialized,
    );
    return { data: { accepted: true, receivers } };
  }

  private clientFor(command: string): ClientProxy {
    if (command === 'iam.allowed_cameras.resolve') return this.iam;
    if (command === 'iam.audit.record') return this.policyAudit;
    if (command === 'integration.subscription.active') return this.deviceIdentity;
    if (command === 'watchlist.get') return this.watchlist;
    if (command.startsWith('recordings.')) return this.recordings;
    return this.topology;
  }
}

function readPlatformToken() {
  const value = readSecretValue('INTERNAL_SERVICE_TOKEN', 'INTERNAL_SERVICE_TOKEN_FILE');
  if (!value) throw new Error('INTERNAL_SERVICE_TOKEN is required for dependency facade');
  return value;
}

function readDeviceIdentityToken() {
  return readSecretValue(
    'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
    'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE',
  );
}

function readSecretValue(valueKey: string, fileKey: string) {
  const direct = process.env[valueKey]?.trim();
  const path = process.env[fileKey]?.trim();
  const value = direct || (path && existsSync(path) ? readFileSync(path, 'utf8').trim() : '');
  if (!value) throw new Error(`${valueKey} is required for dependency facade`);
  return value;
}
