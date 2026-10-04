import { CameraCalibrationDraftInputSchema } from '@veyviz/shared/dist/domain/camera-calibration';
import {
  DrawingRuleSetDraftSchema,
  DRAWING_INTENT_GEOMETRY,
  type DrawingRuleSetDraft,
  type DrawingAlertingIntent,
  type DrawingRulePredicate,
  type MeasurementKind,
} from '@veyviz/shared/dist/domain/measurement-v2';
import { stablePrefixedId, type CalibrationRoi } from './camera-calibration-mapper';

type IdFactory = () => string;
const randomId: IdFactory = () => crypto.randomUUID();

function firstCondition(
  intent: DrawingAlertingIntent,
  kind: MeasurementKind,
): DrawingRulePredicate {
  if (kind === 'occupancy') return { predicate: 'occupancy_count', comparison: 'gte', value: 25 };
  if (kind === 'queue_depth') return { predicate: 'queue_depth', comparison: 'gte', value: 10 };
  if (kind === 'dwell')
    return {
      predicate: 'individual_dwell',
      minimumSubjects: 1,
      minimumDwellSeconds: 30,
      minimumTrackConfidence: 0.7,
    };
  if (kind === 'restricted_presence')
    return { predicate: 'presence_count', comparison: 'gte', value: 1 };
  if (kind === 'lpr_recognition') return { predicate: 'lpr_policy_outcome', outcome: 'denied' };
  return {
    predicate: 'line_crossing_count',
    comparison: 'gte',
    value: 1,
    direction: intent === 'entry_line' ? 'in' : intent === 'exit_line' ? 'out' : 'either',
    rollingIntervalSeconds: 60,
  };
}

export function addDrawingRule(
  set: DrawingRuleSetDraft,
  geometry: CalibrationRoi,
  timezone: string,
  makeId: IdFactory = randomId,
  kind?: MeasurementKind,
  initialRuleId?: string,
): DrawingRuleSetDraft {
  if (geometry.intent === 'ignore_region') return set;
  const intent = (geometry.intent ??
    (geometry.type === 'line' ? 'passage_line' : 'count_zone')) as DrawingAlertingIntent;
  if (DRAWING_INTENT_GEOMETRY[intent] !== geometry.type)
    throw new Error('This intent cannot use the selected geometry');
  const measurementKind: MeasurementKind =
    kind ??
    (intent === 'queue_zone'
      ? 'queue_depth'
      : intent === 'dwell_zone'
        ? 'dwell'
        : intent === 'restricted_zone'
          ? 'restricted_presence'
          : intent === 'lpr_gate'
            ? 'lpr_recognition'
            : geometry.type === 'line'
              ? 'line_crossing'
              : 'occupancy');
  const measurementBindingId = `mb_${makeId()}`;
  const ruleId = initialRuleId ?? `rule_${makeId()}`;
  const additionalOnSameGeometry = set.bindings.some(
    (binding) => binding.geometryId === geometry.id,
  );
  return {
    schemaVersion: '2',
    bindings: [
      ...set.bindings,
      {
        measurementBindingId,
        geometryId: geometry.id,
        intent,
        measurementKind,
        objectClass: geometry.objectClass ?? (intent === 'lpr_gate' ? 'vehicle' : 'person'),
        requiredCapabilities: [],
        currentAnalyticsEnabled: !additionalOnSameGeometry,
        historyAnalyticsEnabled: !additionalOnSameGeometry,
        siteOccupancyContribution: false,
        freshnessThresholdSeconds: 30,
        enabled: true,
      },
    ],
    rules: [
      ...set.rules,
      {
        ruleId,
        geometryId: geometry.id,
        name: geometry.name ?? 'Rule',
        measurementBindingIds: [measurementBindingId],
        condition: { operator: 'all', predicates: [firstCondition(intent, measurementKind)] },
        schedule: { mode: 'always_active', timezone, windows: [] },
        episodePolicy: { clearDurationSeconds: 0, cooldownSeconds: 0, evidenceLossGraceSeconds: 0 },
        ...(geometry.alertTypeKey ? { alertTypeKey: geometry.alertTypeKey } : {}),
        enabled: geometry.enabled ?? true,
        reviewStatus: 'review_required',
      },
    ],
  };
}

export function createDrawingRuleSet(
  geometry: CalibrationRoi,
  timezone: string,
  makeId: IdFactory = randomId,
): DrawingRuleSetDraft {
  return addDrawingRule(
    { schemaVersion: '2', bindings: [], rules: [] },
    geometry,
    timezone,
    makeId,
    undefined,
    geometry.ruleId ?? stablePrefixedId('rule', geometry.id || geometry.name, 'rule'),
  );
}

