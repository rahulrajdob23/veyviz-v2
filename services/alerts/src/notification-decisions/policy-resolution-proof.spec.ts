import {policyHash} from '../response-policy/response-policy.contract';
import {policy,externalFact,T0} from '../response-policy/response-policy.test-fixtures';
import {ActionableFactSchema} from './notification-decisions.contract';
import {resolutionFromAutomaticClosure,resolutionFromHumanClosure} from './policy-resolution-proof';

describe('resolution closure formatting',()=>{
 it('preserves legacy actionables and binds one deterministic same-case human audit',()=>{
  const p=policy(),parent={id:'parent',tenantId:'tenant',policyId:p.policyId,policyRevision:1,caseId:'case',stageId:p.stages[0].id,
   severity:'medium',occurredAt:T0,factIds:['fact'],incidentIds:['incident'],registryIds:['camera'],routeRefs:['route'],reason:'qualified',kind:'stage' as const};
  const state={id:'case',policyId:p.policyId,revision:1,tenantId:'tenant',locationKey:'location',openedAt:T0,updatedAt:T0+1,status:'closed' as const,
   closedAt:T0+1,version:2,facts:[],stages:{[parent.stageId]:{at:T0,factIds:['fact'],lastReminderAt:T0}},registryIds:['camera'],acknowledged:true,timerGeneration:1};
  const before={...state,status:'active' as const,version:1,closedAt:undefined};
  const lineage={sourceCausalActionId:'source',originHash:policyHash({identity:{causalActionId:'source'},sourceCompletionHash:'completion'}),sourceCompletionHash:'completion'};
  const audit={caseId:'case',actorRef:'operator',action:'resolve' as const,at:T0+1,version:2};
  const legacy=ActionableFactSchema.parse(parent);expect(legacy).toEqual(parent);expect(policyHash(legacy)).toBe(policyHash(parent));
  const result=resolutionFromHumanClosure(before,state,parent,'command',audit,lineage);expect(result?.kind).toBe('resolution');
  expect(result?.resolution).toMatchObject({beforeCaseVersion:1,caseVersion:2,resultCaseHash:policyHash(state),closedAt:T0+1,closureId:'command',parentActionableHash:policyHash(parent)});
  expect(resolutionFromHumanClosure(before,state,parent,'command',audit,lineage)).toEqual(result);
  const bounded={...lineage,beforeCaseSetHash:'a'.repeat(64),afterCaseSetHash:'b'.repeat(64)};
  const retained=resolutionFromHumanClosure(before,state,parent,'command',audit,bounded);
  expect(retained?.resolution?.closureHash).not.toBe(result?.resolution?.closureHash);
  expect(resolutionFromHumanClosure(before,state,parent,'command',audit,{...bounded,beforeCaseSetHash:'c'.repeat(64)})?.resolution?.closureHash).not.toBe(retained?.resolution?.closureHash);
  expect(resolutionFromHumanClosure(before,state,parent,'command',audit,lineage)).toEqual(result);
  expect(resolutionFromHumanClosure(before,{...state,tenantId:'other'},parent,'command',audit,lineage)).toBeNull();
  expect(resolutionFromHumanClosure(before,state,parent,'command',{...audit,caseId:'other'},lineage)).toBeNull();
  expect(resolutionFromHumanClosure(before,{...state,status:'active'},parent,'command',audit,lineage)).toBeNull();
  expect(ActionableFactSchema.safeParse({...parent,kind:'resolution'}).success).toBe(false);
  expect(ActionableFactSchema.safeParse({...parent,resolution:result?.resolution}).success).toBe(false);
 });
 it('requires an actual all-closed window and exact evaluator trace for automatic resolution',()=>{
  const p=policy();p.clear='all_closed_after_window';p.windowMs=1000;
  const parent={id:'parent',tenantId:'tenant',policyId:p.policyId,policyRevision:1,caseId:'case',stageId:p.stages[0].id,severity:'medium',occurredAt:T0,
   factIds:['fact'],incidentIds:['incident'],registryIds:['camera'],routeRefs:['route'],reason:'qualified',kind:'stage' as const};
  const before={id:'case',policyId:p.policyId,revision:1,tenantId:'tenant',locationKey:'location',openedAt:T0,updatedAt:T0,status:'active' as const,version:1,
   facts:[externalFact({id:'fact',status:'closed',closedAt:T0+10})],stages:{[parent.stageId]:{at:T0,factIds:['fact'],lastReminderAt:T0}},registryIds:['camera'],acknowledged:false,timerGeneration:1};
  const after={...before,status:'closed' as const,version:2,closedAt:T0+1010,updatedAt:T0+1010,timerGeneration:2};
  const trace={at:T0+1010,reasons:[]},lineage={sourceCausalActionId:'source',originHash:'a'.repeat(64),sourceCompletionHash:'b'.repeat(64)};
  expect(resolutionFromAutomaticClosure(p,before,after,parent,'case:2',trace,lineage)?.resolution?.closureKind).toBe('automatic');
  expect(resolutionFromAutomaticClosure(p,before,{...after,closedAt:T0+1009},parent,'case:2',{...trace,at:T0+1009},lineage)).toBeNull();
  expect(resolutionFromAutomaticClosure(p,{...before,facts:[{...before.facts[0],status:'unknown'}]},after,parent,'case:2',trace,lineage)).toBeNull();
  expect(resolutionFromAutomaticClosure(p,before,after,parent,'other:2',trace,lineage)).toBeNull();
 });});
