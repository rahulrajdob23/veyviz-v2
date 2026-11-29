import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  startAdaptivePoller,
  type AdaptivePoller,
} from '@veyviz/shared/dist/domain/adaptive-poller';
import { readPositiveInt } from '../common/values';
import { aggregateForensicsStatus } from '../services/forensics.store';
import {
  isTerminalInternalTaskStatus,
  isTimeoutEligibleInternalTaskStatus,
  normalizeInternalTaskStatus,
} from '../orchestrator/forensics-state-machine';
import { ForensicsProcessorAdapterService } from '../services/processor-adapter.service';
import { ForensicsProcessorConfigService } from '../services/processor-config.service';
import { AiInboxService } from '../services/ai-inbox.service';
import {
  ForensicsDispatchOutboxStore,
  type ForensicsDispatchRecord,
} from '../orchestrator/forensics-outbox.store';
import { ForensicsStore } from '../services/forensics.store';
import { type ForensicsSearchRecord } from '../services/forensics.types';
import { forensicsAiInboxEnabled } from '../common/ai-service-deployment-mode';
import { AiInboxRuntimeAuthority, assertCurrentForensicsDelivery } from '../services/ai-inbox.runtime';

@Injectable()
export class ForensicsDispatchWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ForensicsDispatchWorker.name);
  private readonly pollMs = readPositiveInt(process.env.FORENSICS_DISPATCH_POLL_MS, 500);
  private readonly batchSize = readPositiveInt(process.env.FORENSICS_DISPATCH_BATCH_SIZE, 10);
  private readonly taskTimeoutMs = readPositiveInt(
    process.env.FORENSICS_TASK_TIMEOUT_MS,
    15 * 60 * 1000,
  );
  private readonly timeoutSweepBatchSize = readPositiveInt(
    process.env.FORENSICS_TIMEOUT_SWEEP_BATCH_SIZE,
    this.batchSize,
  );
  private poller: AdaptivePoller | null = null;
  private draining = false;
  private stopping = false;

  constructor(
    private readonly outbox: ForensicsDispatchOutboxStore,
    private readonly processorConfig: ForensicsProcessorConfigService,
    private readonly processor: ForensicsProcessorAdapterService,
    private readonly store: ForensicsStore,
    @Optional() @Inject(AiInboxService) private readonly aiInbox?: AiInboxService,
    @Optional() private readonly aiInboxAuthority?: AiInboxRuntimeAuthority,
  ) {}

  async onModuleInit() {
    this.poller = startAdaptivePoller(
      {
        activeIntervalMs: this.pollMs,
        maxIdleIntervalMs: Math.max(this.pollMs, 15_000),
      },
      () => this.pollOnce(),
    );
    await this.drainOnce();
  }

  async onModuleDestroy() {
    this.stopping = true;
    this.poller?.stop();
    this.poller = null;
  }

  async drainOnce(): Promise<number> {
    const eligibleTargets: Array<'processor' | 'ai_inbox'> = [];
    if (this.processor.isEnabled()) eligibleTargets.push('processor');
    if (this.aiInbox && forensicsAiInboxEnabled()) eligibleTargets.push('ai_inbox');
    if (this.draining || this.stopping) {
      return 0;
    }
    this.draining = true;
    try {
      let processed = await this.sweepTimedOutTasks();
      if (!eligibleTargets.length) return processed;
      const deadline = Date.now() + this.pollMs;
      for (let count = 0; count < this.batchSize && !this.stopping; count += 1) {
        if (count > 0 && Date.now() >= deadline) break;
        const claims = await this.outbox.claimDueDispatches(1, eligibleTargets);
        if (!claims.length) break;
        processed += claims.length;
        await this.processClaim(claims[0]);
      }
      return processed;
    } finally {
      this.draining = false;
    }
  }

  /** Resolves true when the pass did work, which holds the active cadence. */
  private async pollOnce(): Promise<boolean> {
    try {
      return (await this.drainOnce()) > 0;
    } catch (error) {
      this.logger.warn(
        `Forensics dispatch drain failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  private async processClaim(record: ForensicsDispatchRecord): Promise<void> {
    let externalJobId: string | undefined;
    let processorSubmissionStarted = record.request.target === 'processor' && record.attemptCount > 1;
    try {
      if (this.stopping || !await this.outbox.isDispatchCurrent(record)) return;
      if (processorSubmissionStarted) throw new Error('processor acceptance unknown');
      if (record.attemptCount > record.maxAttempts) {
        throw new Error('Forensics dispatch attempts exhausted after an expired claim');
      }
      if (record.request.target === 'ai_inbox') {
        if (!this.aiInbox) {
          throw new Error('Forensics AI Inbox target is unavailable');
        }
        await this.aiInbox.submit(record.request.aiRequest);
      } else {
        const { target: _target, delivery, ...processorRequest } = record.request;
        let processorEndpointUrl: string | undefined;
        if (delivery) {
          const { source } = record.request;
          if (source.type !== 'recording' || !source.cameraId || !(source.siteId || source.zoneId) || !this.aiInboxAuthority)
            throw new ForbiddenException('Assigned Forensics processor scope is unavailable');
          const current = await this.aiInboxAuthority.resolveRequestAssignment({
            tenantId: record.tenantId, cameraRef: source.cameraId,
            scopeKind: source.siteId ? 'site' : 'zone', scopeRef: source.siteId ?? source.zoneId,
            capability: 'forensics.face_search.v1', kind: 'read_investigation',
          });
          assertCurrentForensicsDelivery(current, record.request);
          processorEndpointUrl = (await this.processorConfig.requireAssignedEndpoint(
            record.tenantId, delivery.clientId, delivery.endpointVersion,
          )).endpoint;
        } else {
          processorEndpointUrl = await this.processorConfig.resolveProcessorEndpointUrl(record.tenantId);
        }
        if (this.stopping || !await this.outbox.isDispatchCurrent(record)) return;
        const lease = delivery ? await this.processorConfig.acquireDeliveryLease(
          record.tenantId, delivery.clientId, {
            routeVersion: delivery.version,
            associationVersion: delivery.associationVersion,
            endpointVersion: delivery.endpointVersion,
          },
        ) : undefined;
        try {
          if (lease) {
            if (this.stopping || !await this.outbox.isDispatchCurrent(record)) return;
            if (!(lease.expiresAt > Date.now()))
              throw new ConflictException('Forensics processor delivery lease expired before submission');
          }
          processorSubmissionStarted = true;
          const result = await this.processor.submitSearchTask({
            ...processorRequest,
            processorEndpointUrl,
            ...(lease ? { deliveryLeaseExpiresAt: lease.expiresAt } : {}),
          });
          externalJobId = result.externalJobId;
        } finally {
          if (lease && delivery) {
            await this.processorConfig.releaseDeliveryLease(record.tenantId, delivery.clientId, lease.id)
              .catch(() => this.logger.warn('Forensics processor delivery lease release failed; expiry remains enforced'));
          }
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'forensics task failed';
      if (!await this.outbox.isDispatchCurrent(record)) return;
      if (record.request.delivery && !processorSubmissionStarted &&
          (error instanceof ForbiddenException || error instanceof ConflictException)) {
        try {
          await this.outbox.markDead(record, message, (current) => this.markTaskFailed(current, record, message));
        } catch (fenceError) {
          if (String(fenceError).includes('dispatch claim lost')) return;
          throw fenceError;
        }
        return;
      }
      if (processorSubmissionStarted) {
        try {
          await this.outbox.markDead(record, 'processor_acceptance_unknown', (current) => {
            const task = current.tasks.find((entry) => entry.taskId === record.taskId);
            if (!task || isTerminalInternalTaskStatus(normalizeInternalTaskStatus(task))) return current;
            task.error = 'Processor acceptance is unknown; reconciliation is required';
            task.errorDetail = { message: task.error, code: 'processor_acceptance_unknown', source: 'service', retryable: false, taskId: task.taskId, searchId: record.searchId, at: new Date().toISOString() };
            return current;
          });
        } catch (fenceError) {
          if (String(fenceError).includes('dispatch claim lost')) return;
          throw fenceError;
        }
        return;
      }
      if (record.attemptCount >= record.maxAttempts) {
        try { await this.outbox.markDead(record, message); }
        catch (fenceError) { if (String(fenceError).includes('dispatch claim lost')) return; throw fenceError; }
        try {
          await this.store.updateSearch(record.tenantId, record.searchId, (current) =>
            this.markTaskFailed(current, record, message),
          );
        } catch (updateError) {
          this.logger.warn(
            `Failed to persist terminal forensics error for ${record.searchId}:${record.taskId}: ${
              updateError instanceof Error ? updateError.message : String(updateError)
            }`,
          );
        }
        return;
      }

      try { await this.outbox.markRetry(record, message); }
      catch (fenceError) { if (String(fenceError).includes('dispatch claim lost')) return; throw fenceError; }
      this.logger.warn(
        `Retrying forensics dispatch ${record.searchId}:${record.taskId} after attempt ${record.attemptCount}: ${message}`,
      );
      return;
    }

    try {
      await this.outbox.markAccepted(record, externalJobId, (current) =>
        this.markTaskSubmitted(current, record, externalJobId),
      );
    } catch (error) {
      this.logger.error(
        `Accepted forensics dispatch ${record.searchId}:${record.taskId} but failed to persist terminal state: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return;
    }

    try {
      await this.store.updateSearch(record.tenantId, record.searchId, (current) =>
        this.markTaskSubmitted(current, record, externalJobId),
      );
    } catch (error) {
      this.logger.warn(
        `Accepted forensics dispatch ${record.taskId} but failed to update search ${record.searchId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async sweepTimedOutTasks(): Promise<number> {
    const cutoffIso = new Date(Date.now() - this.taskTimeoutMs).toISOString();
    const candidates = await this.store.findTimedOutTasks(cutoffIso, this.timeoutSweepBatchSize);

    for (const candidate of candidates) {
      try {
        await this.store.updateSearch(candidate.tenantId, candidate.searchId, (current) =>
          this.markTaskTimedOut(current, candidate.taskId),
        );
      } catch (error) {
        this.logger.warn(
          `Failed to time out forensics task ${candidate.searchId}:${candidate.taskId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return candidates.length;
  }

  private markTaskSubmitted(
    current: ForensicsSearchRecord,
    record: ForensicsDispatchRecord,
    externalJobId?: string,
  ): ForensicsSearchRecord {
    const next = { ...current };
    const task = next.tasks.find(
      (entry) => entry.taskId === record.taskId || (!!record.personId && entry.personId === record.personId),
    );
    if (!task) {
      return next;
    }
    if (isTerminalInternalTaskStatus(normalizeInternalTaskStatus(task))) return current;

    const nowIso = new Date().toISOString();
    task.updatedAt = nowIso;
    task.internalStatus = 'submitted';
    task.status = 'queued';
    task.acceptedAt = task.acceptedAt ?? task.submittedAt ?? current.createdAt;
    task.processorJobId = externalJobId ?? task.processorJobId;
    next.status = aggregateForensicsStatus(next.tasks.map((entry) => entry.status));
    next.updatedAt = nowIso;
    return next;
  }

  private markTaskFailed(
    current: ForensicsSearchRecord,
    record: ForensicsDispatchRecord,
    message: string,
  ): ForensicsSearchRecord {
    const next = { ...current };
    const task = next.tasks.find(
      (entry) => entry.taskId === record.taskId || (!!record.personId && entry.personId === record.personId),
    );
    if (!task) {
      return next;
    }
    if (isTerminalInternalTaskStatus(normalizeInternalTaskStatus(task))) return current;

    const nowIso = new Date().toISOString();
    task.updatedAt = nowIso;
    task.completedAt = nowIso;
    task.internalStatus = 'failed';
    task.status = 'error';
    task.error = message;
    next.errors = [
      ...next.errors.filter((entry) => record.personId ? entry.personId !== record.personId : entry.taskId !== record.taskId),
      {
        ...(record.personId ? { personId: record.personId } : { taskId: record.taskId }),
        message,
      },
    ];
    next.status = aggregateForensicsStatus(next.tasks.map((entry) => entry.status));
    next.updatedAt = nowIso;
    return next;
  }

  private markTaskTimedOut(current: ForensicsSearchRecord, taskId: string): ForensicsSearchRecord {
    const next = { ...current };
    const task = next.tasks.find((entry) => entry.taskId === taskId);
    if (!task) {
      return next;
    }

    const currentInternalStatus = normalizeInternalTaskStatus(task);
    if (!isTimeoutEligibleInternalTaskStatus(currentInternalStatus)) {
      return next;
    }

    const nowIso = new Date().toISOString();
    task.updatedAt = nowIso;
    task.completedAt = nowIso;
    task.timedOutAt = nowIso;
    task.internalStatus = 'timed_out';
    task.status = 'error';
    task.error = task.error ?? 'processor callback timed out';
    next.errors = [
      ...next.errors.filter((entry) => entry.taskId !== task.taskId),
      {
        taskId: task.taskId,
        personId: task.personId,
        message: task.error,
      },
    ];
    next.status = aggregateForensicsStatus(next.tasks.map((entry) => entry.status));
    next.updatedAt = nowIso;
    return next;
  }
}
