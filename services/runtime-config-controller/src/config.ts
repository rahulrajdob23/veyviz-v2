import { CONTROLLER_VERSION } from './constants';
import type { RuntimeConfigApplyWaitOptions } from './k8s/observers';
import type { RuntimeConfigWorkloadRefs } from './k8s/workloads';
import type { RuntimeConfigControllerConfig } from './types';

function parsePositiveNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function cleanCsv(value: string | undefined): string[] | undefined {
  const entries = value
    ?.split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return entries?.length ? entries : undefined;
}

function parseBooleanString(value: string | undefined): string | undefined {
  const normalized = clean(value)?.toLowerCase();
  if (normalized === 'true' || normalized === 'false') {
    return normalized;
  }
  return clean(value);
}

function parseOptionalBoolean(value: string | undefined): boolean | undefined {
  const normalized = clean(value)?.toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  return undefined;
}

export function loadControllerConfig(
  env: NodeJS.ProcessEnv = process.env,
): RuntimeConfigControllerConfig {
  return {
    controllerVersion: env.RUNTIME_CONFIG_CONTROLLER_VERSION || CONTROLLER_VERSION,
    reconcileIntervalMs: parsePositiveNumber(env.RUNTIME_CONFIG_CONTROLLER_RECONCILE_MS, 30000),
    renderOptions: {
      internalUsers: cleanCsv(env.MQTT_ACL_INTERNAL_USERS),
      internalAclMode: clean(env.MQTT_ACL_INTERNAL_MODE),
      internalAclStrict: parseBooleanString(env.MQTT_ACL_INTERNAL_STRICT),
      bridgeUser: clean(env.MQTT_USERNAME_MQTT_BRIDGE),
      signalingUser: clean(env.MQTT_USERNAME_SIGNALING),
      processorUser: clean(env.MQTT_USERNAME_PROCESSOR),
      sdPathTemplate: clean(env.PROCESSOR_SD_RTSP_PATH_TEMPLATE),
      sourcePathTemplate: clean(env.LIVE_TRANSCODER_SOURCE_PATH_TEMPLATE),
      targetPathTemplate: clean(env.LIVE_TRANSCODER_TARGET_PATH_TEMPLATE),
      sdH264Enabled: parseOptionalBoolean(env.LIVE_TRANSCODER_SD_H264_ENABLED),
      sdH264SourcePathTemplate: clean(env.LIVE_TRANSCODER_SD_H264_SOURCE_PATH_TEMPLATE),
      sdH264TargetPathTemplate: clean(env.LIVE_TRANSCODER_SD_H264_TARGET_PATH_TEMPLATE),
    },
  };
}

export interface RuntimeConfigSdDemandConfig {
  /**
   * THE MASTER SWITCH. Default false. False is exactly today's product: SD is
   * always on, `SdDemandController` is never constructed, no demand poll runs
   * and no demand command is ever sent to a connector. Turning it on is the
   * only thing that lets an `on_demand` camera's SD stream stop.
   */
  enabled: boolean;
  /**
   * Default false, and forced false whenever `enabled` is false or a tenant
   * allowlist is set (seeding has no per-tenant setting). False keeps
   * the behaviour commit 707acd50 shipped: a camera that has never had a stream
   * policy is seeded `always`/streaming, so it can never sit dark. True seeds it
   * `on_demand`/not-streaming instead, so a brand new camera stays off until
   * somebody actually opens it. Forced off with the master switch because a
   * camera seeded on-demand with no demand controller running would never be
   * turned on by anything.
   */
  seedNewCamerasOnDemand: boolean;
  /** How long a camera must have had zero viewers before SD is turned off. */
  holdDownMs: number;
  /** How often demand is polled. */
  pollIntervalMs: number;
  /** Empty means every tenant. */
  tenantIds?: string[];
}

export interface RuntimeConfigControllerStartupConfig extends RuntimeConfigControllerConfig {
  namespace: string;
  httpHost: string;
  httpPort: number;
  requestConfigMapName?: string;
  statusConfigMapName?: string;
  waitOptions: RuntimeConfigApplyWaitOptions;
  rolloutPollIntervalMs: number;
  sdDemand: RuntimeConfigSdDemandConfig;
}

