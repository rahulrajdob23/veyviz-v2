import type {Connection} from 'mongoose';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {ResponsePolicyV2EvidenceOwner,type ResponsePolicyV2EvidenceRequest,type ResponsePolicyV2EvidenceCut} from './response-policy-v2-evidence.owner';
import {locationKey,policyHash,type PolicyTransaction} from './response-policy.contract';
import {policy as legacy} from './response-policy.test-fixtures';

function fixture(){
  const {windowMs:unused,...base}=legacy();void unused;
  const policy:ResponsePolicyV2={...base,schemaVersion:'responsePolicyV2',clear:'manual',
    selectors:[{id:'custom',kind:'alert_type',sourceId:'custom-alpha',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera-a']}],
    stages:[{id:'stage',severity:'medium',requires:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'custom'}},routeRefs:[]}]};
  const request:ResponsePolicyV2EvidenceRequest={policy,caseId:'case',caseVersion:1,caseHash:policyHash('case'),operation:'event',eventRef:'event'};
  const payloadHash=policyHash('event');let now=1000;
  const cut:ResponsePolicyV2EvidenceCut={context:{tenantId:policy.tenantId,policyId:policy.policyId,policyRevision:policy.revision,
    policyHash:policyHash(policy),locationHash:locationKey(policy.location),sourceRevisions:{custom:'a'.repeat(64)},
    facts:[{id:'event',payloadHash,selectorId:'custom',occurrenceId:'event',tenantId:policy.tenantId,registryId:'camera-a',locationHash:locationKey(policy.location),
      sourceId:'custom-alpha',sourceKind:'alert_type',sourceRevision:'a'.repeat(64),domainClass:'operational',onset:{lower:500,upper:500},kind:'point'}],
    completeness:[],orderProofs:[],retainedFactHashes:new Set([payloadHash])},
    facts:[{factId:'event',payloadHash,incidentId:'incident',registryId:'camera-a'}],validUntil:2000};
  const client={},inTransaction=jest.fn(()=>true),session={client,inTransaction};
  const tx={session} as unknown as PolicyTransaction;
  const connection={getClient:()=>client} as unknown as Connection;
  const read=jest.fn(async()=>({...structuredClone(cut),context:{...structuredClone(cut.context),retainedFactHashes:new Set(cut.context.retainedFactHashes)}}));
  const owner=new ResponsePolicyV2EvidenceOwner(connection,read,()=>now);
  return {owner,tx,session,request,cut,read,expire:()=>{now=2000;}};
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
