'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const base='artifacts/workflow-recovery-20261001/execution/';
const read=p=>JSON.parse(fs.readFileSync(base+p,'utf8'));
const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const proposal=read('reports/R04-ACTOR-CONTRACT-PROPOSAL.json');
const beforeR04=new Map(proposal.files.map(x=>[path.normalize(x.path),{sha:x.sha256,path:base+'reports/'+x.snapshot}]));
const checks=[];
function pin(record){
 const source=record.source,dist=record.dist,sourceSha=record.sourceHash??record.sourceSha,distSha=record.distHash??record.distSha;
 assert(source&&dist&&sourceSha&&distSha,'Missing pin fields');
 let basis='current';
 if(sha(source)!==sourceSha){const previous=beforeR04.get(path.normalize(source));assert(previous&&previous.sha===sourceSha&&sha(previous.path)===sourceSha,`Unreviewed source mismatch:${source}`);basis='retained R04 before snapshot; runtime preceded active actor edit';}
 assert.equal(sha(dist),distSha,`Unexpected dist mismatch:${dist}`);checks.push({source,dist,basis});
}
const nativeName='owners/R05-aligned-after-native-2026-10-02T22-48-31.880Z-0512bfeb-9c8a-4a31-8cf0-bb3ddc694734.json';
const factsName='reports/R05-aligned-after-facts-2026-10-02T22-48-56.322Z-dcc064fe-0338-4756-8de8-8dde6ec333d6.json';
assert.equal(sha(base+nativeName),'3090405e6cc541b09dafdcb94c67cb310b5818e6f9e7c0c13e4c431ead07704a');
assert.equal(sha(base+factsName),'29a3ab9d36b69292682bd838531f7c5df3968430f5d08565abc56f15cf82e6c7');
const native=read(nativeName),facts=read(factsName);assert.equal(native.status,'passed');assert.equal(native.sourceHashesStable,true);assert.equal(native.checks.length,12);
for(const record of [...native.sourcePins,...native.loadedSourcePins])pin(record);
for(const [file,digest]of Object.entries(native.supportPins))assert.equal(sha(file),digest,`Support:${file}`);
assert.equal(facts.checks.length,5);assert(facts.checks.every(x=>x.passed));
assert.deepEqual(facts.beforeHashes,facts.coldRawHashes,'Independent whole rows changed during aggregate/freeze reads');
assert.deepEqual(facts.ownerForensics.personTasks,{total:3,pending:0,completed:2,failed:1,completedWithResults:1,completedWithoutResults:1});assert.equal(facts.ownerForensics.resultCount,2);
assert.equal(facts.profileChangeGap.status,'unavailable');
const drawingName='drawing/drawing-validation-locale-inputs-2026-10-02T22-49-40.327Z-a15d069b-2bde-41fb-b607-8db2382e4998';
const drawing=read(drawingName+'.json'),input=read(drawingName+'-additional-inputs.json');assert.equal(drawing.completed,true);assert.equal(drawing.buildId,'0xD2wfT_KyqgiOWpaI7Zx');assert.equal(input.passed,true);assert.equal(input.writeCount,7);assert.equal(input.physicalStylus,false);assert.deepEqual(input.nativePen,[{type:'pointerdown',pointerType:'pen',isTrusted:true}]);assert.equal(input.rtl,true);assert.equal(input.compositorZoom,2);assert.deepEqual(input.publicationRequests,[]);
for(const record of drawing.pins)pin(record);
for(const [file,digest]of Object.entries(drawing.hashes.web))assert.equal(sha('apps/web/'+file),digest,`DrawingWeb:${file}`);
const result={capturedAt:new Date().toISOString(),status:'passed_boundaries',r05:{native:nativeName,facts:factsName,groups:12,alignedGroups:5,directPins:native.sourcePins.length,loadedPins:native.loadedSourcePins.length,rawRowsUnchanged:true,fullFamily:false,remaining:'Profile-change history aggregation'},drawing:{receipt:drawingName+'.json',sha:sha(base+drawingName+'.json'),nativeOwnerPairs:drawing.pins.length,webFiles:Object.keys(drawing.hashes.web).length,writes:7,nativePen:true,keyboard:true,rtl:true,compositorZoom:2,physicalStylus:false,publication:false,fullFamily:false},checks};
fs.writeFileSync(base+'baseline/R05-D20-independent-verification.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({r05Groups:12,r05AlignedGroups:5,directPins:native.sourcePins.length,loadedPins:native.loadedSourcePins.length,drawingPairs:drawing.pins.length,drawingWrites:7,retainedBeforeR04:checks.filter(x=>x.basis!=='current').length,fullFamily:false}));
