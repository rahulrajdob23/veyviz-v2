import { KubernetesApiRuntimeConfigClient, type KubernetesApplyPort } from './client';
import { normalizeKubernetesConfigMap } from './configmaps';
import { buildKubernetesWorkloadAnnotationPatchBody } from './workloads';
import type {
  RuntimeConfigDeploymentRolloutObservation,
  RuntimeConfigDeploymentRolloutWaitInput,
  RuntimeConfigWorkloadRolloutObservation,
  RuntimeConfigWorkloadRolloutWaitInput,
  RuntimeConfigGeneratedConfigMapReadInput,
  RuntimeConfigObservedWorkloadAnnotations,
} from './observers';
import type {
  KubernetesConfigMapModel,
  RuntimeConfigWorkloadPatch,
  RuntimeConfigWorkloadPatchResult,
} from '../types';

const APPS_V1_API_VERSION = 'apps/v1';
const STRATEGIC_MERGE_PATCH = 'application/strategic-merge-patch+json';

type ApiResult<T> = T | { body: T };

interface ClientNodeObjectMetadata {
  name?: string;
  namespace?: string;
  resourceVersion?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
  generation?: number;
}

interface ClientNodeConfigMap {
  apiVersion?: string;
  kind?: string;
  metadata?: ClientNodeObjectMetadata;
  data?: Record<string, string>;
}

interface ClientNodeWorkload {
  apiVersion?: string;
  kind?: string;
  metadata?: ClientNodeObjectMetadata;
  spec?: {
    replicas?: number;
    template?: {
      metadata?: {
        annotations?: Record<string, string>;
      };
    };
  };
  status?: {
    observedGeneration?: number;
    replicas?: number;
    updatedReplicas?: number;
    availableReplicas?: number;
    unavailableReplicas?: number;
    readyReplicas?: number;
    currentRevision?: string;
    updateRevision?: string;
  };
}

interface ClientNodeWorkloadPatchSpec {
  apiVersion: typeof APPS_V1_API_VERSION;
  kind: RuntimeConfigWorkloadPatch['kind'];
  metadata: {
    name: string;
    namespace?: string;
    annotations?: Record<string, string>;
  };
  spec?: {
    template: {
      metadata: {
        annotations: Record<string, string>;
      };
    };
  };
}

export interface KubernetesClientNodeCoreV1Api {
  readNamespacedConfigMap(input: {
    namespace: string;
    name: string;
  }): Promise<ApiResult<ClientNodeConfigMap>>;
  createNamespacedConfigMap(input: {
    namespace: string;
    body: ClientNodeConfigMap;
  }): Promise<ApiResult<ClientNodeConfigMap>>;
  replaceNamespacedConfigMap(input: {
    namespace: string;
    name: string;
    body: ClientNodeConfigMap;
  }): Promise<ApiResult<ClientNodeConfigMap>>;
}

export interface KubernetesClientNodeAppsV1Api {
  readNamespacedDeployment(input: {
    namespace: string;
    name: string;
  }): Promise<ApiResult<ClientNodeWorkload> | null | undefined>;
  readNamespacedStatefulSet(input: {
    namespace: string;
    name: string;
  }): Promise<ApiResult<ClientNodeWorkload> | null | undefined>;
}

export interface KubernetesClientNodeObjectApi {
  patch(
    spec: ClientNodeWorkloadPatchSpec,
    pretty?: string,
    dryRun?: string,
    fieldManager?: string,
    force?: boolean,
    patchStrategy?: string,
  ): Promise<unknown>;
}

interface KubernetesClientNodeKubeConfig {
  loadFromDefault(): void;
  makeApiClient<T>(api: new (...args: never[]) => T): T;
}

interface KubernetesClientNodeModule {
  KubeConfig: new () => KubernetesClientNodeKubeConfig;
  CoreV1Api: new (...args: never[]) => KubernetesClientNodeCoreV1Api;
  AppsV1Api: new (...args: never[]) => KubernetesClientNodeAppsV1Api;
  KubernetesObjectApi: {
    makeApiClient(kubeConfig: unknown): KubernetesClientNodeObjectApi;
  };
}

export interface KubernetesClientNodeAdapterInput {
  coreV1Api: KubernetesClientNodeCoreV1Api;
  appsV1Api: KubernetesClientNodeAppsV1Api;
  objectApi: KubernetesClientNodeObjectApi;
  defaultNamespace?: string;
  fieldManager?: string;
}

export interface CreateKubernetesClientNodeAdapterInput {
  kubeConfig?: unknown;
  namespace?: string;
  fieldManager?: string;
}

