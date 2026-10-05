'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const permissions=['lpr.policies.read','lpr.purposes.read'],collections=['iam_permissions','iam_roles','iam_role_permissions','iam_principal_bindings'];
async function snapshot(db){const rows={};for(const name of collections)rows[name]=await db.collection(name).find({}).sort({_id:1}).toArray();return rows;}
async function apply({iam,connection,human,cleanup,receipt,authorization}){
 assert.equal(authorization?.rootReviewed,true,'A09_exact_two_read_extension_review_required');assert.deepEqual(authorization.permissions,permissions);assert.equal(authorization.newRoles,1);assert.equal(authorization.newBindings,1);assert.equal(human.key,'operator');assert.equal(human.realm,authorization.tenantId);assert.equal(human.sub,authorization.principalId,'existing_operator_native_subject_required');
 const before=await snapshot(connection.db),catalog=before.iam_permissions.filter(row=>permissions.includes(row.key));assert.deepEqual(catalog.map(row=>row.key).sort(),[...permissions].sort(),'native_existing_two_permission_catalog_required');const prefix='a09-read-'+crypto.randomUUID(),roleId=prefix+'-role',bindingId=prefix+'-binding';let roleCreated=false,bindingCreated=false;
 const rollback=async()=>{if(bindingCreated)await iam.deleteBinding(bindingId,human.realm,human.sub);if(roleCreated)await iam.deleteRole(roleId,human.realm,human.sub);assert.deepEqual(await snapshot(connection.db),before,'A09_existing_full_IAM_store_raw_changed');receipt.a09PolicyExtension.restored=true;receipt.a09PolicyExtension.originalCatalogAndRowsRawExact=true;};cleanup.push(rollback);
 receipt.a09PolicyExtension={roleId,bindingId,tenantId:human.realm,existingOperatorSubject:human.sub,permissions,scope:'global',newHumans:0,existingRoleEdits:0,newCatalogDefinitions:0,restored:false};
 await iam.upsertRole({id:roleId,name:roleId,permissionIds:permissions},human.realm,human.sub);roleCreated=true;await iam.upsertBinding({id:bindingId,principalType:'user',principalId:human.sub,roleId,scope:'global'},human.realm,human.sub);bindingCreated=true;return{rollback,roleId,bindingId,before};
}
module.exports={permissions,apply,snapshot};
if(require.main===module){assert.deepEqual(permissions,['lpr.policies.read','lpr.purposes.read']);console.log(JSON.stringify({selfCheck:true,plannedPermissions:2,plannedRoles:1,plannedBindings:1,actualGrants:0,authenticationFlows:0}));}
