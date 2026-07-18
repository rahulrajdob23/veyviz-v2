import { REQUEST_CONFIG_MAP, STATUS_CONFIG_MAP } from '../constants';
import type {
  KubernetesConfigMapModel,
  RuntimeConfigWorkloadPatch,
  RuntimeConfigWorkloadPatchResult,
} from '../types';
import type {
  RuntimeConfigDeploymentRolloutObservation,
  RuntimeConfigDeploymentRolloutWaitInput,
  RuntimeConfigWorkloadRolloutObservation,
  RuntimeConfigWorkloadRolloutWaitInput,
} from './observers';
import { normalizeKubernetesConfigMap } from './configmaps';

export interface RuntimeConfigKubernetesClient {
  readRequestConfigMap(): Promise<KubernetesConfigMapModel | null>;
  writeRequestConfigMap(configMap: KubernetesConfigMapModel): Promise<void>;
  writeStatusConfigMap(configMap: KubernetesConfigMapModel): Promise<void>;
  upsertGeneratedConfigMap(configMap: KubernetesConfigMapModel): Promise<void>;
  patchWorkloadAnnotations(
    patch: RuntimeConfigWorkloadPatch,
  ): Promise<RuntimeConfigWorkloadPatchResult>;
}

export interface KubernetesApplyPort {
  readConfigMap(namespace: string, name: string): Promise<KubernetesConfigMapModel | null>;
  createConfigMap(
    namespace: string,
    configMap: KubernetesConfigMapModel,
  ): Promise<KubernetesConfigMapModel>;
  replaceConfigMap(
    namespace: string,
    name: string,
    configMap: KubernetesConfigMapModel,
  ): Promise<KubernetesConfigMapModel>;
  patchWorkloadAnnotations(
    patch: RuntimeConfigWorkloadPatch,
  ): Promise<RuntimeConfigWorkloadPatchResult>;
  readDeploymentRollout?(
    input: RuntimeConfigDeploymentRolloutWaitInput,
  ): Promise<RuntimeConfigDeploymentRolloutObservation | null | undefined>;
  readWorkloadRollout?(
    input: RuntimeConfigWorkloadRolloutWaitInput,
  ): Promise<RuntimeConfigWorkloadRolloutObservation | null | undefined>;
}

export interface KubernetesApiRuntimeConfigClientInput {
  namespace: string;
  port: KubernetesApplyPort;
  requestConfigMapName?: string;
  statusConfigMapName?: string;
}

function isNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as Record<string, unknown>;
  return (
    record.statusCode === 404 ||
    record.status === 404 ||
    (typeof record.body === 'object' &&
      record.body !== null &&
      (record.body as Record<string, unknown>).code === 404)
  );
}

export function isKubernetesConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as Record<string, unknown>;
  if (
    record.statusCode === 409 ||
    record.status === 409 ||
    record.code === 409 ||
    (typeof record.body === 'object' &&
      record.body !== null &&
      (record.body as Record<string, unknown>).code === 409)
  ) {
    return true;
  }

  const message = error instanceof Error ? error.message : String(record.message ?? '');
  return (
    /HTTP-Code:\s*409/i.test(message) ||
    /["\\]code["\\]\s*:\s*409/.test(message) ||
    /\b409\b[\s\S]*\bConflict\b/i.test(message)
  );
}

export class KubernetesApiRuntimeConfigClient implements RuntimeConfigKubernetesClient {
  private readonly requestConfigMapName: string;
  private readonly statusConfigMapName: string;

  constructor(private readonly input: KubernetesApiRuntimeConfigClientInput) {
    this.requestConfigMapName = input.requestConfigMapName ?? REQUEST_CONFIG_MAP.name;
    this.statusConfigMapName = input.statusConfigMapName ?? STATUS_CONFIG_MAP.name;
  }

  async readRequestConfigMap(): Promise<KubernetesConfigMapModel | null> {
    try {
      return await this.input.port.readConfigMap(this.input.namespace, this.requestConfigMapName);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async writeRequestConfigMap(configMap: KubernetesConfigMapModel): Promise<void> {
    await this.upsertConfigMap(this.requestConfigMapName, configMap, false);
  }

  async writeStatusConfigMap(configMap: KubernetesConfigMapModel): Promise<void> {
    await this.upsertConfigMap(this.statusConfigMapName, configMap);
  }

  async upsertGeneratedConfigMap(configMap: KubernetesConfigMapModel): Promise<void> {
    const name = configMap.metadata?.name ?? configMap.name;
    if (!name) {
      throw new Error('Generated runtime ConfigMap name is required before apply');
    }
    await this.upsertConfigMap(name, configMap);
  }

  async patchWorkloadAnnotations(
    patch: RuntimeConfigWorkloadPatch,
  ): Promise<RuntimeConfigWorkloadPatchResult> {
    return this.input.port.patchWorkloadAnnotations({
      ...patch,
      namespace: patch.namespace ?? this.input.namespace,
    });
  }

  private async upsertConfigMap(
    name: string,
    configMap: KubernetesConfigMapModel,
    retryConflicts = true,
  ): Promise<void> {
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let existing: KubernetesConfigMapModel | null = null;
      try {
        existing = await this.input.port.readConfigMap(this.input.namespace, name);
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }

      const normalized = normalizeKubernetesConfigMap(configMap, {
        name,
        namespace: this.input.namespace,
        resourceVersion: existing?.metadata?.resourceVersion,
      });

      try {
        if (existing) {
          await this.input.port.replaceConfigMap(this.input.namespace, name, normalized);
        } else {
          await this.input.port.createConfigMap(this.input.namespace, normalized);
        }
        return;
      } catch (error) {
        if (!retryConflicts || !isKubernetesConflict(error) || attempt === maxAttempts) throw error;
      }
    }
  }
}

export class NotImplementedKubernetesClient implements RuntimeConfigKubernetesClient {
  async readRequestConfigMap(): Promise<KubernetesConfigMapModel | null> {
    return null;
  }

  async writeRequestConfigMap(_configMap: KubernetesConfigMapModel): Promise<void> {
    throw new Error('Kubernetes request writes are not implemented in this runtime');
  }

  async writeStatusConfigMap(_configMap: KubernetesConfigMapModel): Promise<void> {
    throw new Error('Kubernetes status writes are not implemented in this runtime');
  }

  async upsertGeneratedConfigMap(_configMap: KubernetesConfigMapModel): Promise<void> {
    throw new Error('Kubernetes generated ConfigMap writes are not implemented in this runtime');
  }

  async patchWorkloadAnnotations(
    _patch: RuntimeConfigWorkloadPatch,
  ): Promise<RuntimeConfigWorkloadPatchResult> {
    throw new Error('Kubernetes workload annotation patching is not implemented in this runtime');
  }
}
