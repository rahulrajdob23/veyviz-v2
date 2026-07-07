import type { GeneratedRuntimeConfigMap } from '@veyviz/runtime-config';
import type { KubernetesConfigMapModel } from '../types';

type RuntimeConfigMapLike = KubernetesConfigMapModel | GeneratedRuntimeConfigMap;

function generatedAnnotations(configMap: RuntimeConfigMapLike): Record<string, string> | undefined {
  return 'annotations' in configMap ? configMap.annotations : undefined;
}

function metadata(configMap: RuntimeConfigMapLike): KubernetesConfigMapModel['metadata'] {
  return 'metadata' in configMap ? configMap.metadata : undefined;
}

export function normalizeKubernetesConfigMap(
  configMap: RuntimeConfigMapLike,
  input: {
    name?: string;
    namespace?: string;
    resourceVersion?: string;
  } = {},
): KubernetesConfigMapModel {
  const sourceMetadata = metadata(configMap);
  const name = input.name ?? sourceMetadata?.name ?? configMap.name;
  if (!name) {
    throw new Error('ConfigMap name is required before Kubernetes apply');
  }

  const annotations = {
    ...(generatedAnnotations(configMap) ?? {}),
    ...(sourceMetadata?.annotations ?? {}),
  };

  return {
    name,
    metadata: {
      ...(sourceMetadata ?? {}),
      name,
      namespace: input.namespace ?? sourceMetadata?.namespace,
      resourceVersion: sourceMetadata?.resourceVersion ?? input.resourceVersion,
      annotations: Object.keys(annotations).length ? annotations : undefined,
    },
    data: {
      ...(configMap.data ?? {}),
    },
  };
}
