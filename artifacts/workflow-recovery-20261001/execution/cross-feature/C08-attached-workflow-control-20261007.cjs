'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const collector=require('./C08-attached-workflow-collector-20261007.cjs'),draft=JSON.parse(fs.readFileSync(path.join(__dirname,'C08-attached-workflow-SLO-DRAFT-20261007.json')));
const scope={database:'workflow_control',tenantId:'isolated-contract-control',cameraId:'existing-camera',actorId:'existing-genuine-parent-subject'};
const clone=x=>JSON.parse(JSON.stringify(x)),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const d=clone(draft);d.rootReviewed=true;d.scope=scope;
// Contract-shape control only: no producer is imported or invoked, and no auth/owner is constructed.
const pin=d.sourcePins.find(x=>x.path.endsWith('C03-C05-native-effects-20261006.cjs'));
for(const kind of collector.KINDS)d.producerBindings[kind]={...pin,export:'run'};
collector.admit(d,scope);
let negative=0;const reject=(label,fn)=>{assert.throws(fn,label);negative++;};
for(const change of ['unreviewed','readOnly','scope','concurrency','repeat','outboxDeadline','schedulerDeadline','rate','lost','missingProducer','changedPin']){
 const bad=clone(d);switch(change){case'unreviewed':bad.rootReviewed=false;break;case'readOnly':bad.readOnlyBaselineReused=true;break;case'scope':bad.scope.tenantId='foreign';break;case'concurrency':bad.limits.concurrency=5;break;case'repeat':bad.limits.repeats=1;break;case'outboxDeadline':bad.limits.deadlinesMs.outbox=29999;break;case'schedulerDeadline':bad.limits.deadlinesMs.schedule=59999;break;case'rate':bad.limits.maxOperationsPerSecond=2;break;case'lost':bad.limits.maxLostEffects=1;break;case'missingProducer':bad.producerBindings.schedule=null;break;case'changedPin':bad.sourcePins[0].sha256='0'.repeat(64);break;}
 reject(change,()=>collector.admit(bad,scope));
}
const rows=collector.KINDS.flatMap(kind=>[0,1].map(i=>({kind,operationId:kind+'-'+i,latencyMs:100,pass:true})));
assert.equal(Object.keys(collector.summarize(rows,d.limits)).length,4);
const failed=clone(rows);failed[0].pass=false;reject('failed effect cannot vanish',()=>collector.summarize(failed,d.limits));
reject('missing repeated workflow',()=>collector.summarize(rows.slice(1),d.limits));
const ref={collection:'owned_native_collection',query:{tenantId:scope.tenantId,id:'one'},sha256:'sha256:'+'a'.repeat(64)};
collector.verifyRows([ref]);reject('duplicate native committed row',()=>collector.verifyRows([ref,ref]));
const source=fs.readFileSync(__filename),collectorSource=fs.readFileSync(path.join(__dirname,'C08-attached-workflow-collector-20261007.cjs'));
assert(collectorSource.indexOf('await persistInverse')<collectorSource.indexOf('async function collect('));assert(collectorSource.includes("['--cold-read']"));assert(collectorSource.includes('out.workflowComplete&&out.independentColdComplete'));assert(collectorSource.includes('rootCustodySha256'));
const receipt={kind:'C08-source-contract-control',executedAt:new Date().toISOString(),contractPassed:true,negativeRefusals:negative,sourceControlOnly:true,collectorSha256:sha(collectorSource),controlSha256:sha(source),descriptorSha256:sha(fs.readFileSync(path.join(__dirname,'C08-attached-workflow-SLO-DRAFT-20261007.json'))),ownersStarted:0,authFlows:0,producerCalls:0,ownerWrites:0,cloudCalls:0,familyAccepted:false,remaining:'root reviewed exact scope/limits and four native parent producer handoffs; actual repeat/cold/full inverse execution'};
const out=path.join(__dirname,'C08-attached-workflow-control-actual-20261007.json');fs.writeFileSync(out,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({status:'PASS',path:out,sha256:sha(fs.readFileSync(out)),collectorSha256:receipt.collectorSha256,negativeRefusals:negative}));
