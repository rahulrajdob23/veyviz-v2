'use strict';
// Retained native controllers/TCP proof only. No login, identities, grants or fixture writes.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),c=require('./W06-runtime-common.cjs');
async function main(freeze){
 const receipt={kind:'W06.IAM-hierarchy.native-readonly.v1',completed:false,authCalls:0,businessWrites:0,newIdentities:0,newGrants:0,fullW06Accepted:false,cases:[],cleanup:[]},cleanup=[];let mongo,before,originalBefore,artifact;
 try{
  c.admit(freeze);const p=c.packet(),{MongoClient}=require('mongodb');mongo=new MongoClient('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{serverSelectionTimeoutMS:4000,socketTimeoutMS:10000,maxPoolSize:1});await mongo.connect();cleanup.push(()=>mongo.close());const db=mongo.db(p.clone.targetDb),original=mongo.db(p.clone.sourceDb);before=await c.whole(db);originalBefore=await c.whole(original);assert.deepEqual(originalBefore,p.wholeAfter);receipt.before={clone:before,original:originalBefore};
  const roles=c.scopeProposal().roles,humans=[];for(const key of ['operator','viewer','foreign']){const scoped=roles.find(role=>role.humanKey===key&&role.scope==='site'),binding=await db.collection('iam_principal_bindings').findOne({tenantId:scoped.tenantId,id:scoped.bindingId});assert(binding,'existing_native_binding_'+key);humans.push({key,realm:scoped.tenantId,sub:binding.principalId});}assert.equal(await db.collection('iam_principal_bindings').countDocuments({id:{$in:roles.map(role=>role.bindingId)}}),6,'exact_existing_six_bindings');
  const mongoose=require('mongoose'),connection=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:p.clone.targetDb,serverSelectionTimeoutMS:4000,maxPoolSize:3}).asPromise();cleanup.push(()=>connection.close());
  const topology=await require('./W06-chain-topology.cjs').prepare({connection,cleanup,receipt}),iam=await require('./W06-continuation-iam.cjs').prepare({freeze,connection,topologyPort:topology.port,humans,cleanup,receipt}),r=require('../ai-sync/runtime.cjs'),{firstValueFrom,timeout}=require('rxjs');
  const topologyRpc=(tenantId,context)=>firstValueFrom(topology.client.send({cmd:'topology.iam-camera-references.list'},{tenantId,context,principalType:'user',internalToken:iam.internal}).pipe(timeout(10000)));
  const owned=humans.find(human=>human.key==='operator'),foreign=humans.find(human=>human.key==='foreign'),camera=await db.collection('cameras').findOne({tenantId:owned.realm,id:'owned-camera'}),zone=await db.collection('zones').findOne({tenantId:owned.realm,id:'owned-zone'});assert(camera&&zone);assert.equal(camera.zoneId,undefined,'retained_missing_zone_metadata_preserved');assert.equal(await db.collection('cameras').countDocuments({tenantId:owned.realm,zoneId:zone.id}),0,'actual_empty_zone');
  const permission='analytics.infrastructure.read';
  for(const [name,human,context,allowed]of [
   ['SITE_camera_only',owned,{cameraId:camera.id},true],['SITE_alias_only',owned,{cameraId:camera.cameraId},true],
   ['SITE_existing_empty_zone_only',owned,{zoneId:zone.id},true],['valid_site_camera_compound',owned,{siteId:camera.siteId,cameraId:camera.id},true],
   ['valid_site_zone_compound',owned,{siteId:camera.siteId,zoneId:zone.id},true],
   ['contradictory_site_camera',owned,{siteId:p.clone.foreignSite.id,cameraId:camera.id},false],
   ['unproved_camera_zone_compound',owned,{cameraId:camera.id,zoneId:zone.id},false],
   ['unknown_camera',owned,{cameraId:'W06-unknown-camera'},false],['unknown_zone',owned,{zoneId:'W06-unknown-zone'},false],
   ['unknown_site',owned,{siteId:'W06-unknown-site'},false],['foreign_camera',foreign,{cameraId:camera.id},false],
   ['foreign_zone',foreign,{zoneId:zone.id},false],['foreign_site',foreign,{siteId:camera.siteId},false],
  ]){
   const native=await topologyRpc(human.realm,context),reply=await iam.rpc('iam.permissions.resolve',{principalType:'user',principalId:human.sub,context},human.realm);assert.equal(reply.data.includes(permission),allowed,'native_IAM_'+name);assert.equal(native.data!==null,allowed,'native_Topology_'+name);receipt.cases.push({name,tenantId:human.realm,context,allowed,topology:native.data,permissions:reply.data});
  }
  const {AuthorizationSnapshotSigner}=r.product('iam','domain/authorization-snapshot-signer.js'),attach=AuthorizationSnapshotSigner.prototype.attach;let captured;
  // Synthetic RPC contract metadata; no human session/cookie or authenticated-login claim.
  AuthorizationSnapshotSigner.prototype.attach=function(response,binding){captured=binding;return attach.call(this,response,binding);};
  try{const context={cameraId:camera.id,sourceIp:'127.0.0.1'};await iam.rpc('iam.permissions.resolve',{principalType:'user',principalId:owned.sub,context,authorizationContext:{sessionId:'synthetic-scope-contract-probe',sessionKind:'sid',sessionVersion:0}},owned.realm);assert.deepEqual(captured.scopes,['camera:'+camera.id,'source-ip:127.0.0.1']);receipt.snapshotBinding={requestedContext:context,returnedScopes:captured.scopes,qualification:'Native controller/TCP attach receives original requested scopes; synthetic contract metadata, signing disabled, no human session claim.'};}finally{AuthorizationSnapshotSigner.prototype.attach=attach;}
  const lineage=[...r.sourceFiles].sort();for(const file of lineage){assert.equal(freeze.sourcePins[file],c.sha(fs.readFileSync(path.join(c.root,file))),'root_current_source_dist_custody_'+file);}receipt.lineage=c.pins(lineage);receipt.qualification='Actual retained six SITE/global bindings over native Topology and IAM controllers/TCP. ZONE/CAMERA grant positives and reassignment are pure source tests; no such retained grant or topology mutation is invented.';receipt.completed=true;
 }catch(error){receipt.error=c.publicError(error);process.exitCode=1;}
 finally{
  for(const close of cleanup.reverse())try{await close();receipt.cleanup.push({closed:true});}catch(error){receipt.cleanup.push({closed:false,error:c.publicError(error)});process.exitCode=1;}
  receipt.resourcesClosed=receipt.cleanup.every(row=>row.closed);
  if(before&&originalBefore){let read;try{const{MongoClient}=require('mongodb');read=new MongoClient('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{serverSelectionTimeoutMS:4000,maxPoolSize:1});await read.connect();receipt.after={clone:await c.whole(read.db(c.packet().clone.targetDb)),original:await c.whole(read.db(c.packet().clone.sourceDb))};assert.deepEqual(receipt.after.clone,before);assert.deepEqual(receipt.after.original,originalBefore);receipt.wholeGraphsExact=true;}catch(error){receipt.finalGuardError=c.publicError(error);process.exitCode=1;}finally{await read?.close();}}
  receipt.completed=receipt.completed&&receipt.resourcesClosed&&receipt.wholeGraphsExact===true&&!process.exitCode;receipt.nativeExit=process.exitCode??0;receipt.helperSHA256=c.sha(fs.readFileSync(__filename));artifact=c.save('IAM-hierarchy-native-readonly-proof',receipt);process.stdout.write(JSON.stringify({artifact,completed:receipt.completed,nativeExit:receipt.nativeExit,cases:receipt.cases.map(({name,allowed})=>({name,allowed})),wholeGraphsExact:receipt.wholeGraphsExact,resourcesClosed:receipt.resourcesClosed,error:receipt.error,finalGuardError:receipt.finalGuardError,authCalls:0,businessWrites:0,fullW06Accepted:false})+'\n');
 }
 return{receipt,artifact};
}
if(require.main===module){if(process.argv[2]!=='--execute'||!process.argv[3])process.stdout.write(JSON.stringify({kind:'W06.IAM-hierarchy.native-readonly.prepared.v1',prepared:true,execution:false,requires:'Root canonical Topology/IAM/Gateway build0, current source/dist freeze, W06_RUNTIME_GATE=ready, serialized owner admission',command:'node --max-old-space-size=192 '+path.basename(__filename)+' --execute <root-current-freeze.json>'})+'\n');else main(JSON.parse(fs.readFileSync(process.argv[3],'utf8'))).catch(error=>{console.error(c.publicError(error));process.exitCode=1;});}
module.exports={main};