export interface CreateKubernetesRuntimeConfigClientNodeInput
  extends CreateKubernetesClientNodeAdapterInput {
  namespace: string;
  requestConfigMapName?: string;
  statusConfigMapName?: string;
}

const importKubernetesClientNode = Function(
  'return import("@kubernetes/client-node")',
) as () => Promise<KubernetesClientNodeModule>;

function unwrapApiResult<T>(result: ApiResult<T>): T {
  if (result && typeof result === 'object' && 'body' in result) {
    return result.body;
  }
  return result;
}

function isNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as Record<string, unknown>;
  const response = record.response as Record<string, unknown> | undefined;
  const body = record.body as Record<string, unknown> | undefined;
  return (
    record.statusCode === 404 ||
    record.status === 404 ||
    record.code === 404 ||
    response?.statusCode === 404 ||
    response?.status === 404 ||
    body?.code === 404
  );
}

function clientNodeConfigMap(configMap: KubernetesConfigMapModel): ClientNodeConfigMap {
  const normalized = normalizeKubernetesConfigMap(configMap);
  return {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: {
      name: normalized.metadata?.name ?? normalized.name,
      namespace: normalized.metadata?.namespace,
      resourceVersion: normalized.metadata?.resourceVersion,
      labels: normalized.metadata?.labels,
      annotations: normalized.metadata?.annotations,
    },
    data: normalized.data ?? {},
  };
}

function configMapModel(configMap: ClientNodeConfigMap): KubernetesConfigMapModel {
  return normalizeKubernetesConfigMap({
    name: configMap.metadata?.name,
    metadata: {
      name: configMap.metadata?.name,
      namespace: configMap.metadata?.namespace,
      resourceVersion: configMap.metadata?.resourceVersion,
      labels: configMap.metadata?.labels,
      annotations: configMap.metadata?.annotations,
    },
    data: configMap.data ?? {},
  });
}

function workloadAnnotations(
  workload: ClientNodeWorkload | null | undefined,
): RuntimeConfigObservedWorkloadAnnotations | null {
  if (!workload) return null;
  return {
    metadata: workload.metadata?.annotations ?? {},
    podTemplate: workload.spec?.template?.metadata?.annotations ?? {},
  };
}

function workloadRolloutObservation(
  workload: ClientNodeWorkload | null | undefined,
): RuntimeConfigWorkloadRolloutObservation | null {
  if (!workload) return null;
  return omitUndefined({
    generation: workload.metadata?.generation,
    observedGeneration: workload.status?.observedGeneration,
    replicas: workload.spec?.replicas ?? workload.status?.replicas,
    updatedReplicas: workload.status?.updatedReplicas,
    availableReplicas: workload.status?.availableReplicas,
    unavailableReplicas: workload.status?.unavailableReplicas,
    readyReplicas: workload.status?.readyReplicas,
    currentRevision: workload.status?.currentRevision,
    updateRevision: workload.status?.updateRevision,
    podTemplateAnnotations: workload.spec?.template?.metadata?.annotations ?? {},
  });
}

function omitUndefined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

function workloadPatchSpec(patch: RuntimeConfigWorkloadPatch): ClientNodeWorkloadPatchSpec {
  const body = buildKubernetesWorkloadAnnotationPatchBody(patch);
  const spec: ClientNodeWorkloadPatchSpec = {
    apiVersion: APPS_V1_API_VERSION,
    kind: patch.kind,
    metadata: {
      name: patch.name,
      namespace: patch.namespace,
    },
  };

  if ('metadata' in body) {
    spec.metadata.annotations = body.metadata.annotations;
    return spec;
  }

  spec.spec = body.spec;
  return spec;
}

function targetNamespace(namespace: string | undefined, fallback: string | undefined): string {
  const resolved = namespace ?? fallback;
  if (!resolved) {
    throw new Error('Kubernetes namespace is required for runtime-config-controller adapter calls');
  }
  return resolved;
}

export class KubernetesClientNodeAdapter implements KubernetesApplyPort {
  private readonly fieldManager: string;

  constructor(private readonly input: KubernetesClientNodeAdapterInput) {
    this.fieldManager = input.fieldManager ?? 'runtime-config-controller';
  }

