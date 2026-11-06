import {evaluateResponsePolicy} from './response-policy-evaluator';
import {policyHash,locationKey,type CaseState,type PredicateTransitionProof} from './response-policy.contract';
import {externalFact,policy,T0} from './response-policy.test-fixtures';
describe('predicate transition evaluator boundary',()=>{
 it('requires the privately verified bounded sub-occurrence and does not add an aggregate recurrence',()=>{
  const p=policy();p.selectors=[{id:'queue',kind:'rule',sourceId:'rule',domainClass:'operational',registryIds:['camera-a'],predicateIndex:1},
   {id:'crowd',kind:'rule',sourceId:'rule',domainClass:'operational',registryIds:['camera-a'],predicateIndex:0}];
  p.stages[0].condition={kind:'expression',version:1,root:{kind:'sequence',withinMs:300000,children:[{kind:'occurrence',selectorId:'queue'},{kind:'occurrence',selectorId:'crowd'}]}};
  const common={kind:'rule' as const,sourceId:'rule',tenantId:'tenant',registryId:'camera-a',incidentId:'incident',episodeId:'episode',location:p.location,
   firstSeenAt:T0,occurredAt:T0+3000,openingSourceId:'original',roots:['original','frame'],clockErrorMs:1,clockVerified:true};
  const queue=externalFact({...common,id:'queue',predicateIndex:1,qualifiedAtOpen:true});
  const transition={milestoneId:'milestone',milestoneHash:'a'.repeat(64),checkpointId:'checkpoint',checkpointHash:'b'.repeat(64),predicateIndex:0,runGeneration:2,lowerAt:T0+1999,upperAt:T0+2001};
  const crowd=externalFact({...common,id:'crowd',predicateIndex:0,qualifiedAtOpen:false,predicateTransition:transition});
  const state:CaseState={id:'case',tenantId:'tenant',policyId:p.policyId,revision:1,locationKey:locationKey(p.location),openedAt:T0,updatedAt:T0,status:'active',version:1,
   facts:[queue,crowd],stages:{},registryIds:['camera-a'],acknowledged:false,timerGeneration:1};
  const proof:PredicateTransitionProof={factId:crowd.id,factHash:policyHash(crowd),transition,originalSourceRoot:'original',roots:crowd.roots,evidenceHash:'e'.repeat(64)};
  expect(evaluateResponsePolicy(p,state,T0+3000).decisions).toEqual([]);
  expect(evaluateResponsePolicy(p,state,T0+3000,new Map(),new Map(),new Map([[crowd.id,proof]])).decisions).toHaveLength(1);
  expect(evaluateResponsePolicy(p,state,T0+3000,new Map(),new Map(),new Map([[crowd.id,{...proof,factHash:'f'.repeat(64)}]])).decisions).toEqual([]);
  p.stages[0].condition={kind:'recurrences',selectorId:'crowd',minimum:2};
  expect(evaluateResponsePolicy(p,state,T0+3000,new Map(),new Map(),new Map([[crowd.id,proof]])).decisions).toEqual([]);
 });
});
