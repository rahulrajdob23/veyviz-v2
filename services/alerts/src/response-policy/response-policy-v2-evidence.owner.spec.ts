import type {Connection} from 'mongoose';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {ResponsePolicyV2EvidenceOwner,type ResponsePolicyV2EvidenceRequest,type ResponsePolicyV2EvidenceCut} from './response-policy-v2-evidence.owner';
import {locationKey,policyHash,type CaseState,type PolicyTransaction} from './response-policy.contract';
import {policy as legacy} from './response-policy.test-fixtures';

function fixture(){
  const {windowMs:unused,...base}=legacy();void unused;
  const policy:ResponsePolicyV2={...base,schemaVersion:'responsePolicyV2',clear:'manual',
    selectors:[{id:'custom',kind:'alert_type',sourceId:'custom-alpha',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera-a']}],
    stages:[{id:'stage',severity:'medium',requires:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'custom'}},routeRefs:[]}]};
  const before:CaseState={id:'case',tenantId:policy.tenantId,policyId:policy.policyId,revision:policy.revision,locationKey:locationKey(policy.location),
    openedAt:100,updatedAt:100,status:'active',version:1,facts:[],stages:{},registryIds:['camera-a'],acknowledged:false,timerGeneration:3};
  const after:CaseState={...structuredClone(before),version:2,timerGeneration:4,updatedAt:200};
  const request:ResponsePolicyV2EvidenceRequest={policy,caseId:'case',caseVersion:before.version,caseHash:policyHash(before),operation:'event',eventRef:'event'};
  const payloadHash=policyHash('event');let now=1000;
  const cut:ResponsePolicyV2EvidenceCut={context:{tenantId:policy.tenantId,policyId:policy.policyId,policyRevision:policy.revision,
    policyHash:policyHash(policy),locationHash:locationKey(policy.location),sourceRevisions:{custom:'a'.repeat(64)},
    facts:[{id:'event',payloadHash,selectorId:'custom',occurrenceId:'event',tenantId:policy.tenantId,registryId:'camera-a',locationHash:locationKey(policy.location),
      sourceId:'custom-alpha',sourceKind:'alert_type',sourceRevision:'a'.repeat(64),domainClass:'operational',onset:{lower:500,upper:500},kind:'point'}],
    completeness:[],orderProofs:[],retainedFactHashes:new Set([payloadHash])},
    facts:[{factId:'event',payloadHash,incidentId:'incident',registryId:'camera-a'}],validUntil:2000};
  const client={},inTransaction=jest.fn(()=>true),session={client,inTransaction};
  const rows=new Map<string,unknown>([['case:case',before],['head:head',{revision:policy.revision,publishedRevision:policy.revision,enabled:true}],['revision:'+policy.revision,policy]]);
  const tx={session,get:async(kind:string,key:string)=>structuredClone(rows.get(`${kind}:${key}`)??null)} as unknown as PolicyTransaction;
  const connection={getClient:()=>client} as unknown as Connection;
  const read=jest.fn(async(_tx:PolicyTransaction,_request:ResponsePolicyV2EvidenceRequest):Promise<ResponsePolicyV2EvidenceCut|null>=>({...structuredClone(cut),context:{...structuredClone(cut.context),retainedFactHashes:new Set(cut.context.retainedFactHashes)}}));
  const currentEvent=jest.fn(async(_tx:PolicyTransaction,_request:ResponsePolicyV2EvidenceRequest,_fact:ResponsePolicyV2EvidenceCut['facts'][number])=>true),owner=new ResponsePolicyV2EvidenceOwner(connection,read,()=>now,currentEvent);
  return {owner,connection,tx,session,request,cut,read,currentEvent,rows,before,after,expire:()=>{now=2000;}};
}
describe('V2 transaction-bound owner evidence',()=>{
  it('issues only from an active same-owner transaction and rejects fabricated capabilities',async()=>{
    const f=fixture();expect(f.owner.inspect({})).toBeNull();
    expect(await f.owner.currentInSession(f.tx,{},f.request)).toBeNull();
    f.session.inTransaction.mockReturnValue(false);expect(await f.owner.prepareInSession(f.tx,f.request)).toBeNull();
    f.session.inTransaction.mockReturnValue(true);f.session.client={};expect(await f.owner.prepareInSession(f.tx,f.request)).toBeNull();
    expect(f.read).not.toHaveBeenCalled();
  });
  it('returns detached evidence and revalidates the exact cut in the same transaction',async()=>{
    const f=fixture(),cap=(await f.owner.prepareInSession(f.tx,f.request))!;
    const inspected=f.owner.inspect(cap)!;inspected.facts[0].incidentId='changed';inspected.context.retainedFactHashes=new Set();
    expect(f.owner.inspect(cap)?.facts[0].incidentId).toBe('incident');
    const current=(await f.owner.currentInSession(f.tx,cap,f.request))!;
    const {retainedFactHashes,...currentContext}=current.context,{retainedFactHashes:expectedHashes,...expectedContext}=f.cut.context;
    expect({...current,context:currentContext}).toEqual({...f.cut,context:expectedContext});
    // Native structuredClone returns a Set from outside Jest's comparison realm.
    expect([...retainedFactHashes]).toEqual([...expectedHashes]);
    expect(retainedFactHashes.has(f.cut.context.facts[0].payloadHash)).toBe(true);
    expect(retainedFactHashes).not.toBe(expectedHashes);
    expect(await f.owner.currentInSession({...f.tx},cap,f.request)).toBeNull();
    expect(await f.owner.currentInSession(f.tx,cap,{...f.request,caseVersion:2})).toBeNull();
  });
  it('rejects expired, changed and unavailable owner evidence',async()=>{
    const f=fixture(),cap=(await f.owner.prepareInSession(f.tx,f.request))!;
    f.cut.facts[0].incidentId='changed';expect(await f.owner.currentInSession(f.tx,cap,f.request)).toBeNull();
    f.expire();expect(f.owner.inspect(cap)).toBeNull();expect(await f.owner.currentInSession(f.tx,cap,f.request)).toBeNull();
    expect(await f.owner.prepareInSession(f.tx,f.request)).toBeNull();
  });
  it('revalidates only the exact persisted next case against the original transaction and cut',async()=>{
    const f=fixture(),cap=(await f.owner.prepareInSession(f.tx,f.request))!;f.rows.set('case:case',structuredClone(f.after));
    expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,f.after)).not.toBeNull();
    expect(f.currentEvent).toHaveBeenCalledWith(f.tx,f.request,f.cut.facts[0]);
    expect(f.read).toHaveBeenLastCalledWith(f.tx,{...f.request,caseVersion:2,caseHash:policyHash(f.after)});
    expect(await f.owner.currentAfterTransitionInSession({...f.tx},cap,f.request,f.after)).toBeNull();
    expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,{...f.request,caseVersion:2},f.after)).toBeNull();
    expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,{...f.after,id:'foreign'})).toBeNull();
    expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,{...f.after,version:3})).toBeNull();
    expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,{...f.after,timerGeneration:9})).toBeNull();
    f.rows.set('case:case',{...f.after,acknowledged:true});expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,f.after)).toBeNull();
  });
  it('does not let the reader mutate the after-request used for validation',async()=>{
    const f=fixture(),cap=(await f.owner.prepareInSession(f.tx,f.request))!;f.rows.set('case:case',structuredClone(f.after));
    f.read.mockImplementationOnce(async(_tx,request)=>{request.caseVersion=999;request.policy.tenantId='foreign';const cut=structuredClone(f.cut);cut.context.retainedFactHashes=new Set(f.cut.context.retainedFactHashes);return cut;});
    expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,f.after)).not.toBeNull();
    expect(f.request.caseVersion).toBe(1);expect(f.request.policy.tenantId).toBe(f.before.tenantId);
  });
  it('rejects changed policy authority, changed evidence and expiry after the transition',async()=>{
    const f=fixture(),cap=(await f.owner.prepareInSession(f.tx,f.request))!;f.rows.set('case:case',structuredClone(f.after));
    f.rows.set('head:head',{revision:1,publishedRevision:1,enabled:false});expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,f.after)).toBeNull();
    f.rows.set('head:head',{revision:1,publishedRevision:1,enabled:true,withdrawnThroughRevision:1});expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,f.after)).toBeNull();
    f.rows.set('head:head',{revision:1,publishedRevision:1,enabled:true});f.read.mockResolvedValueOnce(null);
    expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,f.after)).toBeNull();
    f.rows.set('revision:1',{...f.request.policy,name:'changed'});
    expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,f.after)).toBeNull();
    f.rows.set('revision:1',f.request.policy);f.cut.facts[0].incidentId='other';expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,f.after)).toBeNull();
    f.expire();expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,f.after)).toBeNull();
  });
  it('requires the genuine generic current-event check and isolates its inputs',async()=>{
    const f=fixture(),withoutCheck=new ResponsePolicyV2EvidenceOwner(f.connection,f.read,()=>1000),missing=(await withoutCheck.prepareInSession(f.tx,f.request))!;
    const cap=(await f.owner.prepareInSession(f.tx,f.request))!;f.rows.set('case:case',structuredClone(f.after));
    expect(await withoutCheck.currentAfterTransitionInSession(f.tx,missing,f.request,f.after)).toBeNull();
    f.currentEvent.mockImplementationOnce(async(_tx,request,fact)=>{request.policy.tenantId='foreign';fact.registryId='foreign';return true;});
    expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,f.after)).not.toBeNull();
    expect(f.request.policy.tenantId).toBe(f.before.tenantId);expect(f.cut.facts[0].registryId).toBe('camera-a');
  });
  it('fails closed when current SOURCE is revoked or the callback changes the case or head',async()=>{
    const f=fixture(),cap=(await f.owner.prepareInSession(f.tx,f.request))!;f.rows.set('case:case',structuredClone(f.after));
    f.currentEvent.mockResolvedValueOnce(false);expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,f.after)).toBeNull();
    f.currentEvent.mockImplementationOnce(async()=>{f.rows.set('case:case',{...f.after,acknowledged:true});return true;});
    expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,f.after)).toBeNull();
    f.rows.set('case:case',structuredClone(f.after));f.currentEvent.mockImplementationOnce(async()=>{f.rows.set('head:head',{revision:1,enabled:false});return true;});
    expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,f.request,f.after)).toBeNull();
  });
  it('uses the original timer request while checking the exact next timer generation',async()=>{
    const f=fixture(),{eventRef:unused,...base}=f.request;void unused;
    const timer={...base,operation:'timer' as const,timerGeneration:f.before.timerGeneration,dueAt:1000};
    const cap=(await f.owner.prepareInSession(f.tx,timer))!;f.rows.set('case:case',structuredClone(f.after));
    expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,timer,f.after)).not.toBeNull();expect(f.currentEvent).not.toHaveBeenCalled();
    expect(await f.owner.currentAfterTransitionInSession(f.tx,cap,{...timer,timerGeneration:4},f.after)).toBeNull();
  });
  it('includes retained evidence membership in the immutable cut digest',async()=>{
    const f=fixture(),cap=(await f.owner.prepareInSession(f.tx,f.request))!;
    f.cut.context.retainedFactHashes=new Set([...f.cut.context.retainedFactHashes,'b'.repeat(64)]);
    expect(await f.owner.currentInSession(f.tx,cap,f.request)).toBeNull();
  });
  it('requires exact unique committed fact metadata and pinned source/scope bindings',async()=>{
    const f=fixture();f.cut.facts.push({...f.cut.facts[0]});expect(await f.owner.prepareInSession(f.tx,f.request)).toBeNull();
    f.cut.facts.pop();f.cut.facts[0].registryId='other';expect(await f.owner.prepareInSession(f.tx,f.request)).toBeNull();
    f.cut.facts[0].registryId='camera-a';f.cut.context.facts[0].sourceRevision='b'.repeat(64);
    expect(await f.owner.prepareInSession(f.tx,f.request)).toBeNull();
  });
  it('does not grant an event association or accept mixed timer/event operation fields',async()=>{
    const f=fixture();expect(await f.owner.prepareInSession(f.tx,{...f.request,eventRef:'other'})).toBeNull();
    expect(await f.owner.prepareInSession(f.tx,{...f.request,dueAt:1000})).toBeNull();
    const {eventRef:unused,...request}=f.request;void unused;
    expect(await f.owner.prepareInSession(f.tx,{...request,operation:'timer',timerGeneration:0,dueAt:1000})).not.toBeNull();
  });
});
