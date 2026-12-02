import { DrawingRuleSetDraftSchema, type CameraCalibrationReadiness } from '@veyviz/shared';
const base: CameraCalibrationReadiness = {
  tenantId: 'tenant',
  siteId: 'site',
  agentId: 'agent',
  cameraId: 'camera',
  registryId: 'agent-camera',
  topologyCursor: '1',
  receivedAt: '2026-04-27T10:40:00.000Z',
  checkedAt: '2026-04-27T10:40:00.000Z',
  status: 'ready',
  calibrationVersion: 7,
  streamVariant: 'hd_ai',
  errors: [],
  warnings: [],
  ruleReadiness: [],
};
import {
  formatCameraCalibrationReadiness,
  pickCameraCalibrationReadiness,
  pickCameraCalibrationRuleReadiness,
  pickPublishedMeasurementReadiness,
  publishedTopologyCursor,
} from './camera-calibration-readiness';

describe('camera calibration readiness UI helpers', () => {
  it('confirms a cursor only from current, ready application evidence', () => {
    const applied = { ...base, appliedAt: base.checkedAt };
    const current = (receipt: CameraCalibrationReadiness, version = 7) => ({
      data: { latestForPublished: receipt, publishedCalibrationVersion: version },
    });
    expect(publishedTopologyCursor(current(applied), 7)).toEqual({ cursor: '1', verified: true });
    expect(publishedTopologyCursor(current(base), 7)).toEqual({ cursor: '1', verified: false });
    expect(publishedTopologyCursor(current({ ...applied, status: 'stale' }), 7)?.verified).toBe(false);
    expect(publishedTopologyCursor(current({ ...applied, topologyCursor: 'incorrect' }), 7)?.verified).toBe(false);
    expect(publishedTopologyCursor(current(applied), 8)).toBeNull();
    expect(publishedTopologyCursor(current(applied, 6), 7)).toBeNull();
  });

  it('formats a ready status with version, stream, worker, and timestamp', () => {
    const display = formatCameraCalibrationReadiness({
      ...base,
      status: 'ready',
      calibrationVersion: 7,
      streamVariant: 'hd_ai',
      checkedAt: '2026-04-27T10:40:00.000Z',
      workerId: 'vendor-ai-worker-1',
      sourceSystem: 'vendor-ai',
      errors: [],
      warnings: [],
    });

    expect(display.label).toBe('AI readiness: Ready');
    expect(display.detail).toContain('v7');
    expect(display.detail).toContain('hd_ai');
    expect(display.detail).toContain('vendor-ai-worker-1');
  });

  it('formats blocked status with the first error message', () => {
    const display = formatCameraCalibrationReadiness({
      ...base,
      status: 'blocked',
      calibrationVersion: null,
      streamVariant: 'hd_ai',
      checkedAt: '2026-04-27T10:40:00.000Z',
      errors: [
        {
          code: 'missing_published_entrance_line',
          field: 'calibration.entranceLines',
          message: 'No enabled published entrance line exists for this camera.',
        },
      ],
      warnings: [],
    });

    expect(display.label).toBe('AI readiness: Blocked');
    expect(display.detail).toContain('No enabled published entrance line exists');
  });

  it('formats the no-report state', () => {
    const display = formatCameraCalibrationReadiness(null);

    expect(display.label).toBe('AI readiness not reported yet');
    expect(display.detail).toBeUndefined();
  });

  it('prefers the readiness record for the published calibration when present', () => {
    const readiness = pickCameraCalibrationReadiness({
      data: {
        latest: { ...base, status: 'stale', calibrationVersion: 6, streamVariant: 'hd_ai' },
        latestForPublished: {
          ...base,
          status: 'ready',
          calibrationVersion: 7,
          streamVariant: 'hd_ai',
        },
      },
    });

    expect(readiness?.status).toBe('ready');
    expect(readiness?.calibrationVersion).toBe(7);
  });

  it('selects per-rule readiness by criteria hash before falling back to rule id', () => {
    const readiness: CameraCalibrationReadiness = {
      ...base,
      status: 'ready',
      calibrationVersion: 7,
      streamVariant: 'hd_ai',
      checkedAt: '2026-04-27T10:40:00.000Z',
      errors: [],
      warnings: [],
      ruleReadiness: [
        {
          ruleId: 'rule_queue_1',
          geometryId: 'cal_poly_queue_1',
          intent: 'queue_zone',
          status: 'blocked',
          criteriaRevisionId: 'crit-queue-old',
          criteriaHash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          supportedMetricKinds: ['queue_depth'],
          errors: [],
          warnings: [],
        },
        {
          ruleId: 'rule_queue_1',
          geometryId: 'cal_poly_queue_1',
          intent: 'queue_zone',
          status: 'ready',
          criteriaRevisionId: 'crit-queue-current',
          criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          supportedMetricKinds: ['queue_depth'],
          errors: [],
          warnings: [],
        },
      ],
    };

    expect(
      pickCameraCalibrationRuleReadiness(readiness, {
        ruleId: 'rule_queue_1',
        criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      })?.status,
    ).toBe('ready');
  });
});

