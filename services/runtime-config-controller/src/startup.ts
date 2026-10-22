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
import { readFileSync } from 'node:fs';
import {
  RuntimeConfigStreamPolicyPublisher,
  type CameraStreamPolicyPublisher,
} from './stream-policy-owner';
import { SdDemandController, type SdDemandSource } from './sd-demand-controller';
import { resolveSecretFromEnv, SignalingSdDemandSource } from './sd-demand-source';
import { readViewerDeliveryPolicy } from '@veyviz/shared/dist/domain/viewer-delivery-policy';

/** Distinct from the demand controller's own actor id so an audit can tell a
 * demand decision from a master-switch-off restore. */
const SD_DEMAND_RESTORE_ACTOR_ID = 'runtime-config-controller.sd-demand-restore';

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
  createTopologySource?: (
    env: NodeJS.ProcessEnv,
    config: RuntimeConfigControllerStartupConfig,
  ) => Promise<RuntimeConfigTopologySourceHandle>;
  sdDemandSource?: SdDemandSource;
  createSdDemandSource?: (env: NodeJS.ProcessEnv) => SdDemandSource;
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
  streamPolicyPublisher?: CameraStreamPolicyPublisher;
  createStreamPolicyPublisher?: (env: NodeJS.ProcessEnv) => Promise<CameraStreamPolicyPublisher>;
  logger?: RuntimeConfigControllerLogger;
  setInterval?: (callback: () => void, ms: number) => RuntimeConfigControllerTimer;
  clearInterval?: (timer: RuntimeConfigControllerTimer) => void;
}

export interface RuntimeConfigControllerHandle {
  controller: RuntimeConfigController;
  state: HealthServerState;
  reconcileNow(): Promise<void>;
  /** Present only when the SD demand controller is switched on and started. */
  sdDemandTickNow?: () => Promise<void>;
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
  const runtimeEnv = input.env ?? process.env;
  const loadedConfig = input.config ?? loadControllerStartupConfig(runtimeEnv);
  const internalToken = resolveInternalToken(runtimeEnv);
  if (!internalToken && runtimeEnv.NODE_ENV === 'production') {
    throw new Error('runtime_config_internal_token_required');
  }
  const logger = input.logger ?? console;

  // THE DEMAND SOURCE IS BUILT FIRST, BEFORE THE TOPOLOGY STORE, AND THE ORDER
  // IS THE POINT. Seeding new cameras `on_demand` persists and publishes
  // `sdEnabled: false` — a camera that starts dark and waits for a viewer. Only
  // the demand controller ever writes it back to true, so seeding before the
  // source is proven means one construction failure leaves brand new cameras
  // off with nothing in the product able to turn them on, while startup happily
  // logs that SD stays on for everything.
  //
  // A source that will not construct is logged loudly and the second toggle is
  // forced off for this process, which leaves every new camera streaming: the
  // safe side.
  const sdDemandSource = (() => {
    if (!loadedConfig.sdDemand.enabled) return null;
    try {
      return (
        input.sdDemandSource ??
        (input.createSdDemandSource ?? SignalingSdDemandSource.createFromEnv)(runtimeEnv)
      );
    } catch (error) {
      errorJson(logger, 'sd_demand_controller_not_started', {
        reason: errorMessage(error),
        impact: 'sd_stays_on_for_every_camera',
      });
      return null;
    }
  })();
  const seedNewCamerasOnDemand =
    loadedConfig.sdDemand.seedNewCamerasOnDemand && sdDemandSource !== null;
  if (loadedConfig.sdDemand.seedNewCamerasOnDemand && !seedNewCamerasOnDemand) {
    errorJson(logger, 'sd_demand_seed_on_demand_disabled', {
      reason: 'demand_source_unavailable',
      impact: 'new_cameras_are_seeded_always_on',
    });
  }
  const config: RuntimeConfigControllerStartupConfig = {
    ...loadedConfig,
    sdDemand: { ...loadedConfig.sdDemand, seedNewCamerasOnDemand },
  };

