import { drawingValidationMessage } from './DrawingRuleSetEditor.validation';

const labels = { ruleName: 'Rule name', minimumConfidence: 'Minimum confidence', measurement: 'Measurement binding', ruleSetTitle: 'Rules and shared shapes' };
it('uses visible field names and numeric corrections instead of schema text', () => {
  const result = drawingValidationMessage({ path: ['rules', 2, 'condition', 'predicates', 0, 'minimumConfidence'], code: 'too_big', type: 'number', maximum: 1, inclusive: true, message: 'INTERNAL_SCHEMA_DETAIL' }, labels);
  expect(result).toBe('Minimum confidence: Enter a value no greater than 1.');
  expect(result).not.toContain('rules.2');
  expect(result).not.toContain('INTERNAL_SCHEMA_DETAIL');
});
it('gives an actionable correction for binding mismatches and safe unknown errors', () => {
  expect(drawingValidationMessage({ path: ['rules', 0, 'measurementBindingIds', 0], code: 'custom', message: 'Rule requires a compatible binding on its geometry' }, labels)).toMatch(/Measurement binding: Select a measurement kind/);
  expect(drawingValidationMessage({ path: ['private_field'], message: 'private server details' }, labels, 'ar')).toMatch(/راجع/);
  expect(drawingValidationMessage({ path: ['private_field'], message: 'private server details' }, labels)).not.toContain('private');
});
