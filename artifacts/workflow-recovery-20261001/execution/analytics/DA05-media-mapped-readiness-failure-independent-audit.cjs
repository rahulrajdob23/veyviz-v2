'use strict';
const fs=require('node:fs'),net=require('node:net'),assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path'),mongoose=require('mongoose');
const dir=__dirname;
const file=process.argv[2];
assert(file&&/^DA05-media-mapped-authority-request-diagnostic-native.*\.json$/.test(file)&&path.basename(file)===file);
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
(async()=>{
 const receipt=path.join(dir,file),r=JSON.parse(fs.readFileSync(receipt));assert(/^workflow_DA05_[a-f0-9]+$/.test(r.dbName));
 for(const p of r.pins.pairs){assert.equal(hash(p.source),p.sourceSha256);assert.equal(hash(p.dist),p.distSha256);assert(fs.statSync(p.dist).mtimeMs>=fs.statSync(p.source).mtimeMs);}
 for(const p of r.webPins.records){assert.equal(hash(p.path),p.sha256);if(/\.(tsx?|mjs)$/.test(p.path))assert(fs.statSync('apps/web/.next/BUILD_ID').mtimeMs>=fs.statSync(p.path).mtimeMs);}
 const c=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:r.dbName,serverSelectionTimeoutMS:3000}).asPromise();let snapshot,mediaRows;
 try{snapshot={
  sources:await c.db.collection('alerts').find({tenantId:r.tenantId}).sort({ts:1,id:1}).toArray(),
  incidents:await c.db.collection('alert_incidents').find({tenantId:r.tenantId}).sort({firstSeenAt:1,id:1}).toArray(),
  history:await c.db.collection('perimeter_events').find({tenantId:r.tenantId}).sort({ts:1,sourceEventId:1}).toArray(),
  journal:await c.db.collection('alerts_incident_journal').find({tenantId:r.tenantId}).sort({revision:1}).toArray(),
  daily:await c.db.collection('alerts_daily').find({tenantId:r.tenantId}).toArray(),
 };snapshot=JSON.parse(JSON.stringify(snapshot));assert.deepEqual(snapshot,r.finalNative);mediaRows=JSON.parse(JSON.stringify(await c.db.collection('alerts').find({tenantId:r.tenantId+'-M'}).sort({id:1}).toArray()));assert.deepEqual(mediaRows,r.mediaRowsBeforeBrowser);}finally{await c.close();}
 const ownedPorts=[];for(const port of[3443,4012,61772])ownedPorts.push(await new Promise(resolve=>{
  const s=net.connect({host:'127.0.0.1',port});s.setTimeout(1000);s.on('connect',()=>{s.destroy();resolve({port,listening:true});});s.on('error',e=>resolve({port,listening:false,code:e.code}));s.on('timeout',()=>{s.destroy();resolve({port,listening:false,code:'timeout'});});
 }));assert(ownedPorts.every(p=>!p.listening));
 const output={auditedAt:new Date().toISOString(),receipt:file,receiptSha256:hash(receipt),nativeCurrentPairs:r.pins.pairs.length,webCurrentRecords:r.webPins.records.length,wholeIndependentColdEqual:true,snapshot,mediaRows,wholeMediaRowsIndependentColdEqual:true,connectionClosed:true,ownedPorts,
  qualification:'This failed fixture had no browser:61772 is the owned Next port from its retained log. Cold owner data and current guards independently checked even when media UI honesty oracle fails. Fault transport is bounded owned external object storage. Full matrix acceptance is not implied.'};
 const out=path.join(dir,file.replace('.json','-independent-audit.json'));fs.writeFileSync(out,JSON.stringify(output,null,2),{flag:'wx'});
 console.log(JSON.stringify({out,receiptSha256:output.receiptSha256,auditSha256:hash(out),counts:Object.fromEntries(Object.entries(snapshot).map(([k,v])=>[k,v.length])),ownedPorts}));
})().catch(e=>{console.error(e);process.exitCode=1;});
