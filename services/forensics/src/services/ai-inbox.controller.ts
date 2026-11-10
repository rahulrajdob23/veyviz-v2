import { Controller, ForbiddenException, HttpException } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { AiWorkerIdentitySchema } from '@veyviz/contracts';
import { ZodError } from 'zod';
import { requireInternalServiceJwt, InternalMessage } from '../domains/internal-service-jwt';
import { AiInboxService } from './ai-inbox.service';

type AiInboxMessage = InternalMessage & { jobId?: string; body?: unknown };
type Action = 'claim' | 'accept' | 'renew' | 'result' | 'reject' | 'photo-fetch-authorize';
@Controller()
export class AiInboxController {
  constructor(private readonly inbox: AiInboxService) {}
  @MessagePattern({ cmd: 'forensics.ai-jobs.claim' })
  claim(@Payload() payload: AiInboxMessage) {
    return this.run(payload, 'claim');
  }
  @MessagePattern({ cmd: 'forensics.ai-jobs.accept' })
  accept(@Payload() payload: AiInboxMessage) {
    return this.run(payload, 'accept');
  }
  @MessagePattern({ cmd: 'forensics.ai-jobs.renew' })
  renew(@Payload() payload: AiInboxMessage) {
    return this.run(payload, 'renew');
  }
  @MessagePattern({ cmd: 'forensics.ai-jobs.result' })
  result(@Payload() payload: AiInboxMessage) {
    return this.run(payload, 'result');
  }
  @MessagePattern({ cmd: 'forensics.ai-jobs.reject' })
  reject(@Payload() payload: AiInboxMessage) {
    return this.run(payload, 'reject');
  }
  @MessagePattern({ cmd: 'forensics.ai-jobs.photo-fetch-authorize' })
  authorizePhotoFetch(@Payload() payload: AiInboxMessage) {
    return this.run(payload, 'photo-fetch-authorize');
  }
  private async run(payload: AiInboxMessage, action: Action) {
    try {
      const identity = await this.identity(payload, action);
      return {
        data:
          action === 'claim'
            ? await this.inbox.claim(identity, payload.body)
            : action === 'photo-fetch-authorize'
              ? await this.inbox.authorizePhotoFetch(identity, payload.jobId ?? '', payload.body)
            : await this.inbox[action](identity, payload.jobId ?? '', payload.body),
      };
    } catch (error) {
      const remoteStatus =
        error &&
        typeof error === 'object' &&
        'statusCode' in error &&
        typeof error.statusCode === 'number'
          ? error.statusCode
          : 500;
      const statusCode =
        error instanceof ZodError
          ? 400
          : error instanceof HttpException
            ? error.getStatus()
            : remoteStatus;
      const messages: Record<number, string> = {
        400: 'Invalid AI job request',
        403: 'AI job access denied',
        404: 'AI job not found',
        409: 'AI job state conflict',
        429: 'AI worker capacity unavailable',
        503: 'AI job service unavailable',
      };
      throw new RpcException({
        statusCode: messages[statusCode] ? statusCode : 500,
        message: messages[statusCode] ?? 'AI job operation failed',
      });
    }
  }
  private async identity(payload: AiInboxMessage, action: string) {
    const claims = await requireInternalServiceJwt(payload, {
      expectedPurpose: `forensics.ai-jobs.${action}`,
    });
    const parsed = AiWorkerIdentitySchema.safeParse(claims.aiWorker);
    if (
      !parsed.success ||
      claims.tenantId !== parsed.data.tenantId ||
      claims.requestedBy?.principalType !== 'client' ||
      claims.requestedBy.sub !== parsed.data.serviceClientId
    )
      throw new ForbiddenException('AI worker signed principal mismatch');
    return parsed.data;
  }
}
