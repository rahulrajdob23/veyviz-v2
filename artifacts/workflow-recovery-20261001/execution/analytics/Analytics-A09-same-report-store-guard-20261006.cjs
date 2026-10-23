'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),effects=require('./Analytics-golden-connected-execute-20261005.cjs');
async function capture(db){const out={};for(const{name}of await db.listCollections().toArray()){const rows=await db.collection(name).find({}).sort({_id:1}).toArray();assert(rows.length<=10000,'bounded_retained_clone_collection');out[name]=rows;}return out;}
const key=row=>String(row._id);
async function register({connection,mongo,common,authorization,cleanup,receipt}){
 const before=await capture(connection.db),{packet,dataset}=effects.admit(authorization);
 cleanup.push(async()=>{
  const after=await capture(connection.db),changes=[];
  for(const name of new Set([...Object.keys(before),...Object.keys(after)])){
   const old=before[name]??[],current=after[name]??[];
   for(const row of old){const held=current.find(value=>key(value)===key(row));assert(held,'retained_clone_row_deleted:'+name);if(name==='legal_documents'){const strip=value=>{const body={...value};delete body.updatedAt;return body;};assert.deepEqual(strip(held),strip(row),'retained_legal_body_changed');if(effects.digest(held)!==effects.digest(row)){assert(receipt.auth.length===3&&receipt.auth.every(item=>item.reusedGenuineAuth&&item.codeFlows===0),'native_legal_read_observed_sessions_required');assert((receipt.legalResponses??[]).filter(item=>item.method==='GET'&&item.route==='legal/me'&&item.status===200).length===3);assert(Number.isFinite(Date.parse(held.updatedAt))&&Date.parse(held.updatedAt)>=Date.parse(row.updatedAt));(receipt.nativeLegalReadTimestampChanges??=[]).push({id:key(row),beforeUpdatedAt:row.updatedAt,afterUpdatedAt:held.updatedAt,allOtherFieldsRawExact:true,source:'native LegalService.ensureDefaultDocuments timestamps update on observed GET legal/me'});}}else assert.equal(effects.digest(held),effects.digest(row),'retained_clone_row_changed:'+name);}
   const added=current.filter(row=>!old.some(value=>key(value)===key(row)));
   if(added.length){assert(['reportRuns','w06_owned_media_objects','iam_live_reader_security_outbox'].includes(name),'unapproved_retained_clone_append:'+name);
    if(name==='reportRuns'){assert.equal(added.length,1);assert.equal(added[0].tenantId,dataset.scope.tenantId);assert.equal(added[0].reportRunId,receipt.goldenReport?.reportId);}
    if(name==='w06_owned_media_objects'){assert.equal(added.length,1);assert.equal(added[0].objectKey,after.reportRuns.find(row=>row.reportRunId===receipt.goldenReport?.reportId)?.artifact.objectKey);}
    if(name==='iam_live_reader_security_outbox'){assert(added.length<=32);assert(added.every(row=>packet.requestedSiteRoleUpdates.some(change=>change.tenantId===row.tenantId)));}
    changes.push({collection:name,addedRows:added.map(row=>({id:key(row),eventId:row.eventId,type:row.type,reason:row.reason,reportRunId:row.reportRunId,objectKey:row.objectKey}))});
   }
  }
  assert.deepEqual(await common.whole(mongo.db(common.packet().clone.sourceDb)),common.packet().wholeAfter,'original_source_Mongo_changed');
  receipt.a09StoreGuard={originalMongoWholeUnchanged:true,allPreexistingCloneBodiesPreserved:true,nativeLegalTimestampTransitionsEnumerated:receipt.nativeLegalReadTimestampChanges??[],baselineAfterOriginalSiteReadAdmission:true,ownPolicyRoleAndCatalogueRawRestored:true,originalSiteReadCASRollbackOccursAfterThisGuard:true,allowedAppendsEnumerated:changes};
 });
 const baselineFile=path.join(__dirname,'Analytics-A09-same-report-store-before-'+Date.now()+'.json');fs.writeFileSync(baselineFile,JSON.stringify(before,null,2)+'\n',{flag:'wx'});receipt.a09StoreBaseline={rawBefore:{path:baselineFile,sha256:effects.sha(fs.readFileSync(baselineFile))},collections:Object.keys(before).length,rows:Object.values(before).reduce((sum,rows)=>sum+rows.length,0),sha256:effects.digest(before)};
}
module.exports={register,capture};
