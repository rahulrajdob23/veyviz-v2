import {
  CameraCalibrationValidationErrorSchema,
  type CameraCalibrationValidationError,
} from '@veyviz/shared/dist/domain/camera-calibration';
import {
  MEASUREMENT_V2_LIMITS,
  type DrawingRuleSetDraft,
  type DrawingRuntimeCapabilitiesV2,
} from '@veyviz/shared/dist/domain/measurement-v2';

// These codes belong to the owner, not the editor. Recompute them on save and
// publication; a previous outage must not require a human to clear an error.
const CODES = new Set([
  'drawing_handoff_disabled',
  'drawing_runtime_unavailable',
  'drawing_measurement_unsupported',
  'drawing_predicate_unsupported',
]);

function diagnosticPathIsValid(issue: CameraCalibrationValidationError) {
  const path = issue.path ?? [];
  const index = (value: string | undefined, bound: number) => value !== undefined && /^(0|[1-9][0-9]*)$/.test(value) && Number(value) < bound;
  if (path[0] !== 'drawingRuleSet') return false;
  if (issue.code === 'drawing_handoff_disabled' || issue.code === 'drawing_runtime_unavailable') return path.length === 1;
  if (issue.code === 'drawing_measurement_unsupported') return path.length === 4 && path[1] === 'bindings' && index(path[2], MEASUREMENT_V2_LIMITS.maxProjectionSetSize) && path[3] === 'measurementKind';
  return path.length === 6 && path[1] === 'rules' && index(path[2], MEASUREMENT_V2_LIMITS.maxProjectionSetSize) &&
    path[3] === 'condition' && path[4] === 'predicates' && index(path[5], MEASUREMENT_V2_LIMITS.maxRulePredicates);
}

export function replaceDrawingCommissioningDiagnostics(
  previous: readonly CameraCalibrationValidationError[] | undefined,
  current: readonly CameraCalibrationValidationError[],
): CameraCalibrationValidationError[] {
  return [...(previous ?? []).filter((issue) => !CODES.has(issue.code)), ...current];
}

/** Acquisition capability admission only. This is not detector, entitlement, or readiness proof. */
export function diagnoseDrawingCommissioning(
  set: DrawingRuleSetDraft,
  current: {
    tenantId: string;
    handoffEnabled: boolean;
    acquisitionAvailable?: boolean;
    capabilities: DrawingRuntimeCapabilitiesV2 | null;
  },
): CameraCalibrationValidationError[] {
  if (!current.handoffEnabled) return [{
    code: 'drawing_handoff_disabled', severity: 'error', path: ['drawingRuleSet'],
    message: 'Canonical Drawing handoff is disabled for this tenant. Keep the draft and enable a compatible runtime before publishing.',
  }];
  const capabilities = current.capabilities;
  if (!(current.acquisitionAvailable ?? capabilities?.available) || !capabilities || capabilities.tenantId !== current.tenantId) return [{
    code: 'drawing_runtime_unavailable', severity: 'error', path: ['drawingRuleSet'],
    message: 'Current evaluator capabilities are unavailable. The complete draft is saved; retry when the runtime owner is available.',
  }];
  const diagnostics: CameraCalibrationValidationError[] = [];
  set.bindings.forEach((binding, index) => {
    if (!capabilities.supportedMeasurementKinds.includes(binding.measurementKind)) diagnostics.push({
      code: 'drawing_measurement_unsupported', severity: binding.enabled ? 'error' : 'warning',
      path: ['drawingRuleSet', 'bindings', String(index), 'measurementKind'],
      message: `Measurement kind ${binding.measurementKind} is unsupported by the current evaluator. Use a compatible worker/configuration, or explicitly disable this binding before publishing.`,
    });
  });
  set.rules.forEach((rule, index) => rule.condition.predicates.forEach((predicate, predicateIndex) => {
    if (!(capabilities.supportedPredicates as readonly string[]).includes(predicate.predicate)) diagnostics.push({
      code: 'drawing_predicate_unsupported', severity: rule.enabled ? 'error' : 'warning',
      path: ['drawingRuleSet', 'rules', String(index), 'condition', 'predicates', String(predicateIndex)],
      message: `Incident predicate ${predicate.predicate} lacks supported execution evidence. Use a compatible worker/configuration, or explicitly disable this rule before publishing.`,
    });
  }));
  return diagnostics;
}

/** Only owner diagnostics from the capability gate may survive a rejected transaction. */
export function drawingCommissioningFailureDiagnostics(response: unknown): CameraCalibrationValidationError[] | null {
  if (!response || typeof response !== 'object') return null;
  const issues = (response as { commissioningDiagnostics?: unknown }).commissioningDiagnostics;
  if (!Array.isArray(issues) || !issues.length || issues.length > MEASUREMENT_V2_LIMITS.maxProjectionSetSize * (1 + MEASUREMENT_V2_LIMITS.maxRulePredicates)) return null;
  const diagnostics: CameraCalibrationValidationError[] = [];
  for (const issue of issues) {
    const parsed = CameraCalibrationValidationErrorSchema.safeParse(issue);
    if (!parsed.success || !CODES.has(parsed.data.code) || parsed.data.message.length > 400 || !diagnosticPathIsValid(parsed.data)) return null;
    diagnostics.push(parsed.data);
  }
  return diagnostics.some((issue) => issue.severity === 'error') ? diagnostics : null;
}
