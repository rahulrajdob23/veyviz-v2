import type { RuntimeConfigTarget } from '@veyviz/runtime-config';
import type { RuntimeConfigWorkloadKind, RuntimeConfigWorkloadPatch } from '../types';

export interface RuntimeConfigWorkloadRef {
  kind: RuntimeConfigWorkloadKind;
  name: string;
  podTemplate: boolean;
  annotationKey: string;
}

export type RuntimeConfigWorkloadRefs = Record<RuntimeConfigTarget, RuntimeConfigWorkloadRef>;

export const DEFAULT_RUNTIME_CONFIG_WORKLOADS: RuntimeConfigWorkloadRefs = {
  acl: {
    kind: 'StatefulSet',
    name: 'vernemq',
    podTemplate: true,
    annotationKey: 'runtime.veyviz.com/expected-acl-hash',
  },
  processor: {
    kind: 'Deployment',
    name: 'cloud-processor',
    podTemplate: true,
    annotationKey: 'runtime.veyviz.com/processor-manifest-hash',
  },
  transcoder: {
    kind: 'Deployment',
    name: 'live-transcoder',
    podTemplate: false,
    annotationKey: 'runtime.veyviz.com/expected-transcoder-manifest-hash',
  },
};

export interface BuildRuntimeConfigWorkloadPatchInput {
  target: RuntimeConfigTarget;
  hash: string;
  namespace?: string;
  workloads?: Partial<RuntimeConfigWorkloadRefs>;
}

export type KubernetesWorkloadAnnotationPatchBody =
  | {
      metadata: {
        annotations: Record<string, string>;
      };
    }
  | {
      spec: {
        template: {
          metadata: {
            annotations: Record<string, string>;
          };
        };
      };
    };

export function buildRuntimeConfigWorkloadPatch({
  target,
  hash,
  namespace,
  workloads = {},
}: BuildRuntimeConfigWorkloadPatchInput): RuntimeConfigWorkloadPatch {
  const workload = workloads[target] ?? DEFAULT_RUNTIME_CONFIG_WORKLOADS[target];
  return {
    target,
    namespace,
    kind: workload.kind,
    name: workload.name,
    podTemplate: workload.podTemplate,
    annotations: {
      [workload.annotationKey]: hash,
    },
  };
}

export function buildKubernetesWorkloadAnnotationPatchBody(
  patch: RuntimeConfigWorkloadPatch,
): KubernetesWorkloadAnnotationPatchBody {
  if (patch.podTemplate) {
    return {
      spec: {
        template: {
          metadata: {
            annotations: patch.annotations,
          },
        },
      },
    };
  }

  return {
    metadata: {
      annotations: patch.annotations,
    },
  };
}
