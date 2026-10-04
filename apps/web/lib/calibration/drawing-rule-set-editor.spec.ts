import { CameraCalibrationDraftInputSchema } from '@veyviz/shared/dist/domain/camera-calibration';
import {
  addDrawingRule,
  duplicateDrawingGeometry,
  deleteDrawingGeometry,
  deleteDrawingRule,
  createDrawingRuleSet,
  validateDrawingRuleSet,
} from './drawing-rule-set-editor';
import type { CalibrationRoi } from './camera-calibration-mapper';

describe('whole Drawing draft authoring', () => {
  const geometry: CalibrationRoi = {
    id: 'shared-area',
    type: 'polygon',
    name: 'Shared area',
    intent: 'queue_zone',
    points: [
      { x: 0.1, y: 0.1 },
      { x: 0.8, y: 0.1 },
      { x: 0.8, y: 0.8 },
    ],
  };
  const ids = () => {
    let next = 0;
    return () => `stable-${++next}`;
  };

  it('authors independent queue and crowd rules on one authoritative geometry and round-trips all fields', () => {
    const makeId = ids();
    let set = createDrawingRuleSet(geometry, 'Asia/Kolkata', makeId);
    set = addDrawingRule(set, geometry, 'Asia/Kolkata', makeId, 'occupancy');
    expect(set.rules).toHaveLength(2);
    expect(set.rules[0].geometryId).toBe(set.rules[1].geometryId);
    expect(set.rules[0].ruleId).not.toBe(set.rules[1].ruleId);
    set.rules[0].condition.predicates[0] = {
      predicate: 'queue_depth',
      comparison: 'gte',
      value: 11,
    };
    set.rules[1].condition.predicates[0] = {
      predicate: 'occupancy_count',
      comparison: 'gt',
      value: 22,
    };
    set.rules[1].name = 'Independent crowd';
    set.rules[1].alertTypeKey = 'type-crowd';
    set.rules[1].schedule = {
      mode: 'windows',
      timezone: 'Asia/Dubai',
      windows: [{ days: ['fri'], startMinuteOfDay: 600, endMinuteOfDay: 720 }],
    };
    set.rules[1].episodePolicy = {
      clearDurationSeconds: 15,
      cooldownSeconds: 45,
      evidenceLossGraceSeconds: 8,
    };
    set.rules[1].severityOverride = 'critical';
    set.rules[1].reviewStatus = 'review_required';
    set.bindings[1].historyAnalyticsEnabled = false;
    set.bindings[1].siteOccupancyContribution = false;
    expect(validateDrawingRuleSet(set, [geometry])).toEqual(set);
    const saved = CameraCalibrationDraftInputSchema.parse({
      frame: { width: 640, height: 360 },
      perimeterPolygons: [
        { id: geometry.id, name: geometry.name, areaType: 'queue', points: geometry.points },
      ],
      drawingRuleSet: set,
    });
    expect(saved.perimeterPolygons).toHaveLength(1);
    expect(saved.drawingRuleSet).toEqual(set);
  });

  it('duplicates a geometry with new dependent IDs; deletes a rule independently or the whole dependency set', () => {
    const makeId = ids();
    const set = addDrawingRule(
      createDrawingRuleSet(geometry, 'UTC', makeId),
      geometry,
      'UTC',
      makeId,
      'occupancy',
    );
    const duplicated = duplicateDrawingGeometry([geometry], set, geometry.id, makeId);
    expect(duplicated.geometries).toHaveLength(2);
    expect(duplicated.ruleSet.rules).toHaveLength(4);
    expect(new Set(duplicated.ruleSet.rules.map((rule) => rule.ruleId)).size).toBe(4);
    expect(
      duplicated.ruleSet.rules.slice(2).every((rule) => rule.geometryId === duplicated.geometryId),
    ).toBe(true);
    expect(duplicated.geometries[1].points).not.toBe(geometry.points);
    const remaining = deleteDrawingRule(set, set.rules[1].ruleId);
    expect(remaining.rules).toHaveLength(1);
    expect(remaining.bindings).toHaveLength(1);
    const deleted = deleteDrawingGeometry(duplicated.geometries, duplicated.ruleSet, geometry.id);
    expect(deleted.geometries).toHaveLength(1);
    expect(deleted.ruleSet.rules).toHaveLength(2);
    expect(
      deleted.ruleSet.bindings.every((binding) => binding.geometryId === duplicated.geometryId),
    ).toBe(true);
  });

  it('rejects incomplete authored values without replacing them with valid defaults', () => {
    const set = createDrawingRuleSet(geometry, 'UTC', ids());
    set.rules[0].name = '';
    expect(() => validateDrawingRuleSet(set, [geometry])).toThrow();
    expect(set.rules[0].name).toBe('');
  });
});