  const setIntervalFn = input.setInterval ?? ((callback, ms) => setInterval(callback, ms));
  const clearIntervalFn =
    input.clearInterval ??
    ((timer) => {
      clearInterval(timer as ReturnType<typeof setInterval>);
    });
  const createTopologySource =
    input.createTopologySource ??
    ((env: NodeJS.ProcessEnv, startupConfig: RuntimeConfigControllerStartupConfig) =>
      createMongoRuntimeConfigTopologySource({
        env,
        seedSdOnDemand: startupConfig.sdDemand.seedNewCamerasOnDemand,
      }));
  const topologyHandle = input.topologySource
    ? null
    : await createTopologySource(runtimeEnv, config);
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
  const createStreamPolicyPublisher =
    input.createStreamPolicyPublisher ??
    ((env: NodeJS.ProcessEnv) => RuntimeConfigStreamPolicyPublisher.createFromEnv(env));
  const streamPolicyPublisher =
    input.streamPolicyPublisher ??
    (topologyHandle ? await createStreamPolicyPublisher(runtimeEnv) : undefined);
  const controller = new RuntimeConfigController(
    kubernetes,
    topologySource,
    config,
    applyObserver,
    topologyHandle?.authority,
    streamPolicyPublisher,
  );
  const state: HealthServerState = {
    startedAt: new Date().toISOString(),
    lastStatus: null,
    lastFailureAt: null,
    lastFailureReason: null,
    controller,
    internalToken,
    sdDemandInternalToken: resolveSecretFromEnv(
      runtimeEnv,
      'SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN',
      'SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN_FILE',
    ),
  };
  const serverFactory = input.createHealthServer ?? createHealthServer;
  const server = serverFactory(state);
  let interval: RuntimeConfigControllerTimer | null = null;
  let stopped = false;
  let inFlight: Promise<void> | null = null;

