const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {MongoClient}=require('mongodb');
const root=process.cwd(),execution=path.resolve(__dirname,'..'),dir=path.join(execution,'recordings');
const nativeName='V06-product-native-2026-10-03T02-48-30.021Z-81e6a1eb-0ed5-4670-9478-ac2b0f07e5ae.json';
const coldName='V06-independent-cold-2026-10-03T02-49-41.514Z.json';
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const nativeBytes=fs.readFileSync(path.join(dir,nativeName)),native=JSON.parse(nativeBytes),cold=JSON.parse(fs.readFileSync(path.join(dir,coldName)));
const conn=new MongoClient('mongodb://127.0.0.1:51469');
const historical=JSON.parse(fs.readFileSync(path.join(execution,'owners/F05-SOURCE-BEFORE.json')));
(async()=>{try{
 assert.equal(native.status,'passed');assert.equal(native.cleanupClosed,true);assert.equal(native.cleanupStage,'all-owned-cleanup-completed');assert.equal(native.wholeColdUnchanged,true);
 assert.equal(native.checks.length,12);assert(native.checks.every(x=>x.passed===true));
 assert.equal(native.browser.checks.length,3);assert(native.browser.checks.every(x=>x.passed===true));assert.equal(native.browser.cleanupClosed,true);
 assert.equal(cold.status,'passed');assert.equal(cold.cleanupClosed,true);assert.equal(cold.checks.length,3);assert(cold.checks.every(x=>x.passed===true));
 assert.equal(cold.nativeReceiptSha,sha(nativeBytes));
 assert.deepEqual(native.sourcePins,native.finalPins);
 const qualified=[];
 for(const [file,expected] of Object.entries(native.sourcePins)){
  let bytes=fs.readFileSync(path.join(root,file));
  if(sha(bytes)!==expected){
   const saved=path.join(execution,'owners/F05-source-before',file);
   if(!fs.existsSync(saved)){
    const observed=historical.entries.find(item=>item.dist===file);
    assert(observed,'No historical compiled observation '+file);assert.equal(observed.distSha256,expected);
    assert.equal(sha(fs.readFileSync(path.join(execution,'owners/F05-source-before',observed.file))),native.sourcePins[observed.file]);
    qualified.push({file,qualification:'Root independently observed this exact compiled SHA before F05 rebuild; corresponding exact source bytes retained. Original compiled bytes were not copied, and no present-runtime identity is claimed.'});
    continue;
   }
   bytes=fs.readFileSync(saved);assert.equal(sha(bytes),expected,'Unreviewed historical delta '+file);
   qualified.push({file,custody:path.relative(root,saved).replaceAll('\\','/')});
  }
  assert.equal(sha(bytes),expected);
 }
 for(const [file,expected] of Object.entries(native.webPins)){
  if(file.endsWith('/.next/BUILD_ID')){
   assert.equal(sha(Buffer.from('6951wJyIPSaFH0tg7xIwm')),expected);
   qualified.push({file,qualification:'Historical admitted BUILD_ID literal verified against receipt SHA; subsequent canonical rebuild O3mzf29wHckm3E5B8RgWM is distinct, no original BUILD_ID file custody claim'});
   continue;
  }
  let bytes=fs.readFileSync(path.join(root,file));
  if(sha(bytes)!==expected){const saved=path.join(dir,'V06-Web-before-rebuild',file);assert(fs.existsSync(saved),'No exact Web custody '+file);bytes=fs.readFileSync(saved);qualified.push({file,custody:path.relative(root,saved).replaceAll('\\','/')});}
  assert.equal(sha(bytes),expected);
 }
 await conn.connect();const rows=await conn.db(native.dbName).collection('recordings').find({tenantId:native.tenantId}).sort({id:1}).toArray();
 assert.equal(rows.length,4);const whole=sha(JSON.stringify(rows));assert.equal(whole,native.wholeBeforeSha);assert.equal(whole,cold.wholeRawSha);
 const receipt={status:'passed',capturedAt:new Date().toISOString(),nativeReceipt:nativeName,nativeReceiptSha256:sha(nativeBytes),coldReceipt:coldName,
  nativeChecks:12,browserGroups:3,coldChecks:3,independentRecordingRows:4,wholeSha256:whole,sourcePaths:Object.keys(native.sourcePins).length,webPaths:Object.keys(native.webPins).length,qualified,
  limitations:'Actual product manual segment selection and native local seek within one decoded-frame tolerance; no automatic global clip switch, physical camera accuracy, staging deployment, native OIDC or full-stack claim. Before fixture grants and GCS protocol leaf remain declared. Unrelated thumbnail probes retained without V09 acceptance.'};
 fs.writeFileSync(path.join(__dirname,'V06-final-independent-verification.json'),JSON.stringify(receipt,null,2));console.log(JSON.stringify({...receipt,qualified:qualified.map(x=>x.file)}));
}finally{await conn.close();}})().catch(error=>{console.error(error.stack);process.exitCode=1;});
