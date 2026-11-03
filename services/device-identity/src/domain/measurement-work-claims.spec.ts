/* eslint-disable @typescript-eslint/no-explicit-any -- Deliberately malformed boundary/owner fixtures. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {AiWorkerAuthorityService} from './ai-worker-authority.service';
function fixture(){
 const grant={association:{tenantId:'tenant',serviceClientId:'worker',connectorAgentId:'agent',associationVersion:1,enabled:true},installationRef:'install',sessionEpoch:1,
  capabilities:{picture_review:1},cameraRefs:['camera-ref'],scopeRefs:['entrance','queue'],kinds:['observation_analysis']};
 const client={tenantId:'tenant',clientId:'worker',adminStatus:'active',requestedPurposes:['ai_rule_measurements_ingest'],aiWorkerAssignment:{state:'active',connectorDeviceId:'device',grant,
  scopeCameraRelations:['entrance','queue'].map(scopeRef=>({scopeRef,cameraRef:'camera-ref'}))}};
 const fence={tenantId:'tenant',registryId:'registry',assignmentId:'queue',measurementBindingIds:['queue'],publisherId:'worker',installationRef:'install',sessionEpoch:1,
  sourceInstanceId:'source',expiresAt:new Date(Date.now()+120_000).toISOString(),workGeneration:2,state:'active'};
 const row:any={desired:fence,effective:fence,effectiveAuthorityEventId:'writer-ack',pending:false};let reads=0;
 const history:any[]=[];
 const store={getServiceClient:async()=>client,getActiveCertificate:async()=>({tenantId:'tenant',clientId:'worker',validFrom:new Date(Date.now()-1000).toISOString(),validTo:new Date(Date.now()+180_000).toISOString()}),
  getDevice:async()=>({tenantId:'tenant',deviceId:'device',status:'active',agents:['agent'],cameras:[{cameraId:'camera-ref',agentId:'agent',siteId:'site'}]}),
  getMeasurementWork:async()=>row,getAuthorizedMeasurementWork:async()=>row,currentMeasurementCommercialAuthority:async()=>undefined,assertLegacyMeasurementScope:async(_tenant:string,_camera:string,ids:string[])=>{if(history.some(doc=>ids.length===0||doc.desired.measurementBindingIds.some((id:string)=>ids.includes(id))))throw new Error('unauthorized');},listMeasurementWorkForCamera:async(_tenant:string,_camera:string,ids:string[])=>history.filter(doc=>doc.desired.measurementBindingIds.some((id:string)=>ids.includes(id))),
  listMeasurementWorkForScopes:async(_tenant:string,scopes:any[])=>{reads++;return {rows:history.filter(doc=>scopes.some(scope=>scope.registryId===doc.desired.registryId&&doc.desired.measurementBindingIds.some((id:string)=>scope.measurementBindingIds.includes(id)))),historyRegistryIds:history.length?['registry']:[],legacyEligibleRegistryIds:history.length?[]:['registry']};}};
 const proofCalls:any[]=[];
 const topology={validateMappings:async()=>({valid:true}),validateMeasurementWork:async(scope:any,complete=false)=>{proofCalls.push([scope,complete]);return {tenantId:scope.tenantId,registryId:scope.registryId,measurementBindingIds:scope.measurementBindingIds,
  cameraRef:'camera-ref',connectorAgentId:'agent',siteId:'site',calibrationVersion:1,projectionSeq:2,enabled:true};}};
 return {service:new AiWorkerAuthorityService(store as never,topology as never),grant,row,history,proofCalls,reads:()=>reads};
}
test('old queued claim cannot be promoted to current generation or new certificate/session identity',async()=>{
 const f=fixture();const claim={version:1,assignmentId:'queue',workGeneration:1,installationRef:'install',sessionEpoch:1,sourceInstanceId:'source'};
 await assert.rejects(f.service.resolveMeasurementWork({tenantId:'tenant',registryId:'registry',publisherId:'worker',claim}),/unauthorized/);
 f.grant.sessionEpoch=2;f.row.desired={...f.row.desired,sessionEpoch:2};f.row.effective={...f.row.effective,sessionEpoch:2};
 await assert.rejects(f.service.resolveMeasurementWork({tenantId:'tenant',registryId:'registry',publisherId:'worker',claim:{...claim,workGeneration:2}}),/unauthorized/);
 const current={...claim,sessionEpoch:2,workGeneration:2};
 const result=await f.service.resolveMeasurementWork({tenantId:'tenant',registryId:'registry',publisherId:'worker',claim:current});
 assert.deepEqual(result.data.fence.measurementBindingIds,['queue']);assert.equal(result.data.fence.workGeneration,2);
 assert.deepEqual(Object.keys(current).sort(),['assignmentId','installationRef','sessionEpoch','sourceInstanceId','version','workGeneration']);
});
test('retained queue membership blocks queue legacy only and leaves explicit independent entrance authorized',async()=>{
 const f=fixture();f.history.push({...f.row,desired:{...f.row.desired,state:'revoked'},pending:true});
 const request={tenantId:'tenant',registryId:'registry',publisherId:'worker'};
 await assert.rejects(f.service.authorizeLegacyMeasurementWork({...request,measurementBindingIds:['queue']}),/unauthorized/);
 assert.deepEqual(await f.service.authorizeLegacyMeasurementWork({...request,measurementBindingIds:['entrance']}),{data:{authorized:true}});
});
test('batch rejects duplicate/oversize scopes before I/O and zero-enabled snapshot retains historical control',async()=>{
 const f=fixture();const scope={registryId:'registry',measurementBindingIds:['queue']};
 for(const scopes of [[scope,scope],Array.from({length:129},(_,i)=>({...scope,registryId:String(i).padStart(3,'0')}))])
  await assert.rejects(f.service.measurementWorkForCameras({tenantId:'tenant',scopes}));
 await assert.rejects(f.service.measurementWorkForCameras({tenantId:'tenant',scopes:Array.from({length:17},(_,i)=>({registryId:`registry-${String(i).padStart(3,'0')}`,
  measurementBindingIds:Array.from({length:256},(_,j)=>`binding-${String(j).padStart(3,'0')}`)}))}));
 assert.equal(f.reads(),0);assert.equal(f.proofCalls.length,0);
 f.history.push(f.row);
 const result=await f.service.measurementWorkForCameras({tenantId:'tenant',scopes:[{registryId:'registry',measurementBindingIds:[]}]});
 assert.equal(result.data.snapshots[0].hasRetainedMembership,true);assert.equal(result.data.snapshots[0].legacyEligible,false);assert.deepEqual(result.data.snapshots[0].assignments,[]);
 assert.equal(f.proofCalls[0][1],true);
});


test('empty legacy scope requires exact camera grant and no retained work',async()=>{
 const f=fixture(),request={tenantId:'tenant',registryId:'registry',publisherId:'worker',measurementBindingIds:[]};
 const single=await f.service.measurementWorkForCamera({tenantId:'tenant',registryId:'registry',measurementBindingIds:[]});assert.equal(single.data.legacyEligible,true);
 const batch=await f.service.measurementWorkForCameras({tenantId:'tenant',scopes:[{registryId:'registry',measurementBindingIds:[]}]});assert.equal(batch.data.snapshots[0].legacyEligible,true);
 assert.deepEqual(await f.service.authorizeLegacyMeasurementWork(request),{data:{authorized:true}});
 f.history.push(f.row);await assert.rejects(f.service.authorizeLegacyMeasurementWork(request),/unauthorized/);
 f.history.length=0;f.grant.cameraRefs.length=0;await assert.rejects(f.service.authorizeLegacyMeasurementWork(request),/unauthorized/);
});
