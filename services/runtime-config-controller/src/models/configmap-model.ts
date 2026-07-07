import type {
  RuntimeConfigMode,
  RuntimeConfigRequest,
  RuntimeConfigStatus,
  RuntimeConfigTarget,
} from '@veyviz/runtime-config';
import { REQUEST_CONFIG_MAP } from '../constants';
import { buildDegradedStatus, buildStatusConfigMap } from '../status';
import type { KubernetesConfigMapModel } from '../types';

const VALID_TARGETS = new Set<RuntimeConfigTarget>(['acl', 'processor', 'transcoder']);
const VALID_MODES = new Set<RuntimeConfigMode>(['shadow', 'enforce', 'suspend']);

export type RuntimeConfigRequestParseResult =
  | {
      ok: true;
      request: RuntimeConfigRequest;
    }
  | {
      ok: false;
      error: string;
      status: RuntimeConfigStatus;
      statusConfigMap: KubernetesConfigMapModel;
    };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

function observedGenerationFrom(raw: Record<string, unknown> | null): number {
  const generation = raw?.generation;
  return typeof generation === 'number' && Number.isFinite(generation) ? generation : 0;
}

function modeFrom(raw: Record<string, unknown> | null): RuntimeConfigMode {
  const mode = raw?.mode;
  return typeof mode === 'string' && VALID_MODES.has(mode as RuntimeConfigMode)
    ? (mode as RuntimeConfigMode)
    : 'enforce';
}

function validTargetsFrom(raw: Record<string, unknown> | null): RuntimeConfigTarget[] {
  return stringArray(raw?.targets).filter((target): target is RuntimeConfigTarget =>
    VALID_TARGETS.has(target as RuntimeConfigTarget),
  );
}

function degradedResult(
  raw: Record<string, unknown> | null,
  reason: string,
  message: string,
): RuntimeConfigRequestParseResult {
  const validTargets = validTargetsFrom(raw);
  const status = buildDegradedStatus({
    observedGeneration: observedGenerationFrom(raw),
    mode: modeFrom(raw),
    targets: validTargets.length ? validTargets : ['acl', 'processor', 'transcoder'],
    reason,
    message,
  });
  return {
    ok: false,
    error: message,
    status,
    statusConfigMap: buildStatusConfigMap(status),
  };
}

export function parseRuntimeConfigRequestConfigMap(
  configMap: KubernetesConfigMapModel,
): RuntimeConfigRequestParseResult {
  const rawJson = configMap.data?.[REQUEST_CONFIG_MAP.key];
  if (!rawJson) {
    return degradedResult(null, 'RequestMissing', 'runtime-config-request request.json is missing');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    return degradedResult(
      null,
      'RequestInvalidJson',
      error instanceof Error ? error.message : 'request.json is invalid JSON',
    );
  }

  const raw = asRecord(parsed);
  if (!raw) {
    return degradedResult(null, 'RequestInvalidShape', 'request.json must contain an object');
  }

  const generation = observedGenerationFrom(raw);
  if (generation <= 0) {
    return degradedResult(raw, 'RequestInvalidGeneration', 'generation must be a positive number');
  }

  const requestedAt = raw.requestedAt;
  if (typeof requestedAt !== 'string' || Number.isNaN(new Date(requestedAt).getTime())) {
    return degradedResult(raw, 'RequestInvalidTimestamp', 'requestedAt must be an ISO timestamp');
  }

  const requestedByActions = stringArray(raw.requestedByActions);
  const rawTargets = stringArray(raw.targets);
  const targets = validTargetsFrom(raw);
  if (rawTargets.length !== targets.length) {
    return degradedResult(
      raw,
      'RequestInvalidTargets',
      'targets must contain only acl, processor, or transcoder',
    );
  }

  const mode = raw.mode;
  if (typeof mode !== 'string' || !VALID_MODES.has(mode as RuntimeConfigMode)) {
    return degradedResult(raw, 'RequestInvalidMode', 'mode must be shadow, enforce, or suspend');
  }

  return {
    ok: true,
    request: {
      generation,
      targets,
      requestedAt,
      requestedByActions,
      mode: mode as RuntimeConfigMode,
    },
  };
}