describe('replacement and source identity safety', () => {
  it('matches each issued measurement separately without promoting an unrelated rule report', () => {
    const target = { geometryId: 'zone-1', intent: 'count_zone', ruleId: 'legacy-rule' };
    const issued = DrawingRuleSetDraftSchema.parse({ schemaVersion: '2', rules: [], bindings: [
      { measurementBindingId: 'count-person', geometryId: target.geometryId, intent: target.intent,
        measurementKind: 'occupancy', objectClass: 'person', freshnessThresholdSeconds: 30 },
      { measurementBindingId: 'count-vehicle', geometryId: target.geometryId, intent: target.intent,
        measurementKind: 'occupancy', objectClass: 'vehicle', freshnessThresholdSeconds: 30 },
    ] });
    const personReport = { ruleId: 'count-person', geometryId: target.geometryId, intent: 'count_zone' as const,
      status: 'ready' as const, supportedMetricKinds: ['count' as const], errors: [], warnings: [] };
    const readiness = { ...base, ruleReadiness: [personReport, { ...personReport, ruleId: target.ruleId }] };

    expect(pickPublishedMeasurementReadiness(readiness, target, issued)).toEqual([
      { id: 'count-person', objectClass: 'person', measurementKind: 'occupancy', report: personReport },
      { id: 'count-vehicle', objectClass: 'vehicle', measurementKind: 'occupancy', report: null },
    ]);
    expect(pickPublishedMeasurementReadiness(readiness, target, undefined)[0]?.report?.ruleId).toBe(target.ruleId);
  });

  it('does not use an older ready report as readiness for the new published version', () => {
    expect(
      pickCameraCalibrationReadiness({
        data: {
          publishedCalibrationVersion: 8,
          latestForPublished: null,
          latest: { ...base, status: 'ready', calibrationVersion: 7, streamVariant: 'hd_ai' },
        },
      }),
    ).toBeNull();
  });
  it('does not fall back to a matching rule when geometry or criteria disagree', () => {
    const readiness: CameraCalibrationReadiness = {
      ...base,
      status: 'ready',
      calibrationVersion: 7,
      ruleReadiness: [
        {
          ruleId: 'rule-a',
          geometryId: 'door-a',
          intent: 'entry_line',
          criteriaHash: 'old',
          supportedMetricKinds: [],
          errors: [],
          warnings: [],
          status: 'ready',
        },
      ],
    };
    expect(
      pickCameraCalibrationRuleReadiness(readiness as never, {
        ruleId: 'rule-a',
        geometryId: 'door-b',
      }),
    ).toBeNull();
    expect(
      pickCameraCalibrationRuleReadiness(readiness as never, {
        ruleId: 'rule-a',
        criteriaHash: 'new',
      }),
    ).toBeNull();
  });
});
