'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const base='artifacts/workflow-recovery-20261001/execution/',sha=x=>crypto.createHash('sha256').update(x).digest('hex'),read=p=>JSON.parse(fs.readFileSync(base+p));
const nativePath='notifications-ui/N03-native-default-attempt-bound-2026-10-03T06-19-17.707Z-56bd9847-053c-4997-8d8c-bc1f51e2cfcc.json',uiPath='notifications-ui/N03-readonly-2026-10-03T07-52-34.841Z-439e19c6-f0c1-46d2-bc5a-1422379ab845.json';
const native=read(nativePath),ui=read(uiPath),tests=read('notifications-ui/N03-scope-route-guard-tests.json');
assert(native.completed);assert.equal(native.requests.length,23);assert.equal(ui.status,'passed');assert.deepEqual(ui.cleanupErrors,[]);assert(ui.closedAt);
assert.equal(tests.numFailedTests,0);assert.equal(tests.numPassedTests,76);
assert.equal(ui.browser.status,'passed');assert.equal(ui.browser.checks.length,28);assert(ui.browser.checks.every(x=>x.passed));assert.equal(ui.browser.observations.length,34);
assert(ui.checks.every(x=>x.passed));assert.equal(ui.checks.filter(x=>x.status===404).length,2);assert(ui.checks.some(x=>x.name==='independent whole cold equality'));
assert.deepEqual(ui.sourceDistBefore,ui.sourceDistAfter);
for(const [source,pin] of Object.entries(ui.sourceDistBefore)){assert.equal(sha(fs.readFileSync(source)),pin.sourceSha256,source);assert.equal(sha(fs.readFileSync(pin.dist)),pin.distSha256,pin.dist);}
assert.deepEqual(ui.browser.webPinsBefore,ui.browser.webPinsAfter);
for(const [file,hash] of Object.entries(ui.browser.webPinsBefore))assert.equal(sha(fs.readFileSync(file)),hash,file);
const original=native.cases.find(x=>x.independent).independent;
for(const kind of ['jobs','attempts']){assert.equal(original[kind].length,ui.wholeBefore[kind].count);assert.equal(sha(JSON.stringify(original[kind])),ui.wholeBefore[kind].sha256);}
const result={passed:true,nativeRequests:23,jobs:11,attempts:23,browserChecks:28,observations:34,currentPairs:Object.keys(ui.sourceDistBefore).length,guardTests:76,sourceReceiptSha256:sha(fs.readFileSync(base+nativePath)),uiReceiptSha256:sha(fs.readFileSync(base+uiPath)),independentCold:'Reuses final fresh Mongo equality in connected receipt; no duplicate cold replay.',limits:ui.browser.limitations,closedAt:ui.closedAt};
fs.writeFileSync(base+'baseline/N03-final-independent-verification.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
