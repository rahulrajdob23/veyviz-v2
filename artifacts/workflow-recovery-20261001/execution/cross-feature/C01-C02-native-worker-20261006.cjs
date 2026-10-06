'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {ActiveConfig,hash}=require('../ai-sync/applying-mock/active-config.cjs');
const {AiConfigurationAppliedRequestSchema}=require('@veyviz/contracts');
async function start({fixture,machine,tls,stateDirectory,receipt,guard}){
 assert(path.isAbsolute(stateDirectory));assert(!fs.existsSync(stateDirectory),'fresh C worker checkpoint required');
 const store=new ActiveConfig(path.join(stateDirectory,'active-config.json'),fixture.scope.tenantId,['1'],true);let held;
 receipt.c01Worker={transport:'registered TLS peer -> actual Hub Gateway',syntheticProcessor:true,inferenceClaimed:false,workerEndpointUsed:false,operations:[]};
 return {async send(operation){guard.assert();let value;
  if(operation==='fetch'){
   const reply=await tls.request('/api/topology/snapshot?includeMeasurementConfig=true',{workerCertificate:true});assert.equal(reply.status,200);
   held=reply.body.data;assert(Array.isArray(held?.cameraCalibrations));assert(held.cameraCalibrations.every(c=>c.measurementConfigProjection));
   value={status:'received-unapplied',receivedCursor:held.nextCursor,localAppliedCursor:store.state.appliedCursor,snapshotSHA:hash(held)};
  }else if(operation==='apply'){
   assert(held);const outcome=store.receive(held,true);assert.equal(outcome.status,'applied');assert(store.canReportApplied());
   const body=AiConfigurationAppliedRequestSchema.parse({tenantId:machine.association.tenantId,serviceClientId:machine.association.serviceClientId,associationVersion:machine.association.associationVersion,connectorAgentId:fixture.agent.id,family:'topology',revision:'config_'+outcome.revision,cursor:outcome.cursor,status:'applied'});
   const reply=await tls.request('/api/topology/ai-sync/applied',{workerCertificate:true,body});assert.equal(reply.status,201);assert.equal(reply.body.accepted,true);held=undefined;
   value={nativeStatus:reply.status,accepted:true,appliedCursor:store.state.appliedCursor,activeSHA:hash(store.state.active),projection:store.state.active.cameraCalibrations.find(c=>c.registryId===fixture.camera.id).measurementConfigProjection};
  }else if(operation==='observe')value={active:store.state.active,appliedCursor:store.state.appliedCursor,activeSHA:hash(store.state.active)};
  else throw Error('Unsupported C worker operation');
  receipt.c01Worker.operations.push({operation,at:new Date().toISOString(),value});return value;
 }};
}
module.exports={start};
