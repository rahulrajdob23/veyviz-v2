import { loadControllerStartupConfig, type RuntimeConfigControllerStartupConfig } from './config';
import { RuntimeConfigController } from './controller';
import { createHealthServer, type HealthServerState } from './health';
import {
  createRuntimeConfigApplyObserver,
  createRuntimeConfigWorkloadRolloutWaiter,
  createRuntimeConfigHashObservationHooks,
  type RuntimeConfigDeploymentRolloutObservation,
  type RuntimeConfigDeploymentRolloutWaitInput,
  type RuntimeConfigWorkloadRolloutObservation,
  type RuntimeConfigWorkloadRolloutWaitInput,
  type RuntimeConfigGeneratedConfigMapReadInput,
  type RuntimeConfigObservedWorkloadAnnotations,
} from './k8s/observers';
import type { RuntimeConfigKubernetesClient } from './k8s/client';
import {
  createKubernetesClientNodeAdapter,
  type KubernetesClientNodeAdapter,
} from './k8s/client-node-adapter';
import { KubernetesApiRuntimeConfigClient, type KubernetesApplyPort } from './k8s/client';
import {
  createMongoRuntimeConfigTopologySource,
  type RuntimeConfigTopologySource,
  type RuntimeConfigTopologySourceHandle,
} from './topology-source';
import type { KubernetesConfigMapModel, RuntimeConfigWorkloadPatch } from './types';

export interface RuntimeConfigControllerLogger {
  log(message: string): void;
  error(message: string): void;
}

export interface RuntimeConfigControllerKubernetesAdapter extends KubernetesApplyPort {
  readGeneratedConfigMap(
    input: RuntimeConfigGeneratedConfigMapReadInput,
  ): Promise<KubernetesConfigMapModel | null>;
  readWorkloadAnnotations(
    patch: RuntimeConfigWorkloadPatch,
  ): Promise<RuntimeConfigObservedWorkloadAnnotations | null>;
  readDeploymentRollout(
    input: RuntimeConfigDeploymentRolloutWaitInput,
  ): Promise<RuntimeConfigDeploymentRolloutObservation | null | undefined>;
  readWorkloadRollout(
    input: RuntimeConfigWorkloadRolloutWaitInput,
  ): Promise<RuntimeConfigWorkloadRolloutObservation | null | undefined>;
}

export interface CreateRuntimeConfigControllerKubernetesAdapterInput {
  namespace: string;
  fieldManager: string;
}

export interface HealthServerLike {
  listen(port: number, host: string, callback?: () => void): unknown;
  close(callback?: (error?: Error) => void): unknown;
}

export type RuntimeConfigControllerTimer = unknown;

export interface StartRuntimeConfigControllerInput {
  env?: NodeJS.ProcessEnv;
  config?: RuntimeConfigControllerStartupConfig;
  topologySource?: RuntimeConfigTopologySource;
  createTopologySource?: (env: NodeJS.ProcessEnv) => Promise<RuntimeConfigTopologySourceHandle>;
  createKubernetesAdapter?: (
    input: CreateRuntimeConfigControllerKubernetesAdapterInput,
  ) => Promise<RuntimeConfigControllerKubernetesAdapter>;
  createKubernetesClient?: (input: {
    namespace: string;
    adapter: KubernetesApplyPort;
    requestConfigMapName?: string;
    statusConfigMapName?: string;
  }) => RuntimeConfigKubernetesClient;
  createHealthServer?: (state: HealthServerState) => HealthServerLike;
  logger?: RuntimeConfigControllerLogger;
  setInterval?: (callback: () => void, ms: number) => RuntimeConfigControllerTimer;
  clearInterval?: (timer: RuntimeConfigControllerTimer) => void;
}

export interface RuntimeConfigControllerHandle {
  controller: RuntimeConfigController;
  state: HealthServerState;
  reconcileNow(): Promise<void>;
  stop(): Promise<void>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.stack || error.message : String(error);
}

function logJson(
  logger: RuntimeConfigControllerLogger,
  event: string,
  fields: Record<string, unknown> = {},
): void {
  logger.log(JSON.stringify({ event, ...fields }));
}

function errorJson(
  logger: RuntimeConfigControllerLogger,
  event: string,
  fields: Record<string, unknown> = {},
): void {
  logger.error(JSON.stringify({ event, ...fields }));
}

async function defaultCreateKubernetesAdapter({
  namespace,
  fieldManager,
}: CreateRuntimeConfigControllerKubernetesAdapterInput): Promise<KubernetesClientNodeAdapter> {
  return createKubernetesClientNodeAdapter({
    namespace,
    fieldManager,
  });
}

