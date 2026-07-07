import { runtimeConfigHash } from './hash';
import type { GeneratedRuntimeConfigMap, RuntimeConfigMapRef, RuntimeConfigTarget } from './types';

export const GENERATED_RUNTIME_CONFIG_MAPS: Record<RuntimeConfigTarget, RuntimeConfigMapRef> = {
  acl: {
    name: 'runtime-config-mqtt-acl',
    key: 'vmq.acl',
  },
  processor: {
    name: 'runtime-config-processor-cameras',
    key: 'processor-cameras.json',
  },
  transcoder: {
    name: 'runtime-config-live-transcoder-cameras',
    key: 'live-transcoder-cameras.json',
  },
};

export interface BuildGeneratedRuntimeConfigMapInput {
  target: RuntimeConfigTarget;
  generation: number;
  text: string;
  controllerVersion: string;
}

export function buildGeneratedRuntimeConfigMap({
  target,
  generation,
  text,
  controllerVersion,
}: BuildGeneratedRuntimeConfigMapInput): GeneratedRuntimeConfigMap {
  const model = GENERATED_RUNTIME_CONFIG_MAPS[target];
  return {
    name: model.name,
    data: {
      [model.key]: text,
    },
    annotations: {
      'runtime.veyviz.com/generated-generation': String(generation),
      'runtime.veyviz.com/config-hash': runtimeConfigHash(text),
      'runtime.veyviz.com/target': target,
      'runtime.veyviz.com/controller-version': controllerVersion,
    },
  };
}
