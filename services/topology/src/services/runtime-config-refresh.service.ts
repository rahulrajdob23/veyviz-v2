import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { RuntimeConfigRefreshStateEntity } from '../models/runtime-config-refresh-state.model';
import { RuntimeConfigRefreshK8sBackend } from './runtime-config-refresh.k8s';
import { RuntimeConfigRefreshMongoBackend } from './runtime-config-refresh.mongo';
import {
  RUNTIME_CONFIG_GLOBAL_STATE_ID,
  RUNTIME_CONFIG_REFRESH_SERVICE_OPTIONS,
  type RuntimeConfigRefreshBackend,
  type RuntimeConfigRefreshBackendKind,
  type RuntimeConfigRefreshServiceOptions,
  type RuntimeConfigRefreshTarget,
} from './runtime-config-refresh.types';

export type {
  RuntimeConfigRefreshBackend,
  RuntimeConfigRefreshBackendKind,
  RuntimeConfigRefreshMode,
  RuntimeConfigRefreshStateSnapshot,
  RuntimeConfigRefreshTarget,
} from './runtime-config-refresh.types';

@Injectable()
export class RuntimeConfigRefreshService {
  static readonly GLOBAL_STATE_ID = RUNTIME_CONFIG_GLOBAL_STATE_ID;

  private readonly mongoBackend: RuntimeConfigRefreshBackend;
  private readonly k8sBackend: RuntimeConfigRefreshBackend;
  private readonly backendName: RuntimeConfigRefreshBackendKind;

  constructor(
    @InjectModel(RuntimeConfigRefreshStateEntity.name)
    refreshStateModel: Model<RuntimeConfigRefreshStateEntity>,
    @Optional()
    @Inject(RUNTIME_CONFIG_REFRESH_SERVICE_OPTIONS)
    options?: RuntimeConfigRefreshServiceOptions,
  ) {
    this.mongoBackend =
      options?.mongoBackend ?? new RuntimeConfigRefreshMongoBackend(refreshStateModel);
    this.k8sBackend = options?.k8sBackend ?? new RuntimeConfigRefreshK8sBackend();
    this.backendName = options?.backendName ?? resolveBackendName();
  }

  async requestAclRefresh(action: string) {
    return this.requestRefresh(['acl'], action);
  }

  async requestProcessorRefresh(action: string) {
    return this.requestRefresh(['processor'], action);
  }

  async requestTranscoderRefresh(action: string) {
    return this.requestRefresh(['transcoder'], action);
  }

  async requestAclRefreshAndWait(action: string) {
    const state = await this.requestAclRefresh(action);
    return this.waitForAppliedGeneration(['acl'], state.generation);
  }

  async requestRefresh(targets: RuntimeConfigRefreshTarget[], action: string) {
    return this.backend().requestRefresh(targets, action);
  }

  async getState(forceFresh = false) {
    return this.backend().getState(forceFresh);
  }

  async waitForAppliedGeneration(
    targets: RuntimeConfigRefreshTarget[],
    generation: number,
    timeoutMs?: number,
  ) {
    return this.backend().waitForAppliedGeneration(targets, generation, timeoutMs);
  }

  private backend() {
    return this.backendName === 'k8s' ? this.k8sBackend : this.mongoBackend;
  }
}

function resolveBackendName(): RuntimeConfigRefreshBackendKind {
  const configured =
    process.env.RUNTIME_CONFIG_REFRESH_BACKEND ?? process.env.RUNTIME_CONFIG_BACKEND;
  return configured?.trim().toLowerCase() === 'k8s' ? 'k8s' : 'mongo';
}
