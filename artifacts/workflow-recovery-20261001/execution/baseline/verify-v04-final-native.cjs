'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const file='artifacts/workflow-recovery-20261001/execution/recordings/v04-native-2026-10-02T21-49-11.572Z-f3c724fa-fb28-4201-8ebb-0e55214d2778.json';
const p=JSON.parse(fs.readFileSync(file,'utf8')),sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
assert.equal(p.status,'passed');assert.equal(p.browser.status,'passed');assert.equal(p.browser.errors.length,0);
for(const pin of [...p.pins,...p.loadedPins]){assert.equal(sha(pin.source),pin.sourceHash,pin.source);assert.equal(sha(pin.dist),pin.distHash,pin.dist);}
for(const [file,hash] of Object.entries(p.webHashes))assert.equal(sha(file),hash,file);
assert.equal(p.beforeRowsHash,p.afterRowsHash);assert.equal(p.browser.variants.length,4);
for(const v of p.browser.variants){assert.equal(v.status,'pass');assert.equal(v.honestFailureVisible,true);assert.ok(v.recovery.decodedFrames>=19);assert.ok(v.recovery.currentTime>=1);assert.equal(v.recovery.width,1280);assert.equal(v.recovery.height,720);assert.equal(v.recovery.errorCode,null);assert.equal(v.recovery.src,`/web-api/media/recordings/${v.id}/clip${v.kind==='pending'?'':'?retry=1'}`);}
const focused=fs.readFileSync('artifacts/workflow-recovery-20261001/execution/recordings/v04-reader-current-focused.log','utf8');assert.match(focused,/2 passed/);
const result={receipt:file,receiptSha256:sha(file),nativeDirect:p.pins.length,nativeLoaded:p.loadedPins.length,webPins:Object.keys(p.webHashes).length,actualVariants:4,focusedReader:2,independentHashesAgree:true,verifiedAt:new Date().toISOString()};
fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/v04-final-native-independent-verification.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result));
