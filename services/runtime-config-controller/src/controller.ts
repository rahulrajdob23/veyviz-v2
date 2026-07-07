import { parseRuntimeConfigRequestConfigMap } from './models/configmap-model';
import { planRuntimeConfigRender } from './reconcile';
import { buildDegradedStatus, buildStatusConfigMap } from './status';
import { applyRuntimeConfigPlan, type RuntimeConfigTargetApplyObserver } from './k8s/apply';
import type { RuntimeConfigKubernetesClient } from './k8s-client';
import type { RuntimeConfigTopologySource } from './topology-source';
import type { RuntimeConfigControllerConfig, RuntimeConfigRenderPlan } from './types';

export class RuntimeConfigController {
  private lastStatus: RuntimeConfigRenderPlan['status'] | null = null;

  constructor(
    private readonly kubernetes: RuntimeConfigKubernetesClient,
    private readonly topology: RuntimeConfigTopologySource,
    private readonly config: RuntimeConfigControllerConfig,
    private readonly applyObserver?: RuntimeConfigTargetApplyObserver,
  ) {}

  getLastStatus(): RuntimeConfigRenderPlan['status'] | null {
    return this.lastStatus;
  }

  private async writeStatus(status: RuntimeConfigRenderPlan['status']): Promise<void> {
    this.lastStatus = status;
    await this.kubernetes.writeStatusConfigMap(buildStatusConfigMap(status));
  }

  async reconcileOnce(): Promise<RuntimeConfigRenderPlan | null> {
    const requestConfigMap = await this.kubernetes.readRequestConfigMap();
    if (!requestConfigMap) {
      return null;
    }

    const parsed = parseRuntimeConfigRequestConfigMap(requestConfigMap);
    if (!parsed.ok) {
      await this.writeStatus(parsed.status);
      return null;
    }

    let plan: RuntimeConfigRenderPlan;
    try {
      const topology = await this.topology.loadSnapshot();
      plan = planRuntimeConfigRender({
        request: parsed.request,
        topology,
        controllerVersion: this.config.controllerVersion,
        renderOptions: this.config.renderOptions,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.writeStatus(
        buildDegradedStatus({
          observedGeneration: parsed.request.generation,
          mode: parsed.request.mode,
          targets: parsed.request.targets,
          reason: 'RenderFailed',
          message,
        }),
      );
      return null;
    }

    plan.status = await applyRuntimeConfigPlan({
      plan,
      kubernetes: this.kubernetes,
      workloads: this.config.workloads,
      applyObserver: this.applyObserver,
    });
    await this.writeStatus(plan.status);
    return plan;
  }
}
