'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),mongoose=require('mongoose');
const {createHash}=require('node:crypto'),root=path.resolve(__dirname,'../../../..');
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function main(){
 const name=process.argv[2];assert.match(name,/^N07-evidence-after-native-[\w.-]+\.json$/);const receipt=JSON.parse(fs.readFileSync(path.join(__dirname,name)));let conn;
 try{
  for(const[file,sha]of Object.entries(receipt.finalPins))assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex'),sha,file);
  conn=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:receipt.dbName,serverSelectionTimeoutMS:3000}).asPromise();
  const rows={jobs:await conn.collection('notification_delivery_jobs').find({tenantId:receipt.tenantId}).sort({_id:1}).toArray(),attempts:await conn.collection('notification_delivery_attempts').find({tenantId:receipt.tenantId}).sort({_id:1}).toArray()};
  assert.deepEqual(JSON.parse(JSON.stringify(rows)),receipt.rawFinal);assert.equal(hash(rows),receipt.rawSha);assert.equal(rows.jobs.length,30);assert.equal(rows.attempts.length,30);
  const corrupt=rows.jobs.filter(x=>x.sourceId==='owned-smtp-corrupt-jpeg');assert.equal(corrupt.length,2);assert.ok(corrupt.every(x=>x.status==='sent'&&x.providerAcceptanceState==='accepted'&&x.payloadSummary.attachmentCount===0));
  const proof={sourceReceipt:name,dbName:receipt.dbName,completed:true,jobCount:rows.jobs.length,attemptCount:rows.attempts.length,wholeRawSha:hash(rows),corruptJpegTextFallback:corrupt.length,current17PairsUnchanged:true,independentFreshProcess:true,capturedAt:new Date().toISOString()};
  const file='N07-after-independent-cold-'+proof.capturedAt.replaceAll(':','-')+'.json';fs.writeFileSync(path.join(__dirname,file),JSON.stringify(proof,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({file,...proof}));
 }finally{await conn?.close();}
}
main().catch(e=>{console.error({name:e.name,message:'N07 independent cold verification failed'});process.exitCode=1;});
