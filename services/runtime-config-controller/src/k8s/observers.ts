import type { RuntimeConfigTarget } from '@veyviz/runtime-config';
import type {
  KubernetesConfigMapModel,
  RuntimeConfigWorkloadKind,
  RuntimeConfigWorkloadPatch,
} from '../types';
import type {
  RuntimeConfigTargetApplyCheckInput,
  RuntimeConfigTargetApplyCheckResult,
  RuntimeConfigTargetApplyObserver,
} from './apply';

export const RUNTIME_CONFIG_HASH_ANNOTATION = 'runtime.veyviz.com/config-hash';

export interface RuntimeConfigHashObservation {
  source: string;
  observedHash?: string;
}

export interface RuntimeConfigHashObservationHooks {
  observeGeneratedConfigMapHash(
    input: RuntimeConfigTargetApplyCheckInput,
  ): Promise<RuntimeConfigHashObservation>;
  observeWorkloadHash(
    input: RuntimeConfigTargetApplyCheckInput,
  ): Promise<RuntimeConfigHashObservation>;
}

export interface RuntimeConfigGeneratedConfigMapReadInput {
  target: RuntimeConfigTarget;
  namespace?: string;
  name: string;
}

export interface RuntimeConfigObservedWorkloadAnnotations {
  metadata?: Record<string, string>;
  podTemplate?: Record<string, string>;
}

export interface RuntimeConfigHashObservationHookInput {
  readGeneratedConfigMap(
    input: RuntimeConfigGeneratedConfigMapReadInput,
  ): Promise<KubernetesConfigMapModel | null>;
  readWorkloadAnnotations(
    patch: RuntimeConfigWorkloadPatch,
  ): Promise<RuntimeConfigObservedWorkloadAnnotations | null>;
}

export interface RuntimeConfigWorkloadRolloutWaitInput {
  target: RuntimeConfigTarget;
  namespace?: string;
  kind: RuntimeConfigWorkloadKind;
  name: string;
  hash: string;
  annotationKey: string;
  timeoutMs: number;
}

export type RuntimeConfigDeploymentRolloutWaitInput = RuntimeConfigWorkloadRolloutWaitInput;

export interface RuntimeConfigWorkloadRolloutWaitResult {
  message?: string;
}

export type RuntimeConfigDeploymentRolloutWaitResult = RuntimeConfigWorkloadRolloutWaitResult;

export interface RuntimeConfigRolloutWaitAdapter {
  waitForWorkloadAvailable?(
    input: RuntimeConfigWorkloadRolloutWaitInput,
  ): Promise<RuntimeConfigWorkloadRolloutWaitResult | void>;
  waitForDeploymentAvailable(
    input: RuntimeConfigWorkloadRolloutWaitInput,
  ): Promise<RuntimeConfigWorkloadRolloutWaitResult | void>;
}

export interface RuntimeConfigWorkloadRolloutObservation {
  generation?: number;
  observedGeneration?: number;
  replicas?: number;
  updatedReplicas?: number;
  availableReplicas?: number;
  unavailableReplicas?: number;
  readyReplicas?: number;
  currentRevision?: string;
  updateRevision?: string;
  podTemplateAnnotations?: Record<string, string>;
}

export type RuntimeConfigDeploymentRolloutObservation = RuntimeConfigWorkloadRolloutObservation;

