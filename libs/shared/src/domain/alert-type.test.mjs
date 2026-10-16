import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ALERT_TYPES, AlertTypeDefinitionSchema } from '../../dist/domain/alert-type.js';
import { AiRuleDwellCriteriaSchema } from '../../dist/domain/ai-rule-criteria.js';

test('every shipped Alert Type satisfies the public definition contract', () => {
  for (const definition of DEFAULT_ALERT_TYPES) {
    const result = AlertTypeDefinitionSchema.safeParse(definition);
    assert.equal(result.success, true, `${definition.key}: ${result.success ? '' : result.error.message}`);
  }
});

test('dwell duration is not a default severity score threshold', () => {
  const dwell = DEFAULT_ALERT_TYPES.find(type => type.key === 'ai_rule_dwell_threshold');
  assert.ok(dwell);
  assert.equal(dwell.thresholds, undefined);
  assert.equal(dwell.defaultSeverity, 'medium');
  assert.equal(dwell.notifications, undefined);
  assert.deepEqual(
    AiRuleDwellCriteriaSchema.pick({ dwellThresholdSeconds: true }).parse({ dwellThresholdSeconds: 300 }),
    { dwellThresholdSeconds: 300 },
  );
  assert.equal(AlertTypeDefinitionSchema.safeParse({
    ...dwell, thresholds: { low: 0, medium: 60, high: 300 },
  }).success, false);
});

test('visit escalation ships its exact owner taxonomy without asserting authority notification', () => {
  const escalation = DEFAULT_ALERT_TYPES.filter(type => type.key === 'lpr_visit_escalated');
  assert.equal(escalation.length, 1);
  assert.deepEqual(AlertTypeDefinitionSchema.parse(escalation[0]), {
    key: 'lpr_visit_escalated', label: 'Vehicle visit escalated', category: 'suspicious',
    defaultSeverity: 'high', description: 'Operator escalated a vehicle visit for response in the LPR workflow.',
    isDefault: true, enabled: true,
  });
  assert.equal(DEFAULT_ALERT_TYPES.filter(type => type.key === 'lpr_authority_flagged').length, 1);
  assert.notEqual(escalation[0].label, DEFAULT_ALERT_TYPES.find(type => type.key === 'lpr_authority_flagged').label);
});
