import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {ResponsePolicyService} from './response-policy.service';
import {ResponsePolicyV2EvidenceOwner,type ResponsePolicyV2EvidenceCut} from './response-policy-v2-evidence.owner';
import {type ActionableFact,type CaseState,type PolicyTransaction,locationKey,policyHash} from './response-policy.contract';
import {policy as legacy} from './response-policy.test-fixtures';
import {validateV2CaseProgress} from './response-policy.store';

describe('V2 case transaction seam (model doubles; no real owner or Mongo proof)',()=>{
  const t=Date.parse('2026-01-01T00:00:00Z'),token={};let clock:number;
  const selected=():ResponsePolicyV2=>{const {windowMs:unused,...base}=legacy();void unused;return {...base,schemaVersion:'responsePolicyV2',effectiveFrom:t-1,allowedLatenessMs:1000,
    selectors:['custom-a','custom-b'].map((sourceId,index)=>({id:index?'b':'a',kind:'alert_type' as const,sourceId,sourceRevision:'a'.repeat(64),domainClass:'operational' as const,registryIds:['camera-a']})),
    stages:[{id:'medium',severity:'medium',requires:[],condition:{kind:'expression',version:2,root:{kind:'absence',triggerSelectorId:'a',missingSelectorId:'b',timing:{kind:'within',durationMs:2000}}},routeRefs:[]}],clear:'manual'};};
  const initial=(p:ResponsePolicyV2):CaseState=>({id:'case-a',tenantId:p.tenantId,policyId:p.policyId,revision:p.revision,locationKey:locationKey(p.location),openedAt:t,updatedAt:t,status:'active',version:0,facts:[],stages:{},registryIds:['camera-a'],acknowledged:false,timerGeneration:0});
  const createStore=(p:ResponsePolicyV2)=>{
    let records=new Map<string,unknown>([['head:head',{revision:1,publishedRevision:1,enabled:true}],['revision:1',p],['case:case-a',initial(p)]]);
    const store={transaction:async(_tenant:string,_policy:string,work:(tx:any)=>Promise<unknown>)=>{const copy=structuredClone(records),tx={session:{client:token,inTransaction:()=>true},get:async(kind:string,key:string)=>structuredClone(copy.get(`${kind}:${key}`)??null),put:async(kind:string,key:string,value:unknown)=>{copy.set(`${kind}:${key}`,structuredClone(value));},append:async(kind:string,key:string,value:unknown)=>{const k=`${kind}:${key}`,prior=copy.get(k);if(prior!==undefined&&policyHash(prior)!==policyHash(value))throw Error('immutable conflict');copy.set(k,structuredClone(value));}};const out=await work(tx);records=copy;return out;}};
    return {store,read:(kind:string,key:string)=>structuredClone(records.get(`${kind}:${key}`)),write:(kind:string,key:string,value:unknown)=>records.set(`${kind}:${key}`,structuredClone(value)),remove:(kind:string,key:string)=>records.delete(`${kind}:${key}`)};
  };
  const cutFor=(p:ResponsePolicyV2):ResponsePolicyV2EvidenceCut=>{
    const payloadHash=policyHash(['fact','a1']),fact={id:'a1',payloadHash,selectorId:'a',occurrenceId:'a1',tenantId:p.tenantId,registryId:'camera-a',locationHash:locationKey(p.location),sourceId:'custom-a',sourceKind:'alert_type' as const,sourceRevision:'a'.repeat(64),domainClass:'operational' as const,onset:{lower:t,upper:t},kind:'point' as const};
    return {validUntil:t+1_000_000,context:{tenantId:p.tenantId,policyId:p.policyId,policyRevision:p.revision,policyHash:policyHash(p),locationHash:locationKey(p.location),sourceRevisions:{a:'a'.repeat(64),b:'a'.repeat(64)},facts:[fact],completeness:[],orderProofs:[],retainedFactHashes:new Set([payloadHash])},facts:[{factId:'a1',payloadHash,incidentId:'incident-a',registryId:'camera-a'}]};
  };
  const ownerFor=(reader:()=>ResponsePolicyV2EvidenceCut|null,currentEvent=jest.fn(async()=>true))=>new ResponsePolicyV2EvidenceOwner({getClient:()=>token} as never,async()=>reader(),()=>clock,currentEvent);
  const service=(store:unknown,owner?:ResponsePolicyV2EvidenceOwner,capture?:jest.Mock,project?:jest.Mock)=>new ResponsePolicyService(store as never,{} as never,undefined,undefined,()=>clock,undefined,undefined,undefined,undefined,undefined,owner,capture,project);
  beforeEach(()=>{clock=t+1;});
  it('joins an existing scoped transaction and rolls back when its caller aborts',async()=>{
    const p=selected(),db=createStore(p),subject=service(db.store,ownerFor(()=>cutFor(p))),before=db.read('case','case-a');
    await expect(db.store.transaction(p.tenantId,p.policyId,async tx=>{
      expect(await subject.advanceV2CaseInSession(tx,p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0}))
        .toMatchObject({status:'applied',version:1});
      throw new Error('outer_transaction_abort');
    })).rejects.toThrow('outer_transaction_abort');
    expect(db.read('case','case-a')).toEqual(before);expect(db.read('v2.event-receipt',policyHash(['a1']))).toBeUndefined();
  });
  it('retains A and its deadline, revalidates duplicate event, and consumes a later timer only with callbacks',async()=>{
    const p=selected(),db=createStore(p);let cut=cutFor(p);const currentEvent=jest.fn(async()=>true),owner=ownerFor(()=>cut,currentEvent),capture=jest.fn(async()=>undefined),project=jest.fn(async()=>undefined),subject=service(db.store,owner,capture,project);
    expect(await subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0})).toMatchObject({status:'applied',version:1});
    const pending=db.read('case','case-a') as CaseState;expect(pending.dueAt).toBe(t+3000);expect(pending.v2?.acceptedFacts).toHaveLength(1);
    expect(await subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0})).toMatchObject({status:'duplicate',version:1});expect(currentEvent).toHaveBeenCalledTimes(1);
    const originalCut=cut;cut={...cut,context:{...cut.context,facts:[{...cut.context.facts[0],onset:{lower:t+1,upper:t+1}}]}};
    await expect(subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0})).rejects.toThrow('response_policy_v2_evidence_unavailable');
    expect(db.read('case','case-a')).toEqual(pending);cut=originalCut;
    let reads=0;const changedDuringReplay=service(db.store,ownerFor(()=>++reads===3?{...cut,validUntil:cut.validUntil-1}:cut));
    await expect(changedDuringReplay.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0})).rejects.toThrow('response_policy_v2_authority_changed');
    expect(db.read('case','case-a')).toEqual(pending);
    const unretained={...pending,v2:{...pending.v2!,acceptedFacts:[...pending.v2!.acceptedFacts,{id:'other',payloadHash:policyHash('other')}]}};
    db.write('case','case-a',unretained);
    await expect(subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0})).rejects.toThrow('response_policy_v2_evidence_unavailable');
    expect(db.read('case','case-a')).toEqual(unretained);db.write('case','case-a',pending);
    clock=t+3000;cut={...cut,context:{...cut.context,completeness:[{selectorId:'b',sourceId:'custom-b',registryId:'camera-a',scopeHash:locationKey(p.location),sourceContract:'contract',sourceRevision:'a'.repeat(64),epoch:'e',checkpointId:'checkpoint',proofRef:'proof',gapFree:true,clockErrorMs:0,lower:t,upper:t+2000,lowerInclusive:true,upperInclusive:true,watermark:t+2000}]}};
    const resumed=service(db.store,owner,capture,project);expect(await resumed.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'timer',expectedCaseVersion:1,timerGeneration:1,dueAt:t+3000})).toMatchObject({status:'applied',version:2});
    expect(capture).toHaveBeenCalledTimes(1);expect(project).toHaveBeenCalledTimes(1);expect((db.read('case','case-a') as CaseState).v2?.committedStages.medium).toBeDefined();
    await expect(resumed.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'timer',expectedCaseVersion:1,timerGeneration:1,dueAt:t+3000})).rejects.toThrow('response_policy_v2_stale_timer');
  });
  it('fails closed if an accepted event has lost its duplicate receipt',async()=>{
    const p=selected(),db=createStore(p),currentEvent=jest.fn(async()=>true),subject=service(db.store,ownerFor(()=>cutFor(p),currentEvent));
    await subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0});
    const before=db.read('case','case-a');db.remove('v2.event-receipt',policyHash(['a1']));
    await expect(subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:1})).rejects.toThrow('response_policy_v2_authority_changed');
    expect(db.read('case','case-a')).toEqual(before);expect(currentEvent).toHaveBeenCalledTimes(1);
  });
  it('does not consume a decision without both downstream owner callbacks',async()=>{
    const p=selected(),db=createStore(p);let cut=cutFor(p);const owner=ownerFor(()=>cut),subject=service(db.store,owner);
    await subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0});clock=t+3000;
    cut={...cut,context:{...cut.context,completeness:[{selectorId:'b',sourceId:'custom-b',registryId:'camera-a',scopeHash:locationKey(p.location),sourceContract:'contract',sourceRevision:'a'.repeat(64),epoch:'e',checkpointId:'checkpoint',proofRef:'proof',gapFree:true,clockErrorMs:0,lower:t,upper:t+2000,lowerInclusive:true,upperInclusive:true,watermark:t+2000}]}};
    const before=db.read('case','case-a');await expect(subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'timer',expectedCaseVersion:1,timerGeneration:1,dueAt:t+3000})).rejects.toThrow('response_policy_v2_execution_unavailable');expect(db.read('case','case-a')).toEqual(before);
  });
  it('rejects missing authority, foreign fact metadata, withdrawal and conflicting replay',async()=>{
    const p=selected(),db=createStore(p);let cut=cutFor(p);await expect(service(db.store).advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0})).rejects.toThrow('response_policy_v2_owner_unavailable');
    const bad=ownerFor(()=>({...cut,facts:[{...cut.facts[0],registryId:'foreign'}]}));await expect(service(db.store,bad).advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0})).rejects.toThrow();
    const owner=ownerFor(()=>cut),subject=service(db.store,owner);await subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0});
    const changed=policyHash(['changed']);cut={...cut,context:{...cut.context,facts:[{...cut.context.facts[0],payloadHash:changed}],retainedFactHashes:new Set([changed])},facts:[{...cut.facts[0],payloadHash:changed}]};
    await expect(subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0})).rejects.toThrow('response_policy_v2_input_conflict');
    db.write('head','head',{revision:1,publishedRevision:1,enabled:false,withdrawnThroughRevision:1});await expect(subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0})).rejects.toThrow('response_policy_v2_unavailable');
  });
  it('keeps V1 rows unchanged and rejects malformed or unretained V2 progress',()=>{
    const p=selected(),base=initial(p),hash=policyHash(['fact','a1']);expect(validateV2CaseProgress(base)).toBe(true);
    const v2={version:2 as const,policyRevision:1,policyHash:policyHash(p),acceptedFacts:[{id:'a1',payloadHash:hash}],contestedStages:[],committedStages:{},absenceDeadlines:[{path:'node',stageId:'medium',missingSelectorId:'b',triggerId:'a1',triggerHash:hash,lower:t+2000,upper:t+2000,dueAt:t+3000}]};
    expect(validateV2CaseProgress({...base,v2})).toBe(true);
    expect(validateV2CaseProgress({...base,v2:{...v2,policyRevision:2}})).toBe(false);
    expect(validateV2CaseProgress({...base,v2:{...v2,acceptedFacts:[]}})).toBe(false);
    expect(validateV2CaseProgress({...base,v2:{...v2,absenceDeadlines:[{...v2.absenceDeadlines[0],dueAt:t}]}})).toBe(false);
  });
  it('rolls back case and actionables when the owner cut changes after capture',async()=>{
    const p=selected(),db=createStore(p);let cut=cutFor(p);const owner=ownerFor(()=>cut),capture=jest.fn(async()=>{cut={...cut,validUntil:cut.validUntil-1};}),project=jest.fn(async()=>undefined),subject=service(db.store,owner,capture,project);
    await subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0});clock=t+3000;
    cut={...cut,context:{...cut.context,completeness:[{selectorId:'b',sourceId:'custom-b',registryId:'camera-a',scopeHash:locationKey(p.location),sourceContract:'contract',sourceRevision:'a'.repeat(64),epoch:'e',checkpointId:'checkpoint',proofRef:'proof',gapFree:true,clockErrorMs:0,lower:t,upper:t+2000,lowerInclusive:true,upperInclusive:true,watermark:t+2000}]}};
    const before=db.read('case','case-a');await expect(subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'timer',expectedCaseVersion:1,timerGeneration:1,dueAt:t+3000})).rejects.toThrow('response_policy_v2_authority_changed');
    expect(db.read('case','case-a')).toEqual(before);expect(capture).toHaveBeenCalledTimes(1);
  });
  it('rolls back the case, timer receipt and actionable when a callback changes the persisted after-state',async()=>{
    const p=selected(),db=createStore(p);let cut=cutFor(p);
    const capture=jest.fn(async(tx:PolicyTransaction,_policy:unknown,_before:CaseState,after:CaseState,_fact:ActionableFact)=>{await tx.put('case',after.id,{...after,acknowledged:true});});
    const project=jest.fn(async(tx:PolicyTransaction)=>{await tx.put('result-fixture','case-a',{created:true});});
    const subject=service(db.store,ownerFor(()=>cut),capture,project);
    await subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0});const priorReceipt=db.read('v2.event-receipt',policyHash(['a1']));clock=t+3000;
    cut={...cut,context:{...cut.context,completeness:[{selectorId:'b',sourceId:'custom-b',registryId:'camera-a',scopeHash:locationKey(p.location),sourceContract:'contract',sourceRevision:'a'.repeat(64),epoch:'e',checkpointId:'checkpoint',proofRef:'proof',gapFree:true,clockErrorMs:0,lower:t,upper:t+2000,lowerInclusive:true,upperInclusive:true,watermark:t+2000}]}};
    const before=db.read('case','case-a');await expect(subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'timer',expectedCaseVersion:1,timerGeneration:1,dueAt:t+3000})).rejects.toThrow('response_policy_v2_authority_changed');
    expect(db.read('case','case-a')).toEqual(before);expect(db.read('trace','case-a:2')).toBeUndefined();
    const fact=capture.mock.calls[0][4];expect(db.read('actionable',fact.id)).toBeUndefined();
    expect(db.read('result-fixture','case-a')).toBeUndefined();expect(db.read('v2.event-receipt',policyHash(['a1']))).toEqual(priorReceipt);
  });
  it('rolls back callback effects when current source or camera authority becomes unavailable',async()=>{
    const p=selected(),db=createStore(p);let cut:ResponsePolicyV2EvidenceCut|null=cutFor(p);
    const capture=jest.fn(async()=>{cut=null;}),subject=service(db.store,ownerFor(()=>cut),capture,jest.fn(async()=>undefined));
    await subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0});clock=t+3000;
    cut={...cutFor(p),context:{...cutFor(p).context,completeness:[{selectorId:'b',sourceId:'custom-b',registryId:'camera-a',scopeHash:locationKey(p.location),sourceContract:'contract',sourceRevision:'a'.repeat(64),epoch:'e',checkpointId:'checkpoint',proofRef:'proof',gapFree:true,clockErrorMs:0,lower:t,upper:t+2000,lowerInclusive:true,upperInclusive:true,watermark:t+2000}]}};
    const before=db.read('case','case-a');await expect(subject.advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'timer',expectedCaseVersion:1,timerGeneration:1,dueAt:t+3000})).rejects.toThrow('response_policy_v2_authority_changed');
    expect(db.read('case','case-a')).toEqual(before);expect(db.read('trace','case-a:2')).toBeUndefined();
  });
  it('keeps an existing case pinned to its old published revision after a later head',async()=>{
    const p=selected(),db=createStore(p),owner=ownerFor(()=>cutFor(p));db.write('head','head',{revision:2,publishedRevision:2,enabled:true});
    expect(await service(db.store,owner).advanceV2Case(p.tenantId,p.policyId,'case-a',{kind:'event',eventRef:'a1',expectedCaseVersion:0})).toMatchObject({status:'applied',version:1});
  });
});