  async function runReconcile(): Promise<void> {
    try {
      await controller.retryPendingCameraStreamPolicies();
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

  state.reconcileNow = reconcileNow;

  // THE MASTER SWITCH (`RUNTIME_CONFIG_SD_DEMAND_ENABLED`, default off). Off,
  // nothing below is constructed: no poll runs, no demand command is sent, and
  // every camera keeps streaming exactly as it does today.
  //
  // It also only starts with a REAL source (built above, before any seeding).
  // A demand controller running on a half-built source is worse than one that
  // never starts, because a source that cannot see viewers reports zero and
  // turns cameras off under them, so an absent source leaves SD on.
  const sdDemand = (() => {
    if (!config.sdDemand.enabled || !sdDemandSource) return null;
    const authority = topologyHandle?.authority;
    if (!authority) {
      errorJson(logger, 'sd_demand_controller_not_started', {
        reason: 'authority_store_unavailable',
        impact: 'sd_stays_on_for_every_camera',
      });
      return null;
    }
    return new SdDemandController(authority, controller, sdDemandSource, {
      holdDownMs: config.sdDemand.holdDownMs,
      cloudFallbackAllowed: readViewerDeliveryPolicy(process.env.LIVE_VIEWER_DELIVERY_POLICY).variants.sd.includes('cloud'),
      tenantIds: config.sdDemand.tenantIds,
      cameraIds: config.sdDemand.cameraIds,
    });
  })();
  let sdDemandInterval: RuntimeConfigControllerTimer | null = null;

  /**
   * TURNING THE MASTER SWITCH OFF PUTS THE PRODUCT BACK EXACTLY WHERE IT WAS.
   *
   * `sdEnabled: false` is durable: it is a stored policy row and a retained MQTT
   * payload, and the demand controller is the only thing that ever writes it
   * back to true. Seeding cannot repair it either, because every seed is a
   * `$setOnInsert` and these rows already exist. So without this, a camera that
   * happened to be idle when the switch was turned off stays dark forever and
   * the switch is a one-way door.
   *
   * The same applies to any camera this process will NOT manage — an
   * `on_demand` camera in a tenant dropped from the allowlist has no controller
   * watching it either. Both cases are the same rule: if nothing here can turn
   * a camera back on, it must not be left off.
   */
  async function restoreUnmanagedAlwaysOnSd(): Promise<void> {
    const authority = topologyHandle?.authority;
    if (!authority) return;
    const managedTenants = config.sdDemand.tenantIds?.length
      ? new Set(config.sdDemand.tenantIds)
      : null;
    const managedCameras = config.sdDemand.cameraIds?.length ? new Set(config.sdDemand.cameraIds) : null;
    const cloudAllowed = readViewerDeliveryPolicy(process.env.LIVE_VIEWER_DELIVERY_POLICY).variants.sd.includes('cloud');
    try {
      const records = await authority.listSdOnDemandStreamPolicies();
      let restored = 0;
      let failed = 0;
      for (const record of records) {
        const managed = sdDemand && (!managedTenants || managedTenants.has(record.tenantId)) && (!managedCameras || managedCameras.has(record.cameraRecordId));
        if (managed || (record.sdEnabled !== false && (record.sdCloudEnabled ?? record.sdEnabled) === cloudAllowed)) continue;
        try {
          await controller.setCameraSdEnabled({
            tenantId: record.tenantId,
            cameraId: record.cameraRecordId,
            sdEnabled: true,
            sdCloudEnabled: cloudAllowed,
            actorId: SD_DEMAND_RESTORE_ACTOR_ID,
          });
          restored += 1;
        } catch {
          failed += 1;
        }
      }
      if (restored || failed) {
        logJson(logger, 'sd_demand_always_on_restored', { restored, failed });
      }
    } catch (error) {
      // Never fatal: failing to restore leaves cameras exactly as they were,
      // and the next start tries again.
      errorJson(logger, 'sd_demand_always_on_restore_failed', { error: errorMessage(error) });
    }
  }

  async function runSdDemandTick(): Promise<void> {
    if (stopped || !sdDemand) return;
    try {
      await sdDemand.tick();
    } catch (error) {
      // The controller already fails open on a source failure; this catch is
      // for the authority read above it. Same direction: log, write nothing.
      errorJson(logger, 'sd_demand_tick_failed', { error: errorMessage(error) });
    }
  }

  state.sdDemandTickNow = sdDemand ? () => sdDemand.tick() : undefined;

  server.listen(config.httpPort, config.httpHost, () => {
    logJson(logger, 'runtime_config_controller_started', {
      namespace: config.namespace,
      port: config.httpPort,
      reconcileIntervalMs: config.reconcileIntervalMs,
    });
  });

  await reconcileNow();
  await restoreUnmanagedAlwaysOnSd();
  interval = setIntervalFn(() => {
    void reconcileNow();
  }, config.reconcileIntervalMs);
  if (sdDemand) {
    logJson(logger, 'sd_demand_controller_started', {
      pollIntervalMs: config.sdDemand.pollIntervalMs,
      holdDownMs: config.sdDemand.holdDownMs,
      tenantIds: config.sdDemand.tenantIds ?? null,
    });
    // The first recovery tick follows after one interval. Authorized demand
    // notifications can trigger a tick immediately, independently of this timer.
    sdDemandInterval = setIntervalFn(() => {
      void runSdDemandTick();
    }, config.sdDemand.pollIntervalMs);
  }

  return {
    controller,
    state,
    reconcileNow,
    sdDemandTickNow: sdDemand ? runSdDemandTick : undefined,
    async stop() {
      stopped = true;
      if (interval) {
        clearIntervalFn(interval);
        interval = null;
      }
      if (sdDemandInterval) {
        clearIntervalFn(sdDemandInterval);
        sdDemandInterval = null;
      }
      await closeServer(server);
      await streamPolicyPublisher?.close?.();
      await topologyHandle?.close();
    },
  };
}

function resolveInternalToken(env: NodeJS.ProcessEnv) {
  const direct = env.RUNTIME_CONFIG_INTERNAL_TOKEN?.trim();
  if (direct) return direct;
  const path = env.RUNTIME_CONFIG_INTERNAL_TOKEN_FILE?.trim();
  if (!path) return undefined;
  const value = readFileSync(path, 'utf8').trim();
  return value || undefined;
}
