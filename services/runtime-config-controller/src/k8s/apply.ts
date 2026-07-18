import type { RuntimeConfigStatus, RuntimeConfigTarget } from '@veyviz/runtime-config';
import type { RuntimeConfigKubernetesClient } from './client';
import { normalizeKubernetesConfigMap } from './configmaps';
import { buildRuntimeConfigWorkloadPatch, type RuntimeConfigWorkloadRefs } from './workloads';
import type {
  KubernetesConfigMapModel,
  RenderedRuntimeConfigMap,
  RuntimeConfigRenderPlan,
  RuntimeConfigWorkloadPatch,
} from '../types';

export interface RuntimeConfigTargetApplyCheckInput {
  target: RuntimeConfigTarget;
  hash: string;
  configMap: KubernetesConfigMapModel;
  workloadPatch: RuntimeConfigWorkloadPatch;
}

export interface RuntimeConfigTargetApplyCheckResult {
  message?: string;
}

export interface RuntimeConfigTargetApplyObserver {
  waitForTargetApplied(
    input: RuntimeConfigTargetApplyCheckInput,
  ): Promise<RuntimeConfigTargetApplyCheckResult | void>;
}

export interface ApplyRuntimeConfigPlanInput {
  plan: RuntimeConfigRenderPlan;
  kubernetes: RuntimeConfigKubernetesClient;
  now?: string;
  workloads?: Partial<RuntimeConfigWorkloadRefs>;
  applyObserver?: RuntimeConfigTargetApplyObserver;
}

interface AppliedTargetResult {
  hash: string;
  message: string;
}

function generatedByTarget(
  generatedConfigMaps: RenderedRuntimeConfigMap[],
): Partial<Record<RuntimeConfigTarget, RenderedRuntimeConfigMap>> {
  return Object.fromEntries(generatedConfigMaps.map((item) => [item.target, item]));
}

function statusForNonEnforcePlan(plan: RuntimeConfigRenderPlan, now: string): RuntimeConfigStatus {
  const generated = generatedByTarget(plan.generatedConfigMaps);
  const shadow = plan.request.mode === 'shadow';
  return {
    observedGeneration: plan.request.generation,
    appliedGeneration: 0,
    mode: plan.request.mode,
    lastReconcileAt: now,
    targets: Object.fromEntries(
      plan.request.targets.map((target) => [
        target,
        {
          state: shadow ? ('ShadowDiff' as const) : ('Suspended' as const),
          hash: generated[target]?.hash,
          message: shadow
            ? 'Rendered desired ConfigMap and skipped active Kubernetes apply in shadow mode'
            : 'Controller suspended; generated ConfigMaps and workloads were not changed',
        },
      ]),
    ),
    conditions: [
      {
        type: 'Ready',
        status: 'False',
        reason: shadow ? 'ShadowMode' : 'Suspended',
      },
    ],
  };
}

function applyFailedStatus(
  plan: RuntimeConfigRenderPlan,
  applied: Partial<Record<RuntimeConfigTarget, AppliedTargetResult>>,
  failed: RuntimeConfigTarget,
  message: string,
  now: string,
): RuntimeConfigStatus {
  const generated = generatedByTarget(plan.generatedConfigMaps);
  return {
    observedGeneration: plan.request.generation,
    appliedGeneration: 0,
    mode: plan.request.mode,
    lastReconcileAt: now,
    targets: Object.fromEntries(
      plan.request.targets.map((target) => [
        target,
        {
          state:
            target === failed
              ? ('Degraded' as const)
              : applied[target]
                ? ('Applied' as const)
                : ('Pending' as const),
          hash: generated[target]?.hash,
          message:
            target === failed
              ? message
              : applied[target]
                ? applied[target]?.message
                : 'Apply skipped after earlier target failure',
        },
      ]),
    ),
    conditions: [
      {
        type: 'Ready',
        status: 'False',
        reason: 'ApplyFailed',
        message,
      },
    ],
  };
}

