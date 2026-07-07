import type { AnalyticsCalibrationCorrelation } from '@veyviz/shared';

type AnalyticsCorrelationSource = AnalyticsCalibrationCorrelation & {
  calibrationCorrelation?: AnalyticsCalibrationCorrelation | null;
};

const CORRELATION_KEYS: Array<keyof AnalyticsCalibrationCorrelation> = [
  'registryId',
  'calibrationVersion',
  'topologyCursor',
  'lineId',
  'lineCalibrationId',
  'polygonId',
  'polygonCalibrationId',
  'matchedPolygonCalibrationIds',
  'primaryPolygonCalibrationId',
  'ignoreRegionIds',
  'sourceEventId',
  'eventId',
];

export function extractAnalyticsCalibrationCorrelation(
  source: AnalyticsCorrelationSource | null | undefined,
): AnalyticsCalibrationCorrelation | null {
  if (!source) return null;
  const nested =
    source.calibrationCorrelation && typeof source.calibrationCorrelation === 'object'
      ? source.calibrationCorrelation
      : {};
  const result: Partial<AnalyticsCalibrationCorrelation> = {};

  for (const key of CORRELATION_KEYS) {
    const value = nested[key] ?? source[key];
    if (Array.isArray(value)) {
      if (value.length > 0) {
        (result as Record<string, unknown>)[key] = value;
      }
      continue;
    }
    if (value !== undefined && value !== null && String(value).trim().length > 0) {
      (result as Record<string, unknown>)[key] = value;
    }
  }

  return Object.keys(result).length > 0 ? (result as AnalyticsCalibrationCorrelation) : null;
}

export function formatAnalyticsCalibrationCorrelation(
  correlation: AnalyticsCalibrationCorrelation | null | undefined,
): string[] {
  if (!correlation) return [];
  const labels: string[] = [];

  if (correlation.calibrationVersion !== undefined) {
    labels.push(`Cal v${correlation.calibrationVersion}`);
  }

  const line = correlation.lineCalibrationId ?? correlation.lineId;
  if (line) {
    labels.push(`Line ${line}`);
  }

  const polygon =
    correlation.primaryPolygonCalibrationId ??
    correlation.polygonCalibrationId ??
    correlation.polygonId ??
    correlation.matchedPolygonCalibrationIds?.[0];
  if (polygon) {
    labels.push(`Polygon ${polygon}`);
  }

  if (correlation.topologyCursor) {
    labels.push(`Cursor ${correlation.topologyCursor}`);
  }

  return labels;
}
