import type {ResponseConditionNodeV2,ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {evaluateResponsePolicy,type ResponseV2OwnerFact,type ResponseV2OwnerContext,type ResponseV2CaseState} from './response-policy-evaluator';
import {locationKey,policyHash} from './response-policy.contract';
import {policy as legacy} from './response-policy.test-fixtures';

describe('V2 owner-evidence evaluation',()=>{
  const t=Date.parse('2026-01-01T00:00:00Z'),unrestricted={kind:'unrestricted' as const};
  const occurrence=(selectorId:string):ResponseConditionNodeV2=>({kind:'occurrence',selectorId});
  const makePolicy=(root:ResponseConditionNodeV2,keys=['custom-alpha','custom-beta']):ResponsePolicyV2=>{
    const {windowMs:unused,...base}=legacy();void unused;
    return {...base,schemaVersion:'responsePolicyV2',effectiveFrom:t-1,allowedLatenessMs:1000,
      selectors:keys.map((key,i)=>({id:i?'b':'a',kind:'alert_type' as const,sourceId:key,sourceRevision:'a'.repeat(64),domainClass:'operational' as const,registryIds:['camera-a']})),
      stages:[{id:'medium',severity:'medium',requires:[],condition:{kind:'expression',version:2,root},routeRefs:[]}],clear:'manual'};
  };
  const state=(p:ResponsePolicyV2):ResponseV2CaseState=>({id:'case',policyId:p.policyId,revision:p.revision,tenantId:p.tenantId,locationKey:locationKey(p.location),openedAt:t,updatedAt:t,status:'active',version:1,facts:[],stages:{},registryIds:['camera-a'],acknowledged:false,timerGeneration:0});
  const fact=(p:ResponsePolicyV2,id:string,selectorId:string,at:number,patch:Partial<ResponseV2OwnerFact>={}):ResponseV2OwnerFact=>{
    const selector=p.selectors.find(s=>s.id===selectorId)!;return {id,payloadHash:policyHash(['fixture',id]),selectorId,occurrenceId:id,tenantId:p.tenantId,registryId:'camera-a',locationHash:locationKey(p.location),sourceId:selector.sourceId,sourceKind:selector.kind,sourceRevision:selector.sourceRevision!,domainClass:selector.domainClass,onset:{lower:at,upper:at},kind:'point',...patch};
  };
  const context=(p:ResponsePolicyV2,facts:ResponseV2OwnerFact[]):ResponseV2OwnerContext=>({tenantId:p.tenantId,policyId:p.policyId,policyRevision:p.revision,policyHash:policyHash(p),locationHash:locationKey(p.location),sourceRevisions:Object.fromEntries(p.selectors.map(s=>[s.id,s.sourceRevision??'revision'])),facts,completeness:[],orderProofs:[],retainedFactHashes:new Set(facts.map(f=>f.payloadHash))});
  it('keeps unknown clock accuracy distinct while evaluating only untimed point relationships',()=>{
    const root={kind:'all' as const,timing:unrestricted,children:[occurrence('a'),occurrence('b')]},p=makePolicy(root);
    const a=fact(p,'a1','a',t,{onset:null}),b=fact(p,'b1','b',t,{onset:null}),ctx=context(p,[a,b]);
    const result=evaluateResponsePolicy(p,state(p),t+1,ctx);expect(result.decisions).toHaveLength(1);
    expect(result.state.v2?.committedStages.medium).toMatchObject({timeKind:'unknown',start:null,completion:null,decisionAt:t+1});
    expect(result.state.stages.medium.at).toBe(t+1);
    expect(evaluateResponsePolicy(p,result.state,t+2,ctx).decisions).toHaveLength(0);
    const any=makePolicy({kind:'any',children:[occurrence('a'),occurrence('b')]});
    expect(evaluateResponsePolicy(any,state(any),t+1,context(any,[fact(any,'a1','a',t,{onset:null})])).decisions).toHaveLength(1);
    for(const condition of [
      {kind:'sequence' as const,timing:unrestricted,children:[occurrence('a'),occurrence('b')]},
      {kind:'all' as const,timing:{kind:'within' as const,durationMs:1000},children:[occurrence('a'),occurrence('b')]},
      {kind:'absence' as const,triggerSelectorId:'a',missingSelectorId:'b',timing:{kind:'within' as const,durationMs:1000}},
      {kind:'overlapping_states' as const,selectorIds:['a','b'],timing:unrestricted},
    ]){const q=makePolicy(condition),facts=[fact(q,'a1','a',t,{onset:null}),fact(q,'b1','b',t,{onset:null})];
      expect(evaluateResponsePolicy(q,state(q),t+2000,context(q,facts)).decisions).toHaveLength(0);}
  });
  it.each([['custom-alpha','custom-beta'],['vehicle','gate']])('uses the same unrestricted evaluator for %s and %s after more than one minute',(a,b)=>{
    const p=makePolicy({kind:'sequence',timing:unrestricted,children:[occurrence('a'),occurrence('b')]},[a,b]);
    const facts=[fact(p,'a1','a',t),fact(p,'b1','b',t+120_000)];const result=evaluateResponsePolicy(p,state(p),t+120_001,context(p,facts));
    expect(result.decisions).toHaveLength(1);expect(result.state.v2?.committedStages.medium.factIds).toEqual(['a1','b1']);
  });
  it('retains the first bounded point across restart and applies no implicit sequence deadline',()=>{
    const p=makePolicy({kind:'sequence',timing:unrestricted,children:[occurrence('a'),occurrence('b')]}),a=fact(p,'a1','a',t,{onset:{lower:t-5,upper:t+5}}),b=fact(p,'b1','b',t+120_000,{onset:{lower:t+119_995,upper:t+120_005}});
    const first=evaluateResponsePolicy(p,state(p),t+6,context(p,[a]));expect(first.decisions).toHaveLength(0);expect(first.state.v2?.acceptedFacts).toEqual([{id:a.id,payloadHash:a.payloadHash}]);
    const saved=structuredClone(first.state),resumed=evaluateResponsePolicy(p,saved,t+120_006,context(p,[b,a]));
    expect(resumed.decisions).toHaveLength(1);expect(resumed.state.v2?.committedStages.medium.factIds).toEqual([a.id,b.id]);
    expect(evaluateResponsePolicy(p,resumed.state,t+120_007,context(p,[a,b])).decisions).toHaveLength(0);
    expect(evaluateResponsePolicy(p,saved,t+120_006,context(p,[a,{...b,onset:null}])).decisions).toHaveLength(0);
    expect(evaluateResponsePolicy(p,saved,t+120_006,context(p,[a,{...b,onset:{lower:t,upper:t+10}}])).decisions).toHaveLength(0);
    expect(evaluateResponsePolicy(p,saved,t+120_006,context(p,[b])).reasons[0].code).toBe('evidence_unavailable');
  });
  it('accepts finite inclusive sequence bounds and holds later or unordered evidence',()=>{
    const p=makePolicy({kind:'sequence',timing:{kind:'within',durationMs:1000},children:[occurrence('a'),occurrence('b')]});
    const run=(at:number)=>{const facts=[fact(p,'a1','a',t),fact(p,'b1','b',at)];return evaluateResponsePolicy(p,state(p),t+3000,context(p,facts));};
    expect(run(t+1000).decisions).toHaveLength(1);expect(run(t+1001).decisions).toHaveLength(0);expect(run(t).reasons[0].state).toBe('unknown');
  });
  it.each([2,5,10,15,7])('distinguishes the inclusive finite sequence boundaries at %i minutes',minutes=>{
    const durationMs=minutes*60_000;
    const run=(kind:'within'|'after_at_least',at:number)=>{
      const p=makePolicy({kind:'sequence',timing:{kind,durationMs},children:[occurrence('a'),occurrence('b')]});
      const a=fact(p,'a1','a',t),b=fact(p,'b1','b',t+at);
      const pending=evaluateResponsePolicy(p,state(p),t+1,context(p,[a]));
      const restarted=structuredClone(pending.state);
      return evaluateResponsePolicy(p,restarted,t+at+1,context(p,[b,a]));
    };
    expect(run('within',durationMs-1).decisions).toHaveLength(1);
    expect(run('within',durationMs).decisions).toHaveLength(1);
    expect(run('within',durationMs+1).decisions).toHaveLength(0);
    expect(run('after_at_least',durationMs-1).decisions).toHaveLength(0);
    expect(run('after_at_least',durationMs).decisions).toHaveLength(1);
    expect(run('after_at_least',durationMs+1).decisions).toHaveLength(1);
  });
  it('keeps finite ordering unknown for overlapping bounds and replays committed results once',()=>{
    const p=makePolicy({kind:'sequence',timing:{kind:'within',durationMs:180000},children:[occurrence('a'),occurrence('b')]});
    const a=fact(p,'a1','a',t),b=fact(p,'b1','b',t+120000),ctx=context(p,[a,b]);
    const first=evaluateResponsePolicy(p,state(p),t+120001,ctx);
    expect(first.decisions).toHaveLength(1);
    expect(evaluateResponsePolicy(p,structuredClone(first.state),t+120002,ctx).decisions).toHaveLength(0);
    const ambiguous=fact(p,'b2','b',t,{onset:{lower:t,upper:t+10}});
    expect(evaluateResponsePolicy(p,state(p),t+11,context(p,[a,ambiguous])).decisions).toHaveLength(0);
    const reversed=fact(p,'b3','b',t-1);
    expect(evaluateResponsePolicy(p,state(p),t+1,context(p,[a,reversed])).decisions).toHaveLength(0);
  });
  it('retains B received first and completes only when its bounded event time follows A',()=>{
    for(const timing of [{kind:'within' as const,durationMs:180000},{kind:'after_at_least' as const,durationMs:60000}]){
      const p=makePolicy({kind:'sequence',timing,children:[occurrence('a'),occurrence('b')]});
      const a=fact(p,'a1','a',t),b=fact(p,'b1','b',t+120000);
      const pending=evaluateResponsePolicy(p,state(p),t+120001,context(p,[b]));
      expect(pending.decisions).toHaveLength(0);
      expect(pending.state.v2?.acceptedFacts).toEqual([{id:b.id,payloadHash:b.payloadHash}]);
      const complete=evaluateResponsePolicy(p,structuredClone(pending.state),t+120002,context(p,[b,a]));
      expect(complete.decisions).toHaveLength(1);
      expect(complete.state.v2?.committedStages.medium.factIds).toEqual([a.id,b.id]);
      expect(evaluateResponsePolicy(p,complete.state,t+120003,context(p,[a,b])).decisions).toHaveLength(0);
    }
  });
  it('requires an actual same-producer order proof for equal timestamps',()=>{
    const p=makePolicy({kind:'sequence',timing:unrestricted,children:[occurrence('a'),occurrence('b')]},['same-source','same-source']);
    const facts=[fact(p,'a1','a',t,{producerId:'producer'}),fact(p,'b1','b',t,{producerId:'producer'})],ctx=context(p,facts);
    expect(evaluateResponsePolicy(p,state(p),t+1,ctx).decisions).toHaveLength(0);
    expect(evaluateResponsePolicy(p,state(p),t+1,{...ctx,orderProofs:[{producerId:'producer',beforeOccurrenceId:'a1',afterOccurrenceId:'b1',proofRef:'proof'}]}).decisions).toHaveLength(1);
  });
  it('does not confuse minimum delay with B active duration',()=>{
    const p=makePolicy({kind:'sequence',timing:{kind:'after_at_least',durationMs:1000},children:[occurrence('a'),{kind:'duration',selectorId:'b',timing:{kind:'active_for',durationMs:2000}}]});
    const b=fact(p,'b1','b',t+500,{kind:'state',stateCoverage:{through:t+5000,throughInclusive:true,proofRef:'state-proof'}}),facts=[fact(p,'a1','a',t),b];
    expect(evaluateResponsePolicy(p,state(p),t+5000,context(p,facts)).decisions).toHaveLength(0);
  });
  it('treats all as unordered including equal timestamps, and retains a committed selection',()=>{
    const p=makePolicy({kind:'all',timing:unrestricted,children:[occurrence('a'),occurrence('b')]});
    const facts=[fact(p,'b1','b',t),fact(p,'a1','a',t)],ctx=context(p,facts);const first=evaluateResponsePolicy(p,state(p),t+1,ctx);
    expect(first.decisions).toHaveLength(1);expect(evaluateResponsePolicy(p,first.state,t+2,ctx).decisions).toHaveLength(0);
    expect(evaluateResponsePolicy(p,first.state,t+2,{...ctx,retainedFactHashes:new Set()}).reasons[0].code).toBe('evidence_unavailable');
  });
  it('retains A before B, tolerates reversed delivery order, and refuses lost or cross-entity evidence',()=>{
    const p=makePolicy({kind:'sequence',timing:unrestricted,children:[occurrence('a'),occurrence('b')]}),a=fact(p,'a1','a',t),b=fact(p,'b1','b',t+2000);
    const pending=evaluateResponsePolicy(p,state(p),t+1,context(p,[a]));expect(pending.decisions).toHaveLength(0);expect(pending.state.v2?.acceptedFacts).toEqual([{id:'a1',payloadHash:a.payloadHash}]);
    expect(evaluateResponsePolicy(p,pending.state,t+2001,context(p,[b,a])).decisions).toHaveLength(1);
    expect(evaluateResponsePolicy(p,pending.state,t+2001,context(p,[b])).reasons[0].code).toBe('evidence_unavailable');
    expect(evaluateResponsePolicy(p,state(p),t+2001,context(p,[{...a,entityKey:'one'},{...b,entityKey:'two'}])).reasons[0].code).toBe('correlation_unavailable');
    expect(evaluateResponsePolicy(p,state(p),t+2001,context(p,[{...a,entityKey:'one'},b])).reasons[0].code).toBe('correlation_unavailable');
  });
  it('supports ANY and nested alternatives without treating points as simultaneous state coverage',()=>{
    const p=makePolicy({kind:'any',children:[{kind:'sequence',timing:unrestricted,children:[occurrence('a'),occurrence('b')]},occurrence('b')]});
    const b=fact(p,'b1','b',t);expect(evaluateResponsePolicy(p,state(p),t+1,context(p,[b])).decisions).toHaveLength(1);
    const q=makePolicy({kind:'overlapping_states',selectorIds:['a','b'],timing:unrestricted}),points=[fact(q,'a1','a',t),fact(q,'b1','b',t)];
    expect(evaluateResponsePolicy(q,state(q),t+1,context(q,points)).decisions).toHaveLength(0);
    const states=points.map(f=>({...f,kind:'state' as const,stateCoverage:{through:t+5000,throughInclusive:true,proofRef:'coverage'}}));
    expect(evaluateResponsePolicy(q,state(q),t+5000,context(q,states)).decisions).toHaveLength(1);
  });
  it('does not turn repeated delivery into distinct recurrences',()=>{
    const p=makePolicy({kind:'recurrences',selectorId:'a',minimum:2,timing:unrestricted}),a=fact(p,'a1','a',t),same={...a},later=fact(p,'a2','a',t+1000);
    expect(evaluateResponsePolicy(p,state(p),t+1001,context(p,[a,same])).decisions).toHaveLength(0);
    expect(evaluateResponsePolicy(p,state(p),t+1001,context(p,[a,{...a,id:'another-delivery'}])).decisions).toHaveLength(0);
    expect(evaluateResponsePolicy(p,state(p),t+1001,context(p,[a,later])).decisions).toHaveLength(1);
  });
  it('allows one A witness to satisfy occurrence and its duration while deduplicating the action',()=>{
    const p=makePolicy({kind:'all',timing:unrestricted,children:[occurrence('a'),{kind:'duration',selectorId:'a',timing:{kind:'active_for',durationMs:1000}}]});
    const a=fact(p,'a1','a',t,{kind:'state',stateCoverage:{through:t+2000,throughInclusive:true,proofRef:'coverage'}}),ctx=context(p,[a]);
    const result=evaluateResponsePolicy(p,state(p),t+2000,ctx);expect(result.decisions[0].factIds).toEqual(['a1']);
    expect(result.state.v2?.committedStages.medium.factIds).toEqual(['a1','a1']);expect(new Set(result.state.v2?.committedStages.medium.nodePaths).size).toBe(2);
    expect(evaluateResponsePolicy(p,result.state,t+2001,ctx).decisions).toHaveLength(0);
  });
  it('allows one A witness to trigger both an occurrence and absence in ALL',()=>{
    const p=makePolicy({kind:'all',timing:unrestricted,children:[occurrence('a'),{kind:'absence',triggerSelectorId:'a',missingSelectorId:'b',timing:{kind:'within',durationMs:2000}}]});
    const a=fact(p,'a1','a',t),ctx=context(p,[a]),proof={selectorId:'b',sourceId:p.selectors[1].sourceId,registryId:'camera-a',scopeHash:ctx.locationHash,sourceContract:'contract',sourceRevision:'a'.repeat(64),epoch:'epoch',checkpointId:'checkpoint',proofRef:'proof',gapFree:true as const,clockErrorMs:0,lower:t,upper:t+2000,lowerInclusive:true,upperInclusive:true,watermark:t+2000};
    const result=evaluateResponsePolicy(p,state(p),t+3000,{...ctx,completeness:[proof]});expect(result.decisions[0].factIds).toEqual(['a1']);expect(result.state.v2?.committedStages.medium.factIds).toEqual(['a1','a1']);expect(new Set(result.state.v2?.committedStages.medium.nodePaths).size).toBe(2);
  });
  it('never accepts an order proof placing an occurrence strictly before itself',()=>{
    const p=makePolicy({kind:'sequence',timing:unrestricted,children:[occurrence('a'),occurrence('a')]}),a=fact(p,'a1','a',t,{producerId:'producer'}),ctx=context(p,[a]);
    const result=evaluateResponsePolicy(p,state(p),t+1,{...ctx,orderProofs:[{producerId:'producer',beforeOccurrenceId:'a1',afterOccurrenceId:'a1',proofRef:'proof'}]});expect(result.decisions).toHaveLength(0);
  });
  it('keeps withdrawal/cancellation from generating an action',()=>{
    const p=makePolicy(occurrence('a')),a=fact(p,'a1','a',t),closed={...state(p),status:'withdrawn' as const};
    expect(evaluateResponsePolicy(p,closed,t+1,context(p,[a])).decisions).toHaveLength(0);
  });
  it.each([2,5,10,15,7])('waits %i minutes and requires gap-free negative coverage',minutes=>{
    const p=makePolicy({kind:'absence',triggerSelectorId:'a',missingSelectorId:'b',timing:{kind:'within',durationMs:minutes*60_000}});
    const facts=[fact(p,'a1','a',t)],ctx=context(p,facts),deadline=t+minutes*60_000;
    const pending=evaluateResponsePolicy(p,state(p),deadline,ctx);expect(pending.decisions).toHaveLength(0);expect(pending.state.dueAt).toBe(deadline+1000);
    const proof={selectorId:'b',sourceId:p.selectors[1].sourceId,registryId:'camera-a',scopeHash:ctx.locationHash,sourceContract:'contract',sourceRevision:'a'.repeat(64),epoch:'epoch',checkpointId:'checkpoint',proofRef:'proof',gapFree:true as const,clockErrorMs:0,lower:t,upper:deadline,lowerInclusive:true,upperInclusive:true,watermark:deadline};
    expect(evaluateResponsePolicy(p,pending.state,deadline+1000,{...ctx,completeness:[proof]}).decisions).toHaveLength(1);
    expect(evaluateResponsePolicy(p,pending.state,deadline+1000,ctx).reasons[0].code).toBe('negative_completeness_unavailable');
  });
  it('retains simulated origin only on a witness that actually consumes simulated coverage',()=>{
    const p=makePolicy({kind:'absence',triggerSelectorId:'a',missingSelectorId:'b',timing:{kind:'within',durationMs:2000}}),a=fact(p,'a1','a',t),ctx=context(p,[a]);
    const proof={selectorId:'b',sourceId:p.selectors[1].sourceId,registryId:'camera-a',scopeHash:ctx.locationHash,sourceContract:'sim-contract',sourceRevision:'a'.repeat(64),epoch:'epoch',checkpointId:'checkpoint',proofRef:'c'.repeat(64),gapFree:true as const,origin:'simulated' as const,observedNowLowerAt:t+3000,simulatedGrantRef:{tenantId:p.tenantId,registryId:'camera-a',clientId:'client-a',iamGeneration:1,deviceGeneration:2,checkpointDigest:'c'.repeat(64)},clockErrorMs:0,lower:t,upper:t+2000,lowerInclusive:true,upperInclusive:true,watermark:t+2000};
    expect(evaluateResponsePolicy(p,state(p),t+3000,{...ctx,completeness:[{...proof,observedNowLowerAt:t+2999}]}).decisions).toHaveLength(0);
    const result=evaluateResponsePolicy(p,state(p),t+3000,{...ctx,completeness:[proof]});
    expect(result.decisions).toHaveLength(1);expect(result.state.v2?.committedStages.medium.coverageOrigin).toBe('simulated');
    expect(result.state.v2?.committedStages.medium.simulatedGrantRefs).toEqual([proof.simulatedGrantRef]);
    expect(evaluateResponsePolicy(p,state(p),t+3000,{...ctx,completeness:[{...proof,simulatedGrantRef:{...proof.simulatedGrantRef,tenantId:'foreign'}}]}).decisions).toHaveLength(0);
    const replay=evaluateResponsePolicy(p,result.state,t+3001,{...ctx,completeness:[]});expect(replay.state.v2?.committedStages.medium.coverageOrigin).toBe('simulated');
    const direct=makePolicy(occurrence('a')),directFact=fact(direct,'a1','a',t),other=evaluateResponsePolicy(direct,state(direct),t+3000,{...context(direct,[directFact]),completeness:[proof]});
    expect(other.state.v2?.committedStages.medium.coverageOrigin).toBeUndefined();
  });
  it('never finalizes an unrestricted absence and fails closed on capacity',()=>{
    const p=makePolicy({kind:'absence',triggerSelectorId:'a',missingSelectorId:'b',timing:unrestricted}),facts=[fact(p,'a1','a',t)],ctx=context(p,facts);
    expect(evaluateResponsePolicy(p,state(p),t+999_999,ctx).reasons[0].code).toBe('absence_deadline_unrestricted');
    expect(evaluateResponsePolicy(p,state(p),t+999_999,{...ctx,facts:Array.from({length:257},(_,i)=>fact(p,`a${i}`,'a',t))}).reasons[0].code).toBe('bounded_evidence_search_exhausted');
  });
  it('requires an inclusive gap-free union and lets an event at the deadline prevent absence',()=>{
    const p=makePolicy({kind:'absence',triggerSelectorId:'a',missingSelectorId:'b',timing:{kind:'within',durationMs:2000}}),a=fact(p,'a1','a',t),ctx=context(p,[a]);
    const common={selectorId:'b',sourceId:p.selectors[1].sourceId,registryId:'camera-a',scopeHash:ctx.locationHash,sourceContract:'contract',sourceRevision:'a'.repeat(64),epoch:'epoch',checkpointId:'checkpoint',proofRef:'proof',gapFree:true as const,clockErrorMs:0,watermark:t+2000};
    const left={...common,lower:t,upper:t+1000,lowerInclusive:true,upperInclusive:false},right={...common,lower:t+1000,upper:t+2000,lowerInclusive:true,upperInclusive:true};
    expect(evaluateResponsePolicy(p,state(p),t+3000,{...ctx,completeness:[left,right]}).decisions).toHaveLength(1);
    expect(evaluateResponsePolicy(p,state(p),t+3000,{...ctx,completeness:[left,{...right,lowerInclusive:false}]}).reasons[0].code).toBe('negative_completeness_unavailable');
    const b=fact(p,'b1','b',t+2000),withB=context(p,[a,b]),prevented=evaluateResponsePolicy(p,state(p),t+3000,{...withB,completeness:[left,right]});expect(prevented.decisions).toHaveLength(0);expect(prevented.reasons[0]).toMatchObject({state:'not_matched',code:'absence_prevented'});
  });
  it('holds uncertain order and schedules only an owner-supplied coverage retry',()=>{
    const p=makePolicy({kind:'absence',triggerSelectorId:'a',missingSelectorId:'b',timing:{kind:'within',durationMs:2000}}),a=fact(p,'a1','a',t),b=fact(p,'b1','b',t+2000,{onset:{lower:t+1999,upper:t+2001}});
    expect(evaluateResponsePolicy(p,state(p),t+3001,context(p,[a,b])).reasons[0].code).toBe('absence_order_unproven');
    const ctx=context(p,[a]);expect(evaluateResponsePolicy(p,state(p),t+3001,{...ctx,nextEvidenceRetryAt:t+5000}).state.dueAt).toBe(t+5000);
  });
  it('replays the original deadline without hot spinning and marks late evidence contested',()=>{
    const p=makePolicy({kind:'absence',triggerSelectorId:'a',missingSelectorId:'b',timing:{kind:'within',durationMs:2000}}),a=fact(p,'a1','a',t),ctx=context(p,[a]);
    const pending=evaluateResponsePolicy(p,state(p),t+1,ctx),replayed=evaluateResponsePolicy(p,pending.state,t+2,ctx);
    expect(replayed.state.v2?.absenceDeadlines).toEqual(pending.state.v2?.absenceDeadlines);expect(replayed.state.dueAt).toBe(t+3000);
    const stale=evaluateResponsePolicy(p,replayed.state,t+3001,{...ctx,nextEvidenceRetryAt:t+3000});expect(stale.state.dueAt).toBeUndefined();expect(stale.decisions).toHaveLength(0);
    const proof={selectorId:'b',sourceId:p.selectors[1].sourceId,registryId:'camera-a',scopeHash:ctx.locationHash,sourceContract:'contract',sourceRevision:'a'.repeat(64),epoch:'epoch',checkpointId:'checkpoint',proofRef:'proof',gapFree:true as const,clockErrorMs:0,lower:t,upper:t+2000,lowerInclusive:true,upperInclusive:true,watermark:t+2000};
    const committed=evaluateResponsePolicy(p,stale.state,t+3002,{...ctx,completeness:[proof]});expect(committed.decisions).toHaveLength(1);
    const b=fact(p,'late-b','b',t+1000),late=evaluateResponsePolicy(p,committed.state,t+4000,context(p,[a,b]));expect(late.decisions).toHaveLength(0);expect(late.reasons).toContainEqual(expect.objectContaining({code:'late_evidence_contested'}));
    expect(evaluateResponsePolicy(p,late.state,t+4001,context(p,[a,b])).reasons).toContainEqual(expect.objectContaining({code:'late_evidence_contested'}));
  });
  it('blocks a new dependent stage when late evidence contests its committed prerequisite',()=>{
    const p=makePolicy({kind:'absence',triggerSelectorId:'a',missingSelectorId:'b',timing:{kind:'within',durationMs:2000}});
    p.stages.push({id:'escalation',severity:'high',requires:['medium'],condition:{kind:'expression',version:2,root:occurrence('a')},routeRefs:[]});
    const a=fact(p,'a1','a',t),ctx=context(p,[a]),proof={selectorId:'b',sourceId:p.selectors[1].sourceId,registryId:'camera-a',scopeHash:ctx.locationHash,sourceContract:'contract',sourceRevision:'a'.repeat(64),epoch:'epoch',checkpointId:'checkpoint',proofRef:'proof',gapFree:true as const,clockErrorMs:0,lower:t,upper:t+2000,lowerInclusive:true,upperInclusive:true,watermark:t+2000};
    const first=evaluateResponsePolicy(p,state(p),t+3000,{...ctx,completeness:[proof]});expect(first.decisions.map(x=>x.stageId)).toEqual(['medium']);
    const b=fact(p,'late-b','b',t+1000),later=fact(p,'a2','a',t+4000),next=evaluateResponsePolicy(p,first.state,t+4001,context(p,[a,b,later]));
    expect(next.decisions).toHaveLength(0);expect(next.reasons).toContainEqual(expect.objectContaining({stageId:'escalation',state:'unknown',code:'contested_prerequisite'}));expect(next.state.stages.medium).toEqual(first.state.stages.medium);
  });
});
