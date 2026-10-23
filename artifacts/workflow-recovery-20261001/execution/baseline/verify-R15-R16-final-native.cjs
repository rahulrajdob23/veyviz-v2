'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const base='artifacts/workflow-recovery-20261001/execution/',dir=base+'reports/',sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
(async()=>{
const receipt=fs.readdirSync(dir).filter(n=>n.startsWith('R15-R16-cross-locale-real-analytics-2026')&&n.endsWith('.json'));assert.equal(receipt.length,1);const r=JSON.parse(fs.readFileSync(dir+receipt[0]));
assert.equal(r.completed,true);assert.equal(r.stage,'complete');assert.equal(r.checks.length,24);assert(r.checks.every(x=>x.passed));assert.equal(r.requests.length,18);assert.equal(r.runs.length,18);assert.equal(r.sourceHashesStable,true);assert.equal(r.sourcePins.length,396);
for(const p of r.sourcePins){assert.equal(sha(p.source),p.sourceHash,p.source);assert.equal(sha(p.dist),p.distHash,p.dist);assert(fs.statSync(p.dist).mtimeMs>=fs.statSync(p.source).mtimeMs,p.source+' stale');}
for(const name of ['R15-R16-cross-locale-real-analytics.cjs','R15-R16-cross-locale-preparation.json'])assert.equal(sha(dir+name),r.hashes[name]);
const variants=['accepted','prose-refused','malformed-json','invented-fact','extra-prose','duplicate-facts','wrong-locale','cross-locale-commentary','timeout'];
for(const locale of ['en','ar']){
 const off=r.checks.find(c=>c.name.startsWith('R16 '+locale+':'));assert(off);
 for(const variant of variants){const requests=r.requests.filter(x=>x.locale===locale&&x.variant===variant),runs=r.runs.filter(x=>x.locale===locale&&x.variant===variant);assert.equal(requests.length,1);assert.equal(runs.length,1);assert.equal(requests[0].injectionAbsent,true);assert.deepEqual(requests[0].keys,['catalogue','locale','localeTag']);assert.match(runs[0].snapshotHash,/^[a-f0-9]{64}$/);if(variant==='cross-locale-commentary')assert.equal(requests[0].crossLocaleValidIds,true);}
}
const later=r.checks.find(c=>c.name.includes('later actual owner count27'));assert.equal(later.retainedRunCount,18);
const preparation=JSON.parse(fs.readFileSync(dir+'R15-R16-expanded-preparation.json'));assert.equal(sha(preparation.original),preparation.originalSha256);
const mongoose=require('mongoose'),cold=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:r.dbName,serverSelectionTimeoutMS:3000,socketTimeoutMS:10000}).asPromise();
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const metrics=v=>Object.fromEntries(['kpis','alerts','analytics','demographics','timeAnalysis','floorPerformance','operatorFacts','incidentFacts','siteFacts','forecast','sourceAvailability','evidence'].filter(k=>v[k]!==undefined).map(k=>[k,v[k]]));
const valueSha=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
let coldRows=0;
try{const rows=await cold.collection('reportRuns').find({tenantId:r.tenantId}).toArray();assert.equal(rows.length,20);coldRows=rows.length;
 for(const locale of ['en','ar']){const off=rows.find(x=>x.reportRunId.endsWith('-'+locale+'-off'));assert(off);const expected=canonical(metrics(off.snapshot.template));assert.equal(off.snapshot.template.operatorFacts.areas[0].currentPeople.value,7);
  for(const run of r.runs.filter(x=>x.locale===locale)){const row=rows.find(x=>x.reportRunId===run.context.reportRunId);assert(row);assert.equal(valueSha(JSON.parse(JSON.stringify(row.snapshot))),run.snapshotHash);assert.deepEqual(canonical(metrics(row.snapshot.template)),expected,'Complete cold authoritative metrics: '+locale+' '+run.variant);assert.equal(createHash('sha256').update(row.summary).digest('hex'),run.summaryHash);assert.equal(row.snapshot.template.forecast.status,'unavailable');}
 }
}finally{await cold.close();}
const result={capturedAt:new Date().toISOString(),status:'passed',families:['R15','R16'],receipt:dir+receipt[0],receiptSha256:sha(dir+receipt[0]),nativeChecks:24,modelRequests:18,frozenRuns:18,currentNativePairs:396,coldHtmlExact:true,authoritativeMetricsExact:true,variants,locales:['en','ar'],laterCount:27,frozenCount:7,originalFixturePreserved:true,processExitCode:0,limits:['Capped loopback model fault/selection transport and synthetic initial camera/worker input; no external model/vendor inference claim','Actual native Reports frozen catalogue/validation/fallback/HTML and cold Mongo/Analytics/Topology persistence; no browser/PDF/recipient/staging claim']};
result.independentColdRows=coldRows;result.metricHashOrderNote='Raw dictionary hashes can differ with insertion order; every retained cold metric value and array order compared after dictionary-key canonicalization.';
fs.writeFileSync(base+'baseline/R15-R16-final-independent-verification.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({families:result.families,checks:24,requests:18,frozenRuns:18,independentColdRows:coldRows,nativePairs:396,receiptSha256:result.receiptSha256,localComplete:true}));
})().catch(error=>{console.error(error);process.exitCode=1;});