export function duplicateDrawingRule(
  set: DrawingRuleSetDraft,
  ruleId: string,
  makeId: IdFactory = randomId,
): { ruleSet: DrawingRuleSetDraft; ruleId: string } {
  const source = set.rules.find((rule) => rule.ruleId === ruleId);
  if (!source) throw new Error('Select a rule before duplicating');
  const copy = structuredClone(source);
  copy.ruleId = `rule_${makeId()}`;
  copy.name = `${copy.name} copy`;
  copy.reviewStatus = 'review_required';
  delete copy.baseRevisionId;
  const copiedBindings = set.bindings
    .filter((binding) => source.measurementBindingIds.includes(binding.measurementBindingId))
    .map((binding) => ({
      ...structuredClone(binding),
      baseRevisionId: undefined,
      measurementBindingId: `mb_${makeId()}`,
    }));
  copy.measurementBindingIds = copiedBindings.map((binding) => binding.measurementBindingId);
  return {
    ruleSet: {
      schemaVersion: '2',
      bindings: [...set.bindings, ...copiedBindings],
      rules: [...set.rules, copy],
    },
    ruleId: copy.ruleId,
  };
}

export function duplicateDrawingGeometry(
  geometries: CalibrationRoi[],
  set: DrawingRuleSetDraft,
  geometryId: string,
  makeId: IdFactory = randomId,
) {
  const source = geometries.find((geometry) => geometry.id === geometryId);
  if (!source) throw new Error('Select a geometry before duplicating');
  const geometry: CalibrationRoi = {
    ...structuredClone(source),
    id: makeId(),
    ruleId: undefined,
    name: `${source.name ?? 'Shape'} copy`,
  };
  const ids = new Map<string, string>();
  const bindings = set.bindings
    .filter((binding) => binding.geometryId === geometryId)
    .map((binding) => {
      const id = `mb_${makeId()}`;
      ids.set(binding.measurementBindingId, id);
      return {
        ...structuredClone(binding),
        baseRevisionId: undefined,
        geometryId: geometry.id,
        measurementBindingId: id,
      };
    });
  const rules = set.rules
    .filter((rule) => rule.geometryId === geometryId)
    .map((rule) => ({
      ...structuredClone(rule),
      baseRevisionId: undefined,
      geometryId: geometry.id,
      ruleId: `rule_${makeId()}`,
      reviewStatus: 'review_required' as const,
      measurementBindingIds: rule.measurementBindingIds.map((id) => ids.get(id)!),
    }));
  geometry.ruleId = rules[0]?.ruleId;
  return {
    geometries: [...geometries, geometry],
    ruleSet: {
      schemaVersion: '2' as const,
      bindings: [...set.bindings, ...bindings],
      rules: [...set.rules, ...rules],
    },
    geometryId: geometry.id,
    ruleId: rules[0]?.ruleId ?? null,
  };
}

export function deleteDrawingRule(set: DrawingRuleSetDraft, ruleId: string): DrawingRuleSetDraft {
  const rules = set.rules.filter((rule) => rule.ruleId !== ruleId);
  const used = new Set(rules.flatMap((rule) => rule.measurementBindingIds));
  return {
    schemaVersion: '2',
    rules,
    bindings: set.bindings.filter((binding) => used.has(binding.measurementBindingId)),
  };
}

export function deleteDrawingGeometry(
  geometries: CalibrationRoi[],
  set: DrawingRuleSetDraft,
  geometryId: string,
) {
  return {
    geometries: geometries.filter((geometry) => geometry.id !== geometryId),
    ruleSet: {
      schemaVersion: '2' as const,
      bindings: set.bindings.filter((binding) => binding.geometryId !== geometryId),
      rules: set.rules.filter((rule) => rule.geometryId !== geometryId),
    },
  };
}

export function validateDrawingRuleSet(
  set: DrawingRuleSetDraft,
  geometries: CalibrationRoi[],
): DrawingRuleSetDraft {
  const parsed = DrawingRuleSetDraftSchema.parse(set);
  CameraCalibrationDraftInputSchema.parse({
    frame: { width: 1, height: 1 },
    drawingRuleSet: parsed,
    entranceLines: geometries
      .filter((geometry) => geometry.type === 'line')
      .map((geometry) => ({
        id: geometry.id,
        lineType: geometry.lineType ?? 'generic_counter',
        enterFrom: geometry.enterFrom ?? 'unknown',
        points: geometry.points,
      })),
    perimeterPolygons: geometries
      .filter((geometry) => geometry.type === 'polygon' && geometry.intent !== 'ignore_region')
      .map((geometry) => ({
        id: geometry.id,
        areaType: geometry.areaType ?? 'generic_zone',
        points: geometry.points,
      })),
    ignoreRegions: geometries
      .filter((geometry) => geometry.intent === 'ignore_region')
      .map((geometry) => ({ id: geometry.id, points: geometry.points })),
  });
  return parsed;
}
