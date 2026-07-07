import type { CameraCalibrationReadiness, CameraCalibrationRuleReadiness } from '@veyviz/shared';

export type CameraCalibrationReadinessState = {
  data?: {
    latest?: CameraCalibrationReadiness | null;
    latestForPublished?: CameraCalibrationReadiness | null;
    publishedCalibrationVersion?: number | null;
    items?: CameraCalibrationReadiness[];
  };
};

export type CameraCalibrationReadinessDisplay = {
  label: string;
  detail?: string;
  variant: 'default' | 'secondary' | 'outline' | 'destructive';
};

function formatTimestamp(value?: string) {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function titleCase(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function pickCameraCalibrationReadiness(
  state: CameraCalibrationReadinessState | null,
): CameraCalibrationReadiness | null {
  return state?.data?.latestForPublished ?? state?.data?.latest ?? null;
}

export function pickCameraCalibrationRuleReadiness(
  readiness: CameraCalibrationReadiness | null,
  target: {
    ruleId?: string;
    geometryId?: string;
    intent?: string;
    criteriaRevisionId?: string;
    criteriaHash?: string;
  },
): CameraCalibrationRuleReadiness | null {
  const rules = readiness?.ruleReadiness ?? [];
  if (!rules.length) return null;

  const criteriaHash = target.criteriaHash?.trim();
  if (criteriaHash) {
    const match = rules.find((rule) => rule.criteriaHash === criteriaHash);
    if (match) return match;
  }

  const criteriaRevisionId = target.criteriaRevisionId?.trim();
  if (criteriaRevisionId) {
    const match = rules.find((rule) => rule.criteriaRevisionId === criteriaRevisionId);
    if (match) return match;
  }

  const ruleId = target.ruleId?.trim();
  if (ruleId) {
    const match = rules.find((rule) => rule.ruleId === ruleId);
    if (match) return match;
  }

  const geometryId = target.geometryId?.trim();
  const intent = target.intent?.trim();
  if (geometryId && intent) {
    return rules.find((rule) => rule.geometryId === geometryId && rule.intent === intent) ?? null;
  }

  return null;
}

export function formatCameraCalibrationReadiness(
  readiness: CameraCalibrationReadiness | null,
): CameraCalibrationReadinessDisplay {
  if (!readiness) {
    return {
      label: 'AI readiness not reported yet',
      variant: 'outline',
    };
  }

  const status = readiness.status;
  const parts = [
    readiness.calibrationVersion ? `v${readiness.calibrationVersion}` : undefined,
    readiness.streamVariant,
    formatTimestamp(readiness.checkedAt),
    readiness.workerId ?? readiness.sourceSystem,
  ].filter((part): part is string => Boolean(part));
  const firstIssue =
    status === 'blocked' || status === 'error'
      ? readiness.errors?.find((issue) => issue.message)?.message
      : undefined;

  return {
    label: `AI readiness: ${titleCase(status)}`,
    detail: [parts.join(' · '), firstIssue].filter(Boolean).join(' · ') || undefined,
    variant:
      status === 'ready'
        ? 'default'
        : status === 'blocked' || status === 'error'
          ? 'destructive'
          : 'secondary',
  };
}
