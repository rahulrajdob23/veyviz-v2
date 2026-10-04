import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ALERT_TYPES, AlertTypeDefinitionSchema } from '../../dist/domain/alert-type.js';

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
