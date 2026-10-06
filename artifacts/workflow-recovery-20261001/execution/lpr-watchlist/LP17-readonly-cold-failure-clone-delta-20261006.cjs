'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('assert/strict');
const common=require('./W06-runtime-common.cjs'),{MongoClient,EJSON}=(()=>{const m=require('mongodb');return{...m,EJSON:require('bson').EJSON};})();
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),digest=r=>sha(JSON.stringify(r));
async function main(){
 const dir=__dirname,stateFile=path.join(dir,'LP09-LP10-native-postA09-17-20261006.state.json'),state=JSON.parse(fs.readFileSync(stateFile));
 assert.equal(state.completed,false);assert.equal(state.cleanupErrors[0].message,'LP_unapproved_clone_append:lnpr_events');
 const rawFile=state.lpRawBaseline.path,bytes=fs.readFileSync(rawFile);assert.equal(sha(bytes),state.lpRawBaseline.sha256);const before=JSON.parse(bytes),packet=common.packet();
 const client=await new MongoClient('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{maxPoolSize:1,serverSelectionTimeoutMS:4000}).connect();
 let after;
 try{after=await require('../analytics/Analytics-A09-canonical-retained-store-guard-20261006.cjs').capture(client.db(packet.clone.targetDb));}finally{await client.close();}
 const normalized=JSON.parse(JSON.stringify(after)),changes=[];let addedCount=0,changedCount=0,removedCount=0;
 for(const collection of new Set([...Object.keys(before),...Object.keys(normalized)])){
  const old=before[collection]??[],current=normalized[collection]??[],raw=after[collection]??[],oldMap=new Map(old.map(r=>[String(r._id),r])),currentMap=new Map(current.map(r=>[String(r._id),r]));
  const added=current.filter(r=>!oldMap.has(String(r._id))).map(r=>({id:String(r._id),sha256:digest(r),tenantId:r.tenantId??null,sourceEventId:r.sourceEventId??null,idempotencyKey:r.idempotencyKey??null,type:r.type??null,ownedMediaPrefix:JSON.stringify(r).includes(state.mediaFixture.prefix),nativeEjson:EJSON.serialize(raw.find(v=>String(v._id)===String(r._id)),{relaxed:false})}));
  const removed=old.filter(r=>!currentMap.has(String(r._id))).map(r=>({id:String(r._id),sha256:digest(r)}));
  const changed=old.filter(r=>currentMap.has(String(r._id))&&digest(r)!==digest(currentMap.get(String(r._id)))).map(r=>{const c=currentMap.get(String(r._id));return{id:String(r._id),beforeSha256:digest(r),afterSha256:digest(c),changedFields:[...new Set([...Object.keys(r),...Object.keys(c)])].filter(k=>JSON.stringify(r[k])!==JSON.stringify(c[k]))};});
  if(added.length||removed.length||changed.length)changes.push({collection,beforeCount:old.length,currentCount:current.length,added,removed,changed});
  addedCount+=added.length;removedCount+=removed.length;changedCount+=changed.length;
 }
 const coldFile=path.join(dir,'LP09-LP10-native-remaining-cold-2026-10-06T08-54-38.769Z.json'),cold=JSON.parse(fs.readFileSync(coldFile));
 const result={kind:'LP17-readonly-original-cold-failure-and-live-clone-delta',capturedAt:new Date().toISOString(),readOnly:true,ownersStarted:0,authenticationFlows:0,dbConnectionClosed:true,baseline:{path:rawFile,sha256:sha(bytes)},state:{path:stateFile,sha256:sha(fs.readFileSync(stateFile)),resourcesClosed:state.resourcesClosed,fixtureResourcesClosed:state.fixtureResourcesClosed,graphResourcesClosed:state.graphResourcesClosed,cleanupErrors:state.cleanupErrors},cold:{path:coldFile,sha256:sha(fs.readFileSync(coldFile)),firstError:cold.error,resourcesClosed:cold.resourcesClosed,completed:cold.completed,states:cold.lp09.states},checkpoint:state.privateSessionCheckpoint,fixturePrefix:state.mediaFixture.prefix,counts:{added:addedCount,changed:changedCount,removed:removedCount},changes,diagnosis:{firstColdFailure:'coldSuffix true falls into unconditional else (media line33); line35 executes unrelated main credential lifecycle. registerRevocation expects Mongoose connection.models but cold uses native Mongo facade.',minimumBoundaryRepair:'Exclude coldSuffix from main credential-lifecycle else branch; keep Denied/Missing oracle bodies exact. Adding a live Mongoose model to cold facade would permit the unintended lifecycle and is unnecessary.',producerInverseGap:'createFixtures line11 ingests three native recognition events before child cold; registers no inverse for resulting lnpr_events/lpr_visit_sessions/lpr_outbox_events. Store guard line18 correctly rejects unapproved lnpr_events append.',noProductPatch:true,noOracleWeakening:true},historicalFailurePreserved:true,recoveryExecuted:false};
 const out=path.join(dir,'LP17-readonly-cold-failure-clone-delta-20261006.json');fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({artifact:out,sha256:sha(fs.readFileSync(out)),counts:result.counts,collections:changes.map(c=>({collection:c.collection,added:c.added.length,changed:c.changed.length,removed:c.removed.length})),dbConnectionClosed:true}));
}
main().catch(e=>{console.error(JSON.stringify({name:e.name,message:e.message}));process.exitCode=1;});
