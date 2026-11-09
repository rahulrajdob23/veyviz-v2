import {ResponsePolicyGenericLedgerFactOwner} from './response-policy-generic-ledger-fact.owner';
import {policyHash} from './response-policy.contract';

it('retains an exact generic fact and queues verification without requiring a current closure',async()=>{
  const opening={sourceKind:'generic_alert' as const,incidentId:'incident',siteId:'site',registryId:'camera',openingAlertId:'event',sourceEventId:'event',sourceActionableId:'source',
    sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};
  const fact={tenantId:'tenant',factId:'fact',eventId:'ledger-event',incidentId:'incident',cameraId:'camera',registryId:'camera',opening,sourceEventIds:['event'],taskVersion:2,
    actorId:'staff',occurredAt:1000,eventType:'operations.ledger.task.transition.v1' as const,action:'assign' as const,evidenceRefs:{},taskTransition:{taskCycleId:'cycle',commandId:'command'}};
  let queued:Record<string,unknown>|undefined;
  const outbox={updateOne:(_scope:unknown,update:{$setOnInsert:Record<string,unknown>})=>({exec:async()=>{queued??=update.$setOnInsert;}}),
    findOne:()=>({session:()=>({lean:()=>({exec:async()=>queued})})})};
  const session={},connection={model:()=>outbox},workspace={sharesConnection:()=>true,transaction:async(_tenant:string,work:(value:unknown)=>Promise<unknown>)=>work(session)},
    source={resolveRetainedInSession:jest.fn().mockResolvedValue({opening,display:{severity:'medium'}})},journal={sharesConnection:()=>true,appendInSession:jest.fn(async(input:{ledgerFactDigest:string})=>({event:{...input,incidentId:'incident',cameraId:'camera',revision:1}}))};
  Object.assign(outbox,{db:connection});
  const owner=new ResponsePolicyGenericLedgerFactOwner(connection as never,workspace as never,journal as never,source as never);
  const rows=new Map<string,unknown>(),tx={get:async(kind:string,key:string)=>rows.get(kind+key),append:async(kind:string,key:string,value:unknown)=>{const old=rows.get(kind+key);if(old&&policyHash(old)!==policyHash(value))throw new Error('conflict');rows.set(kind+key,value);},put:async(kind:string,key:string,value:unknown)=>{rows.set(kind+key,value);}};
  Reflect.set(owner,'store',{inSession:async(_tenant:string,_scope:string,_session:unknown,work:(value:unknown)=>Promise<unknown>)=>work(tx)});
  const receipt=await owner.accept(fact);expect(receipt).toMatchObject({accepted:true,factId:'fact',eventId:'ledger-event',bodyHash:policyHash(fact),journalRevision:1});
  await expect(owner.accept({...fact,opening:{...opening,incidentId:'foreign'}})).rejects.toThrow();
  await expect(owner.accept({...fact,factId:'verify',taskVersion:3,action:'verify'})).resolves.toMatchObject({accepted:true,factId:'verify'});
  expect(queued).toMatchObject({tenantId:'tenant',eventType:'response-policy.generic-task-closure.v1',aggregateId:'verify',payload:{version:1,tenantId:'tenant',factId:'verify'}});
  const original=queued;await expect(owner.accept({...fact,factId:'verify',taskVersion:3,action:'verify'})).resolves.toMatchObject({accepted:true,factId:'verify'});
  expect(queued).toBe(original);
  const {taskTransition:unused,...withoutTransition}=fact;void unused;
  const overdue={...withoutTransition,factId:'acceptance-overdue',taskVersion:4,actorId:'operations-ledger-service',eventType:'operations.ledger.task.acceptance-overdue.v1',action:'overdue',
    deadline:{kind:'acceptance',taskPolicyRevision:'r1',taskCycleId:'cycle',deadlineAt:900}};
  await expect(owner.accept(overdue)).resolves.toMatchObject({accepted:true,factId:'acceptance-overdue',deadline:overdue.deadline});
  const attendance={...overdue,factId:'attendance-overdue',taskVersion:5,actorId:'staff',eventType:'operations.ledger.action.overdue.v1',
    deadline:{...overdue.deadline,kind:'attendance'}};
  await expect(owner.accept(attendance)).resolves.toMatchObject({accepted:true,factId:'attendance-overdue',deadline:attendance.deadline});
  await expect(owner.accept({...attendance,factId:'early',deadline:{...attendance.deadline,deadlineAt:1001}})).rejects.toThrow();
  await expect(owner.accept({...attendance,factId:'forged-clock',deadline:{...attendance.deadline,clockProof:{before:{},after:{}}}})).rejects.toThrow('generic_ledger_clock_unavailable');
  const origin=1793808000000000000n,sample=(delta:bigint)=>({version:1,state:'synchronized',bootId:'11111111-2222-4333-8444-555555555555',
    realtimeNs:String(origin+delta),monotonicBeforeNs:String(1000000000n+delta),monotonicAfterNs:String(1000001000n+delta),maxErrorUs:500,precisionUs:1,resolutionNs:1000});
  const occurredAt=Number(origin/1000000n)+20;
  await expect(owner.accept({...attendance,factId:'bounded-clock',taskVersion:6,occurredAt,
    deadline:{...attendance.deadline,deadlineAt:occurredAt-1,clockProof:{before:sample(0n),after:sample(50000000n)}}})).resolves.toMatchObject({accepted:true,factId:'bounded-clock'});
  expect(queued).toBe(original);
});
