import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
import {AlertTriageGenerationEntity} from '../models/alert-triage.model';
import {policy} from './response-policy.test-fixtures';
import {policyHash} from './response-policy.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {ResponsePolicyGenericTaskClosureOwner} from './response-policy-generic-task-closure.owner';

// Model doubles check the local closure decision; actual owner transactions and races require Mongo.
function fixture(){
  const {windowMs:unused,...base}=policy();void unused;
  const configured=ResponsePolicyV2Schema.parse({...base,schemaVersion:'responsePolicyV2',state:'published',clear:'manual',
    selectors:[{id:'a',kind:'alert_type',sourceId:'custom-a',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera-a']}],
    followUp:{workflow:'operations_ledger',workflowId:'workflow',taskPolicyRevision:'r1',ownerId:'staff',verificationRequired:true},
    stages:[{id:'medium',severity:'medium',requires:[],routeRefs:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'a'}}}]});
  const opening={sourceKind:'generic_alert' as const,incidentId:'incident',siteId:'site',registryId:'camera-a',openingAlertId:'event',sourceEventId:'event',sourceActionableId:'source',
    sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};
  const body={decisionId:'decision',opening,workflowId:'workflow',revision:'r1',ownerId:'staff'},state={tenantId:configured.tenantId,policyId:configured.policyId,id:'case',revision:configured.revision,
    registryIds:['camera-a'],status:'active',updatedAt:1000,timerGeneration:0,version:1};
  const anchor={version:1,tenantId:configured.tenantId,policyId:configured.policyId,policyRevision:configured.revision,caseId:'case',firstDecisionId:'decision',body,
    digest:ruleEpisodeHash({version:2,tenantId:configured.tenantId,body}),state:'committed',outcome:{eventId:'ledger-event',taskCycleId:'cycle',version:1,state:'assigned',assigneeId:'staff'}};
  const fact={tenantId:configured.tenantId,factId:'verify',eventId:'ledger-event',incidentId:'incident',cameraId:'camera-a',registryId:'camera-a',opening,sourceEventIds:['event'],taskVersion:2,
    actorId:'staff',occurredAt:2000,eventType:'operations.ledger.task.transition.v1',action:'verify',evidenceRefs:{},taskTransition:{taskCycleId:'cycle',commandId:'verify-command'}};
  const client={},session={inTransaction:()=>true,client},values:Record<string,unknown>={case:state,head:{enabled:true},revision:configured,'i3.generic-staff-case-anchor':anchor,
    'i3.generic-ledger-task-transition-head':{factId:fact.factId,bodyHash:policyHash(fact),taskVersion:fact.taskVersion},
    'i3.generic-ledger-task-transition-receipt':{body:fact,bodyHash:policyHash(fact),journalRevision:1}};
  const puts=jest.fn(),append=jest.fn(),tx={session,get:async(kind:string)=>values[kind],put:puts,append};
  const anchors=[{policyId:configured.policyId,data:{caseId:'case'}}];
  const rows={find:()=>({limit:()=>({session:()=>({lean:()=>({exec:async()=>anchors})})})}),
    updateOne:()=>({exec:async()=>({matchedCount:1})})};
  const generations={findOneAndUpdate:()=>({lean:()=>({exec:async()=>({})})})};
  const connection={getClient:()=>client,models:{[AlertTriageGenerationEntity.name]:{}},model:(name:string)=>name===AlertTriageGenerationEntity.name?generations:rows};
  const owner=Object.create(ResponsePolicyGenericTaskClosureOwner.prototype) as ResponsePolicyGenericTaskClosureOwner,project=jest.fn();
  Object.assign(owner,{connection,store:{inSession:async(_tenant:string,_policy:string,_session:unknown,work:(value:unknown)=>Promise<unknown>)=>work(tx)},projection:{recordV2TaskClosure:project}});
  return {owner,session,fact,values,puts,project,anchors};
}
it('closes only the exact verified task cycle and leaves a reopened cycle untouched',async()=>{
  const f=fixture();await f.owner.acceptInSession(f.session as never,{...f.fact,taskTransition:{...f.fact.taskTransition,taskCycleId:'new-cycle'}});
  expect(f.puts).not.toHaveBeenCalled();await f.owner.acceptInSession(f.session as never,f.fact);
  expect(f.puts).toHaveBeenCalledWith('case','case',expect.objectContaining({status:'closed',acknowledged:true}));expect(f.project).toHaveBeenCalledTimes(1);
});
it('does not close a withdrawn case or accept a forged transition receipt',async()=>{
  const f=fixture();f.values.head={enabled:false};await f.owner.acceptInSession(f.session as never,f.fact);expect(f.puts).not.toHaveBeenCalled();
  f.values.head={enabled:true};f.values['i3.generic-ledger-task-transition-receipt']={body:f.fact,bodyHash:'f'.repeat(64),journalRevision:1};
  await expect(f.owner.acceptInSession(f.session as never,f.fact)).rejects.toThrow('generic_task_closure_unavailable');expect(f.puts).not.toHaveBeenCalled();
});
it('retains an earlier verify as history without closing after a newer task transition',async()=>{
  const f=fixture();f.values['i3.generic-ledger-task-transition-head']={factId:'reopen',bodyHash:'d'.repeat(64),taskVersion:3};
  await f.owner.acceptInSession(f.session as never,f.fact);expect(f.puts).not.toHaveBeenCalled();expect(f.project).not.toHaveBeenCalled();
});
it('keeps the closure pending while its first assignment anchor is unavailable',async()=>{
  const f=fixture();f.anchors.length=0;await expect(f.owner.acceptInSession(f.session as never,f.fact)).rejects.toThrow('generic_task_closure_pending');
  expect(f.puts).not.toHaveBeenCalled();
});
