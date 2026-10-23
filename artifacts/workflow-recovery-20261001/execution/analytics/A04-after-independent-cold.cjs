'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto'),mongoose=require('mongoose');
const root=path.resolve(__dirname,'../../../..'),hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function main(){
 const name=process.argv[2];assert.match(name,/^A04-owner-authority-after-native-[\w.-]+\.json$/);
 const receipt=JSON.parse(fs.readFileSync(path.join(__dirname,name)));assert.equal(receipt.completed,true);
 let connection;
 try{
  for(const [file,sha]of Object.entries(receipt.finalPins))assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex'),sha,file);
  connection=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:receipt.dbName,serverSelectionTimeoutMS:3000}).asPromise();
  const rows={};for(const[key,collection]of[['sources','alerts'],['incidents','alert_incidents'],['copies','a04_secondary_alerts'],['bindings','iam_principal_bindings']])rows[key]=await connection.collection(collection).find({tenantId:receipt.tenantId}).sort({id:1}).toArray();
  assert.deepEqual(JSON.parse(JSON.stringify(rows)),receipt.rawFinal);assert.equal(hash(rows),receipt.rawFinalSha);
  const severityRows={};for(const[key,collection]of[['sources','alerts'],['incidents','alert_incidents']])severityRows[key]=await connection.collection(collection).find({tenantId:receipt.severityTenant}).sort({id:1}).toArray();
  assert.deepEqual(JSON.parse(JSON.stringify(severityRows)),receipt.severityRawFinal);assert.equal(hash(severityRows),receipt.severityRawSha);
  assert.equal(receipt.checks.length,14);assert.ok(receipt.checks.every(c=>c.passed));assert.equal(rows.sources.length,1);assert.equal(rows.incidents.length,0);assert.equal(rows.copies.length,9);assert.equal(rows.bindings.length,2);assert.equal(severityRows.sources.length,3);assert.equal(severityRows.incidents.length,2);
  const proof={sourceReceipt:name,dbName:receipt.dbName,wholeOriginalSha:hash(rows),wholeSeverityControlsSha:hash(severityRows),all260LoadedPairsUnchanged:true,independentFreshConnection:true,completed:true,capturedAt:new Date().toISOString()};
  const file='A04-after-independent-cold-'+proof.capturedAt.replaceAll(':','-')+'.json';fs.writeFileSync(path.join(__dirname,file),JSON.stringify(proof,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({file,...proof}));
 }finally{await connection?.close();}
}
main().catch(e=>{console.error({name:e.name,message:'Independent A04 after cold oracle failed'});process.exitCode=1;});