  async readConfigMap(namespace: string, name: string): Promise<KubernetesConfigMapModel | null> {
    try {
      const result = await this.input.coreV1Api.readNamespacedConfigMap({ namespace, name });
      return configMapModel(unwrapApiResult(result));
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async createConfigMap(
    namespace: string,
    configMap: KubernetesConfigMapModel,
  ): Promise<KubernetesConfigMapModel> {
    const body = clientNodeConfigMap(
      normalizeKubernetesConfigMap(configMap, {
        namespace,
      }),
    );
    const result = await this.input.coreV1Api.createNamespacedConfigMap({
      namespace,
      body,
    });
    return configMapModel(unwrapApiResult(result));
  }

  async replaceConfigMap(
    namespace: string,
    name: string,
    configMap: KubernetesConfigMapModel,
  ): Promise<KubernetesConfigMapModel> {
    const body = clientNodeConfigMap(
      normalizeKubernetesConfigMap(configMap, {
        name,
        namespace,
      }),
    );
    const result = await this.input.coreV1Api.replaceNamespacedConfigMap({
      namespace,
      name,
      body,
    });
    return configMapModel(unwrapApiResult(result));
  }

  async patchWorkloadAnnotations(
    patch: RuntimeConfigWorkloadPatch,
  ): Promise<RuntimeConfigWorkloadPatchResult> {
    const scopedPatch = {
      ...patch,
      namespace: targetNamespace(patch.namespace, this.input.defaultNamespace),
    };
    try {
      await this.input.objectApi.patch(
        workloadPatchSpec(scopedPatch),
        undefined,
        undefined,
        this.fieldManager,
        undefined,
        STRATEGIC_MERGE_PATCH,
      );
    } catch (error) {
      if (scopedPatch.optional && isNotFound(error)) {
        return {
          ...scopedPatch,
          patched: false,
        };
      }
      throw error;
    }
    return {
      ...scopedPatch,
      patched: true,
    };
  }

  async readGeneratedConfigMap(
    input: RuntimeConfigGeneratedConfigMapReadInput,
  ): Promise<KubernetesConfigMapModel | null> {
    return this.readConfigMap(
      targetNamespace(input.namespace, this.input.defaultNamespace),
      input.name,
    );
  }

  async readWorkloadAnnotations(
    patch: RuntimeConfigWorkloadPatch,
  ): Promise<RuntimeConfigObservedWorkloadAnnotations | null> {
    const namespace = targetNamespace(patch.namespace, this.input.defaultNamespace);
    try {
      const workload =
        patch.kind === 'Deployment'
          ? await this.input.appsV1Api.readNamespacedDeployment({
              namespace,
              name: patch.name,
            })
          : await this.input.appsV1Api.readNamespacedStatefulSet({
              namespace,
              name: patch.name,
            });
      return workloadAnnotations(workload ? unwrapApiResult(workload) : null);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async readDeploymentRollout(
    input: RuntimeConfigDeploymentRolloutWaitInput,
  ): Promise<RuntimeConfigDeploymentRolloutObservation | null> {
    return this.readWorkloadRollout({ ...input, kind: 'Deployment' });
  }

  async readWorkloadRollout(
    input: RuntimeConfigWorkloadRolloutWaitInput,
  ): Promise<RuntimeConfigWorkloadRolloutObservation | null> {
    const namespace = targetNamespace(input.namespace, this.input.defaultNamespace);
    try {
      const result =
        input.kind === 'Deployment'
          ? await this.input.appsV1Api.readNamespacedDeployment({
              namespace,
              name: input.name,
            })
          : await this.input.appsV1Api.readNamespacedStatefulSet({
              namespace,
              name: input.name,
            });
      return workloadRolloutObservation(result ? unwrapApiResult(result) : null);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }
}

export async function createKubernetesClientNodeAdapter(
  input: CreateKubernetesClientNodeAdapterInput = {},
): Promise<KubernetesClientNodeAdapter> {
  const clientNode = await importKubernetesClientNode();
  const kubeConfig = (input.kubeConfig ??
    new clientNode.KubeConfig()) as KubernetesClientNodeKubeConfig;
  if (!input.kubeConfig) {
    kubeConfig.loadFromDefault();
  }

  return new KubernetesClientNodeAdapter({
    coreV1Api: kubeConfig.makeApiClient(clientNode.CoreV1Api),
    appsV1Api: kubeConfig.makeApiClient(clientNode.AppsV1Api),
    objectApi: clientNode.KubernetesObjectApi.makeApiClient(kubeConfig),
    defaultNamespace: input.namespace,
    fieldManager: input.fieldManager,
  });
}

export async function createKubernetesRuntimeConfigClientFromNode(
  input: CreateKubernetesRuntimeConfigClientNodeInput,
): Promise<KubernetesApiRuntimeConfigClient> {
  const port = await createKubernetesClientNodeAdapter(input);
  return new KubernetesApiRuntimeConfigClient({
    namespace: input.namespace,
    port,
    requestConfigMapName: input.requestConfigMapName,
    statusConfigMapName: input.statusConfigMapName,
  });
}