function defaultCreateKubernetesClient({
  namespace,
  adapter,
  requestConfigMapName,
  statusConfigMapName,
}: {
  namespace: string;
  adapter: KubernetesApplyPort;
  requestConfigMapName?: string;
  statusConfigMapName?: string;
}): RuntimeConfigKubernetesClient {
  return new KubernetesApiRuntimeConfigClient({
    namespace,
    port: adapter,
    requestConfigMapName,
    statusConfigMapName,
  });
}

function closeServer(server: HealthServerLike): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      server.close((error?: Error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    } catch (error) {
      reject(error);
    }
  });
}

export async function startRuntimeConfigController(
  input: StartRuntimeConfigControllerInput = {},
): Promise<RuntimeConfigControllerHandle> {
  const config = input.config ?? loadControllerStartupConfig(input.env);
  const logger = input.logger ?? console;
  const setIntervalFn = input.setInterval ?? ((callback, ms) => setInterval(callback, ms));
  const clearIntervalFn =
    input.clearInterval ??
    ((timer) => {
      clearInterval(timer as ReturnType<typeof setInterval>);
    });
  const createTopologySource =
    input.createTopologySource ??
    ((env: NodeJS.ProcessEnv) => createMongoRuntimeConfigTopologySource({ env }));
  const topologyHandle = input.topologySource
    ? null
    : await createTopologySource(input.env ?? process.env);
  const topologySource = input.topologySource ?? topologyHandle!.source;
  const createAdapter = input.createKubernetesAdapter ?? defaultCreateKubernetesAdapter;
  const createClient = input.createKubernetesClient ?? defaultCreateKubernetesClient;
  const adapter = await createAdapter({
    namespace: config.namespace,
    fieldManager: 'runtime-config-controller',
  });
  const kubernetes = createClient({
    namespace: config.namespace,
    adapter,
    requestConfigMapName: config.requestConfigMapName,
    statusConfigMapName: config.statusConfigMapName,
  });
  const hashObserver = createRuntimeConfigHashObservationHooks({
    readGeneratedConfigMap: (readInput) => adapter.readGeneratedConfigMap(readInput),
    readWorkloadAnnotations: (patch) => adapter.readWorkloadAnnotations(patch),
  });
  const rolloutWaiter = createRuntimeConfigWorkloadRolloutWaiter({
    pollIntervalMs: config.rolloutPollIntervalMs,
    readDeploymentRollout: (readInput) => adapter.readDeploymentRollout(readInput),
    readWorkloadRollout: (readInput) => adapter.readWorkloadRollout(readInput),
  });
  const applyObserver = createRuntimeConfigApplyObserver({
    hashObserver,
    rolloutWaiter,
    waitOptions: config.waitOptions,
  });
  const controller = new RuntimeConfigController(kubernetes, topologySource, config, applyObserver);
  const state: HealthServerState = {
    startedAt: new Date().toISOString(),
    lastStatus: null,
    lastFailureAt: null,
    lastFailureReason: null,
  };
  const serverFactory = input.createHealthServer ?? createHealthServer;
  const server = serverFactory(state);
  let interval: RuntimeConfigControllerTimer | null = null;
  let stopped = false;
  let inFlight: Promise<void> | null = null;

  async function runReconcile(): Promise<void> {
    try {
      const plan = await controller.reconcileOnce();
      state.lastStatus = controller.getLastStatus();
      state.lastFailureAt = null;
      state.lastFailureReason = null;
      logJson(logger, 'runtime_config_controller_reconciled', {
        namespace: config.namespace,
        observedGeneration: state.lastStatus?.observedGeneration ?? null,
        appliedGeneration: state.lastStatus?.appliedGeneration ?? null,
        mode: state.lastStatus?.mode ?? null,
        hadRequest: Boolean(plan),
      });
    } catch (error) {
      state.lastFailureAt = new Date().toISOString();
      state.lastFailureReason = errorMessage(error);
      errorJson(logger, 'runtime_config_controller_reconcile_failed', {
        namespace: config.namespace,
        error: state.lastFailureReason,
      });
    }
  }

  async function reconcileNow(): Promise<void> {
    if (stopped) return;
    if (inFlight) {
      await inFlight;
      return;
    }
    inFlight = runReconcile().finally(() => {
      inFlight = null;
    });
    await inFlight;
  }

  server.listen(config.httpPort, config.httpHost, () => {
    logJson(logger, 'runtime_config_controller_started', {
      namespace: config.namespace,
      port: config.httpPort,
      reconcileIntervalMs: config.reconcileIntervalMs,
    });
  });

  await reconcileNow();
  interval = setIntervalFn(() => {
    void reconcileNow();
  }, config.reconcileIntervalMs);

  return {
    controller,
    state,
    reconcileNow,
    async stop() {
      stopped = true;
      if (interval) {
        clearIntervalFn(interval);
        interval = null;
      }
      await closeServer(server);
      await topologyHandle?.close();
    },
  };
}
