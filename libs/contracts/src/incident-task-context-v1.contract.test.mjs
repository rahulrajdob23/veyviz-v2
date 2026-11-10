import test from 'node:test';
import assert from 'node:assert/strict';
import { IncidentTaskOpeningSchema as opening, IncidentTaskContextBodySchema as context,
  IncidentTaskContextResultSchema as result, ResolveLedgerOpeningBodySchema as resolve,
  IncidentTaskCommittedTransitionSchema as committed } from '../dist/incident-task-context-v1.js';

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

test('existing-task proof requires a committed transition identity and its canonical opening', () => {
  const opening = { ruleId: 'rule-a', episodeId: 'episode-a', registryId: 'cam-a',
    openingAlertId: 'alert-a', sourceEventId: 'source-a' };
  const proof = { tenantId: 'tenant-a', factId: 'fact-a', incidentId: 'incident-a', cameraId: 'cam-a',
    opening, eventId: 'ledger-event-a', sourceEventIds: ['source-a'], taskVersion: 2,
    eventType: 'operations.ledger.task.transition.v1', actorId: 'staff-a', occurredAt: 1,
    action: 'assign', evidenceRefs: {}, taskTransition: { taskCycleId: 'cycle-a', commandId: 'command-a' } };
  assert.deepEqual(committed.parse(proof), proof);
  assert.equal(committed.safeParse({ ...proof, cameraId: 'legacy-id', registryId: 'cam-a' }).success, true);
  for (const change of [{ taskTransition: undefined }, { taskTransition: { taskCycleId: 'cycle-a' } },
    { taskTransition: { ...proof.taskTransition, ownerId: 'forged' } },
    { taskVersion: 0 }, { taskVersion: 1.5 }, { taskVersion: Number.MAX_SAFE_INTEGER + 1 },
    { occurredAt: -1 }, { occurredAt: 1.5 }, { registryId: '' },
    { sourceEventIds: ['foreign'] }, { sourceEventIds: Array(101).fill('source-a') },
    { registryId: 'foreign' }, { cameraId: 'foreign' }, { action: 'overdue' },
    { eventType: 'operations.ledger.action.overdue.v1' }, { deadline: {} }, { ownerId: 'forged' },
    { opening: { ...opening, openingHash: 'a'.repeat(64) } }])
    assert.equal(committed.safeParse({ ...proof, ...change }).success, false);
});

test('v2 status is a scoped snapshot and public request cannot supply owner authority',async()=>{
 const {IncidentTaskStatusV2BodySchema:body,IncidentTaskStatusV2ResultSchema:status}=await import('../dist/incident-task-context-v1.js');
 const input={incidentId:'incident',commandId:'command'};
 assert.equal(body.safeParse(input).success,true);
 for(const key of ['actorId','roles','tenantId','eventId','allowedCameraIds'])assert.equal(body.safeParse({...input,[key]:'forged'}).success,false);
 const value={available:true,tenantId:'tenant',eventId:'event',siteId:'site',registryId:'camera',expectedPolicyRevision:'current-revision',task:{cycleId:'cycle',eventVersion:2,state:'accepted',assigneeId:'person',workflowId:'workflow',policyRevision:'revision'},actions:[{action:'attend',evidenceRefs:{}}]};
 assert.equal(status.safeParse(value).success,true);
 for(const key of ['snapshotObjectId','clipObjectId','recordingId'])for(const id of [' leading','trailing ','line\nbreak'])assert.equal(status.safeParse({...value,actions:[{action:'attend',evidenceRefs:{[key]:id}}]}).success,false);
 assert.equal(status.parse({...value,actions:[{action:'attend',evidenceRefs:{snapshotObjectId:'tenant/object'}}]}).actions[0].evidenceRefs.snapshotObjectId,'tenant/object');
 for(const bad of [{...value,tenantId:''},{...value,task:{...value.task,eventVersion:0}},{...value,task:{...value.task,cycleId:''}},{...value,actions:[...value.actions,...value.actions]},{...value,privateText:'leak'}])assert.equal(status.safeParse(bad).success,false);
});
