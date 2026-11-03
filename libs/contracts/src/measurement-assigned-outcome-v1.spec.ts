import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MeasurementAssignedBindingOutcomeSchema, MeasurementAssignedOutcomeBaseSchema } from './measurement-assigned-outcome-v1';

test('binding outcomes distinguish current application from retained history and no application', () => {
  for (const status of ['current_applied', 'history_only', 'not_applied'])
    assert.equal(MeasurementAssignedBindingOutcomeSchema.safeParse({ measurementBindingId: 'binding', status, workGeneration: 2 }).success, true);
  for (const invalid of ['buffered', 'committed', 'accepted', 'advanced'])
    assert.equal(MeasurementAssignedBindingOutcomeSchema.safeParse({ measurementBindingId: 'binding', status: invalid }).success, false);
});

test('a committed response has one strict outcome per binding, bounded by the authorized bundle', () => {
  const binding = { measurementBindingId: 'binding', status: 'current_applied' };
  const data = { receipt: { eventId: 'event', result: 'accepted' }, bindings: [binding] };
  assert.equal(MeasurementAssignedOutcomeBaseSchema.safeParse({ data }).success, true);
  for (const bindings of [[binding, binding], [{ ...binding, isLive: true }],
    Array.from({ length: 129 }, (_, i) => ({ ...binding, measurementBindingId: `binding-${i}` }))])
    assert.equal(MeasurementAssignedOutcomeBaseSchema.safeParse({ data: { ...data, bindings } }).success, false);
  assert.equal(MeasurementAssignedOutcomeBaseSchema.safeParse({ data, internalToken: 'not-response-data' }).success, false);
});
