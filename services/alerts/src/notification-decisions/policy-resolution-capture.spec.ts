import {resolutionCurrentInSession} from './policy-resolution-capture';
import {resolutionFromHumanClosure} from './policy-resolution-proof';
import {policyHash,type CaseState,type PolicyTransaction} from '../response-policy/response-policy.contract';
import {policy,T0} from '../response-policy/response-policy.test-fixtures';

describe('resolution same-session authority',()=>{
 it('holds on withdrawal, tenant/camera tampering, case changes and altered audit',async()=>{
  const p=policy(),parent={id:'stage',tenantId:'tenant',policyId:p.policyId,policyRevision:1,caseId:'case',stageId:p.stages[0].id,
   severity:'medium',occurredAt:T0,factIds:['fact'],incidentIds:['incident'],registryIds:['camera'],routeRefs:['route'],reason:'qualified',kind:'stage' as const};
  const before:CaseState={id:'case',policyId:p.policyId,revision:1,tenantId:'tenant',locationKey:'location',openedAt:T0,updatedAt:T0,
   status:'active',version:1,facts:[],stages:{[parent.stageId]:{at:T0,factIds:['fact'],lastReminderAt:T0}},registryIds:['camera'],acknowledged:false,timerGeneration:1};
  const after:CaseState={...before,status:'closed',closedAt:T0+1,updatedAt:T0+1,version:2,acknowledged:true,timerGeneration:2};
  const lineage={sourceCausalActionId:'source',originHash:policyHash({identity:{causalActionId:'source'},sourceCompletionHash:'completion'}),sourceCompletionHash:'completion'};
  const audit={caseId:'case',actorRef:'operator',action:'resolve' as const,at:T0+1,version:2},fact=resolutionFromHumanClosure(before,after,parent,'command',audit,lineage);
  if(!fact)throw new Error('fixture_resolution_missing');
  const origin={identity:{causalActionId:'source'},sourceCompletionHash:'completion'};
  const rows=new Map<string,unknown>([['head:head',{revision:1,publishedRevision:1,enabled:true}],['case:case',after],['human-audit:command',audit],
   ['command:command',{hash:policyHash(['case','operator','resolve',1]),version:2}],['i4.policy-actionable-origin:stage',origin],['actionable:stage',parent],[`actionable:${fact.id}`,fact],[`i4.resolution-closure:${fact.id}`,{version:1,tenantId:'tenant',policyId:p.policyId,caseId:'case',
    before,beforeCaseHash:policyHash(before),resultCaseHash:policyHash(after),sourceCausalActionId:'source',originHash:policyHash(origin),sourceCompletionHash:'completion',audit}]]);
  const tx={session:{inTransaction:()=>true},get:async(kind:string,key:string)=>rows.get(`${kind}:${key}`)??null} as unknown as PolicyTransaction;
  expect(await resolutionCurrentInSession(tx,fact)).toBe(true);
  expect(await resolutionCurrentInSession(tx,{...fact,tenantId:'foreign'})).toBe(false);
  expect(await resolutionCurrentInSession(tx,{...fact,registryIds:['foreign-camera']})).toBe(false);
  rows.set('case:case',{...after,status:'active',version:3});expect(await resolutionCurrentInSession(tx,fact)).toBe(false);rows.set('case:case',after);
  rows.set('human-audit:command',{...audit,actorRef:'foreign'});expect(await resolutionCurrentInSession(tx,fact)).toBe(false);rows.set('human-audit:command',audit);
  rows.set('head:head',{revision:1,publishedRevision:1,enabled:false});expect(await resolutionCurrentInSession(tx,fact)).toBe(false);
 });
});
