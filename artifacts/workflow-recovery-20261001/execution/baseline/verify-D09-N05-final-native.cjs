'use strict';
const fs=require('node:fs'), assert=require('node:assert/strict'), {createHash}=require('node:crypto');
const base='artifacts/workflow-recovery-20261001/execution/';
const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const read=p=>JSON.parse(fs.readFileSync(base+p));
const dname='drawing/drawing-d09-2026-10-03T00-16-47.323Z-04b1e7fa-a986-4f3e-85b8-f5f49713fc2f.json';
const d=read(dname), oracle=read(dname.replace('.json','-d09-native-oracle.json'));
assert(d.completed); assert(oracle.nativeOracleChecksPassed&&oracle.familyAcceptanceComplete);
assert.deepEqual(oracle.initial,oracle.afterLocalAttempts);assert.deepEqual(oracle.initial,oracle.afterReload);
assert.equal(oracle.putCount,0);assert.equal(oracle.publishRequestCount,0);
assert.deepEqual(oracle.dialogMessages,['Delete the selected shape and its rules from this draft?','Delete the selected shape and its rules from this draft?','هل تريد حذف الشكل المحدد وقواعده من هذه المسودة؟']);
assert.equal(sha(base+'drawing/D09-delete-confirmation-connected-browser.cjs'),d.hashes.runner);
assert.equal(sha('apps/web/tests/e2e/drawing-d09-delete-confirmation-connected-owner.spec.ts'),d.hashes.spec);
assert.equal(fs.readFileSync('apps/web/.next/BUILD_ID','utf8').trim(),d.buildId);
for(const [p,h] of Object.entries(d.hashes.web))assert.equal(sha('apps/web/'+p),h,p);
assert.equal(d.pins.length,62);let qualified=[];
for(const p of d.pins){
 if(p.source.replaceAll('\\','/').endsWith('services/cameras.service.ts')){
  const snapshot=base+'reports/R04-camera-before-topology-src-services-cameras.service.ts';
  assert.equal(sha(snapshot),p.sourceSha);qualified.push({source:p.source,sourceSnapshot:snapshot,originalDistSha:p.distSha,reason:'D09 ran before the separately reviewed R04 camera lookup revision; original native guard ran before and after its browser tests. Later dist rebuilt, so this pair is historical.'});
 }else{assert.equal(sha(p.source),p.sourceSha,p.source);assert.equal(sha(p.dist),p.distSha,p.dist);}
}
assert.equal(qualified.length,1);
const blog=fs.readFileSync(base+dname.replace('.json','-browser.log'),'utf8');assert(blog.includes('2 passed'));
const nname='notifications-ui/N05-meta-callback-transaction-after-2026-10-03T00-14-11.985Z-f7596c70-a6c5-4ff3-960a-8e7c41d34d7c.json',n=read(nname);
assert(n.completed&&n.cleanupClosed);assert.equal(n.checks.filter(x=>x.status==='pass').length,11);assert(n.checks.every(x=>x.status==='pass'||x.status==='observed'));
assert.deepEqual(n.sourcePins,n.finalPins);let nativeFiles=0;
for(const [p,h]of Object.entries(n.sourcePins)){assert.equal(sha(p),h,p);nativeFiles++;}
for(const key of ['secretAbsent','verifyTokenAbsent','providerTokenAbsent','bodyMarkerAbsent','recipientAAbsent','recipientBAbsent','normalNativeLoggerEnabled'])assert.equal(n.logProof[key],true,key);
const rejected=n.checks.find(x=>x.name.startsWith('Signed mixed batch')).actual;assert.equal(rejected.status,503);assert.equal(rejected.beforeSha,rejected.afterSha);assert(rejected.wholeRowsUnchanged);
const race=n.checks.find(x=>x.name.startsWith('Supported retry clearing')).actual;assert.equal(race.status,503);assert.equal(race.retryModified,1);assert.equal(race.nativeFirstWrites,2);assert.equal(race.expectedSha,race.actualSha);
const coldName='notifications-ui/N05-transaction-independent-cold-2026-10-03T00-15-36.797Z.json',cold=read(coldName);assert(cold.completed&&cold.resourcesClosed);assert.equal(cold.sourceReceiptSha256,sha(base+nname));assert.deepEqual(cold.sourcePins,n.sourcePins);assert.equal(cold.checks.length,1);
assert.deepEqual([cold.checks[0].passed,cold.checks[0].jobs,cold.checks[0].attempts,cold.checks[0].A,cold.checks[0].B,cold.checks[0].retry,cold.checks[0].noWrites],[true,3,3,'read','read','queued',true]);
assert.equal(cold.checks[0].wholeSha,n.checks.find(x=>x.name.startsWith('Actual closed writer')).actual.wholeColdRowsUnchanged);
const proof={capturedAt:new Date().toISOString(),status:'passed',families:['D09','N05'],localComplete:true,D09:{receipt:base+dname,receiptSha256:sha(base+dname),oracleSha256:sha(base+dname.replace('.json','-d09-native-oracle.json')),nativePairs:62,currentPairs:61,qualified,webFiles:Object.keys(d.hashes.web).length,buildId:d.buildId,puts:0,publishes:0,tests:2},N05:{receipt:base+nname,receiptSha256:sha(base+nname),nativeGroups:11,guardedFiles:nativeFiles,coldReceipt:base+coldName,coldReceiptSha256:sha(base+coldName),wholeColdSha:cold.checks[0].wholeSha},limits:['D09 local browser/real owner/Mongo; synthetic initial camera/draft/frame and local session permission leaves; no physical device/live inference claim.','N05 actual raw HTTP/native Mongo transactions and supported independent retry race, capped loopback provider protocol inputs; no real messages/handset/replica failover claim.']};
fs.writeFileSync(base+'baseline/D09-N05-final-independent-verification.json',JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify({status:'passed',families:proof.families,drawingPairs:62,currentDrawingPairs:61,notificationFiles:nativeFiles,notificationGroups:11,localComplete:true}));
