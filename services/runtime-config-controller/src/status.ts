import type {
  RuntimeConfigMode,
  RuntimeConfigStatus,
  RuntimeConfigTarget,
} from '@veyviz/runtime-config';
import { STATUS_CONFIG_MAP } from './constants';
import type { KubernetesConfigMapModel } from './types';

export interface BuildDegradedStatusInput {
  observedGeneration: number;
  mode: RuntimeConfigMode;
  targets: RuntimeConfigTarget[];
  reason: string;
  message: string;
  now?: string;
}

export function buildStatusConfigMap(status: RuntimeConfigStatus): KubernetesConfigMapModel {
  return {
    name: STATUS_CONFIG_MAP.name,
    metadata: {
      name: STATUS_CONFIG_MAP.name,
    },
    data: {
      [STATUS_CONFIG_MAP.key]: `${JSON.stringify(status, null, 2)}\n`,
    },
  };
}

export function buildDegradedStatus({
  observedGeneration,
  mode,
  targets,
  reason,
  message,
  now = new Date().toISOString(),
}: BuildDegradedStatusInput): RuntimeConfigStatus {
  return {
    observedGeneration,
    appliedGeneration: 0,
    mode,
    lastReconcileAt: now,
    targets: Object.fromEntries(
      targets.map((target) => [
        target,
        {
          state: 'Degraded' as const,
          message,
        },
      ]),
    ),
    conditions: [
      {
        type: 'Ready',
        status: 'False',
        reason,
        message,
      },
    ],
  };
}

export interface BuildControllerHealthInput {
  startedAt: string;
  now?: string;
  lastStatus?: RuntimeConfigStatus | null;
  lastFailureAt?: string | null;
  lastFailureReason?: string | null;
}

export interface ControllerHealth {
  ok: boolean;
  reason: string | null;
  startedAt: string;
  uptimeMs: number;
  observedGeneration: number | null;
  appliedGeneration: number | null;
  mode: RuntimeConfigMode | null;
  lastFailureAt: string | null;
  lastFailureReason: string | null;
}

export function buildControllerHealth({
  startedAt,
  now = new Date().toISOString(),
  lastStatus = null,
  lastFailureAt = null,
  lastFailureReason = null,
}: BuildControllerHealthInput): ControllerHealth {
  const startedMs = new Date(startedAt).getTime();
  const nowMs = new Date(now).getTime();
  const readyCondition = lastStatus?.conditions.find((condition) => condition.type === 'Ready');
  const ok = lastFailureReason ? false : readyCondition ? readyCondition.status === 'True' : false;

  return {
    ok,
    reason: ok
      ? null
      : lastFailureReason
        ? 'ControllerError'
        : (readyCondition?.reason ?? 'NoStatus'),
    startedAt,
    uptimeMs:
      Number.isFinite(startedMs) && Number.isFinite(nowMs) ? Math.max(0, nowMs - startedMs) : 0,
    observedGeneration: lastStatus?.observedGeneration ?? null,
    appliedGeneration: lastStatus?.appliedGeneration ?? null,
    mode: lastStatus?.mode ?? null,
    lastFailureAt,
    lastFailureReason,
  };
}
