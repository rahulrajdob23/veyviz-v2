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

export interface RuntimeConfigControllerStartupConfig extends RuntimeConfigControllerConfig {
  namespace: string;
  httpHost: string;
  httpPort: number;
  requestConfigMapName?: string;
  statusConfigMapName?: string;
  waitOptions: RuntimeConfigApplyWaitOptions;
  rolloutPollIntervalMs: number;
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
