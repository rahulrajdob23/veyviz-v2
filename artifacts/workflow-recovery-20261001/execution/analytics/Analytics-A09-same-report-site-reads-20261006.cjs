'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),{snapshot}=require('./Analytics-A09-policy-read-extension-20261006.cjs');
const permissions=['analytics.lnpr.read','forensics.searches.read'];
async function apply({iam,connection,humans,cleanup,receipt,authorization}){
 assert.equal(authorization?.rootReviewed,true);assert.deepEqual(authorization.permissions,permissions);assert.equal(authorization.newRoles,3);assert.equal(authorization.newBindings,3);assert.equal(authorization.existingRoleEdits,0);assert.equal(connection.name,'workflow_w06_26ad8a1446c443b1aafeb17999870e63');assert.deepEqual(humans.map(row=>row.key).sort(),['foreign','operator','viewer']);
 const before=await snapshot(connection.db);for(const key of permissions)assert.equal(before.iam_permissions.filter(row=>row.key===key).length,1,'native_existing_canonical_read:'+key);
 const prefix='a09-same-report-read-'+crypto.randomUUID(),targets=humans.map(human=>{const binding=before.iam_principal_bindings.find(row=>row.tenantId===human.realm&&row.principalId===human.sub&&row.scope==='site');assert(binding?.scopeId);return{human,roleId:prefix+'-'+human.key+'-role',bindingId:prefix+'-'+human.key+'-binding',scopeId:binding.scopeId};});
 for(const target of targets)for(const [collection,id]of [['iam_roles',target.roleId],['iam_principal_bindings',target.bindingId]])assert.equal(await connection.db.collection(collection).countDocuments({tenantId:target.human.realm,id}),0);
 receipt.a09SameReportSiteReads={permissions,newRoles:3,newBindings:3,newReadGrants:6,existingRoleEdits:0,targets:targets.map(({human,roleId,bindingId,scopeId})=>({human:human.key,tenantId:human.realm,principalId:human.sub,roleId,bindingId,scopeId})),restorationRegisteredBeforeWrites:true,restored:false};
 cleanup.push(async()=>{for(const {human,roleId,bindingId}of [...targets].reverse()){if(await connection.db.collection('iam_principal_bindings').findOne({tenantId:human.realm,id:bindingId}))await iam.deleteBinding(bindingId,human.realm,human.sub);if(await connection.db.collection('iam_roles').findOne({tenantId:human.realm,id:roleId}))await iam.deleteRole(roleId,human.realm,human.sub);}assert.deepEqual(await snapshot(connection.db),before,'A09_same_report_original_four_IAM_collections_raw_changed');receipt.a09SameReportSiteReads.restored=true;receipt.a09SameReportSiteReads.originalFourIAMCollectionsRawExact=true;});
 for(const {human,roleId,bindingId,scopeId}of targets){await iam.upsertRole({id:roleId,name:roleId,permissionIds:permissions},human.realm,human.sub);await iam.upsertBinding({id:bindingId,principalType:'user',principalId:human.sub,roleId,scope:'site',scopeId},human.realm,human.sub);}
 return{targets,before};
}
module.exports={permissions,apply};
