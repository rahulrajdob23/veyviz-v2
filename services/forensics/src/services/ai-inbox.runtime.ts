import {
  Injectable,
  Inject,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AiInboxGrantSchema,
  AiInboxRequest,
  AiInboxResult,
  AiWakeNotice,
  AiWorkerIdentity,
} from '@veyviz/contracts';
import { ForensicsDependencyClient } from '../dependencies/forensics-dependency.client';
import { AiInboxAuthority } from './ai-inbox.types';
import { AiWakePublisher } from './ai-inbox.store';
import { AiInboxService } from './ai-inbox.service';

export const AI_INBOX_SOURCE_VALIDATOR = Symbol('AI_INBOX_SOURCE_VALIDATOR');
export const AI_INBOX_RESULT_VALIDATOR = Symbol('AI_INBOX_RESULT_VALIDATOR');
export interface AiInboxSourceValidator {
  assertCommittedSource(request: AiInboxRequest): Promise<void>;
}
export interface AiInboxResultValidator {
  validate(request: AiInboxRequest, result: AiInboxResult): Promise<void>;
}
export const unconfiguredAiSource: AiInboxSourceValidator = {
  async assertCommittedSource() {
    throw new ServiceUnavailableException('AI source owner is not configured');
  },
};
export const unconfiguredAiResult: AiInboxResultValidator = {
  async validate() {
    throw new ServiceUnavailableException('AI result owner is not configured');
  },
};

@Injectable()
export class AiInboxRuntimeAuthority implements AiInboxAuthority {
  constructor(
    private readonly dependencies: ForensicsDependencyClient,
    @Inject(AI_INBOX_SOURCE_VALIDATOR) private readonly source: AiInboxSourceValidator,
    @Inject(AI_INBOX_RESULT_VALIDATOR) private readonly result: AiInboxResultValidator,
  ) {}
  async resolveWorker(identity: AiWorkerIdentity) {
    const reply = await this.dependencies.send<{ data: unknown }>(
      'device_identity.ai-worker.resolve',
      { tenantId: identity.tenantId, identity },
    );
    return AiInboxGrantSchema.parse(reply.data);
  }
  async authorizeSourceRequest(request: AiInboxRequest) {
    // Identity authority cannot prove a record exists in another domain's database.
    await this.source.assertCommittedSource(request);
    const reply = await this.dependencies.send<{ data: unknown }>(
      'device_identity.ai-request.authorize',
      { tenantId: request.binding.tenantId, request },
    );
    return AiInboxGrantSchema.parse(reply.data);
  }
  async authorizeNotice(notice: AiWakeNotice) {
    const reply = await this.dependencies.send<{ data: { authorized?: unknown } }>(
      'device_identity.ai-notice.authorize',
      { tenantId: notice.tenantId, notice },
    );
    return reply.data?.authorized === true;
  }
  async validateResult(request: AiInboxRequest, result: AiInboxResult) {
    await this.result.validate(request, result);
  }
}

@Injectable()
export class AiInboxRuntimePublisher implements AiWakePublisher {
  constructor(private readonly dependencies: ForensicsDependencyClient) {}
  async publish(topic: string, payload: string) {
    const notice = JSON.parse(payload) as AiWakeNotice;
    const reply = await this.dependencies.send<{ data: { accepted?: unknown } }>(
      'mqtt.ai-notices.publish',
      { tenantId: notice.tenantId, topic, notice },
    );
    if (reply.data?.accepted !== true)
      throw new ServiceUnavailableException('AI wake transport unavailable');
  }
}

@Injectable()
export class AiInboxNoticeWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiInboxNoticeWorker.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  constructor(private readonly inbox: AiInboxService) {}
  onModuleInit() {
    if (!['1', 'true'].includes(process.env.FORENSICS_AI_INBOX_ENABLED ?? '')) return;
    const tick = async () => {
      if (this.running) return;
      this.running = true;
      try {
        await this.inbox.publishNotices(32);
      } catch {
        this.logger.warn('AI wake publication unavailable; committed jobs retained.');
      } finally {
        this.running = false;
      }
    };
    void tick();
    this.timer = setInterval(() => void tick(), 1000);
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
}
