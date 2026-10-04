'use strict';
// Focused original-code regression only. No DB/network/native acceptance claim.
require('reflect-metadata');
const fs=require('fs'), path=require('path'), assert=require('node:assert/strict'), Module=require('node:module'), ts=require('typescript'), crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'), before=path.join(__dirname,'R09-security-fix-before');
const custody=JSON.parse(fs.readFileSync(path.join(before,'custody.json')));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const load=file=>{
 const row=custody.files.find(x=>x.path.endsWith('/'+file)), bytes=fs.readFileSync(path.join(root,row.beforeCopy));
 assert.equal(sha(bytes),row.sha256);
 const virtual=path.join(root,'services/reports/dist/services/reports/src/services',file.replace('.ts','.js'));
 const m=new Module(virtual,module);m.filename=virtual;m.paths=Module._nodeModulePaths(path.dirname(virtual));
 m._compile(ts.transpileModule(bytes.toString(),{compilerOptions:{target:ts.ScriptTarget.ES2021,module:ts.ModuleKind.CommonJS,experimentalDecorators:true,emitDecoratorMetadata:true}}).outputText,virtual);
 return m.exports;
};
(async()=>{
 const checks=[], metrics=load('report-metrics.ts');
 const scope={kind:'named_area',id:'area-a',label:'Area A'};
 const source={perimeterOrBoundaryIds:['area-a'],methodVersion:'test-direct-v1',exactness:'direct_observation'};
 const input={responseVersion:'operator.site-facts.v1',tenantId:'tenant-a',siteId:'site-a',siteLabel:'Site A',boundaries:[],
  reportingTime:{status:'unavailable',ianaTimezone:null,businessDayStartsAt:null,window:null,reason:'not_configured'},
  areas:[{responseVersion:'operator.fact.v1',contractVersion:2,tenantId:'tenant-a',metric:'area_people_count',unit:'people',calculation:'direct_reading',scope,
   status:'available',value:0,observedAt:'2026-04-17T12:00:00.000Z',businessDate:null,timezone:null,timePolicyVersion:null,quality:{state:'good'},source}]};
 const fact=metrics.normalizeReportOperatorFacts(input,{tenantId:'tenant-a',siteId:'site-a'});
 assert.equal(fact.status,'available');assert.equal(fact.areas[0].currentPeople.value,0);
 try{assert.deepEqual(fact.areas[0].currentPeople.provenance,{responseVersion:'operator.fact.v1',contractVersion:2,metric:'area_people_count',unit:'people',calculation:'direct_reading',scope,quality:{state:'good'},source});throw Error('Original unexpectedly retained provenance');}
 catch(e){if(e.code!=='ERR_ASSERTION')throw e;checks.push({name:'original normalization discards validated provenance',expectedFailure:true,actualProvenancePresent:fact.areas[0].currentPeople.provenance!==undefined});}
 let row;const model={createIndexes:async()=>undefined,updateOne:(_q,u)=>({exec:async()=>{row=u.$setOnInsert;}}),findOne:()=>({lean:()=>({exec:async()=>row})})};
 const {ReportSnapshotsService}=load('report-snapshots.service.ts');const service=new ReportSnapshotsService(model);
 const result=await service.freeze('tenant-a','unit-test-run','site-a',{template:{kpis:{cameraTotal:1}}});
 try{assert.equal(typeof result.snapshot.template.metricAudit,'object');throw Error('Original unexpectedly persisted metric audit');}
 catch(e){if(e.code!=='ERR_ASSERTION')throw e;checks.push({name:'original freeze lacks per-metric audit',expectedFailure:true,actualAuditPresent:result.snapshot.template.metricAudit!==undefined});}
 const receipt={status:'expected_original_failures_demonstrated',focusedOnly:true,noNetworkOrDB:true,checks,beforePins:custody.files.filter(x=>!x.path.endsWith('.spec.ts')).map(x=>({path:x.path,sha256:x.sha256})),helperSHA:sha(fs.readFileSync(__filename))};
 fs.writeFileSync(__filename.replace('.cjs','.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify({status:receipt.status,expectedFailures:checks.length}));
})().catch(e=>{console.error(JSON.stringify({name:e.name,code:e.code??null,message:e.message.split('\n')[0]}));process.exitCode=1});
