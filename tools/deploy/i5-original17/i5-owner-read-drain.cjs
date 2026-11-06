// Read-only Ledger owner observation. No tenant filter, no document bodies, no runtime acceptance.
'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const TYPES=['operations.ledger.task.transition.v1','operations.ledger.action.overdue.v1'];
const predicate=()=>({direction:'outbound',eventType:{$in:TYPES},attempts:{$gt:0},ledgerFactDelivery:{$exists:false}});
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const stamp=x=>({seconds:x.getHighBitsUnsigned(),increment:x.getLowBitsUnsigned()});
const tick=x=>BigInt(x.seconds)*4294967296n+BigInt(x.increment);
async function identity(db){
 const [hello,auth]=await Promise.all([db.admin().command({hello:1}),db.admin().command({connectionStatus:1})]);
 assert(hello.isWritablePrimary===true&&hello.setName&&hello.primary&&hello.electionId&&Number.isSafeInteger(hello.setVersion)&&hello.$clusterTime?.clusterTime,'LEDGER_PRIMARY_UNPROVED');
 const users=auth.authInfo?.authenticatedUsers;assert(Array.isArray(users)&&users.length===1&&users[0].user&&users[0].db,'LEDGER_PRINCIPAL_UNPROVED');
 return {clusterTime:hello.$clusterTime.clusterTime,principalHash:hash(users[0]),primaryHash:hash({setName:hello.setName,primary:hello.primary,electionId:String(hello.electionId),setVersion:hello.setVersion})};
}
async function sample(db,adminDb,mode,ips,prior){
 assert(['before','after'].includes(mode)&&Array.isArray(ips)&&ips.length>0&&new Set(ips).size===ips.length&&ips.every(x=>mode==='before'?/^(?:\d{1,3}\.){3}\d{1,3}$/.test(x):/^[a-f0-9]{64}$/.test(x)),'LEDGER_OLD_IPS_REQUIRED');
 const before=await identity(db),barrier=stamp(before.clusterTime),ipHashes=(mode==='before'?ips.map(hash):ips.slice()).sort();
 const rows=await adminDb.aggregate([{$currentOp:{allUsers:false,idleSessions:true,idleConnections:true}}],{maxTimeMS:5000}).toArray();
 assert(rows.some(r=>r.clientMetadata?.application?.name==='i5-ledger-owner-boundary'),'LEDGER_OBSERVER_NOT_VISIBLE');
 const owned=rows.filter(r=>r.clientMetadata?.application?.name!=='i5-ledger-owner-boundary');
 const matches=ipHashes.map(ipHash=>owned.filter(r=>typeof r.client==='string'&&hash(r.client.replace(/:\d+$/, ''))===ipHash&&(mode==='after'||/mongoose/i.test(r.clientMetadata?.driver?.name||''))).length);
 const transactions=rows.filter(r=>r.transaction||r.command?.commitTransaction||r.command?.abortTransaction).length;
 if(mode==='before')assert(matches.every(x=>x>0),'LEDGER_OLD_IPS_NOT_MAPPED');
 else{assert(prior?.kind==='i5-ledger-unreserved-observation-v1'&&prior.phase==='before','LEDGER_BEFORE_REQUIRED');assert.equal(prior.principalHash,before.principalHash,'LEDGER_PRINCIPAL_CHANGED');assert.equal(prior.primaryHash,before.primaryHash,'LEDGER_PRIMARY_CHANGED');assert.deepEqual(prior.ipHashes,ipHashes,'LEDGER_OLD_IP_INVENTORY_CHANGED');assert(matches.every(x=>x===0),'LEDGER_OLD_CONNECTION_REMAINS');assert.equal(transactions,0,'LEDGER_OLD_TRANSACTION_REMAINS');}

 const reply=await db.command({aggregate:'operations_ledger_outbox_events',pipeline:[{$match:predicate()},{$count:'count'}],cursor:{},readConcern:{level:'majority',afterClusterTime:before.clusterTime},maxTimeMS:5000});
 assert.equal(reply.ok,1,'LEDGER_COUNT_UNAVAILABLE');assert(reply.operationTime,'LEDGER_MAJORITY_TIME_UNAVAILABLE');
 const countRows=reply.cursor?.firstBatch;assert(Array.isArray(countRows)&&countRows.length<=1,'LEDGER_COUNT_RESULT_INVALID');const count=countRows.length?countRows[0].count:0;
 assert(Number.isSafeInteger(count)&&count>=0,'LEDGER_COUNT_RESULT_INVALID');const operationTime=stamp(reply.operationTime);assert(tick(operationTime)>=tick(barrier),'LEDGER_MAJORITY_BEHIND');
 const after=await identity(db);assert.equal(after.principalHash,before.principalHash,'LEDGER_PRINCIPAL_CHANGED');assert.equal(after.primaryHash,before.primaryHash,'LEDGER_PRIMARY_CHANGED');
 return {kind:'i5-ledger-unreserved-observation-v1',phase:mode,capturedAt:Date.now(),tenantScope:'all',predicateSha256:hash(predicate()),attemptedUnreservedCount:count,ipHashes,mappedOldIpCount:matches.filter(x=>x>0).length,ownerTransactionOrCommitCount:transactions,
  principalHash:before.principalHash,primaryHash:before.primaryHash,barrierTime:barrier,majorityOperationTime:operationTime,runtimeAcceptance:false};
}
async function main(){
 assert(process.env.KUBERNETES_SERVICE_HOST,'LEDGER_OWNER_RUNTIME_REQUIRED');
 const {createConnection}=require('mongoose'),{resolveServiceMongoAuthority}=require('@veyviz/shared/dist/config/service-mongo');
 const {OPERATIONS_LEDGER_PRIVATE_DB_TARGET}=require('./dist/contracts/operations-ledger-command-contracts');
 const authority=resolveServiceMongoAuthority({serviceName:'Operations Ledger',envPrefix:'OPERATIONS_LEDGER',defaultDatabase:OPERATIONS_LEDGER_PRIVATE_DB_TARGET,env:process.env,readFile:p=>fs.readFileSync(p,'utf8')});
 assert.match(authority.dbName,/^[A-Za-z0-9_.-]{1,150}$/);let connection;const deadline=setTimeout(()=>{console.error('I5_LEDGER_DRAIN_OBSERVATION_DEADLINE');process.exit(2);},12000);
 try{connection=await createConnection(authority.uri,{dbName:authority.dbName,autoIndex:false,autoCreate:false,maxPoolSize:1,serverSelectionTimeoutMS:5000,socketTimeoutMS:10000,appName:'i5-ledger-owner-boundary'}).asPromise();
  const mode=process.env.I5_LEDGER_BARRIER_MODE,ips=JSON.parse(process.env.I5_LEDGER_OLD_IPS_JSON||'null'),prior=mode==='after'?JSON.parse(process.env.I5_LEDGER_BEFORE_JSON||'null'):null;
  const result=await sample(connection.db,connection.getClient().db('admin'),mode,ips,prior);process.stdout.write(JSON.stringify(result)+'\n');if(mode==='after'&&result.attemptedUnreservedCount!==0)process.exitCode=2;
 }finally{clearTimeout(deadline);await connection?.close();}
}
if(require.main===module||process.env.I5_OWNER_OBSERVE_EXECUTE==='1')main().catch(()=>{console.error('I5_LEDGER_DRAIN_OBSERVATION_UNAVAILABLE');process.exitCode=2;});
module.exports={predicate,sample};
