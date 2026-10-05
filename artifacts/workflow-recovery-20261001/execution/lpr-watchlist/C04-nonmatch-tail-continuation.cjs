'use strict';
// Continue the retained nonmatch boundary; successful create/private-image/index phases are immutable inputs.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),Module=require('node:module'),c=require('./C04-common.cjs');
function validateRetained(index,snapshot,prior,m){
 const ids=snapshot.people.filter(row=>row.enabled).map(row=>row.id).sort();
 assert.deepEqual(ids,prior.nativeSnapshot.eligiblePersonIds,'same_actual_full_eligible_scope');
 assert.deepEqual(Object.keys(index.state.people).sort(),ids);assert.deepEqual(Object.keys(index.state.nativeProfiles).sort(),ids);
 assert.equal(c.hash(index.state.people),prior.checks[1].observed.indexSha,'same_retained_canonical_index_people_SHA');
 assert.equal(index.state.appliedCursor,prior.checks[1].observed.cursor,'same_retained_applied_cursor');
 for(const person of snapshot.people.filter(row=>row.enabled)){
  const native=index.state.nativeProfiles[person.id],active=index.state.people[person.id];
  assert.equal(c.hash(person),native.profileSha,'same_current_native_profile_'+person.id);
  assert.equal(c.hash(native.person),native.profileSha);assert.equal(Date.parse(person.updatedAt??person.createdAt),native.profileRevision);
  assert.equal(active.profileRevision,native.profileRevision);assert.equal(active.imageSha,native.imageSha);
  assert.equal(c.hash(Buffer.from(active.person.attachments[0].url.split(',')[1],'base64')),native.imageSha,'retained_materialized_image_digest');
 }
 const initial=prior.initialVersion,current=index.state.people[m.personId];assert(current);
 assert.equal(current.profileSha,initial.materializedProfileSha);assert.equal(current.profileRevision,initial.profileRevision);assert.equal(current.cursor,initial.cursor);assert.equal(current.imageSha,initial.imageSha);
 const originalProof=prior.checks[1].observed.nativePrivateImageReads;assert.equal(originalProof.length,ids.length-1);
 for(const read of originalProof)assert.equal(index.state.nativeProfiles[read.nativeProfileId].imageSha,read.sha256,'actual_retained_private_SDK_digest');
 return current;
}
function validateRetainedFile(m,bytes){assert.equal(c.hash(bytes),m.pins[path.relative(c.root,c.indexFile(m)).replaceAll('\\','/')],'immutable_retained_index_file_SHA');}
function observe(reply){return Object.fromEntries(['suppressed','reason','id','incidentId'].filter(key=>reply?.[key]!==undefined).map(key=>[key,reply[key]]));}
async function readRetainedAlertImage(chain,m){
 const bucket=chain.media.bucket,objectKey=`tenants/${m.tenantId}/alerts/${m.alertId}/snapshot.png`,object=chain.media.sdk.bucket(bucket).file(objectKey),[metadata]=await object.getMetadata(),[bytes]=await object.download();
 assert.equal(metadata.generation,'1');assert.equal(metadata.contentType,'image/png');assert.equal(c.hash(bytes),c.hash(chain.media.png),'same_previously_committed_Alert_PNG');
 return{bucket,objectKey,url:`https://storage.googleapis.com/${bucket}/${objectKey}`};
}
function qualifyLegalUpdatedAt(row,original,delta){
 const serialize=value=>require('bson').EJSON.serialize(value,{relaxed:false});
 assert.equal(String(row._id),original.id);assert.equal(delta.id,original.id);assert.equal(delta.beforeSHA256,original.sha256);assert.equal(c.hash(serialize(row)),delta.afterSHA256,'exact_A02_Legal_after_row');
 assert(row.updatedAt instanceof Date);assert.equal(row.updatedAt.toISOString(),delta.afterUpdatedAt);assert(!Number.isNaN(Date.parse(delta.beforeUpdatedAt)));
 const preimage={...row,updatedAt:new Date(delta.beforeUpdatedAt)};assert.equal(c.hash(serialize(preimage)),original.sha256,'all_Legal_fields_except_exact_authorized_updatedAt_unchanged');
 return{id:original.id,sha256:delta.afterSHA256};
}
const membershipMultiset=rows=>rows.map(row=>JSON.stringify([row.tenantId,row.roleId,row.permissionId])).sort();
function validateMemberships(current,original){assert.deepEqual(membershipMultiset(current),membershipMultiset(original),'complete_original_role_membership_multiset');}
function exactRecordedRow(current,expectedSHA){assert.equal(c.hash(require('bson').EJSON.serialize(current,{relaxed:false})),expectedSHA,'exact_pinned_A02_transition_row');}
async function siblingA02Protection(db,prior,m,protection,receipt){
 const read=key=>{const binding=m.siblingA02Lineage[key],bytes=fs.readFileSync(binding.path);assert.equal(c.hash(bytes),binding.SHA256);return JSON.parse(bytes);},audit=read('protectedAudit'),iam=read('IAMTransition'),before=read('actualBefore'),restore=read('actualRestore');
 assert.equal(audit.dbName,m.dbName);assert.equal(iam.dbName,m.dbName);assert.equal(iam.passed,true);assert.equal(iam.closed,true);assert.equal(iam.businessWrites,0);assert.equal(audit.checkedRows,103);assert.equal(audit.unchangedRows,62);assert.equal(audit.changed.length,41);assert.equal(audit.protectedBeforeReceiptSHA256,c.hash(fs.readFileSync(m.retainedNonmatchFailure)));assert.equal(restore.permissionRollback.semanticRestored,true);assert.equal(restore.permissionEffects.newBindings,0);assert.equal(restore.permissionEffects.globalRoleChanges,0);assert.equal(iam.beforeSHA256,m.siblingA02Lineage.actualBefore.SHA256);assert.equal(iam.restoreSHA256,m.siblingA02Lineage.actualRestore.SHA256);
 const native=row=>{const value=structuredClone(row);value._id=new(require('mongodb').ObjectId)(value._id);for(const key of ['createdAt','updatedAt'])if(value[key])value[key]=new Date(value[key]);return value;};
 assert.equal(iam.roles.length,3);assert.equal(iam.memberships.length,15);assert.equal(iam.bindings.length,6);
 for(const changed of audit.changed){
  const originals=prior.protectedBefore[changed.collection],position=originals.findIndex(row=>row.id===changed.id);assert(position>=0);assert.equal(originals[position].sha256,changed.originalSHA256);
  if(changed.collection==='legal_documents')continue;
  if(changed.collection==='alert_types'){
   assert.deepEqual(changed.differingFields,['updatedAt']);assert.equal(changed.reconstructedFullOriginalSHA256,changed.originalSHA256);const current=await db.collection(changed.collection).findOne({_id:new(require('mongodb').ObjectId)(changed.id)});exactRecordedRow(current,changed.actualSHA256);exactRecordedRow({...current,updatedAt:new Date(changed.beforeUpdatedAt)},changed.originalSHA256);protection[changed.collection][position]={id:changed.id,sha256:changed.actualSHA256};
  }else if(changed.collection==='iam_roles'){
   const transition=iam.roles.find(row=>row.id===changed.id);assert(transition);assert.deepEqual(transition.differingFields,['updatedAt']);assert.equal(transition.beforeSHA256,changed.originalSHA256);assert.equal(transition.afterSHA256,changed.actualSHA256);const original=native(before.security.iam_roles.find(row=>String(row._id)===changed.id)),current=await db.collection('iam_roles').findOne({_id:original._id});exactRecordedRow(original,changed.originalSHA256);exactRecordedRow(current,changed.actualSHA256);exactRecordedRow({...current,updatedAt:original.updatedAt},changed.originalSHA256);protection.iam_roles[position]={id:changed.id,sha256:changed.actualSHA256};
  }else{
   assert.equal(changed.collection,'iam_role_permissions');assert.equal(changed.missing,true);const transition=iam.memberships.find(row=>row.originalId===changed.id);assert(transition);assert.equal(transition.originalSHA256,changed.originalSHA256);assert.equal(transition.oneToOneSameMembership,true);const original=native(before.security.iam_role_permissions.find(row=>String(row._id)===changed.id)),current=await db.collection('iam_role_permissions').findOne({_id:new(require('mongodb').ObjectId)(transition.currentRegeneratedId)});exactRecordedRow(original,changed.originalSHA256);exactRecordedRow(current,transition.currentSHA256);assert.deepEqual([current.tenantId,current.roleId,current.permissionId],[original.tenantId,original.roleId,original.permissionId]);exactRecordedRow({...current,_id:original._id,createdAt:original.createdAt,updatedAt:original.updatedAt},changed.originalSHA256);protection.iam_role_permissions[position]={id:transition.currentRegeneratedId,sha256:transition.currentSHA256};
  }
 }
 const roles=before.security.iam_roles,filters=roles.map(row=>({tenantId:row.tenantId,roleId:row.id})),currentMemberships=await db.collection('iam_role_permissions').find({$or:filters}).toArray();validateMemberships(currentMemberships,before.security.iam_role_permissions);
 const bindings=await db.collection('iam_principal_bindings').find({tenantId:{$in:[...new Set(roles.map(row=>row.tenantId))]}}).toArray();assert.equal(bindings.length,6);for(const proof of iam.bindings){const current=bindings.find(row=>String(row._id)===proof.id);assert(current);exactRecordedRow(current,proof.SHA256);}
 receipt.siblingA02Protection={protectedRows:103,originalRawExactRows:62,explainedExactTransitions:41,completeMembershipRows:currentMemberships.length,completeMembershipMultisetSHA256:c.hash(membershipMultiset(currentMemberships)),originalMembershipMultisetSHA256:c.hash(membershipMultiset(before.security.iam_role_permissions)),sixUserBindingsExact:true,membershipIDMappings:iam.memberships.map(row=>({oldId:row.originalId,currentId:row.currentRegeneratedId,currentSHA256:row.currentSHA256})),qualification:'Exact pinned sibling A02 native transitions; original raw IDs/timestamps are not falsely claimed unchanged; zero C04 security writes.'};
 return protection;
}
async function protectOriginalRows(db,prior,m,receipt){
 const protection=structuredClone(prior.protectedBefore);
 if(m.legalStartupDeltaReceipt){
  const bytes=fs.readFileSync(m.legalStartupDeltaReceipt);assert.match(m.legalStartupDeltaReceiptSHA256,/^[a-f0-9]{64}$/);assert.equal(c.hash(bytes),m.legalStartupDeltaReceiptSHA256);
  const delta=JSON.parse(bytes);assert.equal(delta.family,'A02');assert.equal(delta.kind,'authorized_native_Legal_startup_updatedAt_only');assert.equal(delta.dbName,m.dbName);assert.equal(delta.passed,true);assert.equal(delta.closed,true);assert.equal(delta.readOnly,true);assert.equal(delta.businessWrites,0);assert.equal(delta.protectedBeforeReceiptSHA256,c.hash(fs.readFileSync(m.retainedNonmatchFailure)));assert.equal(delta.rows.length,3);assert.deepEqual(delta.rows.map(row=>row.id).sort(),protection.legal_documents.map(row=>row.id).sort());for(const row of delta.rows){assert.equal(row.reconstructedFullOriginalSHA256,row.beforeSHA256);assert.equal(row.oplogSource.ns,m.dbName+'.legal_documents');assert.match(row.oplogSource.entrySHA256,/^[a-f0-9]{64}$/);}
  for(let i=0;i<protection.legal_documents.length;i++){
   const original=protection.legal_documents[i],actual=await db.collection('legal_documents').findOne({_id:new(require('mongodb').ObjectId)(original.id)});assert(actual);
   protection.legal_documents[i]=qualifyLegalUpdatedAt(actual,original,delta.rows.find(row=>row.id===original.id));
  }
  receipt.legalProtectionQualification={receiptFile:m.legalStartupDeltaReceipt,receiptSHA256:m.legalStartupDeltaReceiptSHA256,rows:delta.rows,onlyChangedField:'updatedAt',originalFieldsReconstructedToOriginalSHA256:true};
 }
 await siblingA02Protection(db,prior,m,protection,receipt);await c.assertProtected(db,protection);return protection;
}
async function readOnlyFinalSeal(m,prior,receipt){c.assertCustody(m.helperPins);c.assertCustody(m.fixedSourcePins);const leaf=path.relative(c.root,__filename).replaceAll('\\','/');c.assertCustody({[leaf]:m.pins[leaf]});const {MongoClient}=require('mongodb'),client=new MongoClient(c.uri,{maxPoolSize:1,serverSelectionTimeoutMS:3000,socketTimeoutMS:3000});try{await client.connect();const sealed={};await protectOriginalRows(client.db(m.dbName),prior,m,sealed);receipt.protectedAfterCleanupSeal={passed:true,...sealed.siblingA02Protection};}finally{await client.close();}}
function replaceOnce(source,oldText,newText){assert.equal(source.split(oldText).length,2,'exact_tail_source_marker');return source.replace(oldText,newText);}
function buildSource(m){
 let body=fs.readFileSync(path.join(__dirname,'C04-main.cjs'),'utf8');
 const start=body.indexOf("assert.equal(await chain.wm.people.countDocuments({tenantId:m.tenantId,personId:m.personId}),0,'fresh_C04_profile');"),end=body.indexOf('\n  const camera=',start);assert(start>0&&end>start);
 const replacement=`assert.equal(await chain.wm.people.countDocuments({tenantId:m.tenantId,personId:m.personId}),1,'same_retained_C04_profile');
  receipt.protectedBefore=await tail.protectOriginalRows(chain.connection.db,retained,m,receipt);assert.deepEqual(receipt.originalWholeBefore,retained.originalWholeBefore);
  const scope={tenantId:m.tenantId},ownCounts=async()=>({alerts:await chain.owners.alerts.countDocuments({...scope,watchlistPersonId:m.personId}),matches:await chain.wm.matches.countDocuments({...scope,personId:m.personId}),workflow:await chain.owners.workflows.countDocuments({...scope,aggregateId:m.alertId}),jobs:await chain.delivery.jobs.countDocuments({...scope,sourceId:m.alertId}),attempts:chain.attempts.filter(row=>row.id===m.alertId).length});
  receipt.stage='retained_snapshot_and_profile_readback';journal();assert.deepEqual(await ownCounts(),{alerts:0,matches:0,workflow:0,jobs:0,attempts:0});
  const authoritative=await chain.wm.people.findOne({...scope,personId:m.personId}).lean();assert(authoritative);assert(!receipt.protectedBefore.watchlist_people.some(row=>row.id===String(authoritative._id)),'only_retained_C04_new_profile_is_editable');assert.equal(c.hash(require('bson').EJSON.serialize(authoritative,{relaxed:false})),retained.retainedCreateQualification.rawBsonSHA256,'same_retained_profile_raw_BSON');
  const profile=(await chain.watchlistRpc('watchlist.get',{id:m.personId})).data;assert.equal(profile.id,m.personId);assert.equal(profile.enabled,true);assert.equal(profile.similarityThreshold,m.threshold);assert.equal(Date.parse(profile.updatedAt),retained.initialVersion.profileRevision);assert.equal(c.hash(Buffer.from(profile.attachments[0].url.split(',')[1],'base64')),retained.initialVersion.imageSha);
  const snapshot=(await chain.watchlistRpc('watchlist.snapshot',{})).data;tail.validateRetainedFile(m,fs.readFileSync(c.indexFile(m)));let index=new NativeImageIndex(c.indexFile(m),m.tenantId);const v1=structuredClone(tail.validateRetained(index,snapshot,retained,m));
  receipt.baselineProfiles=retained.baselineProfiles;receipt.initialVersion=retained.initialVersion;receipt.nativeSnapshot={sha256:c.hash(snapshot),eligiblePersonIds:snapshot.people.filter(row=>row.enabled).map(row=>row.id).sort(),hubAppliedAcknowledgments:0};receipt.retainedPrefix={mainFile:m.retainedNonmatchFailure,mainSHA256:c.hash(fs.readFileSync(m.retainedNonmatchFailure)),checks:retained.checks,originalSDKProof:retained.retainedOriginalSDKProof,createCalls:0,snapshotApplyCalls:0,indexWrites:0};check('actual current full scope/profile/image versions equal immutable retained index',receipt.retainedPrefix);
 `;
 body=body.slice(0,start)+replacement+body.slice(end);
 body=replaceOnce(body,'const image=await chain.media.saveAlertPng()','const image=await tail.readRetainedAlertImage(chain,m)');
 for(const [name,id,score]of [['nonmatch', 'm.belowId','m.belowScore'],['matched','m.alertId','m.score']]){
  const old=`reply=await chain.alertsRpc('alerts.create',{body:body(${id},${score})})`;
  body=replaceOnce(body,old,old+`;receipt.nativeReplies??={};receipt.nativeReplies.${name}=tail.observe(reply);journal()`);
 }
 body=replaceOnce(body,"assert.equal(lateEdited.suppressed,true)","receipt.nativeReplies.editedLate=tail.observe(lateEdited);journal();assert.equal(lateEdited.suppressed,true)");
 body=replaceOnce(body,"assert.equal(lateDisabled.suppressed,true)","receipt.nativeReplies.disabledLate=tail.observe(lateDisabled);journal();assert.equal(lateDisabled.suppressed,true)");
 body=replaceOnce(body,"receipt.error=c.safe(error);process.exitCode=1;","receipt.error={...c.safe(error),actual:['string','number','boolean'].includes(typeof error.actual)?error.actual:undefined,expected:['string','number','boolean'].includes(typeof error.expected)?error.expected:undefined};process.exitCode=1;");
 body=replaceOnce(body,"c.save(m,'main',receipt)","c.save(m,'resume-A02-lineage-main',receipt)");
 body=replaceOnce(body,'`C04-${m.runId}-journal.json`','`C04-${m.runId}-resume-A02-lineage-journal.json`');
 body=replaceOnce(body,'receipt.mainArtifact=c.save',"if(receipt.resourcesClosed)try{await tail.readOnlyFinalSeal(m,retained,receipt)}catch(error){receipt.status='protected_seal_failed';receipt.cleanupSealError=c.safe(error);receipt.error??=receipt.cleanupSealError;process.exitCode=1;}receipt.mainArtifact=c.save");
 body=replaceOnce(body,"[path.join(__dirname,'C04-cold.cjs'),file,receipt.mainArtifact]","[__filename,'--lineage-cold',file,receipt.mainArtifact]");
 return "const tail=require('./C04-nonmatch-tail-continuation.cjs'),retained=JSON.parse(require('node:fs').readFileSync("+JSON.stringify(m.retainedNonmatchFailure)+"));\n"+body;
}
async function main(file){
 const m=c.readManifest(file);c.admit(m);c.assertCustody(m.pins);assert.equal(m.runId,'ed921b8f-df47-409c-91fe-4acc330295d4');assert.deepEqual(Object.keys(m.fixedSourcePins).sort(),['services/alerts/dist/app.service.js','services/alerts/src/app.service.ts']);c.assertCustody(m.fixedSourcePins);
 const prior=JSON.parse(fs.readFileSync(m.retainedNonmatchFailure)),create=JSON.parse(fs.readFileSync(m.retainedFailure));assert.equal(prior.status,'failed');assert.equal(prior.failedStage,'nonmatch');assert.equal(prior.resourcesClosed,true);assert.equal(prior.checks.length,2);assert(prior.checks.every(row=>row.passed));assert.equal(prior.runId,m.runId);assert.deepEqual(prior.protectedBefore,create.protectedBefore,'all_original_row_protection_unchanged_since_native_create');
 const source=buildSource(m),mod=new Module(__filename,module);mod.filename=__filename;mod.paths=module.paths;mod._compile(source,__filename);return mod.exports.main(file);
}
function buildColdSource(m){
 let body=fs.readFileSync(path.join(__dirname,'C04-cold.cjs'),'utf8');
 body=replaceOnce(body,'await c.assertProtected(chain.connection.db,main.protectedBefore);','assert.deepEqual(await tail.protectOriginalRows(chain.connection.db,retained,m,receipt),main.protectedBefore);');
 body=replaceOnce(body,'await c.assertProtected(db,main.protectedBefore);','assert.deepEqual(await tail.protectOriginalRows(db,retained,m,receipt),main.protectedBefore);');
 body=replaceOnce(body,"receipt.artifact=c.save(m,'cold',receipt)","if(receipt.resourcesClosed)try{await tail.readOnlyFinalSeal(m,retained,receipt)}catch(error){receipt.status='protected_seal_failed';receipt.acceptance=false;receipt.cleanupSealError=c.safe(error);receipt.error??=receipt.cleanupSealError;process.exitCode=1;}receipt.artifact=c.save(m,'cold',receipt)");
 return "const tail=require('./C04-nonmatch-tail-continuation.cjs'),retained=JSON.parse(require('node:fs').readFileSync("+JSON.stringify(m.retainedNonmatchFailure)+"));\n"+body;
}
async function runCold(file,mainFile){const m=c.readManifest(file);c.admit(m);c.assertCustody(m.fixedSourcePins);const leaf=path.relative(c.root,__filename).replaceAll('\\','/');c.assertCustody({[leaf]:m.pins[leaf]});const mod=new Module(__filename,module);mod.filename=__filename;mod.paths=module.paths;mod._compile(buildColdSource(m),__filename);return mod.exports.run(file,mainFile);}
module.exports={main,runCold,buildSource,buildColdSource,validateRetained,validateRetainedFile,observe,readRetainedAlertImage,qualifyLegalUpdatedAt,protectOriginalRows,readOnlyFinalSeal,validateMemberships,exactRecordedRow};
if(require.main===module){assert.equal(process.argv[2],'--lineage-cold');runCold(process.argv[3],process.argv[4]).catch(error=>{console.error(c.safe(error));process.exitCode=1});}
