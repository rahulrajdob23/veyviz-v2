import messages from '../../i18n/messages/en.json';
import { drawingOptionLabel } from './DrawingRuleSetEditor.presentation';
import { operatorTerm, resolveAlertDisplayLabel } from '@veyviz/shared/dist/domain/operator-presentation';

const labels = messages.drawingTool.canvas;

it('preserves configured code-like alert labels and uses safe missing-label and summary copy', () => {
  expect(resolveAlertDisplayLabel({ key: 'saved_disabled_type', configuredLabel: '  gate_rule_07  ', locale: 'en' }))
    .toBe('  gate_rule_07  ');
  expect(resolveAlertDisplayLabel({ key: 'missing_saved_type', locale: 'en' })).toBe('Alert type unavailable');
  expect(operatorTerm('security', 'en')).toBe('Security');
  expect(operatorTerm('critical', 'en')).toBe('Critical');
});

it('describes comparisons without changing the stored operators', () => {
  expect(['gte', 'gt', 'lte', 'lt', 'eq'].map(key => drawingOptionLabel(key, labels))).toEqual([
    'Greater than or equal to', 'Greater than', 'Less than or equal to', 'Less than', 'Equal to',
  ]);
});

it('distinguishes all six measurement kinds, including recognition from a policy outcome', () => {
  expect(['occupancy', 'queue_depth', 'line_crossing', 'dwell', 'restricted_presence', 'lpr_recognition']
    .map(key => drawingOptionLabel(key, labels))).toEqual([
      'Occupancy count', 'Queue depth', 'Line crossing count', 'Individual dwell', 'Presence count',
      'Number-plate recognition',
    ]);
});

it('labels direction, policy and object choices and hides unrecognized keys', () => {
  expect(['in', 'out', 'either', 'allowed', 'denied', 'unknown', 'person', 'vehicle', 'bag', 'any']
    .map(key => drawingOptionLabel(key, labels))).toEqual([
      'Inward', 'Outward', 'Either direction', 'Allowed', 'Denied', 'Unknown',
      'Person', 'Vehicle', 'Bag', 'Any object',
    ]);
  expect(drawingOptionLabel('private_future_key', labels)).toBe('Setting unavailable');
});
