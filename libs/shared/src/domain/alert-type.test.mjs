import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ALERT_TYPES, AlertTaxonomyEntrySchema, AlertTypeDefinitionSchema } from '../../dist/domain/alert-type.js';
import { AiRuleDwellCriteriaSchema } from '../../dist/domain/ai-rule-criteria.js';

test('taxonomy presentation is optional and preserves its persisted identity', () => {
  const legacy = DEFAULT_ALERT_TYPES[0];
  const definition = AlertTypeDefinitionSchema.parse({
    ...legacy, id: 'type-1', shortName: '  Watchlist  ', iconKey: 'shield-alert',
  });
  assert.equal(definition.shortName, 'Watchlist');
  assert.deepEqual(AlertTaxonomyEntrySchema.parse(definition), {
    id: 'type-1', key: legacy.key, label: legacy.label, shortName: 'Watchlist',
    iconKey: 'shield-alert', category: legacy.category, enabled: legacy.enabled,
    isDefault: legacy.isDefault,
  });
  assert.equal(Object.hasOwn(AlertTypeDefinitionSchema.parse(legacy), 'iconKey'), false);
});

test('taxonomy presentation rejects markup, unsafe icon keys and unbounded labels', () => {
  const schema = AlertTypeDefinitionSchema.partial();
  for (const iconKey of ['<svg/onload=alert(1)>', 'url(javascript:x)', 'a b', '../icon', '', 'A', 'a'.repeat(49)]) {
    assert.equal(schema.safeParse({ iconKey }).success, false, iconKey);
  }
  for (const shortName of ['', '  ', 'a'.repeat(33)]) {
    assert.equal(schema.safeParse({ shortName }).success, false);
  }
  assert.equal(schema.safeParse({ iconKey: 'a'.repeat(48), shortName: 'a'.repeat(32) }).success, true);
});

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
