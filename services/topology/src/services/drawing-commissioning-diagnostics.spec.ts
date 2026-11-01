import { CameraCalibrationValidationErrorSchema } from '@veyviz/shared/dist/domain/camera-calibration';
import { DrawingRuleSetDraftSchema, type DrawingRuntimeCapabilitiesV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import {
  diagnoseDrawingCommissioning,
  drawingCommissioningFailureDiagnostics,
  replaceDrawingCommissioningDiagnostics,
} from './drawing-commissioning-diagnostics';

const capabilities: DrawingRuntimeCapabilitiesV2 = {
  schemaVersion: 2, tenantId: 'tenant', evaluatorVersion: 'scalar-v2-1', available: true,
  supportedMeasurementKinds: ['queue_depth'], supportedPredicates: ['queue_depth'],
};
function set() {
  const binding = {
    measurementBindingId: 'queue', geometryId: 'area', measurementKind: 'queue_depth',
    intent: 'queue_zone', objectClass: 'person', requiredCapabilities: [],
    currentAnalyticsEnabled: true, historyAnalyticsEnabled: true, siteOccupancyContribution: false,
    freshnessThresholdSeconds: 30, enabled: true,
  };
  return DrawingRuleSetDraftSchema.parse({
    schemaVersion: '2', bindings: [binding, { ...binding, measurementBindingId: 'occupancy', measurementKind: 'occupancy' }],
    rules: [{ ruleId: 'queue-rule', name: 'Queue', geometryId: 'area', measurementBindingIds: ['queue'],
      condition: { operator: 'all', predicates: [{ predicate: 'queue_depth', comparison: 'gte', value: 12 }] },
      schedule: { mode: 'always_active', timezone: 'UTC', windows: [] },
      episodePolicy: { clearDurationSeconds: 0, cooldownSeconds: 0, evidenceLossGraceSeconds: 0 },
      enabled: true, reviewStatus: 'approved' }],
  });
}

describe('Drawing commissioning diagnostics', () => {
  it('keeps a supported sibling unchanged while the enabled unsupported sibling blocks the whole edit', () => {
    const draft = set(), before = JSON.stringify(draft);
    const diagnostics = diagnoseDrawingCommissioning(draft, { tenantId: 'tenant', handoffEnabled: true, capabilities });
    expect(diagnostics).toEqual([expect.objectContaining({ code: 'drawing_measurement_unsupported', severity: 'error',
      path: ['drawingRuleSet', 'bindings', '1', 'measurementKind'] })]);
    expect(JSON.stringify(draft)).toBe(before);
    expect(draft.bindings.map((binding) => binding.enabled)).toEqual([true, true]);
    expect(diagnostics.every((issue) => CameraCalibrationValidationErrorSchema.safeParse(issue).success)).toBe(true);
  });

  it('requires explicit disablement or current support; never infers readiness from capability availability', () => {
    const draft = set();
    draft.bindings[1].enabled = false;
    expect(diagnoseDrawingCommissioning(draft, { tenantId: 'tenant', handoffEnabled: true, capabilities }))
      .toEqual([expect.objectContaining({ severity: 'warning', code: 'drawing_measurement_unsupported' })]);
    draft.bindings[1].enabled = true;
    const supported = { ...capabilities, supportedMeasurementKinds: ['queue_depth', 'occupancy'] as DrawingRuntimeCapabilitiesV2['supportedMeasurementKinds'] };
    expect(diagnoseDrawingCommissioning(draft, { tenantId: 'tenant', handoffEnabled: true, capabilities: supported })).toEqual([]);
    expect(Object.keys(supported)).not.toContain('ready');
  });

  it('reports the exact unsupported predicate without removing the rule or its binding', () => {
    const draft = set();
    draft.rules[0].condition.predicates = [{ predicate: 'occupancy_count', comparison: 'gte', value: 3 }];
    const diagnostics = diagnoseDrawingCommissioning(draft, { tenantId: 'tenant', handoffEnabled: true, capabilities });
    expect(diagnostics).toContainEqual(expect.objectContaining({ code: 'drawing_predicate_unsupported', severity: 'error',
      path: ['drawingRuleSet', 'rules', '0', 'condition', 'predicates', '0'] }));
    expect(draft.rules[0].enabled).toBe(true);
  });

  it.each([null, { ...capabilities, available: false }, { ...capabilities, tenantId: 'foreign' }])(
    'fails closed when current tenant evaluator proof is missing, unavailable, or mismatched', (current) => {
      expect(diagnoseDrawingCommissioning(set(), { tenantId: 'tenant', handoffEnabled: true, capabilities: current }))
        .toEqual([expect.objectContaining({ code: 'drawing_runtime_unavailable', severity: 'error' })]);
    },
  );

  it('does not substitute capability availability for an enabled tenant handoff', () => {
    expect(diagnoseDrawingCommissioning(set(), { tenantId: 'tenant', handoffEnabled: false, capabilities }))
      .toEqual([expect.objectContaining({ code: 'drawing_handoff_disabled', severity: 'error' })]);
  });

  it('replaces only owner diagnostics on recovery and preserves editor validation errors', () => {
    const editor = CameraCalibrationValidationErrorSchema.parse({ code: 'geometry_overlap', message: 'Review geometry', path: ['perimeterPolygons', '0'] });
    const old = diagnoseDrawingCommissioning(set(), { tenantId: 'tenant', handoffEnabled: true, capabilities: null });
    expect(replaceDrawingCommissioningDiagnostics([editor, ...old], [])).toEqual([editor]);
    expect(old).toHaveLength(1);
  });

  it('accepts only strict reserved diagnostics from the owner capability failure', () => {
    const diagnostics = diagnoseDrawingCommissioning(set(), { tenantId: 'tenant', handoffEnabled: true, capabilities: null });
    expect(drawingCommissioningFailureDiagnostics({ commissioningDiagnostics: diagnostics })).toEqual(diagnostics);
    for (const commissioningDiagnostics of [[], [{ ...diagnostics[0], secret: 'never persist' }], [{ ...diagnostics[0], code: 'foreign_error' }], [{ ...diagnostics[0], severity: 'warning' }], [{ ...diagnostics[0], message: 'x'.repeat(401) }], [{ ...diagnostics[0], path: ['x'.repeat(33)] }]]) {
      expect(drawingCommissioningFailureDiagnostics({ commissioningDiagnostics })).toBeNull();
    }
    expect(drawingCommissioningFailureDiagnostics('raw transport error')).toBeNull();
  });
});
