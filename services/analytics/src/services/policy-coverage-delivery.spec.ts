import {of} from 'rxjs';
import {ruleEpisodeHash as hash} from '@veyviz/contracts/dist/rule-episode-v1';
import {PolicyCoverageDelivery} from './policy-coverage-delivery';
const monitor={version:1,tenantId:'tenant-a',policyId:'policy-a',policyRevision:1,policyHash:'a'.repeat(64),sourceId:'approved-a',sourceRevision:2,sourceName:'Coverage',typeKey:'camera-health',registryId:'camera-a',siteId:'site-a',monitorRevision:'b'.repeat(64)};
const episode='11111111-1111-4111-8111-111111111111',opening='22222222-2222-4222-8222-222222222222';
describe('coverage opening delivery',()=>{
 it('does not drain queued openings while qualification is off',async()=>{
  const previous=process.env.I3_HEALTH_PATH_QUALIFIED;process.env.I3_HEALTH_PATH_QUALIFIED='false';
  try{const owner=Object.create(PolicyCoverageDelivery.prototype),model=jest.fn();Reflect.set(owner,'connection',{model});Reflect.set(owner,'alerts',{close:jest.fn()});owner.onModuleInit();
   expect(await owner.tick()).toBe(false);expect(model).not.toHaveBeenCalled();owner.onModuleDestroy();}
  finally{if(previous===undefined)delete process.env.I3_HEALTH_PATH_QUALIFIED;else process.env.I3_HEALTH_PATH_QUALIFIED=previous;}
 });
 it('replays deterministic original SOURCE identity from an already persisted row',async()=>{
  const old=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  try{
   const owner=Object.create(PolicyCoverageDelivery.prototype),id=`observed-coverage:${hash(['tenant-a','camera-a','approved-a',episode])}`,updateOne=jest.fn(async()=>({modifiedCount:1}));
   const send=jest.fn((command:{cmd:string},_payload:unknown)=>of(command.cmd==='alerts.health.coverage.create.v1'?{id}:{data:[monitor]}));
   const bound={lowerAt:2000,upperAt:2001,errorMs:1,bootId:episode,monotonicNs:'2000'};
   const body={version:1,tenantId:'tenant-a',registryId:'camera-a',sequence:2,observationId:opening,observation:{version:1,tenantId:'tenant-a',registryId:'camera-a',state:'not_ready',scope:{tenantId:'tenant-a',registryId:'camera-a',siteId:'site-a',agentId:'agent',cameraId:'camera',streamPolicyVersion:1,streamPolicyHash:'a'.repeat(64),variant:'sd',expectedPublishing:'continuous'}},bound,lastGood:bound,firstBad:bound,confirmedThrough:bound,episodeId:episode,openingObservationId:opening,previousHash:'0'.repeat(64)};
   const cutHash=hash({...body,cutHash:undefined}),data={...body,cutHash},q={readConcern(){return this;},lean(){return this;},exec:async()=>({sequence:2,observationId:opening,data})};
   Reflect.set(owner,'alerts',{send});Reflect.set(owner,'connection',{model:(name:string)=>name==='PolicyCoverageDelivery'?{updateOne}:{findOne:()=>q}});
   const row={_id:'row',tenantId:'tenant-a',registryId:'camera-a',sourceId:'approved-a',episodeId:episode,sequence:2,data:{status:'opening_pending',monitor,
    openingObservationId:opening,openingCutHash:cutHash,scopeHash:'d'.repeat(64),sourceTs:2000}};
   await Reflect.get(owner,'deliver').call(owner,row);await Reflect.get(owner,'deliver').call(owner,row);
   expect(send.mock.calls[1][0]).toEqual({cmd:'alerts.health.coverage.create.v1'});expect(send.mock.calls[3][0]).toEqual({cmd:'alerts.health.coverage.create.v1'});
   const request=send.mock.calls[1][1];expect(request).toMatchObject({monitor,interval:{episodeId:episode,openingObservationId:opening,openingCutHash:cutHash}});
   expect(send.mock.calls[3][1]).toEqual(request);
  }finally{if(old===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=old;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
 });
});

it('keeps an immutable offline anchor while unknown acknowledgements advance a separate durable cursor',async()=>{
 const old=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
 try{
  const owner=Object.create(PolicyCoverageDelivery.prototype),scope={tenantId:'tenant-a',registryId:'camera-a',siteId:'site-a',agentId:'agent',cameraId:'camera',streamPolicyVersion:1,streamPolicyHash:'a'.repeat(64),variant:'sd',expectedPublishing:'continuous'};
  const base={version:1,tenantId:'tenant-a',registryId:'camera-a'},bound={lowerAt:2000,upperAt:2001,errorMs:1,bootId:episode,monotonicNs:'2000'};
  const states:any[]=[];let previous='0'.repeat(64);
  for(const [sequence,state] of [[2,'not_ready'],[3,'unknown'],[4,'unknown'],[5,'ready']] as const){
   const body={...base,sequence,observationId:`${sequence}${sequence}${sequence}${sequence}${sequence}${sequence}${sequence}${sequence}-2222-4222-8222-222222222222`,
    observation:{...base,state,...(state==='unknown'?{reason:'control_unavailable'}:{scope})},bound,
    ...(state==='not_ready'?{firstBad:bound,confirmedThrough:bound,episodeId:episode,openingObservationId:opening}:{}),previousHash:previous};
   const data={...body,cutHash:hash({...body,cutHash:undefined})};states.push({sequence,observationId:data.observationId,data});previous=data.cutHash;
  }
  const openingState=states[0],row:any={_id:'owned-row',tenantId:'tenant-a',registryId:'camera-a',sourceId:monitor.sourceId,episodeId:episode,sequence:2,
   data:{status:'watching',monitor,openingObservationId:opening,openingCutHash:openingState.data.cutHash,scopeHash:hash(scope),sourceTs:2000}};
  const query=(value:unknown)=>({readConcern(){return this;},lean(){return this;},exec:async()=>value});
  const updates=jest.fn(async(filter:any,update:any)=>{expect(filter.data).toEqual(row.data);for(const [key,value]of Object.entries(update.$set)){if(key.startsWith('data.'))row.data[key.slice(5)]=value;else row[key]=value;}return {modifiedCount:1};});
  const requests:any[]=[];let loseReply=true;const send=jest.fn((_pattern:any,input:any)=>{requests.push(input);if(loseReply){loseReply=false;return of({data:null});}return of({data:{status:'applied'}});});
  Reflect.set(owner,'alerts',{send});Reflect.set(owner,'connection',{model:(name:string)=>name==='PolicyCoverageDelivery'?{updateOne:updates}:{findOne:(filter:any)=>query(states.find(v=>v.sequence===filter.sequence))}});
  const deliver=()=>Reflect.get(owner,'deliver').call(owner,structuredClone(row));
  await deliver();expect(updates).not.toHaveBeenCalled();await deliver();expect(requests[1]).toEqual(requests[0]);
  expect(row).toMatchObject({sequence:2,data:{status:'watching',transitionSequence:3}});
  await deliver();expect(row).toMatchObject({sequence:2,data:{status:'watching',transitionSequence:4}});
  await deliver();expect(row).toMatchObject({sequence:2,data:{status:'finished'}});
  expect(requests).toHaveLength(4);for(const request of requests)expect(request.transition).toMatchObject({terminalObservationId:openingState.observationId,terminalCutHash:openingState.data.cutHash});
  row.data.status='watching';row.data.transitionSequence=4;states[3].data.observation={...base,state:'not_ready',scope};states[3].data.cutHash=hash({...states[3].data,cutHash:undefined});
  await deliver();expect(row.data.status).toBe('held');expect(requests).toHaveLength(4);
 }finally{if(old===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=old;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
});