function defaultApplyMessage(target: RuntimeConfigTarget): string {
  if (target === 'acl') {
    return 'ACL ConfigMap upserted and VerneMQ pod-template annotation patched';
  }
  if (target === 'processor') {
    return 'Processor manifest ConfigMap upserted and cloud-processor pod-template annotation patched';
  }
  return 'Transcoder manifest ConfigMap upserted and live-transcoder metadata annotation patched';
}

function appliedStatus(
  plan: RuntimeConfigRenderPlan,
  applied: Partial<Record<RuntimeConfigTarget, AppliedTargetResult>>,
  now: string,
): RuntimeConfigStatus {
  const generated = generatedByTarget(plan.generatedConfigMaps);
  return {
    observedGeneration: plan.request.generation,
    appliedGeneration: plan.request.generation,
    mode: plan.request.mode,
    lastReconcileAt: now,
    targets: Object.fromEntries(
      plan.request.targets.map((target) => [
        target,
        {
          state: 'Applied' as const,
          hash: generated[target]?.hash,
          lastAppliedAt: now,
          message: applied[target]?.message ?? defaultApplyMessage(target),
        },
      ]),
    ),
    conditions: [
      {
        type: 'Ready',
        status: 'True',
        reason: 'AllTargetsApplied',
      },
    ],
  };
}

function noTargetsStatus(plan: RuntimeConfigRenderPlan, now: string): RuntimeConfigStatus {
  return {
    observedGeneration: plan.request.generation,
    appliedGeneration: plan.request.generation,
    mode: plan.request.mode,
    lastReconcileAt: now,
    targets: {},
    conditions: [
      {
        type: 'Ready',
        status: 'True',
        reason: 'NoTargetsRequested',
        message:
          'Runtime-config controller reconciled private topology source without active target workload mutations',
      },
    ],
  };
}

export async function applyRuntimeConfigPlan({
  plan,
  kubernetes,
  workloads,
  applyObserver,
  now = new Date().toISOString(),
}: ApplyRuntimeConfigPlanInput): Promise<RuntimeConfigStatus> {
  if (plan.request.mode !== 'enforce') {
    return statusForNonEnforcePlan(plan, now);
  }

  if (plan.generatedConfigMaps.length === 0) {
    return noTargetsStatus(plan, now);
  }

  const applied: Partial<Record<RuntimeConfigTarget, AppliedTargetResult>> = {};

  for (const generated of plan.generatedConfigMaps) {
    try {
      const configMap = normalizeKubernetesConfigMap(generated.configMap);
      const workloadPatch = buildRuntimeConfigWorkloadPatch({
        target: generated.target,
        hash: generated.hash,
        workloads,
      });
      await kubernetes.upsertGeneratedConfigMap(configMap);
      const patchedWorkload = await kubernetes.patchWorkloadAnnotations(workloadPatch);
      if (!patchedWorkload.patched) {
        if (!patchedWorkload.optional) {
          throw new Error(
            `Required ${patchedWorkload.kind}/${patchedWorkload.name} was not patched`,
          );
        }
        applied[generated.target] = {
          hash: generated.hash,
          message:
            `${generated.target} ConfigMap upserted; optional ` +
            `${patchedWorkload.kind}/${patchedWorkload.name} is absent, workload patch and rollout wait skipped`,
        };
        continue;
      }
      const observedConfigMap = patchedWorkload.namespace
        ? normalizeKubernetesConfigMap(configMap, {
            namespace: patchedWorkload.namespace,
          })
        : configMap;
      const checkResult = await applyObserver?.waitForTargetApplied({
        target: generated.target,
        hash: generated.hash,
        configMap: observedConfigMap,
        workloadPatch: patchedWorkload,
      });
      applied[generated.target] = {
        hash: generated.hash,
        message: checkResult?.message ?? defaultApplyMessage(generated.target),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return applyFailedStatus(plan, applied, generated.target, message, now);
    }
  }

  return appliedStatus(plan, applied, now);
}
