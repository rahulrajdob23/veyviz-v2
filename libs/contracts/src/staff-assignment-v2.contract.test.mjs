import test from 'node:test';
import assert from 'node:assert/strict';
import {StaffTaskAssignPayloadSchema as Legacy,StaffTaskAssignV2PayloadSchema as Assign,
  StaffTaskAssignmentReadPayloadSchema as Read,StaffTaskAssignmentReadResultSchema as Receipt} from '../dist/staff-follow-up-v1.js';
const opening={incidentId:'incident',siteId:'site',registryId:'camera',ruleId:'alerts-rule',episodeId:'episode',openingAlertId:'opening',sourceEventId:'source'};
const body={decisionId:'decision',opening,workflowId:'workflow',revision:'revision',ownerId:'staff'};
const envelope={tenantId:'tenant',internalToken:'contract-fixture-only'};
test('v2 freezes canonical opening identity while preserving the v1 wire shape',()=>{
  assert.deepEqual(Assign.parse({...envelope,version:2,body}),{...envelope,version:2,body});
  const legacy={...envelope,body:{decisionId:'decision',registryId:'camera',sourceEventId:'source',workflowId:'workflow',revision:'revision',ownerId:'staff'}};
  assert.deepEqual(Legacy.parse(legacy),legacy);assert.equal(Legacy.safeParse({...envelope,version:2,body}).success,false);
  for(const change of [{...body,registryId:'camera'},{...body,backupId:'staff'},
    {...body,opening:{...opening,workspaceGeneration:9}},{...body,opening:{...opening,siteId:''}}])
    assert.equal(Assign.safeParse({...envelope,version:2,body:change}).success,false);
});
test('receipt outcomes remain bound to the exact original command and distinguish absence from commitment',()=>{
  const identity={tenantId:'tenant',decisionId:'decision',assignmentVersion:2,commandId:'staff-task:command',digest:'a'.repeat(64)};
  assert.equal(Read.safeParse({...envelope,body:{decisionId:'decision',assignmentVersion:2,digest:'a'.repeat(64)}}).success,true);
  for(const status of ['absent','conflict','unavailable'])assert.deepEqual(Receipt.parse({...identity,status}),{...identity,status});
  assert.equal(Receipt.safeParse({...identity,status:'committed'}).success,false);
  const outcome={eventId:'event',taskCycleId:'cycle',version:1,state:'assigned',assigneeId:'staff'};
  assert.deepEqual(Receipt.parse({...identity,status:'committed',outcome}),{...identity,status:'committed',outcome});
  assert.equal(Receipt.safeParse({...identity,status:'absent',outcome}).success,false);
});

test('generic assignment binds retained Alert identity without impersonating a rule episode',()=>{
  const generic={sourceKind:'generic_alert',incidentId:'incident',siteId:'site',registryId:'camera',openingAlertId:'source',sourceEventId:'source',
    sourceActionableId:'SOURCE',sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};
  const input={...envelope,version:2,body:{...body,opening:generic}};
  assert.deepEqual(Assign.parse(input),input);
  for(const change of [{...generic,ruleId:'invented'},{...generic,episodeId:'invented'},{...generic,openingAlertId:'other'},
    {...generic,sourceActionableHash:'invalid'},{...generic,workspaceGeneration:2}])
    assert.equal(Assign.safeParse({...input,body:{...body,opening:change}}).success,false);
});
