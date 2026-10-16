import type {
  GeneratedRuntimeConfigMap,
  RuntimeConfigRenderOptions,
  RuntimeConfigRequest,
  RuntimeConfigStatus,
  RuntimeConfigTarget,
  RuntimeConfigTopologySnapshot,
} from '@veyviz/runtime-config';

export interface KubernetesConfigMapModel {
  name?: string;
  metadata?: {
    name?: string;
    namespace?: string;
    resourceVersion?: string;
    labels?: Record<string, string>;
    annotations?: Record<string, string>;
  };
  data?: Record<string, string>;
}

export type RuntimeConfigWorkloadKind = 'Deployment' | 'StatefulSet';

export interface RuntimeConfigWorkloadPatch {
  target: RuntimeConfigTarget;
  namespace?: string;
  kind: RuntimeConfigWorkloadKind;
  name: string;
  annotations: Record<string, string>;
  podTemplate: boolean;
  optional: boolean;
}

export interface RuntimeConfigWorkloadPatchResult extends RuntimeConfigWorkloadPatch {
  patched: boolean;
}

export interface RuntimeConfigControllerConfig {
  controllerVersion: string;
  reconcileIntervalMs: number;
  renderOptions?: RuntimeConfigRenderOptions;
  workloads?: Partial<
    Record<
      RuntimeConfigTarget,
      {
        kind: RuntimeConfigWorkloadKind;
        name: string;
        podTemplate: boolean;
        annotationKey: string;
        optional: boolean;
      }
    >
  >;
}

export interface RenderedRuntimeConfigMap {
  target: RuntimeConfigTarget;
  configMap: GeneratedRuntimeConfigMap;
  hash: string;
  summary: unknown;
}

export interface RuntimeConfigRenderPlan {
  request: RuntimeConfigRequest;
  topology: RuntimeConfigTopologySnapshot;
  generatedConfigMaps: RenderedRuntimeConfigMap[];
  status: RuntimeConfigStatus;
}