export function loadSdDemandConfig(
  env: NodeJS.ProcessEnv = process.env,
): RuntimeConfigSdDemandConfig {
  const enabled = parseOptionalBoolean(env.RUNTIME_CONFIG_SD_DEMAND_ENABLED) ?? false;
  const tenantIds = cleanCsv(env.RUNTIME_CONFIG_SD_DEMAND_TENANTS);
  return {
    enabled,
    // Also forced off by a tenant allowlist. Seeding is platform-wide and has no
    // per-tenant setting, so a staged rollout would otherwise seed a brand new
    // camera in an UNLISTED tenant dark with no controller watching that tenant
    // to turn it on. That is the wrong-off this whole feature must avoid, and it
    // costs only the small saving of a camera nobody has opened yet.
    seedNewCamerasOnDemand:
      enabled &&
      !tenantIds?.length &&
      (parseOptionalBoolean(env.RUNTIME_CONFIG_SD_SEED_ON_DEMAND) ?? false),
    // 600s, not the browser's 120s tab-hidden grace
    // (`apps/web/hooks/use-stream-viewport-demand.ts`). The browser is
    // releasing a decode; this releases a camera's whole SD feed, and starting
    // it again costs a connector round trip, so the cost of waiting longer is
    // much smaller than the cost of blanking a tile somebody comes back to.
    holdDownMs: parsePositiveNumber(env.RUNTIME_CONFIG_SD_DEMAND_HOLD_DOWN_MS, 600_000),
    pollIntervalMs: parsePositiveNumber(env.RUNTIME_CONFIG_SD_DEMAND_POLL_MS, 30_000),
    tenantIds,
  };
}

function optionalWorkload(
  name: string | undefined,
  fallback: RuntimeConfigWorkloadRefs[keyof RuntimeConfigWorkloadRefs],
): RuntimeConfigWorkloadRefs[keyof RuntimeConfigWorkloadRefs] {
  return {
    ...fallback,
    name: clean(name) ?? fallback.name,
  };
}

export function loadControllerStartupConfig(
  env: NodeJS.ProcessEnv = process.env,
): RuntimeConfigControllerStartupConfig {
  const base = loadControllerConfig(env);
  const namespace =
    clean(env.RUNTIME_CONFIG_K8S_NAMESPACE) ?? clean(env.POD_NAMESPACE) ?? 'default';

  return {
    ...base,
    namespace,
    httpHost: clean(env.RUNTIME_CONFIG_CONTROLLER_HTTP_HOST) ?? '0.0.0.0',
    httpPort: parseNonNegativeNumber(env.RUNTIME_CONFIG_CONTROLLER_HTTP_PORT, 4012),
    requestConfigMapName: clean(env.RUNTIME_CONFIG_K8S_REQUEST_CONFIGMAP),
    statusConfigMapName: clean(env.RUNTIME_CONFIG_K8S_STATUS_CONFIGMAP),
    waitOptions: {
      aclReloadGraceMs: parseNonNegativeNumber(env.RUNTIME_CONFIG_ACL_RELOAD_GRACE_MS, 0),
      aclRolloutTimeoutMs: parsePositiveNumber(env.RUNTIME_CONFIG_ACL_ROLLOUT_TIMEOUT_MS, 300000),
      processorRolloutTimeoutMs: parsePositiveNumber(
        env.RUNTIME_CONFIG_PROCESSOR_ROLLOUT_TIMEOUT_MS,
        300000,
      ),
      transcoderPollIntervalMs: parseNonNegativeNumber(
        env.RUNTIME_CONFIG_TRANSCODER_POLL_MS ?? env.LIVE_TRANSCODER_POLL_MS,
        0,
      ),
      transcoderGraceMs: parseNonNegativeNumber(env.RUNTIME_CONFIG_TRANSCODER_GRACE_MS, 0),
    },
    rolloutPollIntervalMs: parsePositiveNumber(env.RUNTIME_CONFIG_PROCESSOR_ROLLOUT_POLL_MS, 1000),
    sdDemand: loadSdDemandConfig(env),
    workloads: {
      acl: optionalWorkload(env.RUNTIME_CONFIG_MQTT_WORKLOAD, {
        kind: 'StatefulSet',
        name: 'vernemq',
        podTemplate: true,
        annotationKey: 'runtime.veyviz.com/expected-acl-hash',
        optional: false,
      }),
      processor: optionalWorkload(env.RUNTIME_CONFIG_PROCESSOR_WORKLOAD, {
        kind: 'Deployment',
        name: 'cloud-processor',
        podTemplate: true,
        annotationKey: 'runtime.veyviz.com/processor-manifest-hash',
        optional: parseOptionalBoolean(env.RUNTIME_CONFIG_PROCESSOR_WORKLOAD_OPTIONAL) ?? false,
      }),
      transcoder: optionalWorkload(env.RUNTIME_CONFIG_TRANSCODER_WORKLOAD, {
        kind: 'Deployment',
        name: 'live-transcoder',
        podTemplate: false,
        annotationKey: 'runtime.veyviz.com/expected-transcoder-manifest-hash',
        optional: false,
      }),
    },
  };
}
