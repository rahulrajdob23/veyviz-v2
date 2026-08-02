'use client';

import {
  extractAnalyticsCalibrationCorrelation,
  formatAnalyticsCalibrationCorrelation,
} from '@/lib/analytics-calibration-correlation';
import type { AnalyticsCalibrationCorrelation } from '@veyviz/shared';

/**
 * The calibration provenance chips shown under a camera row. Analytics and Inventory each carried
 * a byte-identical copy of this; they must stay identical, because an operator comparing the two
 * screens is checking whether the same camera reports the same calibration.
 */
export function CalibrationCorrelationLine({
  source,
}: {
  source:
    | (AnalyticsCalibrationCorrelation & {
        calibrationCorrelation?: AnalyticsCalibrationCorrelation | null;
      })
    | null
    | undefined;
}) {
  const labels = formatAnalyticsCalibrationCorrelation(
    extractAnalyticsCalibrationCorrelation(source),
  );
  if (labels.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {labels.map((label) => (
        <span
          key={label}
          className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 font-mono text-[10px]"
        >
          {label}
        </span>
      ))}
    </div>
  );
}
