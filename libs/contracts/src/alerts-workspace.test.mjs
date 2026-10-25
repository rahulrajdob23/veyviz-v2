import assert from 'node:assert/strict';
import test from 'node:test';
import { AlertPreferencesPatchSchema, AlertSavedFiltersSchema, AlertTriageRequestSchema } from '../dist/alerts-workspace.js';

test('triage refuses browser actor and invalid versions', () => {
  const command = { targetStatus: 'resolved', expectedVersion: 0, idempotencyKey: 'attempt-1' };
  assert.deepEqual(AlertTriageRequestSchema.parse(command), command);
  assert.equal(AlertTriageRequestSchema.safeParse({ ...command, actorId: 'forged' }).success, false);
  assert.equal(AlertTriageRequestSchema.safeParse({ ...command, expectedVersion: -1 }).success, false);
});

test('saved views use rolling windows and explicit missing topology', () => {
  assert.equal(AlertSavedFiltersSchema.parse({}).windowMs, 7200000);
  assert.equal(AlertSavedFiltersSchema.safeParse({ from: 1, to: 2 }).success, false);
  assert.equal(AlertSavedFiltersSchema.safeParse({ topologyKind: 'zone' }).success, false);
  assert.equal(AlertSavedFiltersSchema.safeParse({ topologyKind: 'zone', topologyId: 'unassigned', topologyUnassigned: true }).success, true);
  assert.equal(AlertSavedFiltersSchema.safeParse({ topologyKind: 'zone', topologyId: 'real-zone', topologyUnassigned: true }).success, false);
});

test('preference mutations are bounded operations without supplied identity', () => {
  const command = { expectedRevision: 0, idempotencyKey: 'pin-1', operations: [{ op: 'pinType', type: 'intrusion' }] };
  assert.equal(AlertPreferencesPatchSchema.safeParse(command).success, true);
  assert.equal(AlertPreferencesPatchSchema.safeParse({ ...command, principalId: 'other-user' }).success, false);
  assert.equal(AlertPreferencesPatchSchema.safeParse({ ...command, operations: [] }).success, false);
});
