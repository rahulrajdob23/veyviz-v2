'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {ActiveConfig,hash}=require('./active-config.cjs');
const root=path.resolve(__dirname,'../../../../..');
const retainedFile=path.join(root,'artifacts/workflow-recovery-20261001/execution/drawing/D03-D06-2026-10-03T15-39-57.603Z-2a9ab106-5aa8-4df4-bd61-6c04e65d6caa.json');
const retained=JSON.parse(fs.readFileSync(retainedFile)),calibration=retained.D03.after.published;
const filename=path.join(__dirname,'selfcheck-'+randomUUID()+'.state.json'),checks=[];
const originalCamera={id:calibration.registryId,cameraId:calibration.cameraId,agentId:calibration.agentId,siteId:calibration.siteId,name:'Local selfcheck camera'};
const baseline={sites:[{id:calibration.siteId,name:'Local selfcheck site'}],zones:[],cameras:[originalCamera],cameraCalibrations:[calibration],aiRuleCriteria:[],nextCursor:'0'};
// Deliberate invalid local inputs exercise the consumer; they are never represented as Hub replies.
const change=(cursor,payload)=>({cursor,eventId:'selfcheck-'+cursor,publicationId:'selfcheck-group',schemaVersion:1,entityType:'camera',entityId:originalCamera.id,type:'topology.camera.upsert',occurredAt:'2026-10-03T00:00:00.000Z',payload});
try{
 let store=new ActiveConfig(filename,calibration.tenantId);assert.equal(store.receive(baseline,true).status,'applied');
 const before=JSON.parse(fs.readFileSync(filename));assert.deepEqual(before.active.cameraCalibrations[0],calibration);checks.push('actual retained calibration parses and durable baseline equals input');
 const partial=change('1',{...originalCamera,name:'Must never become active'}),bad={...change('2',originalCamera),schemaVersion:99};
 assert.equal(store.receive({changes:[partial,bad],nextCursor:'2'}).status,'rejected');
 let disk=JSON.parse(fs.readFileSync(filename));assert.equal(disk.receivedCursor,'2');assert.equal(disk.appliedCursor,'0');assert.deepEqual(disk.active,before.active);assert.equal(disk.appliedRevision,before.appliedRevision);checks.push('one invalid event rejects whole candidate; received advances while last-good active and applied checkpoint remain exact');
 store=new ActiveConfig(filename,calibration.tenantId);assert.deepEqual(store.state,disk);checks.push('new consumer reconstructs exact persisted received/applied/last-good rejection state');
 const corrected=change('3',{...originalCamera,name:'Valid correction'});assert.equal(store.receive({changes:[corrected],nextCursor:'3'}).status,'applied');
 disk=JSON.parse(fs.readFileSync(filename));assert.equal(disk.active.cameras[0].name,'Valid correction');assert.equal(disk.appliedCursor,'3');assert.equal(disk.appliedRevision,hash(disk.active));assert(disk.diagnostics.some(d=>d.status==='rejected'&&d.cursor==='2'));checks.push('later valid correction applies with hash/checkpoint and retained diagnostic');
 store=new ActiveConfig(filename,calibration.tenantId);assert.deepEqual(store.state,disk);checks.push('restart after correction retains exact active configuration');
 assert.equal(store.receive({changes:[],nextCursor:'3'}).status,'received');const empty=JSON.parse(fs.readFileSync(filename));assert.equal(empty.appliedAt,disk.appliedAt);assert.equal(empty.appliedCursor,disk.appliedCursor);assert.deepEqual(empty.active,disk.active);checks.push('empty polling records receipt without refreshing successful application or last-good');
 const badSnapshot={...baseline,nextCursor:'4',cameraCalibrations:[{...calibration,schemaVersion:'99'}]};assert.equal(store.receive(badSnapshot,true).status,'rejected');assert.deepEqual(JSON.parse(fs.readFileSync(filename)).active,disk.active);checks.push('unsupported snapshot version rejects without replacing last-good');
 fs.writeFileSync(path.join(__dirname,'active-config-selfcheck.json'),JSON.stringify({passed:true,checks,fixture:retainedFile,qualification:'pure local consumer selfcheck; controlled invalid events and camera/site metadata; no native Hub/application acceptance'},null,2));console.log(JSON.stringify({passed:true,checks:checks.length,artifact:'active-config-selfcheck.json'}));
}catch(error){console.log(JSON.stringify({passed:false,name:error.name,code:error.code,message:error.message.split('\n')[0]}));process.exitCode=1;}
