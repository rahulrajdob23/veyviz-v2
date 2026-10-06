'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const base=__dirname,repo=path.resolve(base,'../../../..'),digest=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const handoffFile=path.join(base,'MR01-native-revision-final-handoff-20261006.json');
assert.equal(digest(handoffFile),'bce349fcc3e62986dbd1ab909b356d7b47056e2325911aa3bc40e1d95b43ee5b');
const handoff=JSON.parse(fs.readFileSync(handoffFile));
for(const row of Object.values(handoff.receipts))assert.equal(digest(path.join(base,row.file)),row.sha,row.file);
const main=JSON.parse(fs.readFileSync(path.join(base,handoff.receipts.main.file)));
const cold=JSON.parse(fs.readFileSync(path.join(base,handoff.receipts.cold.file)));
for(const r of [main,cold]){assert.equal(r.completed,true);assert.equal(r.resourcesClosed,true);assert.equal(r.error,undefined);}
assert.equal(main.checks.length,12);assert(main.checks.every(x=>x.pass===true));assert.equal(cold.checks.length,10);
assert.equal(main.pins.length,289);
for(const p of main.pins){assert.equal(digest(path.join(repo,p.source)),p.sourceSHA,p.source);assert.equal(digest(path.join(repo,p.dist)),p.distSHA,p.dist);}
assert.deepEqual(main.cases.map(c=>[c.queueDepth,c.occupancy]),[[9,14],[12,14],[9,18],[12,18]]);
assert.deepEqual(main.cases.map(c=>c.reply.status),[201,201,201,201]);
assert.deepEqual(main.cases.map(c=>c.detections.length),[0,1,1,2]);
assert.deepEqual(main.cases.map(c=>c.detections.map(d=>d.ruleId).sort()),[[],['queue-rule'],['crowd-rule'],['crowd-rule','queue-rule']]);
const detections=main.cases.flatMap(c=>c.detections);
assert.equal(new Set(detections.map(d=>d.id)).size,4);assert.equal(new Set(detections.map(d=>d.incidentId)).size,2);
for(const d of detections){assert.equal(d.type,'synthetic_threshold_pair');assert.equal(d.severity,'medium');assert.equal(d.cameraId,'camera-neither');assert.equal(d.siteId,'site-neither');}
assert(main.authObservations.every(x=>x.tlsAuthorized===true&&x.authnMethod==='service-client-mtls'&&x.principalType==='client'&&x.sub==='worker-applying'));
assert.deepEqual(handoff.oracle.detectionIds.slice().sort(),detections.map(d=>d.id).sort());
assert.equal(cold.mainSHA,handoff.receipts.main.sha);assert.equal(cold.ingressRequests,0);assert.equal(cold.mutations,0);
assert.equal(cold.mongoBeforeSHA,cold.mongoAfterSHA);
assert.equal(handoff.cold.sameMainIds,true);assert.equal(handoff.cold.nativeRawCount,4);assert.equal(handoff.cold.canonicalJournalCount,4);
assert.equal(handoff.configRevision.oldSeq,2);assert.equal(handoff.configRevision.newSeq,3);
assert.equal(handoff.configRevision.accepted.data.status,'accepted');assert.equal(handoff.configRevision.duplicate.data.status,'duplicate');
assert(handoff.configRevision.queueBelowThresholdGapMs<handoff.configRevision.queueClearSeconds*1000);
assert(handoff.configRevision.naturalClearElapsedMs>handoff.configRevision.queueClearSeconds*1000);
for(const denial of handoff.denials){assert.equal(denial.status,403);assert.equal(denial.ownersBeforeSHA,denial.ownersAfterSHA);}
assert.equal(handoff.denials.length,2);assert(Object.values(handoff.restoration).every(x=>x===true));
assert.equal(handoff.protectedState.originalBeforeSHA,handoff.protectedState.originalAfterSHA);
assert.equal(handoff.closedPorts.length,9);assert(handoff.closedPorts.every(x=>x.closed===true&&x.code==='ECONNREFUSED'));
const receipt={family:'MR01',qualified:true,at:new Date().toISOString(),handoffSHA256:digest(handoffFile),mainSHA256:handoff.receipts.main.sha,coldSHA256:handoff.receipts.cold.sha,consumedSourceCompiledPairs:289,expandedCases:{nativeTlsOracle:4,scopePurposeDenials:2,independentSameIdReads:4,nativeConfigAcceptedDuplicate:2},actual:{counts:[0,1,1,2],distinctDetections:4,newIncidents:2},cleanup:true,proofLayer:'Local actual native controller/hash/CAS, retained service-client mTLS, native owner persistence and independent fresh-process readback. Synthetic immutable configuration/measurement input; no Drawing publication, physical inference, deployed ingress or external delivery claim.'};
const receiptFile=path.join(base,'MR01-root-qualification-20261006.json');fs.writeFileSync(receiptFile,JSON.stringify(receipt,null,2)+'\n');
const ledgerFile=path.join(repo,'artifacts/workflow-recovery-20261001/execution/coverage-ledger.json'),ledger=JSON.parse(fs.readFileSync(ledgerFile)),item=ledger.items.find(x=>x.id==='MR01');
const rel=p=>path.relative(repo,p).replaceAll('\\','/');
item.status='Pass';item.executionStatus='Locally accepted';item.acceptanceEnvironment='Local connected native owners and genuine registered certificate; staging not deployed';
item.evidence=[...new Set([...(item.evidence??[]),rel(handoffFile),rel(path.join(base,handoff.receipts.main.file)),rel(path.join(base,handoff.receipts.cold.file)),rel(receiptFile)])];
item.proofLayer.demonstrated=receipt.proofLayer;item.reason='Literal O1 first four readings passed actual machine intake:0/1/1/2 distinct detections, exact type/severity and two incidents; independent same-ID native readback and exact denial/restoration passed. Earlier boundary/zero-clear failures preserved.';
item.acceptanceVariants=main.cases.map(c=>({variant:c.name,status:'Pass',measurement:[c.queueDepth,c.occupancy],httpStatus:c.reply.status,newDetections:c.detections.length,eventId:c.eventId,ownerDetectionIds:c.detections.map(d=>d.id),main:rel(path.join(base,handoff.receipts.main.file)),cold:rel(path.join(base,handoff.receipts.cold.file))}));
ledger.generatedAt=new Date().toISOString();fs.writeFileSync(ledgerFile,JSON.stringify(ledger,null,2)+'\n');
console.log(JSON.stringify({qualified:'MR01',accepted:ledger.items.filter(x=>x.status==='Pass').length,total:ledger.matrixScenarioFamilies,receipt:rel(receiptFile)}));
