import type {Connection} from 'mongoose';
import {ruleEpisodeHash as hash} from '@veyviz/contracts/dist/rule-episode-v1';
import {PolicyCoverageImmutableReader} from './policy-coverage-immutable-reader';

const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
const bound=(at:number)=>({lowerAt:at,upperAt:at+1,errorMs:1,bootId:ids[0],monotonicNs:String(at)});
const scope={tenantId:'tenant',registryId:'camera',siteId:'site',agentId:'agent',cameraId:'camera',streamPolicyVersion:1,streamPolicyHash:'a'.repeat(64),variant:'sd',expectedPublishing:'continuous'};
const approvalEpoch={sourceId:'source',sourceRevision:1,monitorRevision:'b'.repeat(64)};
const seal=(body:object)=>({...body,cutHash:hash({...body,cutHash:undefined})});
const row=(data:any)=>({tenantId:data.tenantId,registryId:data.registryId,sequence:data.sequence,observationId:data.observationId,data});
const query=(value:unknown)=>{const q={readConcern:()=>q,lean:()=>q,sort:()=>q,limit:()=>q,exec:async()=>value};return q;};
function fixture(){
 const good=bound(100),bad=bound(110),later=bound(120);
 const base={version:1,tenantId:'tenant',registryId:'camera'};
 const prior=seal({...base,sequence:1,observationId:ids[0],observation:{...base,state:'ready',scope},bound:good,lastGood:good,approvalEpochs:[approvalEpoch],previousHash:'0'.repeat(64)});
 const opening=seal({...base,sequence:2,observationId:ids[1],observation:{...base,state:'not_ready',scope},bound:bad,lastGood:good,firstBad:bad,confirmedThrough:bad,approvalEpochs:[approvalEpoch],episodeId:ids[0],openingObservationId:ids[1],previousHash:prior.cutHash});
 const end=seal({...opening,sequence:3,observationId:ids[2],bound:later,confirmedThrough:later,previousHash:opening.cutHash,cutHash:undefined});
 const entries=[row(opening),row(end)],chain=[row(opening),row(end)],previous=row(prior);
 const model={find:jest.fn().mockImplementationOnce(()=>query(entries)).mockImplementationOnce(()=>query(chain)),findOne:jest.fn().mockImplementationOnce(()=>query(previous))};
 const connection={model:(name:string)=>name==='MeasurementWorkFence'?{findOne:()=>query({})}:model} as unknown as Connection;
 const request={tenantId:'tenant',registryId:'camera',episodeId:ids[0],openingObservationId:ids[1],openingCutHash:opening.cutHash,terminalObservationId:ids[2],terminalCutHash:end.cutHash,approvalEpoch};
 return {reader:new PolicyCoverageImmutableReader(connection),request,entries,chain,previous,end,model};
}
describe('immutable coverage interval',()=>{
 it('returns bounded past evidence and rejects a forged envelope',async()=>{
  const good=fixture();expect(await good.reader.read(good.request)).toMatchObject({quality:'immutable_observed_interval',positiveSince:111,confirmedThrough:120});
  const forged=fixture();forged.chain[1].registryId='other';expect(await forged.reader.read(forged.request)).toBeNull();
 });
 it('rejects missing or foreign last-good provenance',async()=>{
  const f=fixture();f.previous.observationId=ids[2];expect(await f.reader.read(f.request)).toBeNull();
 });
 it('holds a different approval epoch',async()=>{
  const f=fixture();f.request.approvalEpoch={...approvalEpoch,sourceRevision:2};expect(await f.reader.read(f.request)).toBeNull();
 });
 it('distinguishes a witnessed ready successor from unknown',async()=>{
  for(const state of ['ready','unknown'] as const){
   const f=fixture(),at=bound(130),observation={version:1,tenantId:'tenant',registryId:'camera',state,...(state==='ready'?{scope}:{reason:'control_unavailable'})};
   const next=seal({version:1,tenantId:'tenant',registryId:'camera',sequence:4,observationId:'44444444-4444-4444-8444-444444444444',observation,
     bound:at,...(state==='ready'?{lastGood:at,recovery:at}:{unknownGap:at}),approvalEpochs:[approvalEpoch],previousHash:f.end.cutHash});
   f.model.findOne.mockImplementationOnce(()=>query(row(f.end))).mockImplementationOnce(()=>query(row(next)));
   const result=await f.reader.transition({...f.request,transitionObservationId:next.observationId,transitionCutHash:next.cutHash});
   expect(result?.state).toBe(state);if(state==='unknown')expect(result?.observedUpperAt).toBeUndefined();else expect(result?.observedUpperAt).toBe(131);
  }
 });
});
