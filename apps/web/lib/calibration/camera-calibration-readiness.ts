import type { CameraCalibrationReadiness, CameraCalibrationRuleReadiness, DrawingRuleSetDraft } from '@veyviz/shared';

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
  const data = state?.data;
  const version = data?.publishedCalibrationVersion;
  if (version === null) return null;
  const candidates = [data?.latestForPublished, data?.latest, ...(data?.items ?? [])];
  return (
    candidates.find(
      (item) => item && (version === undefined || item.calibrationVersion === version),
    ) ?? null
  );
}

export function publishedTopologyCursor(
  state: CameraCalibrationReadinessState | null,
  calibrationVersion: number | undefined,
) {
  const data = state?.data;
  const receipt = data?.latestForPublished;
  if (calibrationVersion == null || data?.publishedCalibrationVersion !== calibrationVersion ||
      receipt?.calibrationVersion !== calibrationVersion || !receipt.topologyCursor) return null;

  const cursor = receipt.topologyCursor;
  // Topology validates the publication cursor before accepting an application receipt.
  // Managed readback omits appliedAt until every current assignment is ready and applied.
  const verified = receipt.status === 'ready' && !!receipt.appliedAt &&
    /^\d+$/.test(cursor) && Number.isSafeInteger(Number(cursor));
  return { cursor, verified };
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

  const selectors = [
    'ruleId',
    'geometryId',
    'intent',
    'criteriaRevisionId',
    'criteriaHash',
  ] as const;
  const supplied = selectors.filter((key) => target[key]);
  if (!supplied.length) return null;
  return rules.find((rule) => supplied.every((key) => rule[key] === target[key])) ?? null;
}

export function pickPublishedMeasurementReadiness(
  readiness: CameraCalibrationReadiness | null,
  target: { geometryId: string; intent?: string; ruleId: string },
  published: DrawingRuleSetDraft | undefined,
) {
  const bindings = published?.bindings.filter(binding => binding.enabled &&
    binding.geometryId === target.geometryId && binding.intent === target.intent) ?? [];
  if (!bindings.length) {
    return [{ id: target.ruleId, objectClass: undefined, measurementKind: undefined,
      report: pickCameraCalibrationRuleReadiness(readiness, target) }];
  }
  return bindings.map(binding => {
    const { measurementBindingId: id, objectClass, measurementKind } = binding;
    const direct = pickCameraCalibrationRuleReadiness(readiness, { ...target, ruleId: id });
    const linked = published?.rules.filter(rule => rule.geometryId === target.geometryId &&
      rule.measurementBindingIds.includes(id)) ?? [];
    const linkedIds = new Set(linked.map(rule => rule.ruleId));
    const fallback = readiness?.ruleReadiness.find(report => linkedIds.has(report.ruleId) &&
      report.geometryId === target.geometryId && report.intent === target.intent);
    return { id, objectClass, measurementKind, report: direct ?? fallback ?? null };
  });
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
