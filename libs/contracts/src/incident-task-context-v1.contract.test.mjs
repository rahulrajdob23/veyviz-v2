import test from 'node:test';
import assert from 'node:assert/strict';
import { IncidentTaskOpeningSchema as opening, IncidentTaskContextBodySchema as context,
  IncidentTaskContextResultSchema as result, ResolveLedgerOpeningBodySchema as resolve } from '../dist/incident-task-context-v1.js';

const receipt = { version: 1, tenantId: 'tenant-a', incidentId: 'incident-a', siteId: 'site-a', registryId: 'cam-a',
  ruleId: 'rule-a', episodeId: 'episode-a', openingAlertId: 'alert-a', sourceEventId: 'event-a',
  openedAt: '2026-11-04T02:00:00.000Z', openingHash: 'a'.repeat(64), workspaceGeneration: 2 };

test('verified openings require exact bounded provenance and canonical owner time', () => {
  assert.deepEqual(opening.parse(receipt), receipt);
  for (const change of [{ openingHash: '' }, { workspaceGeneration: -1 }, { openedAt: '2026-11-04T02:00:00Z' },
    { openedAt: 'invalid' }, { tenantId: '' }, { tenantId: ' tenant-a' }, { snapshotUrl: 'private' }, { version: 2 }])
    assert.equal(opening.safeParse({ ...receipt, ...change }).success, false);
});

test('browser ensure cannot assert provenance, scope, workflow or actor identity', () => {
  const valid = { incidentId: 'incident-a', commandId: 'command-a' };
  assert.deepEqual(context.parse(valid), valid);
  for (const field of ['actorId', 'tenantId', 'opening', 'allowedCameraIds', 'eventId', 'workflowId', 'policyRevision'])
    assert.equal(context.safeParse({ ...valid, [field]: 'forged' }).success, false);
  assert.equal(resolve.safeParse({ incidentId: 'incident-a', allowedCameraIds: [] }).success, false);
});

test('safe configuration-required results retain old unavailable compatibility and disclose no identities', () => {
  for (const value of [{ available: false }, { available: false, reason: 'configuration_required' }, { available: true, eventId: 'event-a' }])
    assert.deepEqual(result.parse(value), value);
  for (const change of [{ policyId: 'hidden' }, { workflowId: 'hidden' }, { staffId: 'hidden' }, { reason: 'forbidden-camera' }])
    assert.equal(result.safeParse({ available: false, ...change }).success, false);
  assert.equal(result.safeParse({ available: true, eventId: 'event-a', accepted: true }).success, false);
});
