// Source tests only; the disposable Mongo URI must be provided by the future Cloud fixture.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto');
const {predicate,sample}=require('./i5-owner-read-drain.cjs');
test('the exact unreserved predicate counts across tenants without counting legitimate reservations',async()=>{
 const uri=process.env.I5_DISPOSABLE_MONGO_URI;assert(uri,'I5_DISPOSABLE_MONGO_URI_REQUIRED');const target=new URL(uri);assert.equal(target.hostname,'i5-ledger-owned-mongo','I5_DISPOSABLE_MONGO_HOST_REQUIRED');
 const {MongoClient}=require('mongoose').mongo,client=new MongoClient(uri,{serverSelectionTimeoutMS:5000});await client.connect();
 const db=client.db('i5_drain_fixture_'+randomUUID().replaceAll('-',''));
 try{const rows=db.collection('operations_ledger_outbox_events');const base={direction:'outbound',eventType:'operations.ledger.task.transition.v1',attempts:1,status:'processing'};
  await rows.insertMany([{...base,tenantId:'a'},{...base,tenantId:'b',eventType:'operations.ledger.action.overdue.v1'},
   {...base,tenantId:'a',ledgerFactDelivery:{state:'reserved',body:{}}},{...base,tenantId:'b',status:'processed',ledgerFactDelivery:{state:'accepted',body:{}}},
   {...base,tenantId:'a',attempts:0},{...base,tenantId:'a',direction:'inbound'},{...base,tenantId:'a',eventType:'unrelated'}]);
  assert.equal(await rows.countDocuments(predicate()),2);
 }finally{await db.dropDatabase();await client.close();}
});
test('sample fails closed on a changed primary or a majority read behind its barrier',async()=>{
 const ts=(seconds,increment)=>({getHighBitsUnsigned:()=>seconds,getLowBitsUnsigned:()=>increment});let n=0;
 const makeDb=(changed,behind)=>({admin:()=>({command:async input=>input.hello?{isWritablePrimary:true,setName:'rs',primary:changed&&++n>1?'other':'primary',electionId:'e',setVersion:1,$clusterTime:{clusterTime:ts(10,1)}}:{authInfo:{authenticatedUsers:[{user:'owner',db:'ledger'}]}}}),
  command:async input=>{assert.deepEqual(input.pipeline,[{$match:predicate()},{$count:'count'}]);assert.equal(input.readConcern.level,'majority');return {ok:1,operationTime:behind?ts(9,0):ts(10,2),cursor:{firstBatch:[]}};}});
 const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex'),ips=['192.0.2.1'];
 const prior={kind:'i5-ledger-unreserved-observation-v1',phase:'before',principalHash:hash({user:'owner',db:'ledger'}),primaryHash:hash({setName:'rs',primary:'primary',electionId:'e',setVersion:1}),ipHashes:ips.map(hash)};
 const admin={aggregate:()=>({toArray:async()=>[{clientMetadata:{application:{name:'i5-ledger-owner-boundary'}}}]})};
 n=0;await assert.rejects(sample(makeDb(true,false),admin,'after',prior.ipHashes,prior),/PRIMARY_CHANGED/);n=0;await assert.rejects(sample(makeDb(false,true),admin,'after',prior.ipHashes,prior),/MAJORITY_BEHIND/);
 const hidden={aggregate:()=>({toArray:async()=>[]})};n=0;await assert.rejects(sample(makeDb(false,false),hidden,'after',prior.ipHashes,prior),/OBSERVER_NOT_VISIBLE/);
});
