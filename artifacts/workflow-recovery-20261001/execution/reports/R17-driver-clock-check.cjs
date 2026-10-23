'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),mongoose=require('mongoose');
async function main(){
  const DateNow=Date.now,receipt=JSON.parse(fs.readFileSync(path.join(__dirname,'r17-seasonal-86749803-505f-447e-9374-66f431a4d909.json')));
  const connection=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:receipt.dbName,serverSelectionTimeoutMS:3000,heartbeatFrequencyMS:1000}).asPromise();
  try{
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Natural heartbeat not received')),5000);connection.client.once('serverHeartbeatSucceeded',()=>{clearTimeout(timer);setImmediate(resolve);});});
    assert.equal(connection.readyState,1);assert.equal(typeof connection._lastHeartbeatAt,'number');
    Date.now=()=>DateNow()+86400000;assert.equal(connection.readyState,0);Date.now=DateNow;assert.equal(connection.readyState,1);
    const model=connection.model('ClockDiagnostic',new mongoose.Schema({id:String},{strict:false,id:false}),'alerts');
    const rows=await model.find({tenantId:receipt.tenantId},{id:1,ts:1}).lean();assert(rows.length>0);
    const days=[...new Set(rows.map(row=>/day-(\d+)-n-/.exec(row.id)?.[1]).filter(Boolean))].map(Number).sort((a,b)=>a-b);
    const output={completed:true,tenantId:receipt.tenantId,sourceCount:rows.length,lastCommittedDay:Math.max(...days),
      cause:'Installed Mongoose connection.js:124 declares readyState disconnected when Date.now jumps beyond lastHeartbeatAt + 2 heartbeat intervals',
      check:'Natural actual driver heartbeat; +one day Date.now => disconnected, restored wall Date.now => connected and existing source query succeeds',
      resume:'Keep Date.now as real wall clock for driver liveness; control BSON Date construction for owner coverage and explicit sensor event timestamps. Retain existing namespace, source rows and checkpoint.'};
    fs.writeFileSync(path.join(__dirname,'R17-driver-clock-check.json'),JSON.stringify(output,null,2));console.log(JSON.stringify(output));
  }finally{Date.now=DateNow;await connection.close();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