export interface RuntimeConfigDeploymentRolloutWaiterInput {
  readDeploymentRollout(
    input: RuntimeConfigDeploymentRolloutWaitInput,
  ): Promise<RuntimeConfigWorkloadRolloutObservation | null | undefined>;
  readWorkloadRollout?(
    input: RuntimeConfigWorkloadRolloutWaitInput,
  ): Promise<RuntimeConfigWorkloadRolloutObservation | null | undefined>;
  pollIntervalMs?: number;
  nowMs?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface RuntimeConfigApplyWaitOptions {
  aclReloadGraceMs?: number;
  aclRolloutTimeoutMs?: number;
  processorRolloutTimeoutMs?: number;
  transcoderPollIntervalMs?: number;
  transcoderGraceMs?: number;
}

export type RuntimeConfigApplyWaitStrategy = 'grace' | 'rollout';

export interface RuntimeConfigTargetApplyWaitPlan {
  target: RuntimeConfigTarget;
  strategy: RuntimeConfigApplyWaitStrategy;
  delayMs: number;
  rolloutTimeoutMs: number;
}

export interface RuntimeConfigApplyObserverInput {
  hashObserver: RuntimeConfigHashObservationHooks;
  rolloutWaiter?: RuntimeConfigRolloutWaitAdapter;
  waitOptions?: RuntimeConfigApplyWaitOptions;
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_WAIT_OPTIONS: Required<RuntimeConfigApplyWaitOptions> = {
  aclReloadGraceMs: 0,
  aclRolloutTimeoutMs: 300000,
  processorRolloutTimeoutMs: 300000,
  transcoderPollIntervalMs: 0,
  transcoderGraceMs: 0,
};

function configMapName(input: RuntimeConfigTargetApplyCheckInput): string {
  const name = input.configMap.metadata?.name ?? input.configMap.name;
  if (!name) {
    throw new Error(`${input.target} ConfigMap name is required for hash observation`);
  }
  return name;
}

function expectedWorkloadHashEntry(patch: RuntimeConfigWorkloadPatch): [string, string] {
  const [entry] = Object.entries(patch.annotations);
  if (!entry) {
    throw new Error(`${patch.target} workload annotation patch must include an expected hash`);
  }
  return entry;
}

function requireObservedHash(
  label: string,
  desiredHash: string,
  observation: RuntimeConfigHashObservation,
): void {
  if (observation.observedHash === desiredHash) return;

  throw new Error(
    `${label} hash mismatch from ${observation.source}: expected ${desiredHash}, observed ${
      observation.observedHash ?? '<missing>'
    }`,
  );
}

async function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function numberOrZero(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function workloadRolloutIsAvailable(
  input: RuntimeConfigWorkloadRolloutWaitInput,
  observation: RuntimeConfigWorkloadRolloutObservation | null | undefined,
): boolean {
  if (!observation) return false;
  if (observation.podTemplateAnnotations?.[input.annotationKey] !== input.hash) return false;

  const generation = numberOrZero(observation.generation);
  const observedGeneration = numberOrZero(observation.observedGeneration);
  const replicas = numberOrZero(observation.replicas);
  const updatedReplicas = numberOrZero(observation.updatedReplicas);
  const availableReplicas = numberOrZero(observation.availableReplicas);
  const unavailableReplicas = numberOrZero(observation.unavailableReplicas);

  if (input.kind === 'StatefulSet') {
    const readyReplicas = numberOrZero(observation.readyReplicas);
    const revisionsMatch =
      !observation.currentRevision ||
      !observation.updateRevision ||
      observation.currentRevision === observation.updateRevision;

    if (replicas === 0) {
      return observedGeneration >= generation && revisionsMatch;
    }

    return (
      observedGeneration >= generation &&
      updatedReplicas >= replicas &&
      readyReplicas >= replicas &&
      revisionsMatch
    );
  }

  if (replicas === 0) {
    return observedGeneration >= generation && unavailableReplicas === 0;
  }

  return (
    observedGeneration >= generation &&
    updatedReplicas >= replicas &&
    availableReplicas >= replicas &&
    unavailableReplicas === 0
  );
}

function summarizeDeploymentRollout(
  observation: RuntimeConfigWorkloadRolloutObservation | null | undefined,
): string {
  if (!observation) return 'not found';
  return JSON.stringify({
    generation: observation.generation,
    observedGeneration: observation.observedGeneration,
    replicas: observation.replicas,
    updatedReplicas: observation.updatedReplicas,
    availableReplicas: observation.availableReplicas,
    unavailableReplicas: observation.unavailableReplicas,
    readyReplicas: observation.readyReplicas,
    currentRevision: observation.currentRevision,
    updateRevision: observation.updateRevision,
  });
}

function normalizeWaitOptions(
  options: RuntimeConfigApplyWaitOptions = {},
): Required<RuntimeConfigApplyWaitOptions> {
  return {
    aclReloadGraceMs: options.aclReloadGraceMs ?? DEFAULT_WAIT_OPTIONS.aclReloadGraceMs,
    aclRolloutTimeoutMs: options.aclRolloutTimeoutMs ?? DEFAULT_WAIT_OPTIONS.aclRolloutTimeoutMs,
    processorRolloutTimeoutMs:
      options.processorRolloutTimeoutMs ?? DEFAULT_WAIT_OPTIONS.processorRolloutTimeoutMs,
    transcoderPollIntervalMs:
      options.transcoderPollIntervalMs ?? DEFAULT_WAIT_OPTIONS.transcoderPollIntervalMs,
    transcoderGraceMs: options.transcoderGraceMs ?? DEFAULT_WAIT_OPTIONS.transcoderGraceMs,
  };
}

export function createRuntimeConfigWorkloadRolloutWaiter({
  readDeploymentRollout,
  readWorkloadRollout,
  pollIntervalMs = 1000,
  nowMs = () => Date.now(),
  sleep = defaultSleep,
}: RuntimeConfigDeploymentRolloutWaiterInput): RuntimeConfigRolloutWaitAdapter {
  const readRollout = readWorkloadRollout ?? readDeploymentRollout;
  return {
    async waitForWorkloadAvailable(input) {
      const startedAt = nowMs();
      const deadline = startedAt + input.timeoutMs;
      let lastObservation: RuntimeConfigWorkloadRolloutObservation | null | undefined;

      while (true) {
        lastObservation = await readRollout(input);
        if (workloadRolloutIsAvailable(input, lastObservation)) {
          return {
            message: `${input.kind}/${input.name} rollout available for ${input.hash}`,
          };
        }

        const remainingMs = deadline - nowMs();
        if (remainingMs <= 0) {
          throw new Error(
            `${input.kind}/${input.name} rollout timed out after ${
              input.timeoutMs
            }ms for ${input.hash}; last observed status: ${summarizeDeploymentRollout(
              lastObservation,
            )}`,
          );
        }

        await sleep(Math.min(pollIntervalMs, remainingMs));
      }
    },
    async waitForDeploymentAvailable(input) {
      return this.waitForWorkloadAvailable?.(input);
    },
  };
}

export const createRuntimeConfigDeploymentRolloutWaiter = createRuntimeConfigWorkloadRolloutWaiter;

export function buildRuntimeConfigTargetApplyWaitPlan(
  target: RuntimeConfigTarget,
  options: RuntimeConfigApplyWaitOptions = {},
): RuntimeConfigTargetApplyWaitPlan {
  const normalized = normalizeWaitOptions(options);

  if (target === 'processor') {
    return {
      target,
      strategy: 'rollout',
      delayMs: 0,
      rolloutTimeoutMs: normalized.processorRolloutTimeoutMs,
    };
  }

  if (target === 'acl') {
    return {
      target,
      strategy: 'rollout',
      delayMs: normalized.aclReloadGraceMs,
      rolloutTimeoutMs: normalized.aclRolloutTimeoutMs,
    };
  }

  return {
    target,
    strategy: 'grace',
    delayMs: normalized.transcoderPollIntervalMs + normalized.transcoderGraceMs,
    rolloutTimeoutMs: 0,
  };
}

export function createRuntimeConfigHashObservationHooks({
  readGeneratedConfigMap,
  readWorkloadAnnotations,
}: RuntimeConfigHashObservationHookInput): RuntimeConfigHashObservationHooks {
  return {
    async observeGeneratedConfigMapHash(input) {
      const name = configMapName(input);
      const namespace = input.configMap.metadata?.namespace ?? input.workloadPatch.namespace;
      const observed = await readGeneratedConfigMap({
        target: input.target,
        namespace,
        name,
      });
      return {
        source: `ConfigMap/${name}`,
        observedHash: observed?.metadata?.annotations?.[RUNTIME_CONFIG_HASH_ANNOTATION],
      };
    },
    async observeWorkloadHash(input) {
      const annotations = await readWorkloadAnnotations(input.workloadPatch);
      const [annotationKey] = expectedWorkloadHashEntry(input.workloadPatch);
      return {
        source: `${input.workloadPatch.kind}/${input.workloadPatch.name} ${
          input.workloadPatch.podTemplate ? 'pod-template' : 'metadata'
        } annotation ${annotationKey}`,
        observedHash: input.workloadPatch.podTemplate
          ? annotations?.podTemplate?.[annotationKey]
          : annotations?.metadata?.[annotationKey],
      };
    },
  };
}

async function waitForAclApply(
  input: RuntimeConfigTargetApplyCheckInput,
  waitPlan: RuntimeConfigTargetApplyWaitPlan,
  rolloutWaiter: RuntimeConfigRolloutWaitAdapter | undefined,
  sleep: (ms: number) => Promise<void>,
): Promise<RuntimeConfigTargetApplyCheckResult> {
  if (!rolloutWaiter) {
    throw new Error('ACL rollout waiter is required before marking VerneMQ ACL applied');
  }

  const [annotationKey] = expectedWorkloadHashEntry(input.workloadPatch);
  const result = await waitForWorkloadAvailable(rolloutWaiter, {
    target: 'acl',
    namespace: input.workloadPatch.namespace,
    kind: input.workloadPatch.kind,
    name: input.workloadPatch.name,
    hash: input.hash,
    annotationKey,
    timeoutMs: waitPlan.rolloutTimeoutMs,
  });
  await sleep(waitPlan.delayMs);

  const rolloutMessage =
    result?.message ??
    `${input.workloadPatch.kind}/${input.workloadPatch.name} rollout available for ACL hash ${input.hash}`;
  return {
    message:
      waitPlan.delayMs > 0
        ? `${rolloutMessage}; proxy convergence grace elapsed (${waitPlan.delayMs}ms)`
        : rolloutMessage,
  };
}

async function waitForWorkloadAvailable(
  rolloutWaiter: RuntimeConfigRolloutWaitAdapter,
  input: RuntimeConfigWorkloadRolloutWaitInput,
): Promise<RuntimeConfigWorkloadRolloutWaitResult | void> {
  if (rolloutWaiter.waitForWorkloadAvailable) {
    return rolloutWaiter.waitForWorkloadAvailable(input);
  }
  return rolloutWaiter.waitForDeploymentAvailable(input);
}

async function waitForProcessorApply(
  input: RuntimeConfigTargetApplyCheckInput,
  waitPlan: RuntimeConfigTargetApplyWaitPlan,
  rolloutWaiter: RuntimeConfigRolloutWaitAdapter | undefined,
): Promise<RuntimeConfigTargetApplyCheckResult> {
  if (!rolloutWaiter) {
    throw new Error('Processor rollout waiter is required before marking processor applied');
  }

  const [annotationKey] = expectedWorkloadHashEntry(input.workloadPatch);
  const result = await waitForWorkloadAvailable(rolloutWaiter, {
    target: 'processor',
    namespace: input.workloadPatch.namespace,
    kind: 'Deployment',
    name: input.workloadPatch.name,
    hash: input.hash,
    annotationKey,
    timeoutMs: waitPlan.rolloutTimeoutMs,
  });

  return {
    message:
      result?.message ??
      `${input.workloadPatch.name} rollout available for processor manifest hash ${input.hash}`,
  };
}

async function waitForTranscoderApply(
  input: RuntimeConfigTargetApplyCheckInput,
  waitPlan: RuntimeConfigTargetApplyWaitPlan,
  sleep: (ms: number) => Promise<void>,
): Promise<RuntimeConfigTargetApplyCheckResult> {
  await sleep(waitPlan.delayMs);
  return {
    message: `Transcoder ConfigMap hash and live-transcoder annotation observed; poll grace elapsed (${waitPlan.delayMs}ms) for ${input.hash}`,
  };
}

export function createRuntimeConfigApplyObserver({
  hashObserver,
  rolloutWaiter,
  waitOptions,
  sleep = defaultSleep,
}: RuntimeConfigApplyObserverInput): RuntimeConfigTargetApplyObserver {
  return {
    async waitForTargetApplied(input) {
      const generatedHash = await hashObserver.observeGeneratedConfigMapHash(input);
      requireObservedHash('generated ConfigMap', input.hash, generatedHash);

      const workloadHash = await hashObserver.observeWorkloadHash(input);
      requireObservedHash('workload annotation', input.hash, workloadHash);

      const waitPlan = buildRuntimeConfigTargetApplyWaitPlan(input.target, waitOptions);
      if (input.target === 'acl') {
        return waitForAclApply(input, waitPlan, rolloutWaiter, sleep);
      }
      if (input.target === 'processor') {
        return waitForProcessorApply(input, waitPlan, rolloutWaiter);
      }
      return waitForTranscoderApply(input, waitPlan, sleep);
    },
  };
}
