import {ResponsePolicyTaskVerificationOwner} from './response-policy-task-verification.owner';
import {policy,externalFact,T0} from './response-policy.test-fixtures';
import {policyHash,type CaseState,type PolicyTransaction} from './response-policy.contract';

describe('delivered task verification binding',()=>{
 it('matches the assigned task, exact cycle/version and original incident; later delivered reopen holds',async()=>{
  const p=policy();p.followUp={workflow:'operations_ledger',workflowId:'north',taskPolicyRevision:'r1',ownerId:'staff',verificationRequired:true};
  const source={...externalFact({id:'fact',tenantId:'tenant',registryId:'camera',incidentId:'incident',sourceId:'rule',episodeId:'episode',openingSourceId:'frame'}),kind:'rule' as const};
  const state:CaseState={id:'case',tenantId:'tenant',policyId:p.policyId,revision:p.revision,locationKey:'location',openedAt:T0,updatedAt:T0,status:'active',version:1,
   facts:[source],stages:{medium:{at:T0,factIds:['fact'],lastReminderAt:T0}},registryIds:['camera'],acknowledged:false,timerGeneration:1};
  const event={version:1,decisionId:'decision',caseId:'case',tenantId:'tenant',policyId:p.policyId,policyRevision:p.revision,factId:'fact',registryId:'camera',incidentId:'incident',ruleId:'rule',episodeId:'episode',sourceEventId:'frame',openingAlertId:'alert'};
  const assignment={eventId:'task',taskCycleId:'cycle',version:2,state:'assigned',assigneeId:'staff'},attempt={version:1,state:'executing',event,policy:p,stageId:'medium',requestHash:policyHash([event,p,'medium'])};
  const body={tenantId:'tenant',factId:'verified',incidentId:'incident',cameraId:'camera',registryId:'camera',opening:{ruleId:'rule',episodeId:'episode',registryId:'camera',openingAlertId:'alert',sourceEventId:'frame'},
   eventId:'task',sourceEventIds:['frame'],taskVersion:5,eventType:'operations.ledger.task.transition.v1',actorId:'supervisor',occurredAt:T0+100,action:'verify',evidenceRefs:{recordingId:'recording'},taskTransition:{taskCycleId:'cycle',commandId:'verify-command'}};
  const receipt={version:1,body,bodyHash:policyHash(body),journalRevision:1},head={factId:'verified',bodyHash:receipt.bodyHash,taskVersion:5};
  const main=new Map<string,unknown>([['staff-follow-up-attempt:decision',attempt],['staff-follow-up-receipt:decision',assignment]]),other=new Map<string,unknown>([[`i3.ledger-task-transition-head:${policyHash('task')}`,head],[`i3.ledger-task-transition-receipt:${policyHash('verified')}`,receipt]]);
  const tx={session:{inTransaction:()=>true},get:async(kind:string,key:string)=>main.get(`${kind}:${key}`)??null} as unknown as PolicyTransaction;
  const owner=Object.create(ResponsePolicyTaskVerificationOwner.prototype) as ResponsePolicyTaskVerificationOwner;
  Reflect.set(owner,'connection',{model:()=>({updateOne:async()=>({matchedCount:1})})});
  Reflect.set(owner,'store',{inSession:async(_tenant:unknown,_scope:unknown,_session:unknown,work:(facts:unknown)=>unknown)=>work({get:async(kind:string,key:string)=>other.get(`${kind}:${key}`)??null})});
  expect(await owner.currentInSession(tx,p,state,'decision')).toMatchObject({taskCycleId:'cycle',taskVersion:5,caseId:'case'});
  const anchor={factId:'fact',originHash:'a'.repeat(64),joinHash:'b'.repeat(64),sourceCompletionHash:'c'.repeat(64)},anchorHash=policyHash(anchor);
  main.set('i4.staff-source-anchor:decision',anchor);main.set('staff-follow-up-attempt:decision',{...attempt,anchorHash,requestHash:policyHash([event,p,'medium',anchorHash])});
  expect(await owner.currentInSession(tx,p,state,'decision')).toMatchObject({taskCycleId:'cycle',taskVersion:5,caseId:'case'});
  main.set('i4.staff-source-anchor:decision',{...anchor,joinHash:'d'.repeat(64)});expect(await owner.currentInSession(tx,p,state,'decision')).toBeNull();
  main.set('i4.staff-source-anchor:decision',anchor);expect(await owner.currentInSession(tx,p,state,'decision')).not.toBeNull();
  main.delete('i4.staff-source-anchor:decision');expect(await owner.currentInSession(tx,p,state,'decision')).toBeNull();
  main.set('i4.staff-source-anchor:decision',anchor);expect(await owner.currentInSession(tx,p,state,'decision')).not.toBeNull();
  main.set('staff-follow-up-attempt:decision',{...attempt,anchorHash,requestHash:attempt.requestHash});expect(await owner.currentInSession(tx,p,state,'decision')).toBeNull();
  main.set('staff-follow-up-attempt:decision',attempt);expect(await owner.currentInSession(tx,p,state,'decision')).not.toBeNull();
  main.set('staff-follow-up-receipt:decision',{...assignment,taskCycleId:'foreign'});expect(await owner.currentInSession(tx,p,state,'decision')).toBeNull();main.set('staff-follow-up-receipt:decision',assignment);
  expect(await owner.currentInSession(tx,p,{...state,tenantId:'foreign'},'decision')).toBeNull();
  other.set(`i3.ledger-task-transition-head:${policyHash('task')}`,{factId:'reopened',bodyHash:'a'.repeat(64),taskVersion:6});
  expect(await owner.currentInSession(tx,p,state,'decision')).toBeNull();
 });
});
