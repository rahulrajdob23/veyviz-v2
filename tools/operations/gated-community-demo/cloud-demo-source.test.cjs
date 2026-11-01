'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {TARGET,LABEL,compileSource,sample,measurementFrame,isTransientFailure}=require('./cloud-demo-source.cjs');
test('reconnect permits only known transport/database failures, never authorization or source rejection',()=>{
 for(const e of [{name:'MongoServerSelectionError'},{name:'MongoNetworkError'},{message:'Connection operation buffering timed out after 10000ms'},{message:'read ECONNRESET'}])assert.equal(isTransientFailure(e),true);
 for(const e of [{name:'AssertionError'},{message:'Unauthorized'},{message:'invalid criteria revision'},{message:'Internal server error'},null])assert.equal(isTransientFailure(e),false);
});
function fixture(){return {...TARGET,status:'published',calibrationVersion:1,entranceLines:[{id:'gated-dashboard-demo-door',name:LABEL+' entrance',enabled:true,isMallEntry:true,enterFrom:'top',measurementTarget:{floorId:TARGET.agentId},points:[{x:0.1,y:0.5},{x:0.9,y:0.5}],rule:{objectClass:'person'}}],perimeterPolygons:[{id:'gated-dashboard-demo-area',name:LABEL+' people',enabled:true,measurementTarget:{floorId:TARGET.agentId},points:[{x:0.1,y:0.1},{x:0.9,y:0.1},{x:0.9,y:0.9}],rule:{intent:'count_zone',objectClass:'person'}}]};}
test('source compiles only the explicitly labelled Floor Entrance demo configuration',()=>{
 const source=compileSource(fixture());assert.match(source.geometryDigest,/^[a-f0-9]{64}$/);assert.ok(Object.isFrozen(source));
 for(const change of [x=>x.tenantId='another-tenant',x=>x.registryId='kgf-studio-cam-04',x=>x.siteId='another-site',x=>x.calibrationVersion=2,x=>x.status='draft',x=>x.entranceLines[0].name='Real entrance',x=>x.entranceLines[0].enabled=false,x=>x.entranceLines[0].points[0].x=1.1,x=>x.perimeterPolygons[0].measurementTarget.floorId='foreign']){const row=fixture();change(row);assert.throws(()=>compileSource(row));}
 assert.throws(()=>compileSource(undefined));
});
test('measurement frame preserves owner revision/hash and targets no incident rules',()=>{
 const projection={tenantId:TARGET.tenantId,registryId:TARGET.registryId,projectionSeq:5,rules:[],bindings:[{measurementBindingId:'gated-dashboard-demo-occupancy',geometryId:'gated-dashboard-demo-area',bindingRevisionId:'owner-revision',bindingHash:'sha256:'+'a'.repeat(64),enabled:true,currentAnalyticsEnabled:true,historyAnalyticsEnabled:true}]};
 const frame=measurementFrame(projection,2,12,'2026-10-29T00:00:00.000Z');
 assert.deepEqual(frame.ruleTargets,[]);assert.equal(frame.observations[0].bindingRevisionId,'owner-revision');assert.equal(frame.observations[0].bindingHash,projection.bindings[0].bindingHash);assert.equal(frame.observations[0].occupancy,12);assert.equal(frame.deliveryMode,'replay');
 assert.throws(()=>measurementFrame({...projection,tenantId:'foreign'},2,12,frame.occurredAt));assert.throws(()=>measurementFrame({...projection,rules:[{}]},2,12,frame.occurredAt));
});
test('continuous synthetic counts rise and fall without negative balances or unsafe numbers',()=>{
 let balance=10;const values=[];for(let seq=1;seq<=1440;seq++){const result=sample(seq,balance);assert.equal(result.balance,balance+result.entries-result.exits);assert.ok(result.balance>=0&&Number.isSafeInteger(result.balance));balance=result.balance;values.push(balance);}
 assert.equal(balance,10);assert.ok(Math.max(...values)>Math.min(...values));assert.equal(sample(7,0).balance,0);
 for(const args of [[0,10],[1,-1],[1,0.5],[Number.MAX_SAFE_INTEGER+1,10]])assert.throws(()=>sample(...args));
});
