'use strict';
const assert=require('node:assert/strict'),effects=require('./Analytics-golden-connected-execute-20261005.cjs');
async function capture(db){const out={};for(const{name}of await db.listCollections().toArray()){const rows=await db.collection(name).find({}).sort({_id:1}).toArray();assert(rows.length<=10000,'bounded_retained_clone_collection');out[name]=rows;}return out;}
const key=row=>String(row._id),withoutGenerated=row=>Object.fromEntries(Object.entries(row).filter(([name])=>!['_id','createdAt','updatedAt'].includes(name)));
async function register({connection,mongo,common,authorization,cleanup,receipt}){
 const before=await capture(connection.db),{packet,dataset}=effects.admit(authorization),roles=packet.requestedSiteRoleUpdates.map(row=>row.roleId);
 cleanup.push(async()=>{
  const after=await capture(connection.db),changes=[];
  for(const name of new Set([...Object.keys(before),...Object.keys(after)])){
   const old=before[name]??[],current=after[name]??[];
   if(name==='iam_roles'||name==='iam_role_permissions'){
    const controlled=row=>roles.includes(name==='iam_roles'?row.id:row.roleId),ordinary=rows=>rows.filter(row=>!controlled(row));
    assert.equal(effects.digest(ordinary(current)),effects.digest(ordinary(old)),'unapproved_existing_IAM_row_change:'+name);
    const semantic=rows=>rows.filter(controlled).map(withoutGenerated).map(row=>JSON.stringify(row)).sort();
    assert.deepEqual(semantic(current),semantic(old),'native_CAS_existing_role_semantics_changed:'+name);
    changes.push({collection:name,nativeOriginalRoleCASRestored:true,rawBeforeSHA256:effects.digest(old),rawAfterSHA256:effects.digest(current)});continue;
   }
   for(const row of old){const held=current.find(value=>key(value)===key(row));assert(held,'retained_clone_row_deleted:'+name);assert.equal(effects.digest(held),effects.digest(row),'retained_clone_row_changed:'+name);}
   const added=current.filter(row=>!old.some(value=>key(value)===key(row)));
   if(added.length){assert(['reportRuns','w06_owned_media_objects','iam_live_reader_security_outbox'].includes(name),'unapproved_retained_clone_append:'+name);
    if(name==='reportRuns'){assert.equal(added.length,1);assert.equal(added[0].tenantId,dataset.scope.tenantId);assert.equal(added[0].reportRunId,receipt.goldenReport?.reportId);}
    if(name==='w06_owned_media_objects'){assert.equal(added.length,1);assert.equal(added[0].objectKey,after.reportRuns.find(row=>row.reportRunId===receipt.goldenReport?.reportId)?.artifact.objectKey);}
    if(name==='iam_live_reader_security_outbox'){assert(added.length<=32);assert(added.every(row=>packet.requestedSiteRoleUpdates.some(change=>change.tenantId===row.tenantId)));}
    changes.push({collection:name,addedRows:added.map(row=>({id:key(row),eventId:row.eventId,type:row.type,reason:row.reason,reportRunId:row.reportRunId,objectKey:row.objectKey}))});
   }
  }
  assert.deepEqual(await common.whole(mongo.db(common.packet().clone.sourceDb)),common.packet().wholeAfter,'original_source_Mongo_changed');
  receipt.a09StoreGuard={originalMongoWholeUnchanged:true,allPreexistingCloneRowsPreserved:true,originalSiteRolesNativeCASRestored:true,allowedAppendsEnumerated:changes};
 });
 receipt.a09StoreBaseline={collections:Object.keys(before).length,rows:Object.values(before).reduce((sum,rows)=>sum+rows.length,0),sha256:effects.digest(before)};
}
module.exports={register,capture};
