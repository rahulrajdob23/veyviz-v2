'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {ActiveConfig,hash}=require('./active-config.cjs');
const root=path.resolve(__dirname,'../../../../..');
const retainedFile=path.join(root,'artifacts/workflow-recovery-20261001/execution/drawing/D03-D06-2026-10-03T15-39-57.603Z-2a9ab106-5aa8-4df4-bd61-6c04e65d6caa.json');
const retained=JSON.parse(fs.readFileSync(retainedFile)),calibration=retained.D03.after.published;
const filename=path.join(root,'artifacts/workflow-recovery-20261001/execution/drawing/D07-selfcheck-'+randomUUID()+'.state.json'),checks=[];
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

 const fixture=JSON.parse(fs.readFileSync(path.join(root,'artifacts/workflow-recovery-20261001/execution/drawing/D07-retained-compiled-fixture.json')));
 const compiled={...fixture.calibration,measurementConfigProjection:fixture.projection};
 const compiledBase={sites:[{id:compiled.siteId,name:'Local compiled check'}],zones:[],cameras:[{id:compiled.registryId,cameraId:compiled.cameraId,agentId:compiled.agentId,siteId:compiled.siteId,name:'Local compiled camera'}],cameraCalibrations:[compiled],aiRuleCriteria:[],nextCursor:'0'};
 const compiledFile=filename+'.compiled';let worker=new ActiveConfig(compiledFile,compiled.tenantId,['1'],true);
 assert.equal(worker.receive(compiledBase,true).status,'applied');const first=JSON.parse(fs.readFileSync(compiledFile));
 assert.deepEqual(first.active.cameraCalibrations[0].measurementConfigProjection,fixture.projection);checks.push('opt-in durable whole active set equals retained native compiled projection');
 const compiledBad=JSON.parse(JSON.stringify(compiled));delete compiledBad.measurementConfigProjection.geometryRevisionIdByRuleId[fixture.projection.rules[0].ruleId];
 const upsert=(n,payload)=>({cursor:String(n),eventId:'compiled-selfcheck-'+n,publicationId:'compiled-selfcheck-group',schemaVersion:1,entityType:'cameraCalibration',entityId:compiled.id,type:'topology.cameraCalibration.upsert',occurredAt:'2026-10-03T00:00:00.000Z',payload});
 assert.equal(worker.receive({changes:[upsert(1,compiledBad)],nextCursor:'1'}).status,'rejected');
 assert.deepEqual(worker.state.active,first.active);assert.equal(worker.state.appliedCursor,'0');checks.push('missing compiled map rejects atomically without replacing last-good');
 const foreign=JSON.parse(JSON.stringify(compiled));foreign.measurementConfigProjection.tenantId='foreign';
 assert.equal(worker.receive({changes:[upsert(2,foreign)],nextCursor:'2'}).status,'rejected');assert.deepEqual(worker.state.active,first.active);checks.push('foreign compiled authority rejects without application');
 const withdrawn=fixture.projection.rules[0].ruleId,replacement=JSON.parse(JSON.stringify(compiled));
 replacement.drawingRuleSet.rules=replacement.drawingRuleSet.rules.filter(value=>value.ruleId!==withdrawn);
 replacement.measurementConfigProjection.rules=replacement.measurementConfigProjection.rules.filter(value=>value.ruleId!==withdrawn);
 delete replacement.measurementConfigProjection.geometryRevisionIdByRuleId[withdrawn];replacement.measurementConfigProjection.projectionSeq++;
 assert.equal(worker.receive({changes:[upsert(3,replacement)],nextCursor:'3'}).status,'applied');
 assert(!worker.state.active.cameraCalibrations[0].measurementConfigProjection.rules.some(value=>value.ruleId===withdrawn));
 assert.deepEqual(worker.state.active.cameraCalibrations[0].measurementConfigProjection.geometries,fixture.projection.geometries);
 assert.deepEqual(worker.state.active.cameraCalibrations[0].measurementConfigProjection.rules,fixture.projection.rules.filter(value=>value.ruleId!==withdrawn));
 worker=new ActiveConfig(compiledFile,compiled.tenantId,['1'],true);assert.equal(worker.state.appliedCursor,'3');checks.push('whole-set withdrawal retains every other identity and geometry after durable restart');
 const lastGood=JSON.parse(fs.readFileSync(compiledFile));
 assert.equal(worker.receive({...compiledBase,cameraCalibrations:[fixture.calibration],nextCursor:'4'},true).status,'rejected');assert.deepEqual(worker.state.active,lastGood.active);checks.push('opt-in Drawing without compiled metadata rejects; legacy capability remains separately valid');

 for(const [collection,key,value]of [['geometries','siteId','foreign-site'],['bindings','siteId','foreign-site'],['geometries','calibrationVersion',fixture.projection.calibrationVersion+1]]) {
   const invalid=JSON.parse(JSON.stringify(compiled));invalid.measurementConfigProjection[collection][0][key]=value;
   const last=JSON.parse(fs.readFileSync(compiledFile));assert.equal(worker.receive({...compiledBase,cameraCalibrations:[invalid],nextCursor:'5'},true).status,'rejected');
   assert.deepEqual(worker.state.active,last.active);assert.equal(worker.state.appliedCursor,last.appliedCursor);checks.push('nested '+collection+'.'+key+' rejects without durable application');
 }
 const upgradeFile=filename+'.upgrade';let upgrade=new ActiveConfig(upgradeFile,compiled.tenantId);
 assert.equal(upgrade.receive({...compiledBase,cameraCalibrations:[fixture.calibration]},true).status,'applied');
 const legacyCheckpoint=JSON.parse(fs.readFileSync(upgradeFile));assert.equal(upgrade.canReportApplied(),true);
 upgrade=new ActiveConfig(upgradeFile,compiled.tenantId,['1'],true);
 assert.deepEqual(upgrade.state,legacyCheckpoint);assert.equal(upgrade.canReportApplied(),false);
 assert.equal(upgrade.receive({changes:[],nextCursor:'0'}).status,'received');assert.equal(upgrade.canReportApplied(),false);
 assert.equal(upgrade.state.appliedAt,legacyCheckpoint.appliedAt);assert.equal(upgrade.state.appliedRevision,legacyCheckpoint.appliedRevision);
 assert.equal(upgrade.receive({...compiledBase,nextCursor:'1'},true).status,'applied');assert.equal(upgrade.canReportApplied(),true);
 const upgraded=JSON.parse(fs.readFileSync(upgradeFile));upgrade=new ActiveConfig(upgradeFile,compiled.tenantId,['1'],true);
 assert.deepEqual(upgrade.state,upgraded);assert.equal(upgrade.canReportApplied(),true);checks.push('capability restart retains legacy checkpoint but suppresses success until a compiled snapshot durably applies');
 fs.writeFileSync(path.join(root,'artifacts/workflow-recovery-20261001/execution/drawing/D07-active-config-selfcheck.json'),JSON.stringify({passed:true,checks,fixture:retainedFile,qualification:'pure local consumer selfcheck; retained native calibration/projection joined as local inputs, controlled rejection/withdrawal candidates; no emitted Hub response or D07 native acceptance'},null,2));console.log(JSON.stringify({passed:true,checks:checks.length,artifact:'D07-active-config-selfcheck.json'}));
}catch(error){console.log(JSON.stringify({passed:false,name:error.name,code:error.code,message:error.message.split('\n')[0]}));process.exitCode=1;}
