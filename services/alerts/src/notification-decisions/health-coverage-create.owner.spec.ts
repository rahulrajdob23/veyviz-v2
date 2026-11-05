import {of} from 'rxjs';
import {policy,T0} from '../response-policy/response-policy.test-fixtures';
import {policyHash} from '../response-policy/response-policy.contract';
import {HealthCoverageCreateOwner} from './health-coverage-create.owner';
jest.mock('./alerts-tenant-fence',()=>({touchActiveAlertsTenant:jest.fn(async()=>undefined)}));
describe('health source create admission',()=>{
 it('constructs the original source and fences approval inside the supplied transaction',async()=>{
  const old=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE,oldGate=process.env.I3_HEALTH_PATH_QUALIFIED;process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.I3_HEALTH_PATH_QUALIFIED='true';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  try{
   const selected=policy();selected.location={kind:'camera',id:'camera-b',siteId:'site',revision:'r1'};
   selected.selectors=[{id:'health',kind:'external_alert',sourceId:'source',domainClass:'health',registryIds:['camera-b']}];
   selected.stages=[{id:'medium',severity:'medium',requires:[],condition:{kind:'occurrence',selectorId:'health'},routeRefs:['controlled-sink']}];
   const approval={revision:1,approvedAt:T0-1000,definition:{kind:'coverage_observation',domainClass:'health',typeKey:'camera-health',siteId:'site',location:selected.location}};
   const monitor={version:1,tenantId:'tenant',policyId:selected.policyId,policyRevision:1,policyHash:policyHash(selected),sourceId:'source',sourceRevision:1,sourceName:'Health',typeKey:'camera-health',registryId:'camera-b',siteId:'site',monitorRevision:policyHash(approval)};
   const opening='11111111-1111-4111-8111-111111111111',episode='22222222-2222-4222-8222-222222222222';
   const approvalEpoch={sourceId:'source',sourceRevision:1,monitorRevision:monitor.monitorRevision},interval={tenantId:'tenant',registryId:'camera-b',episodeId:episode,openingObservationId:opening,openingCutHash:'a'.repeat(64),terminalObservationId:opening,terminalCutHash:'a'.repeat(64),approvalEpoch};
   const cut={quality:'immutable_observed_interval',...interval,scope:{tenantId:'tenant',registryId:'camera-b',siteId:'site',agentId:'agent',cameraId:'camera',streamPolicyVersion:1,streamPolicyHash:'b'.repeat(64),variant:'sd',expectedPublishing:'continuous'},
    onsetLowerAt:T0,onsetUpperAt:T0+2,firstBadLowerAt:T0+1,positiveSince:T0+2,confirmedLowerAt:T0+1,confirmedUpperAt:T0+2,confirmedThrough:T0+1,clockErrorMs:1,maxGapMs:30000};
   const client={},session={inTransaction:()=>true,client},tx={get:async(kind:string)=>kind==='head'?{enabled:true,publishedRevision:1}:kind==='revision'?selected:null,append:jest.fn(async()=>undefined)};
   const owner=Object.create(HealthCoverageCreateOwner.prototype),current=jest.fn(async()=>approval);
   Reflect.set(owner,'connection',{getClient:()=>client});Reflect.set(owner,'analytics',{send:()=>of({data:cut})});Reflect.set(owner,'approvals',{current});
   Reflect.set(owner,'store',{inSession:async(_tenant:string,_policy:string,_session:unknown,work:(value:unknown)=>unknown)=>work(tx)});
   const create=jest.fn(async(dto:unknown,_tenant:string,_canonical:unknown,_source:unknown,admit:(value:unknown)=>Promise<void>)=>{await admit(session);return dto;});Reflect.set(owner,'app',{create});
   const result=await owner.create({monitor,interval});expect(result).toMatchObject({cameraId:'camera-b',type:'camera-health',ts:T0+1,payload:{policyCoverage:{sourceId:'source',episodeId:episode}}});
   expect(current).toHaveBeenCalledWith('tenant','source',expect.any(Set),session);expect(create).toHaveBeenCalledTimes(1);
   current.mockResolvedValueOnce(null as never);await expect(owner.create({monitor,interval})).rejects.toThrow('health_coverage_create_unavailable');
  }finally{if(old===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=old;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;if(oldGate===undefined)delete process.env.I3_HEALTH_PATH_QUALIFIED;else process.env.I3_HEALTH_PATH_QUALIFIED=oldGate;}
 });
});
