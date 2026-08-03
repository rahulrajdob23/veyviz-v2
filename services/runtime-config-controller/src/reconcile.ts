import {
  buildGeneratedRuntimeConfigMap,
  renderLiveTranscoderManifest,
  renderMqttAclDocument,
  renderProcessorCameraManifest,
  runtimeConfigHash,
  type RuntimeConfigRequest,
  type RuntimeConfigRenderOptions,
  type RuntimeConfigStatus,
  type RuntimeConfigTarget,
  type RuntimeConfigTopologySnapshot,
} from '@veyviz/runtime-config';
import { CONTROLLER_VERSION } from './constants';
import type { RenderedRuntimeConfigMap, RuntimeConfigRenderPlan } from './types';

export interface PlanRuntimeConfigRenderInput {
  request: RuntimeConfigRequest;
  topology: RuntimeConfigTopologySnapshot;
  controllerVersion?: string;
  renderOptions?: RuntimeConfigRenderOptions;
  now?: string;
}

function renderTarget(
  target: RuntimeConfigTarget,
  topology: RuntimeConfigTopologySnapshot,
  generation: number,
  controllerVersion: string,
  renderOptions: RuntimeConfigRenderOptions,
): RenderedRuntimeConfigMap {
  const rendered =
    target === 'acl'
      ? renderMqttAclDocument(topology, renderOptions)
      : target === 'processor'
        ? renderProcessorCameraManifest(topology, renderOptions)
        : renderLiveTranscoderManifest(topology, renderOptions);
  const configMap = buildGeneratedRuntimeConfigMap({
    target,
    generation,
    text: rendered.text,
    controllerVersion,
  });

  return {
    target,
    configMap,
    hash: runtimeConfigHash(rendered.text),
    summary: rendered.summary,
  };
}

export function planRuntimeConfigRender({
  request,
  topology,
  controllerVersion = CONTROLLER_VERSION,
  renderOptions = {},
  now = new Date().toISOString(),
}: PlanRuntimeConfigRenderInput): RuntimeConfigRenderPlan {
  const generatedConfigMaps =
    request.mode === 'suspend'
      ? []
      : request.targets.map((target) =>
          renderTarget(target, topology, request.generation, controllerVersion, renderOptions),
        );
  const targetStatuses = Object.fromEntries(
    request.targets.map((target) => {
      const generated = generatedConfigMaps.find((item) => item.target === target);
      return [
        target,
        {
          state: request.mode === 'suspend' ? ('Suspended' as const) : ('Rendering' as const),
          hash: generated?.hash,
          message:
            request.mode === 'suspend'
              ? 'Controller suspended before rendering this target'
              : 'Rendered desired ConfigMap model; apply outcome not yet known',
        },
      ];
    }),
  );
  // Pre-apply placeholder only. `RuntimeConfigController.reconcile` overwrites
  // `plan.status` with the result of `applyRuntimeConfigPlan` before anything is
  // written to the status ConfigMap, so no operator ever reads these messages —
  // `k8s/apply.ts` owns every state an operator sees. Kept because the plan type
  // requires a status and callers that only render (tests, dry runs) need one.
  const status: RuntimeConfigStatus = {
    observedGeneration: request.generation,
    appliedGeneration: 0,
    mode: request.mode,
    lastReconcileAt: now,
    targets: targetStatuses,
    conditions: [
      {
        type: 'Ready',
        status: 'False',
        reason: request.mode === 'suspend' ? 'Suspended' : 'RenderPlanOnly',
      },
    ],
  };

  return {
    request,
    topology,
    generatedConfigMaps,
    status,
  };
}
