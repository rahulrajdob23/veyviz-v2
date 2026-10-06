'use strict';
// Optional root-reviewed sidecar; never imported by the unfrozen P02 binder.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const sha=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const policyKeys=['lpr.policies.read','lpr.policies.write'];
function declaration(prefix){
 assert(/^p02-[a-z0-9-]{8,64}$/.test(prefix));
 return{kind:'LP10-existing-P02-same-tenant-other-site',tenantId:'f06-8c48a3cf',humanKey:prefix+'-other-site',roleId:prefix+'-role-1',bindingId:prefix+'-binding-1',siteId:prefix+'-assigned-site',scope:'site',extraCatalogueKeys:policyKeys,newDefinitionsMaximum:2,nativeOwnRoleUpdatesMaximum:2,newHumans:0,newSessions:0,newRoles:0,newBindings:0,newSites:0,newGlobalGrants:0,ownerCameraWriteGrants:0,businessRequests:6,sessionReadRequests:1,nativeIamResolutionReads:6,requests:7,externalMessages:0};
}
async function run({state,lease,cleanup,receipt,onState=()=>{}}){
 assert.equal(lease.authorizedBy,'root');assert.equal(lease.authorized,true);
 assert.equal(process.env.ROOT_P02_EXCLUSIVE_LEASE,'ready');
 assert.equal(state.connection.name,'workflow_w06_26ad8a1446c443b1aafeb17999870e63');
 const planned=declaration(lease.fixturePrefix);assert.deepEqual(lease.effects,planned);
 assert.equal(lease.ownerSiteId,'owned-site');assert.notEqual(planned.siteId,lease.ownerSiteId);
 const actor=state.sessions.find(row=>row.human.key===planned.humanKey);assert(actor);
 assert.equal(actor.human.realm,planned.tenantId);assert.equal(actor.siteId,planned.siteId);assert.equal(actor.emptyCameraSet,true);
 const db=state.connection.db,role=await db.collection('iam_roles').findOne({tenantId:planned.tenantId,id:planned.roleId});assert(role&&!role.builtIn);
 const bindings=await db.collection('iam_principal_bindings').find({tenantId:planned.tenantId,principalType:'user',principalId:actor.human.sub}).toArray();
 assert.equal(bindings.length,1);assert.equal(bindings[0].id,planned.bindingId);assert.equal(bindings[0].roleId,planned.roleId);assert.equal(bindings[0].scope,'site');assert.equal(bindings[0].scopeId,planned.siteId);
 const ownPermissions=await db.collection('iam_role_permissions').find({tenantId:planned.tenantId,roleId:planned.roleId}).toArray();
 const originalKeys=ownPermissions.map(row=>row.permissionId).sort();assert(originalKeys.every(key=>typeof key==='string'));assert(originalKeys.includes('lpr.visits.annotate'));assert(originalKeys.includes('analytics.lnpr.read'));
 const catalog=await db.collection('iam_permissions').find({key:{$in:policyKeys}}).toArray(),missing=policyKeys.filter(key=>!catalog.some(row=>row.key===key));
 assert.deepEqual(missing,[...lease.missingCatalogueKeys]);
 const visit=await db.collection('lpr_visit_sessions').findOne({tenantId:planned.tenantId,id:lease.visitId});assert(visit);assert.equal(visit.siteId,lease.ownerSiteId);assert.equal(visit.cameraId,lease.ownerCameraId);
 const policies=await db.collection('lpr_vehicle_policies').find({tenantId:planned.tenantId}).toArray();assert(policies.length<=512);
 const policy=policies.find(row=>row.id===lease.policyId||String(row._id)===lease.policyId);assert(policy,'existing native policy ID must be supplied, never invent a removed historical fixture');
 assert.equal(typeof lease.policyPlate,'string');assert(lease.policyPlate.length>=4);assert.equal(policy.plateText,lease.policyPlate);
 const positive=state.sessions.find(row=>row.human.key===lease.positiveHuman);assert(positive&&positive.human.realm===planned.tenantId);
 const proof=receipt.lp10SameTenantOtherSite={kind:planned.kind,familyAccepted:false,declaration:planned,subject:actor.human.sub,visitId:lease.visitId,policyId:lease.policyId,nativeAuthority:[],http:[],createdCatalogueKeys:missing,originalRoleSemanticInverseRegistered:true,actualPhoneClaim:false,productResponseMocks:0};
 let roleTouched=false,catalogTouched=false,closed=false;
 async function inverse(){
  if(closed)return;
  if(roleTouched){await state.iam.upsertRole({id:planned.roleId,name:role.name,permissionIds:originalKeys},planned.tenantId,state.actorId);const restored=await db.collection('iam_role_permissions').find({tenantId:planned.tenantId,roleId:planned.roleId}).toArray();assert.deepEqual(restored.map(row=>row.permissionId).sort(),originalKeys);}
  if(catalogTouched){for(const key of missing){assert.equal(await db.collection('iam_role_permissions').countDocuments({permissionId:key}),0);const current=await db.collection('iam_permissions').findOne({key});if(current){const[service,resource,action]=key.split('.');assert.deepEqual([current.service,current.resource,current.action],[service,resource,action]);assert.equal(current.description,'Auto-managed permission for '+key);assert.equal((await db.collection('iam_permissions').deleteOne({_id:current._id,key})).deletedCount,1);}}}
  const currentBindings=await db.collection('iam_principal_bindings').find({tenantId:planned.tenantId,principalType:'user',principalId:actor.human.sub}).toArray();assert.equal(sha(currentBindings),sha(bindings));
  proof.inverse={closed:true,ownRoleSemanticRestored:true,ownRoleNativeRevisionMayAdvance:roleTouched,retainedRolesChanged:false,createdCatalogueRemoved:true,globalBindingsAdded:0};closed=true;onState();
 }
 cleanup.push(inverse); // Registered before the first native catalog/role effect, including partial failure.
 try{
  if(missing.length){catalogTouched=true;await state.iam.ensurePermissionCatalogEntries(planned.tenantId,missing);}
  const keys=[...new Set([...originalKeys,...policyKeys])];if(keys.length!==originalKeys.length){roleTouched=true;await state.iam.upsertRole({id:planned.roleId,name:role.name,permissionIds:keys},planned.tenantId,state.actorId);}
  const own=await state.iamRpc('iam.permissions.resolve',{principalType:'user',principalId:actor.human.sub,context:{siteId:planned.siteId}},planned.tenantId);
  for(const permissionId of ['analytics.lnpr.read','lpr.visits.annotate',...policyKeys]){
   assert(own.data.includes(permissionId));const scope=await state.iamRpc('iam.allowed_cameras.resolve',{principalType:'user',principalIds:[actor.human.sub],permissionId},planned.tenantId);assert.deepEqual(scope.data,[]);proof.nativeAuthority.push({permissionId,siteGrantPresent:true,allowedCameraIds:scope.data});
  }
  const atOwner=await state.iamRpc('iam.permissions.resolve',{principalType:'user',principalId:actor.human.sub,context:{siteId:lease.ownerSiteId}},planned.tenantId);
  for(const permissionId of ['lpr.visits.annotate',...policyKeys])assert(!atOwner.data.includes(permissionId),'other-site actor has owner-site write/read grant');
  const auth=await actor.session.context.request.get(new URL('api/auth/session',state.http.webUrl).href,{maxRedirects:0});assert.equal(auth.status(),200);const observed=await auth.json();assert.equal(observed.authMode,'oidc');assert.equal(observed.tenant,planned.tenantId);assert(observed.roles.includes('admin'));
  const checks=require('./P02-native-attached-checks-20261006.cjs'),base='lpr/visit-sessions/'+encodeURIComponent(lease.visitId),policyBase='lpr/vehicle-policies',policyPath=policyBase+'/'+encodeURIComponent(lease.policyId);
  const probes=[{id:'other-site-history',method:'GET',route:base,status:404},{id:'other-site-decision',method:'POST',route:base+'/decision',body:{decision:'resolved',approvalNote:'LP10 same-tenant denied scope'},status:404},{id:'other-site-policy-read',method:'GET',route:policyBase,status:403},{id:'other-site-policy-create',method:'POST',route:policyBase,body:{plateText:lease.policyPlate,mode:'monitor',enabled:true},status:403},{id:'other-site-policy-update',method:'PUT',route:policyPath,body:{notes:'LP10 same-tenant denied scope'},status:403},{id:'other-site-policy-delete',method:'DELETE',route:policyPath,status:403}];
  const privateMarkers=[lease.visitId,lease.policyId,lease.policyPlate,visit.plateText,...(lease.privateHistoryMarkers??[])];assert(privateMarkers.every(value=>typeof value==='string'&&value.length>=4));
  for(const spec of probes){const before=await checks.snapshot(state.connection,state.additional.forensics.db),auditBefore=await checks.auditSnapshot(state.additional.forensics.db),response=await checks.request(actor.session,state.http.webUrl,spec);proof.http.push({id:spec.id,method:spec.method,route:spec.route,status:response.status,sha256:crypto.createHash('sha256').update(response.bytes).digest('hex')});onState();checks.denyOracle(response,{...spec,expectedDenial:spec.status},privateMarkers);assert.deepEqual(await checks.snapshot(state.connection,state.additional.forensics.db),before);assert.deepEqual(await checks.auditSnapshot(state.additional.forensics.db),auditBefore);}
  proof.completed=true;proof.noRecordOrHistoryLeakage=true;proof.allOwnerReadbacksUnchanged=true;onState();return proof;
 }finally{await inverse();}
}
module.exports={declaration,run};
