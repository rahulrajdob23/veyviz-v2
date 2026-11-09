import test from 'node:test';
import assert from 'node:assert/strict';
import {GenericLedgerFactPayloadSchema as Fact,GenericLedgerFactReceiptSchema as Receipt} from '../dist/generic-ledger-fact-v1.js';
import {StaffTaskCurrentReadPayloadSchema as Read,StaffTaskCurrentReadResultSchema as Current} from '../dist/staff-follow-up-v1.js';

test('generic transition proof preserves source scope and the actual task cycle',()=>{
  const opening={sourceKind:'generic_alert',incidentId:'incident',siteId:'site',registryId:'camera',openingAlertId:'source',sourceEventId:'source',
    sourceActionableId:'SOURCE',sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};
  const taskTransition={taskCycleId:'cycle',commandId:'command'};
  const body={tenantId:'tenant',factId:'fact',eventId:'ledger-event',incidentId:'incident',cameraId:'camera',registryId:'camera',opening,
    sourceEventIds:['source'],taskVersion:2,actorId:'staff',occurredAt:2000,eventType:'operations.ledger.task.transition.v1',action:'assign',evidenceRefs:{},taskTransition};
  const payload={tenantId:'tenant',internalToken:'contract-fixture-only',body};
  assert.deepEqual(Fact.parse(payload),payload);
  for(const changed of [{...body,tenantId:'other'},{...body,incidentId:'other'},{...body,registryId:'other'},
    {...body,sourceEventIds:['other']},{...body,taskTransition:{taskCycleId:'cycle'}},
    {...body,opening:{...opening,ruleId:'invented'}}])assert.equal(Fact.safeParse({...payload,body:changed}).success,false);
  const receipt={version:1,accepted:true,tenantId:'tenant',factId:'fact',incidentId:'incident',eventId:'ledger-event',taskTransition,
    bodyHash:'d'.repeat(64),journalRevision:3};
  assert.deepEqual(Receipt.parse(receipt),receipt);
  assert.equal(Receipt.safeParse({...receipt,bodyHash:'invalid'}).success,false);
  const {taskTransition:_transition,...common}=body;
  const overdue={...common,eventType:'operations.ledger.task.acceptance-overdue.v1',action:'overdue',actorId:'operations-ledger-service',occurredAt:3000,
    deadline:{kind:'acceptance',taskPolicyRevision:'revision',taskCycleId:'cycle',deadlineAt:2000}};
  assert.deepEqual(Fact.parse({...payload,body:overdue}).body,overdue);
  for(const changed of [{...overdue,actorId:'caller'},{...overdue,taskTransition},{...overdue,deadline:{...overdue.deadline,kind:'attendance'}},
    {...overdue,deadline:{...overdue.deadline,deadlineAt:4000}}, {...overdue,deadline:{...overdue.deadline,clockProof:{before:'invented',after:{}}}}])
    assert.equal(Fact.safeParse({...payload,body:changed}).success,false);
  const {taskTransition:_receiptTransition,...receiptBase}=receipt;
  assert.deepEqual(Receipt.parse({...receiptBase,deadline:overdue.deadline}),{...receiptBase,deadline:overdue.deadline});
  assert.equal(Receipt.safeParse({...receipt,deadline:overdue.deadline}).success,false);
});

test('current-task read distinguishes unavailable from a bound current cycle',()=>{
  const body={eventId:'event',taskCycleId:'cycle',registryId:'camera'};
  assert.equal(Read.safeParse({tenantId:'tenant',internalToken:'contract-fixture-only',body}).success,true);
  assert.deepEqual(Current.parse({available:false}),{available:false});
  const current={available:true,tenantId:'tenant',registryId:'camera',eventId:'event',taskCycleId:'cycle',taskVersion:3,
    state:'attended',assigneeId:'staff',workflowId:'workflow',revision:'revision',acceptanceDueAt:1000,acceptanceOverdueAt:2000,dueAt:3000,overdueAt:4000};
  assert.deepEqual(Current.parse(current),current);
  const missingCycle={...current};delete missingCycle.taskCycleId;
  assert.equal(Current.safeParse(missingCycle).success,false);
  assert.equal(Current.safeParse({...current,state:'invented'}).success,false);
  assert.equal(Current.safeParse({...current,dueAt:'caller-time'}).success,false);
});
