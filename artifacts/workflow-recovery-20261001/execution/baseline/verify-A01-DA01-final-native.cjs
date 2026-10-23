'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const receipt='artifacts/workflow-recovery-20261001/execution/analytics/O1-fixed-period-connected-2026-10-02T22-12-33.757Z-e833c29e-6f69-4eaa-825c-74a053cb361e.json';
const coldFile=receipt.replace(/\.json$/,'-cold.json'),p=JSON.parse(fs.readFileSync(receipt,'utf8')),cold=JSON.parse(fs.readFileSync(coldFile,'utf8'));
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
assert.equal(p.status,'passed');assert.equal(p.checks.length,29);assert.ok(p.checks.every(x=>x.passed===true));assert.equal(cold.status,'passed');assert.ok(cold.checks.every(x=>x.passed===true));assert.equal(cold.receiptSha256,sha(receipt));assert.equal(p.siteId,'site-O1');
for(const pair of p.pins.pairs){assert.equal(sha(pair.source),pair.sourceSha256,pair.source);assert.equal(sha(pair.dist),pair.distSha256,pair.dist);}
for(const record of p.webPins.records)assert.equal(sha(record.path),record.sha256,record.path);
assert.equal(p.fixedPeriods.length,2);
const anchor=Date.parse(p.T);assert.ok(Number.isFinite(anchor));
for(const window of p.fixedPeriods){
 const selected=window.name==='selected';assert.equal(window.from,anchor+(selected?25000:0));assert.equal(window.to,anchor+(selected?60000:200000));assert.equal(window.siteId,'site-O1');
 assert.deepEqual([window.dashboard.stats.total,window.dashboard.stats.detectionTotal,window.dashboard.stats.newTotal,window.dashboard.stats.ongoingTotal],selected?[2,3,0,2]:[3,6,3,0]);
 assert.deepEqual([window.analytics.queue.total,window.analytics.queue.detectionTotal],selected?[1,2]:[2,4]);
 const ids=window.expected.incidentIds.slice().sort();assert.deepEqual(window.alerts.data.map(x=>x.incidentId).sort(),ids);assert.deepEqual(window.analytics.list.data.map(x=>x.incidentId).sort(),ids);
 for(const href of [window.dashboard.href,window.analytics.href]){const q=new URL(href,'http://127.0.0.1').searchParams;assert.equal(q.get('siteId'),'site-O1');assert.equal(q.get('from'),String(window.from));assert.equal(q.get('to'),String(window.to));}
}
assert.equal(p.invalidPeriods.length,6);assert.ok(p.invalidPeriods.every(x=>x.requests.length===0));assert.ok(p.blockedBrowserRequests.every(x=>x.method==='POST'&&x.path==='/web-api/ws-ticket'&&x.aborted===true&&x.status===-1));assert.ok(p.closedAt);
const result={receipt,receiptSha256:sha(receipt),cold:coldFile,coldSha256:sha(coldFile),nativePairs:p.pins.pairs.length,webRecords:p.webPins.records.length,nativeBrowserChecks:p.checks.length,coldChecks:cold.checks.length,originalSiteAndPeriodsPreserved:true,independentHashesAgree:true,verifiedAt:new Date().toISOString()};
fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/A01-DA01-final-native-independent-verification.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result));
