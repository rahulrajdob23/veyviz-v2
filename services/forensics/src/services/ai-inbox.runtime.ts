import {
  Injectable,
  Inject,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AiRequestAssignmentResolveSchema,
  AiResolvedAssignmentRouteSchema,
  AiInboxGrantSchema,
  AiInboxRequest,
  AiInboxResult,
  AiForensicsFaceSearchInput,
  AiForensicsPhotoSearchInput,
  AiWakeNotice,
  AiWorkerIdentity,
} from '@veyviz/contracts';
import { forensicsAiInboxEnabled } from '../common/ai-service-deployment-mode';
import type { PoolClient } from 'pg';
import { ForensicsDependencyClient } from '../dependencies/forensics-dependency.client';
import { AiInboxAuthority } from './ai-inbox.types';
import { AiWakePublisher } from './ai-inbox.store';
import { AiInboxService } from './ai-inbox.service';

export const AI_INBOX_SOURCE_VALIDATOR = Symbol('AI_INBOX_SOURCE_VALIDATOR');
export const AI_INBOX_RESULT_VALIDATOR = Symbol('AI_INBOX_RESULT_VALIDATOR');
export interface AiInboxSourceValidator {
  assertCommittedSource(request: AiInboxRequest): Promise<void>;
  assertCommittedConfiguration(request: AiInboxRequest): Promise<void>;
  getClaimInput?(request: AiInboxRequest, leaseUntil?: string): Promise<AiForensicsFaceSearchInput | AiForensicsPhotoSearchInput | undefined>;
  getPhotoFetchGrant?(request: AiInboxRequest): Promise<unknown>;
}
export interface AiInboxResultValidator {
  validate(request: AiInboxRequest, result: AiInboxResult): Promise<void>;
  apply(request: AiInboxRequest, result: AiInboxResult, client: PoolClient): Promise<void>;
}
export const unconfiguredAiSource: AiInboxSourceValidator = {
  async assertCommittedSource() {
    throw new ServiceUnavailableException('AI source owner is not configured');
  },
  async assertCommittedConfiguration() {
    throw new ServiceUnavailableException('AI configuration owner is not configured');
  },
};
export const unconfiguredAiResult: AiInboxResultValidator = {
  async validate() {
    throw new ServiceUnavailableException('AI result owner is not configured');
  },
  async apply() {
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
    await this.source.assertCommittedConfiguration(request);
    await this.assertCurrentRequestAssignment(request);
    const reply = await this.dependencies.send<{ data: unknown }>(
      'device_identity.ai-request.authorize',
      { tenantId: request.binding.tenantId, request },
    );
    return AiInboxGrantSchema.parse(reply.data);
  }
  async getClaimInput(request: AiInboxRequest, leaseUntil?: string) {
    if (!this.source.getClaimInput) return undefined;
    await this.source.assertCommittedSource(request);
    await this.source.assertCommittedConfiguration(request);
    await this.assertCurrentRequestAssignment(request);
    return leaseUntil === undefined ? this.source.getClaimInput(request) : this.source.getClaimInput(request, leaseUntil);
  }
  async getPhotoFetchGrant(request: AiInboxRequest) {
    if (!this.source.getPhotoFetchGrant) throw new ServiceUnavailableException('Photo fetch owner is unavailable');
    await this.source.assertCommittedSource(request);
    await this.source.assertCommittedConfiguration(request);
    await this.assertCurrentRequestAssignment(request);
    return this.source.getPhotoFetchGrant(request);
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
    await this.source.assertCommittedSource(request);
    await this.source.assertCommittedConfiguration(request);
    await this.assertCurrentRequestAssignment(request);
  }
  async applyResult(request: AiInboxRequest, result: AiInboxResult, client: PoolClient) {
    await this.result.apply(request, result, client);
  }

  async resolveRequestAssignment(input: unknown) {
    const request = AiRequestAssignmentResolveSchema.parse(input);
    const reply = await this.dependencies.send<{ data: unknown }>(
      'device_identity.ai-request.resolve',
      request,
    );
    return AiResolvedAssignmentRouteSchema.parse(reply.data);
  }

  private async assertCurrentRequestAssignment(request: AiInboxRequest) {
    const binding = request.binding;
    if (!binding.scopeKind) {
      if (request.capability === 'forensics.face_search.v1') {
        throw new ServiceUnavailableException('Forensics AI request scope kind is unavailable');
      }
      return;
    }
    const route = await this.resolveRequestAssignment({
      tenantId: binding.tenantId,
      cameraRef: binding.cameraRef,
      scopeKind: binding.scopeKind,
      scopeRef: binding.scopeRef,
      capability: request.capability,
      kind: request.kind,
    });
    if (
      route.tenantId !== binding.tenantId ||
      route.serviceClientId !== binding.serviceClientId ||
      route.connectorAgentId !== binding.connectorAgentId ||
      route.associationVersion !== binding.associationVersion
    ) {
      throw new ForbiddenException('AI request assignment is stale or ambiguous');
    }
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
    if (!forensicsAiInboxEnabled()) return;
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
