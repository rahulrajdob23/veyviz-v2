'use strict';
// Exported effects only. No CLI action can authorize or execute an effect.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'),packetPath=path.join(__dirname,'Analytics-golden-connected-approval-packet-20261005.json');
const datasetPath=path.join(__dirname,'Analytics-golden-connected-dataset-20261005.json');
const sha=value=>createHash('sha256').update(value).digest('hex'),digest=value=>sha(JSON.stringify(value));
const read=()=>({packet:JSON.parse(fs.readFileSync(packetPath)),dataset:JSON.parse(fs.readFileSync(datasetPath))});
function derivedPins(packet){
 const descriptor=JSON.parse(fs.readFileSync(process.env.ANALYTICS_RUN_PACKET,'utf8'));if(descriptor.candidateBinding?.finalized)return require('./Analytics-A02-candidate-admission-20261005.cjs').admitPins(descriptor,packet);const reference=descriptor.executionCustody,custodyBytes=fs.readFileSync(path.resolve(root,reference.path));assert.equal(sha(custodyBytes),reference.sha256,'derived_custody_changed');
 const custody=JSON.parse(custodyBytes);assert.equal(descriptor.directHumanApproval,true);assert.equal(custody.approvedPacketSHA,'4c0038cb87bc05576e35ea58d3155f6693a9909eaff5f0d9b12f11daf8f2754a');assert.equal(sha(fs.readFileSync(packetPath)),custody.approvedPacketSHA);
 const paths=['Analytics-golden-main-20261005.cjs','Analytics-golden-connected-execute-20261005.cjs'].map(name=>'artifacts/workflow-recovery-20261001/execution/analytics/'+name);assert.deepEqual(custody.helperDeltas.map(row=>row.path).sort(),paths.sort());
 for(const row of custody.helperDeltas){assert.equal(packet.sourcePins.find(pin=>pin.path===row.path)?.sha256,row.beforeSha256);assert.equal(sha(fs.readFileSync(path.resolve(root,row.preimagePath))),row.beforeSha256);assert.equal(sha(fs.readFileSync(path.resolve(root,row.path))),row.afterSha256);}
 return new Map(custody.helperDeltas.map(row=>[row.path,row.afterSha256]));
}
function admit(authorization){
 assert.equal(authorization?.directHumanApproval,true,'direct_human_approval_required');
 assert.equal(authorization.packetSha256,sha(fs.readFileSync(packetPath)),'approved_packet_changed');
 const {packet,dataset}=read();assert.equal(sha(fs.readFileSync(datasetPath)),packet.dataset.sha256);
 const changed=packet.sourcePins.some(pin=>sha(fs.readFileSync(path.join(root,pin.path)))!==pin.sha256),derived=changed?derivedPins(packet):new Map();
 for(const pin of packet.sourcePins)assert.equal(sha(fs.readFileSync(path.join(root,pin.path))),derived.get(pin.path)??pin.sha256,'source_changed:'+pin.path);
 assert.equal(packet.newHumanIdentities,0);assert.equal(packet.newBindings,0);assert.equal(packet.globalRoleChanges,0);
 assert.equal(packet.requestedSiteRoleUpdates.length,3);
 assert.equal(packet.requestedSiteRoleUpdates.reduce((n,row)=>n+row.addPermissions.length,0),42);
 for(const row of packet.requestedSiteRoleUpdates){assert.equal(row.scope,'site');assert(!row.plannedPermissions.some(key=>key==='lpr.policies.read'||key==='analytics.camera_resets.execute'));}
 return {packet,dataset};
}
async function securitySnapshot(db,packet,session){
 const roleIds=packet.nativeSecurityBaseline.existingRoleIds,bindingIds=packet.nativeSecurityBaseline.existingBindingIds;
 const queries={iam_roles:{id:{$in:roleIds}},iam_role_permissions:{roleId:{$in:roleIds}},iam_principal_bindings:{id:{$in:bindingIds}},iam_permissions:{key:{$in:packet.requestedSiteRoleUpdates[0].addPermissions}}};
 const values={};for(const [collection,query]of Object.entries(queries))values[collection]=await db.collection(collection).find(query,{session}).sort({_id:1}).toArray();return values;
}
function assertSnapshot(actual,expected){for(const key of Object.keys(expected))assert.equal(digest(actual[key]),digest(expected[key]),'CAS_preimage_changed:'+key);}
// Same real owner transaction. The wrapper only reads/checks, then invokes its original handler.
async function withRoleCAS(iam,verify,work){
 assert.equal(typeof iam.upsertRole,'function');assert.equal(typeof iam.withAuthorizationMutation,'function');assert(iam.securityOutbox,'native_transactional_security_outbox_required');
 const original=iam.withAuthorizationMutation;let entered=0;
 iam.withAuthorizationMutation=function(operation,handler){assert.equal(operation,'role_permissions_changed');return original.call(this,operation,async session=>{assert(session,'native_security_session_required');await verify(session);entered++;return handler(session);});};
 try{const result=await work();assert.equal(entered,1,'one_native_role_transaction_required');return result;}finally{iam.withAuthorizationMutation=original;}
}
async function applySiteReads({authorization,connection,iam,receipt,onState}){
 const {packet}=admit(authorization);assert.equal(connection.name,packet.target.mongoDatabase);assert(receipt);
 const db=connection.db,baseline=await securitySnapshot(db,packet),descriptor=process.env.ANALYTICS_RUN_PACKET?JSON.parse(fs.readFileSync(process.env.ANALYTICS_RUN_PACKET)):null,resume=descriptor?.resume;
 if(resume){const inventoryBytes=fs.readFileSync(path.resolve(root,resume.inventory.path));assert.equal(sha(inventoryBytes),resume.inventory.sha256);const inventory=JSON.parse(inventoryBytes);assert.equal(inventory.approvedPacketSHA,authorization.packetSha256);assertSnapshot(baseline,inventory.security);assert.equal(digest(baseline.iam_principal_bindings),packet.nativeSecurityBaseline.collections.iam_principal_bindings.sha256);for(const change of packet.requestedSiteRoleUpdates)assert.deepEqual(baseline.iam_role_permissions.filter(row=>row.roleId===change.roleId&&row.tenantId===change.tenantId).map(row=>row.permissionId).sort(),change.existingPermissions);}
 else for(const[key,rows]of Object.entries(baseline)){assert.equal(rows.length,packet.nativeSecurityBaseline.collections[key].rows);assert.equal(digest(rows),packet.nativeSecurityBaseline.collections[key].sha256,'approved_preimage_changed:'+key);}
 const needed=packet.requestedSiteRoleUpdates[0].addPermissions,missing=needed.filter(key=>!baseline.iam_permissions.some(row=>row.key===key));assert.deepEqual(missing,resume?[]:packet.nativeSecurityBaseline.missingPermissionCatalogKeys,'approved_catalogue_missing_key_set_changed');
 let expected=baseline;if(missing.length){assert.equal(typeof iam.ensurePermissionCatalogEntries,'function');await iam.ensurePermissionCatalogEntries(packet.target.tenantId,missing);expected=await securitySnapshot(db,packet);for(const key of ['iam_roles','iam_role_permissions','iam_principal_bindings'])assert.deepEqual(expected[key],baseline[key],'native_catalogue_step_changed_security_roles');assert.deepEqual(expected.iam_permissions.filter(row=>!missing.includes(row.key)),baseline.iam_permissions,'existing_catalogue_rows_changed');assert.equal(expected.iam_permissions.length,needed.length);for(const key of missing){const row=expected.iam_permissions.find(row=>row.key===key),[service,resource,action]=key.split('.');assert(row);assert.equal(row.service,service);assert.equal(row.resource,resource);assert.equal(row.action,action);}}
 const catalogueAfter=expected.iam_permissions,committed=[];
 const actor=baseline.iam_principal_bindings.find(row=>row.id===packet.requestedSiteRoleUpdates.find(row=>row.human==='operator').bindingId).principalId;
 receipt.permissionEffects={requestedAdditions:42,catalogueDefinitionsAdded:missing,committed:[],newBindings:0,globalRoleChanges:0,semanticRollbackOnly:true,catalogueRollback:'New native definitions remain; no raw delete is requested.'};
 const state={baseline,get after(){return expected;},rollback};if(onState)onState(state);
 async function rollback(){
  admit(authorization);for(const change of [...committed].reverse()){
   const before=baseline.iam_roles.find(row=>row.id===change.roleId&&row.tenantId===change.tenantId);
   await withRoleCAS(iam,async session=>assertSnapshot(await securitySnapshot(db,packet,session),expected),()=>iam.upsertRole({id:before.id,name:before.name,description:before.description,status:before.status,permissionIds:change.existingPermissions},change.tenantId,actor,change.roleId));expected=await securitySnapshot(db,packet);
  }
  assertSnapshot({iam_principal_bindings:expected.iam_principal_bindings},{iam_principal_bindings:baseline.iam_principal_bindings});
  for(const change of committed)assert.deepEqual(expected.iam_role_permissions.filter(row=>row.tenantId===change.tenantId&&row.roleId===change.roleId).map(row=>row.permissionId).sort(),change.existingPermissions);
  const diff=Object.fromEntries(Object.keys(baseline).map(key=>[key,{beforeSha256:digest(baseline[key]),rollbackSha256:digest(expected[key]),rawUnchanged:digest(baseline[key])===digest(expected[key])}]));receipt.permissionRollback={semanticRestored:true,rawDiff:diff};return receipt.permissionRollback;
 }
 for(const change of packet.requestedSiteRoleUpdates){
  const before=baseline.iam_roles.find(row=>row.id===change.roleId&&row.tenantId===change.tenantId);assert(before&&!before.builtIn);
  await withRoleCAS(iam,async session=>assertSnapshot(await securitySnapshot(db,packet,session),expected),()=>iam.upsertRole({id:before.id,name:before.name,description:before.description,status:before.status,permissionIds:change.plannedPermissions},change.tenantId,actor,change.roleId));
  const next=await securitySnapshot(db,packet);assertSnapshot({iam_principal_bindings:next.iam_principal_bindings,iam_permissions:next.iam_permissions},{iam_principal_bindings:baseline.iam_principal_bindings,iam_permissions:catalogueAfter});
  const changedIds=new Set([...committed.map(row=>row.roleId),change.roleId]);for(const key of ['iam_roles','iam_role_permissions'])assert.deepEqual(next[key].filter(row=>!changedIds.has(row.roleId??row.id)),baseline[key].filter(row=>!changedIds.has(row.roleId??row.id)),'unrequested_security_role_rows_changed');
  assert.deepEqual(next.iam_role_permissions.filter(row=>row.roleId===change.roleId&&row.tenantId===change.tenantId).map(row=>row.permissionId).sort(),change.plannedPermissions);
  committed.push(change);expected=next;receipt.permissionEffects.committed.push({roleId:change.roleId,tenantId:change.tenantId,additions:change.addPermissions.length,afterSha256:digest(next.iam_role_permissions.filter(row=>row.roleId===change.roleId))});
 }
 // Rollback remains explicit, guarded, native, and auditable. It never rewrites raw row metadata.
 return state;
}
async function withClock(at,work){const RealDate=global.Date;global.Date=class Date extends RealDate{constructor(...args){super(...(args.length?args:[at]));}static now(){return at;}};try{return await work();}finally{global.Date=RealDate;}}
function polygonsFor(d,index){
 const p=d.scope.prefix,own=index===0?d.measurements:[d.secondFloorGauge],polygons=own.map((v,n)=>({id:v.geometryId,name:v.geometryId,areaType:v.intent==='queue_zone'?'queue':'perimeter',enabled:true,points:[{x:.05+n*.2,y:.1},{x:.2+n*.2,y:.1},{x:.2+n*.2,y:.3}],rule:{ruleId:p+'-'+v.geometryId,intent:v.intent,objectClass:'person',...(['count_zone','queue_zone'].includes(v.intent)?{countBehavior:'count_latest'}:{}),...(['queue_zone','dwell_zone','restricted_zone'].includes(v.intent)?{alertTypeKey:d.customType.key}:{})}}));
 if(index===0)polygons.push({id:d.topology.noObservationArea,name:d.topology.noObservationArea,areaType:'perimeter',enabled:true,points:[{x:.1,y:.6},{x:.3,y:.6},{x:.3,y:.8}],rule:{ruleId:p+'-no-observation-rule',intent:'count_zone',objectClass:'person',countBehavior:'count_latest'}});return polygons;
}
async function seedMeasurements({authorization,connection,topology,analytics,alerts,cleanup,receipt}){
 const{dataset:d,packet}=admit(authorization);assert.equal(connection.name,packet.target.mongoDatabase);assert(topology?.m&&analytics?.runtime&&analytics?.controller,'actual_native_owner_export_lease_required');
 const r=require('../ai-sync/runtime.cjs'),load=file=>r.product('topology',file+'.js'),m=topology.m,t=d.scope.tenantId,p=d.scope.prefix,at=Date.now(),token=process.env.INTERNAL_SERVICE_TOKEN;assert(token);
 for(const [model,ids]of [[m.agents,d.topology.newFloors.map(row=>row.id)],[m.cameras,d.topology.newCameras.map(row=>row.id)]])assert.equal(await model.countDocuments({tenantId:t,id:{$in:ids}}),0,'golden_business_prefix_already_exists');
 const floorOwner=new(load('services/agents.service').AgentsService)(m.agents,m.cameras,m.zones);
 for(const floor of d.topology.newFloors)await floorOwner.create({...floor,name:floor.id,lastSeen:at},t);
 // Synthetic starting camera documents use actual schema. No enrollment or physical stream claim.
 for(const camera of d.topology.newCameras)await m.cameras.create({...camera,tenantId:t,name:camera.id,rtspUrl:'rtsp://fixture.invalid/never-opened',enabledAiRuleIntents:d.measurements.map(row=>row.intent)});
 assert(alerts?.types&&Array.isArray(cleanup),'native_alerts_taxonomy_context_required');
 assert.equal(await alerts.types.countDocuments({tenantId:t,key:d.customType.key}),0,'custom_type_prefix_already_exists');
 await new(r.product('alerts','services/alert-types.service.js').AlertTypesService)(alerts.types).create({key:d.customType.key,label:d.customType.key,category:'operational',enabled:true,scope:{siteIds:[d.scope.siteId],cameraIds:d.topology.newCameras.map(row=>row.id)},notifications:{email:[],whatsapp:[]}},t);
 const outbox=new(load('services/topology-sync-outbox.service').TopologySyncOutboxService)(m.events,m.counters,m.agents),frames=new(load('services/camera-calibration-frames.service').CameraCalibrationFramesService)(m.frames,m.cameras),criteria=new(load('services/ai-rule-criteria.service').AiRuleCriteriaService)(m.criteria,m.cameras,m.calibrations,outbox);
 const model=(key,file,schema)=>connection.models[key]??connection.model(key,load('models/'+file)[schema]);
 const fences=new(load('services/taxonomy-fence.service').TaxonomyFenceService)(model('AnalyticsGoldenTaxonomyFences','taxonomy-fence.model','TaxonomyFenceSchema'),m.calibrations,model('AnalyticsGoldenDrawingRules','drawing-revisions.model','DrawingRuleRevisionSchema'),m.criteria,outbox);cleanup.push(()=>fences.onModuleDestroy());
 const publication=new(load('services/camera-calibrations.service').CameraCalibrationsService)(m.calibrations,m.cameras,frames,outbox,criteria,m.agents,m.zones,undefined,fences),readiness=new(load('services/camera-calibration-readiness.service').CameraCalibrationReadinessService)(m.readiness,m.cameras,m.calibrations,m.events,m.criteria);
 const published=[],vectors=[...d.measurements,{...d.secondFloorGauge,kind:'count_data',objectClass:'person'}];
 for(const [index,camera]of d.topology.newCameras.entries()){
  const polygons=polygonsFor(d,index);
  const frame=(await withClock(at-450000,()=>frames.create(t,camera.id,{streamVariant:'hd_ai',width:640,height:360,rotationDegrees:0,mirrored:false,capturedAt:new Date(at-450000).toISOString(),mimeType:'image/png',imageBase64:Buffer.from([137,80,78,71,13,10,26,10,0]).toString('base64')}))).data;
  let current;for(const version of index===0?[1,2]:[1]){
   const existing=await m.calibrations.findOne({tenantId:t,registryId:camera.id,status:'draft'}).lean();
   const saved=await withClock(at-420000+version*10000,()=>publication.saveDraft(t,camera.id,{frame:{sourceFrameId:frame.frameId,frameHash:frame.frameHash,streamVariant:'hd_ai',width:640,height:360,rotationDegrees:0,mirrored:false},entranceLines:[],ignoreRegions:[],perimeterPolygons:polygons,expectedDraftUpdatedAt:existing?.updatedAt?.toISOString?.()??null}));
   current=(await withClock(at-410000+version*10000,()=>publication.publishDraft(t,camera.id,{}, {},{expectedDraftUpdatedAt:saved.data.audit.updatedAt,publishRequestId:p+'-publish-'+index+'-'+version}))).data;assert.equal(current.calibrationVersion,version);
  }
  const cursor=String((await m.events.findOne({tenantId:t}).sort({seq:-1}).lean()).seq);
  await readiness.ingest(t,{tenantId:t,registryId:camera.id,cameraId:camera.cameraId,agentId:camera.agentId,siteId:camera.siteId,status:'ready',calibrationVersion:current.calibrationVersion,topologyCursor:cursor,streamVariant:'hd_ai',checkedAt:new Date().toISOString(),appliedAt:new Date(at-360000).toISOString(),processorGeneration:p+'-synthetic-observation-leaf',ruleReadiness:polygons.map(row=>({geometryId:row.id,ruleId:row.rule.ruleId,intent:row.rule.intent,status:'ready',supportedMetricKinds:['count']}))});
  published.push({...camera,calibrationVersion:current.calibrationVersion,topologyCursor:cursor});
 }
 const oracle=[];let seq=0;const ingest=async(camera,v,value,version=camera.calibrationVersion,observedAt=at-1000)=>{
  const body={...Object.fromEntries(['kind','intent','objectClass','occupancy','queueDepth','subjectCount','dwellSeconds'].filter(k=>v[k]!==undefined).map(k=>[k,v[k]])),tenantId:t,siteId:camera.siteId,agentId:camera.agentId,registryId:camera.id,cameraId:camera.cameraId,calibrationVersion:version,topologyCursor:camera.topologyCursor,geometryId:v.geometryId,ruleId:v.ruleId??p+'-'+v.geometryId,criteriaRevisionId:p+'-criteria',criteriaHash:'sha256:'+'a'.repeat(64),eventId:p+'-measurement-'+seq,occurredAt:new Date(observedAt).toISOString(),sourceStreamName:p+'-synthetic-business',sourceMessageId:String(seq++)};
  if(value!==undefined){body.occupancy=value;body.subjectCount=value;}
  await analytics.controller.analyticsIngestAiRuleMeasurement({tenantId:t,internalToken:token,allowedCameraIds:[camera.id,camera.cameraId],body,criteria:{enabled:false}});
  const expected=value??v.expectedReading;return{perimeterId:`ai:${camera.id}:${v.geometryId}:${version}:person:${v.intent}`,value:expected,observedAt,intent:v.intent,...Object.fromEntries(['queueDepth','occupancy','dwellSeconds'].filter(k=>body[k]!==undefined).map(k=>[k,body[k]]))};
 };
 await ingest(published[0],d.measurements[0],11,1,at-2000);
 for(const v of d.measurements)oracle.push(await ingest(published[0],v));oracle.push(await ingest(published[1],vectors[4]));await ingest(published[2],vectors[4],99);
 await analytics.runtime.refreshRegistry(true);await analytics.runtime.accumulate(['meta',JSON.stringify({tenant_id:t,agent_id:published[0].agentId,camera_id:published[0].cameraId,kind:'footfall_data',ts:at-1000,data:d.crossings.map(v=>({line_entrance_id:v.lineId,name:v.name,in:v.entries,out:v.exits,is_passage:true}))})],'footfall');await analytics.runtime.flush();
 receipt.measurementInputs={anchor:at,from:at-60000,to:at,published,oracle,oldVersion:11,disabled:99,legacyCrossings:d.crossings,noObservationGeometry:d.topology.noObservationArea};
 return{...receipt.measurementInputs,async freshness(value,observedAt){return ingest(published[0],{kind:'count_data',intent:'count_zone',objectClass:'person',geometryId:d.topology.noObservationArea,ruleId:p+'-no-observation-rule'},value,2,observedAt);},async reset(){return analytics.runtime.resetCamera(published[0].id,t);}};
}
module.exports={admit,applySiteReads,seedMeasurements,securitySnapshot,assertSnapshot,withRoleCAS,withClock,polygonsFor,sha,digest};
if(require.main===module){if(!process.argv.includes('--self-check')){console.log(JSON.stringify({executeSupported:false,reason:'root must call exports with approved packet and actual native owner context',effects:0}));}else(async()=>{
 await assert.rejects(async()=>admit({directHumanApproval:false}),/direct_human/);
 const order=[],iam={securityOutbox:{},async withAuthorizationMutation(_operation,handler){order.push('transaction');return handler({native:true});},async upsertRole(){return this.withAuthorizationMutation('role_permissions_changed',async()=>order.push('effect'));}};
 const method=iam.withAuthorizationMutation;await assert.rejects(()=>withRoleCAS(iam,async()=>{order.push('check');throw Error('CAS mismatch');},()=>iam.upsertRole()),/CAS mismatch/);assert.deepEqual(order,['transaction','check']);assert.equal(iam.withAuthorizationMutation,method);
 order.length=0;await withRoleCAS(iam,async()=>order.push('check'),()=>iam.upsertRole());assert.deepEqual(order,['transaction','check','effect']);assert.equal(iam.withAuthorizationMutation,method);
 await withClock(1234,async()=>{assert.equal(Date.name,'Date');assert.equal(Date.now(),1234);assert.equal(new Date().getTime(),1234);});
 const{dataset:d}=read(),native=require('@veyviz/shared/dist/domain/camera-calibration'),measure=require('@veyviz/shared/dist/domain/ai-rule-measurements');
 for(const[index,camera]of d.topology.newCameras.entries()){
  native.CameraCalibrationDraftInputSchema.parse({frame:{sourceFrameId:camera.id+':frame',frameHash:'sha256:'+'a'.repeat(64),streamVariant:'hd_ai',width:640,height:360,rotationDegrees:0,mirrored:false},entranceLines:[],ignoreRegions:[],perimeterPolygons:polygonsFor(d,index),expectedDraftUpdatedAt:null});
  native.CameraCalibrationReadinessIngestSchema.parse({tenantId:d.scope.tenantId,registryId:camera.id,cameraId:camera.cameraId,agentId:camera.agentId,siteId:camera.siteId,status:'ready',calibrationVersion:index===0?2:1,topologyCursor:'1',streamVariant:'hd_ai',checkedAt:new Date().toISOString(),appliedAt:new Date(Date.now()-360000).toISOString(),processorGeneration:d.scope.prefix,ruleReadiness:polygonsFor(d,index).map(row=>({geometryId:row.id,ruleId:row.rule.ruleId,intent:row.rule.intent,status:'ready',supportedMetricKinds:['count']}))});
 }
 for(const v of d.measurements){const{expectedReading,unit,capacityClause,expectedCrowdObservation,dwellUnit,...body}=v;measure.AiRuleMeasurementEventSchema.parse({...body,tenantId:d.scope.tenantId,siteId:d.scope.siteId,agentId:d.topology.newFloors[0].id,registryId:d.topology.newCameras[0].id,cameraId:d.topology.newCameras[0].cameraId,calibrationVersion:2,topologyCursor:'1',ruleId:d.scope.prefix+'-'+v.geometryId,criteriaRevisionId:d.scope.prefix+'-criteria',criteriaHash:'sha256:'+'a'.repeat(64),eventId:d.scope.prefix+'-'+v.geometryId,occurredAt:new Date().toISOString(),sourceStreamName:d.scope.prefix,sourceMessageId:'1'});}
 console.log(JSON.stringify({selfCheck:true,checks:15,nativeSchemaChecks:10,securityWrites:0,businessWrites:0,logins:0,acceptance:false}));
 })().catch(error=>{console.error(JSON.stringify({name:error.name,message:error.message}));process.exitCode=1;});}
