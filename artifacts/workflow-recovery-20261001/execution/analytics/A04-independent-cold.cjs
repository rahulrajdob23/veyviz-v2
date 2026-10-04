'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto'),mongoose=require('mongoose');
const root=path.resolve(__dirname,'../../../..'),hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const receiptName='A04-owner-authority-connected-native-2026-10-03T00-45-17.452Z-ec36cbaa-c1fa-41d0-ba1b-b7161dca41c6.json';
async function main(){
 const receipt=JSON.parse(fs.readFileSync(path.join(__dirname,receiptName)));
 let connection;
 try{
  for(const [file,sha]of Object.entries(receipt.finalPins))assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex'),sha,file);
  connection=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:receipt.dbName,serverSelectionTimeoutMS:3000}).asPromise();
  const rows={};for(const[key,collection]of[['sources','alerts'],['incidents','alert_incidents'],['copies','a04_secondary_alerts'],['bindings','iam_principal_bindings']])rows[key]=await connection.collection(collection).find({tenantId:receipt.tenantId}).sort({id:1}).toArray();
  assert.deepEqual(JSON.parse(JSON.stringify(rows)),receipt.rawFinal);
  assert.equal(hash(rows),receipt.rawFinalSha);assert.equal(rows.sources.length,1);assert.equal(rows.incidents.length,0);assert.equal(rows.copies.length,9);assert.equal(rows.bindings.length,2);
  const proof={sourceReceipt:receiptName,dbName:receipt.dbName,tenantId:receipt.tenantId,wholeRawSha:hash(rows),sourceCount:1,incidentCount:0,secondaryCopyCount:9,bindingCount:2,all260LoadedPairsUnchanged:true,independentFreshConnection:true,completed:true,capturedAt:new Date().toISOString()};
  const file='A04-independent-cold-'+proof.capturedAt.replaceAll(':','-')+'.json';fs.writeFileSync(path.join(__dirname,file),JSON.stringify(proof,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({file,...proof}));
 }finally{await connection?.close();}
}
main().catch(e=>{console.error({name:e.name,message:'Independent A04 cold oracle failed'});process.exitCode=1;});
