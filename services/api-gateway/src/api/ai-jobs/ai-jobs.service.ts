import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import {
  AiInboxGrantSchema,
  AiWorkerIdentitySchema,
  resolveAiServiceDeploymentMode,
} from '@veyviz/contracts';
import { firstValueFrom, timeout } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { requireOwnerInternalToken } from '../../common/owner-internal-token';
import { issueInternalServiceJwt } from '../../common/internal-service-jwt';

export type AiJobAction = 'claim' | 'accept' | 'renew' | 'result' | 'reject' | 'photo-fetch-authorize';

@Injectable()
export class AiJobsService implements OnModuleDestroy {
  private readonly identity: ClientProxy;
  private readonly inbox: ClientProxy;
  constructor() {
    this.identity = createInternalTcpClient({
      hostEnvKeys: ['DEVICE_IDENTITY_SERVICE_HOST', 'DEVICE_IDENTITY_HOST'],
      portEnvKeys: ['DEVICE_IDENTITY_SERVICE_PORT', 'DEVICE_IDENTITY_PORT'],
      defaultHost: 'device-identity-service',
      defaultPort: 7012,
    });
    this.inbox = createInternalTcpClient({
      hostEnvKeys: ['FORENSICS_SERVICE_HOST', 'FORENSICS_HOST'],
      portEnvKeys: ['FORENSICS_SERVICE_PORT', 'FORENSICS_PORT'],
    });
  }

  async onModuleDestroy() {
    await Promise.all([this.identity.close(), this.inbox.close()]);
  }

  async execute(
    action: AiJobAction,
    body: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    jobId?: string,
  ) {
    if (
      user?.principalType !== 'client' ||
      user.authnMethod !== 'service-client-mtls' ||
      user.tenantId !== tenantId ||
      !user.sub ||
      !user.permissions.includes('ai.jobs.execute')
    ) {
      throw new ForbiddenException(
        'AI work requires its own authorized service certificate',
      );
    }
    let deploymentMode: 'on_premise' | 'cloud';
    try {
      deploymentMode = resolveAiServiceDeploymentMode(
        process.env.AI_SERVICE_DEPLOYMENT_MODE,
      );
    } catch {
      throw new ServiceUnavailableException('AI work is unavailable');
    }
    if (
      deploymentMode === 'cloud' &&
      !['1', 'true'].includes(process.env.FORENSICS_AI_INBOX_ENABLED ?? '')
    )
      throw new ServiceUnavailableException('AI work is unavailable');
    // The current owner record determines the installation identity. Body lease fields never grant it.
    const registered = await this.available(() =>
      firstValueFrom(
        this.identity
          .send(
            { cmd: 'service-client.registry.get' },
            {
              tenantId,
              clientId: user.sub,
              internalToken: requireOwnerInternalToken(
                'device-identity',
                'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
                'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE',
              ),
            },
          )
          .pipe(timeout(5000)),
      ),
    );
    const parsed = AiInboxGrantSchema.safeParse(
      registered?.data?.aiWorkerAssignment?.grant,
    );
    if (
      !parsed.success ||
      !parsed.data.association.enabled ||
      parsed.data.association.tenantId !== tenantId ||
      parsed.data.association.serviceClientId !== user.sub
    )
      throw new ForbiddenException('AI assignment is unavailable');
    const aiWorker = AiWorkerIdentitySchema.parse({
      kind: 'service_client',
      tenantId,
      serviceClientId: user.sub,
      installationRef: parsed.data.installationRef,
      sessionEpoch: parsed.data.sessionEpoch,
    });
    const lease =
      action === 'result'
        ? (body.boundary as { lease?: Record<string, unknown> })?.lease
        : body;
    if (
      lease?.installationRef !== aiWorker.installationRef ||
      lease?.sessionEpoch !== aiWorker.sessionEpoch
    )
      throw new BadRequestException('AI worker installation has changed');
    const purpose = `forensics.ai-jobs.${action}`;
    const internalToken = await this.available(() =>
      issueInternalServiceJwt({
        audience:
          process.env.FORENSICS_SERVICE_JWT_AUDIENCE?.trim() ||
          'veyviz-forensics-service',
        purpose,
        subject:
          process.env.FORENSICS_SERVICE_JWT_SUBJECT?.trim() || 'api-gateway',
        issuer: process.env.FORENSICS_SERVICE_JWT_ISSUER?.trim() || undefined,
        claims: {
          tenantId,
          requestedBy: { sub: user.sub, principalType: 'client' },
          aiWorker,
        },
      }),
    );
    // No transport retry for a claim. Worker journals and owner idempotency govern retries.
    try {
      const reply = await firstValueFrom(
        this.inbox
          .send(
            { cmd: purpose },
            { tenantId, ...(jobId ? { jobId } : {}), body, internalToken },
          )
          .pipe(timeout(action === 'claim' ? 35000 : 10000)),
      );
      if (
        !reply ||
        typeof reply !== 'object' ||
        !reply.data ||
        typeof reply.data !== 'object'
      )
        throw new ServiceUnavailableException('AI work is unavailable');
      return reply.data;
    } catch (error) {
      const status = Number((error as { statusCode?: number })?.statusCode);
      if ([400, 403, 404, 409, 429].includes(status))
        throw new HttpException('AI work request was rejected', status);
      throw new ServiceUnavailableException('AI work is unavailable');
    }
  }

  private async available<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw new ServiceUnavailableException('AI work is unavailable');
    }
  }
}
