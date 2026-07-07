import { ServiceUnavailableException } from '@nestjs/common';
import type { Model } from 'mongoose';
import { RuntimeConfigRefreshStateEntity } from '../models/runtime-config-refresh-state.model';
import {
  normalizeRuntimeConfigRefreshAction,
  normalizeRuntimeConfigRefreshTargets,
  RUNTIME_CONFIG_GLOBAL_STATE_ID,
  type RuntimeConfigRefreshBackend,
  type RuntimeConfigRefreshStateSnapshot,
  type RuntimeConfigRefreshTarget,
} from './runtime-config-refresh.types';

export class RuntimeConfigRefreshMongoBackend implements RuntimeConfigRefreshBackend {
  private readonly waitPollMs = Math.max(
    100,
    Number(process.env.RUNTIME_CONFIG_REFRESH_WAIT_POLL_MS ?? 500),
  );
  private readonly waitTimeoutMs = Math.max(
    this.waitPollMs,
    Number(process.env.RUNTIME_CONFIG_REFRESH_WAIT_TIMEOUT_MS ?? 30_000),
  );
  private readonly stateCacheMs = Math.max(
    0,
    Number(process.env.RUNTIME_CONFIG_REFRESH_STATE_CACHE_MS ?? 1_000),
  );
  private cachedState:
    | { fetchedAt: number; snapshot: RuntimeConfigRefreshStateSnapshot }
    | undefined;

  constructor(private readonly refreshStateModel: Model<RuntimeConfigRefreshStateEntity>) {}

  async requestRefresh(targets: RuntimeConfigRefreshTarget[], action: string) {
    const normalizedTargets = normalizeRuntimeConfigRefreshTargets(targets);
    if (!normalizedTargets.length) {
      return this.getState(true);
    }

    const requestedAt = new Date();
    const setOps: Record<string, unknown> = {
      requestedAt,
    };
    if (normalizedTargets.includes('acl')) {
      setOps.aclPending = true;
    }
    if (normalizedTargets.includes('processor')) {
      setOps.processorPending = true;
    }
    if (normalizedTargets.includes('transcoder')) {
      setOps.transcoderPending = true;
    }

    const setOnInsertOps: Record<string, unknown> = {
      _id: RUNTIME_CONFIG_GLOBAL_STATE_ID,
      appliedGeneration: 0,
      inProgress: false,
    };
    if (!normalizedTargets.includes('acl')) {
      setOnInsertOps.aclPending = false;
    }
    if (!normalizedTargets.includes('processor')) {
      setOnInsertOps.processorPending = false;
    }
    if (!normalizedTargets.includes('transcoder')) {
      setOnInsertOps.transcoderPending = false;
    }

    const actionLabel = normalizeRuntimeConfigRefreshAction(action);

    const updated = await this.refreshStateModel
      .findOneAndUpdate(
        { _id: RUNTIME_CONFIG_GLOBAL_STATE_ID },
        {
          $set: setOps,
          $inc: { generation: 1 },
          $addToSet: { requestedByActions: actionLabel },
          $setOnInsert: setOnInsertOps,
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .lean<RuntimeConfigRefreshStateEntity | null>()
      .exec();
    const snapshot = this.toSnapshot(updated);
    this.cacheSnapshot(snapshot);
    return snapshot;
  }

  async getState(forceFresh = false) {
    const now = Date.now();
    if (!forceFresh && this.cachedState && now - this.cachedState.fetchedAt <= this.stateCacheMs) {
      return this.cachedState.snapshot;
    }
    const row = await this.refreshStateModel
      .findById(RUNTIME_CONFIG_GLOBAL_STATE_ID)
      .lean<RuntimeConfigRefreshStateEntity | null>()
      .exec();
    const snapshot = this.toSnapshot(row);
    this.cacheSnapshot(snapshot);
    return snapshot;
  }

  async waitForAppliedGeneration(
    targets: RuntimeConfigRefreshTarget[],
    generation: number,
    timeoutMs = this.waitTimeoutMs,
  ) {
    const normalizedTargets = normalizeRuntimeConfigRefreshTargets(targets);
    if (!normalizedTargets.length) {
      return this.getState(true);
    }

    const deadline = Date.now() + timeoutMs;
    let lastState = await this.getState(true);
    while (Date.now() <= deadline) {
      if (this.targetsApplied(lastState, normalizedTargets, generation)) {
        return lastState;
      }
      if (
        lastState.lastFailureReason &&
        lastState.generation >= generation &&
        this.isTargetStillPending(lastState, normalizedTargets)
      ) {
        throw new ServiceUnavailableException(
          `runtime config refresh failed while applying ${normalizedTargets.join(', ')}: ${lastState.lastFailureReason}`,
        );
      }
      await this.sleep(this.waitPollMs);
      lastState = await this.getState(true);
    }

    throw new ServiceUnavailableException(
      `timed out waiting for ${normalizedTargets.join(', ')} refresh to apply at generation ${generation}`,
    );
  }

  private targetsApplied(
    state: RuntimeConfigRefreshStateSnapshot,
    targets: RuntimeConfigRefreshTarget[],
    generation: number,
  ) {
    if (state.appliedGeneration < generation) {
      return false;
    }
    return !this.isTargetStillPending(state, targets);
  }

  private isTargetStillPending(
    state: RuntimeConfigRefreshStateSnapshot,
    targets: RuntimeConfigRefreshTarget[],
  ) {
    return targets.some((target) => {
      if (target === 'acl') return state.aclPending;
      if (target === 'processor') return state.processorPending;
      return state.transcoderPending;
    });
  }

  private toSnapshot(
    state?: RuntimeConfigRefreshStateEntity | null,
  ): RuntimeConfigRefreshStateSnapshot {
    return {
      id: RUNTIME_CONFIG_GLOBAL_STATE_ID,
      aclPending: state?.aclPending === true,
      processorPending: state?.processorPending === true,
      transcoderPending: state?.transcoderPending === true,
      requestedAt: state?.requestedAt,
      requestedByActions: Array.isArray(state?.requestedByActions) ? state.requestedByActions : [],
      generation: Number.isFinite(state?.generation) ? Number(state?.generation) : 0,
      appliedGeneration: Number.isFinite(state?.appliedGeneration)
        ? Number(state?.appliedGeneration)
        : 0,
      inProgress: state?.inProgress === true,
      lastSuccessAt: state?.lastSuccessAt,
      lastFailureAt: state?.lastFailureAt,
      lastFailureReason:
        typeof state?.lastFailureReason === 'string' ? state.lastFailureReason : undefined,
    };
  }

  private cacheSnapshot(snapshot: RuntimeConfigRefreshStateSnapshot) {
    this.cachedState = {
      fetchedAt: Date.now(),
      snapshot,
    };
  }

  private async sleep(ms: number) {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }
}
