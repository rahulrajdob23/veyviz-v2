'use strict';
// Read-only native authority evaluation; no init hooks, model creation/index writes, tokens or sessions.
require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),mongoose=require('mongoose');
const root=path.resolve(__dirname,'../../../..'),dbName='f06_context_8c48a3cf00304527bef0b5b498418a90',tenantId='f06-8c48a3cf';
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const required=['watchlist.people.read','watchlist.matches.read','watchlist.people.write','alerts.alerts.read','recording.files.read','analytics.infrastructure.read','report.summary.read'];
const result={capturedAt:new Date().toISOString(),completed:false,mode:'read-only existing F06 principal/role authority',dbName,tenantId,requiredPermissions:required,gatewayDenialClaim:false,newIdentityOrMembership:false};
function product(file){return require(path.join(root,'services/iam/dist',file));}
function pins(){const out={};for(const file of Object.keys(require.cache)){const rel=path.relative(root,file).replaceAll('\\','/');if(!/^(services|libs)\/.+\/dist\/.+\.js$/.test(rel))continue;out[rel]=sha(fs.readFileSync(file));const source=rel.replace('/dist/','/src/').replace(/\.js$/,'.ts');if(fs.existsSync(path.join(root,source)))out[source]=sha(fs.readFileSync(path.join(root,source)));}out[path.relative(root,__filename).replaceAll('\\','/')]=sha(fs.readFileSync(__filename));return out;}
async function whole(conn){const out={};for(const {name} of(await conn.db.listCollections().toArray()).sort((a,b)=>a.name.localeCompare(b.name))){const docs=(await conn.collection(name).find({}).toArray()).map(doc=>JSON.stringify(doc)).sort();out[name]={count:docs.length,sha256:sha(JSON.stringify(docs))};}return out;}
async function main(){let conn;try{
  conn=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName,autoIndex:false,autoCreate:false,serverSelectionTimeoutMS:4000}).asPromise();
  result.wholeBefore=await whole(conn);
  const definitions=[['permission','iam-permission','IamPermissionEntity','IamPermissionSchema'],['role','iam-role','IamRoleEntity','IamRoleSchema'],['rolePermission','iam-role-permission','IamRolePermissionEntity','IamRolePermissionSchema'],['binding','iam-principal-binding','IamPrincipalBindingEntity','IamPrincipalBindingSchema'],['destroyed','iam-destroyed-principal','IamDestroyedPrincipalEntity','IamDestroyedPrincipalSchema']];
  const models=Object.fromEntries(definitions.map(([key,file,name,schema])=>[key,conn.model(name,product('models/'+file+'.model')[schema])]));
  const {IamService}=product('domain/iam.service');
  const iam=new IamService(models.permission,models.role,models.rolePermission,models.binding,models.destroyed,{publish:()=>{throw Error('read-only admission attempted audit mutation');}});
  result.sourceBefore=pins();
  const bindings=await conn.collection('iam_principal_bindings').find({}).limit(101).toArray();assert.ok(bindings.length<=100,'bounded existing principal inventory');
  const camera=await conn.collection('cameras').findOne({tenantId,id:'owned-camera'});assert.ok(camera,'exact retained camera authority');assert.equal(camera.siteId,'owned-site');
  result.mediaScope={cameraId:camera.id,localCameraId:camera.cameraId,siteId:camera.siteId};
  const roles=await conn.collection('iam_roles').find({}).limit(101).toArray();assert.ok(roles.length<=100);
  result.existingRoleIds=roles.map(role=>({id:role.id,tenantId:role.tenantId,builtIn:role.builtIn===true,viewerNamed:/(^|\W)viewer(\W|$)/i.test(role.name||'')}));
  result.bindings=bindings.map(b=>({id:b.id,tenantId:b.tenantId,principalType:b.principalType,principalId:b.principalId,roleId:b.roleId,scope:b.scope,scopeId:b.scopeId}));
  const principalTuples=[...new Map(bindings.map(b=>[[b.tenantId,b.principalType,b.principalId].join('|'),b])).values()];
  result.evaluations=[];
  for(const principal of principalTuples){
    if(principal.tenantId!==tenantId)continue;
    const row={principalId:principal.principalId,principalType:principal.principalType,tenantId,permissions:{}};
    for(const permissionId of required){const allowed=await iam.resolveAllowedCameraIdsForPermission({tenantId,principalType:principal.principalType,principalIds:[principal.principalId],permissionId,cameras:[{cameraId:camera.id,siteId:camera.siteId,...(camera.zoneId?{zoneId:camera.zoneId}:{})}]});row.permissions[permissionId]=[...allowed].sort();}
    row.hasAllOnExactMediaScope=required.every(key=>row.permissions[key].includes(camera.id));result.evaluations.push(row);
  }
  result.existingHumanWithAll=result.evaluations.some(row=>row.principalType==='user'&&row.hasAllOnExactMediaScope);
  result.realViewerPrincipalAvailable=bindings.some(b=>b.principalType==='user'&&result.existingRoleIds.some(role=>role.id===b.roleId&&role.tenantId===b.tenantId&&role.viewerNamed));
  result.existingForeignTenantPrincipals=principalTuples.filter(b=>b.tenantId!==tenantId).map(b=>({tenantId:b.tenantId,principalType:b.principalType,principalId:b.principalId}));
  result.otherTenantDenialProof='Not established: no principal is reassigned to another tenant; only existing memberships are inventoried.';
  result.wholeAfter=await whole(conn);assert.deepEqual(result.wholeAfter,result.wholeBefore);
  result.sourceAfter=pins();assert.deepEqual(result.sourceAfter,result.sourceBefore);result.completed=true;
}catch(error){result.error={name:error.name,message:String(error.message).slice(0,240)};process.exitCode=1;}finally{await conn?.close();const file='W06-admission-existing-grants-'+new Date().toISOString().replaceAll(':','-')+'.json';fs.writeFileSync(path.join(__dirname,file),JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify({artifact:file,completed:result.completed,existingHumanWithAll:result.existingHumanWithAll,principals:result.evaluations?.length,viewerAvailable:result.realViewerPrincipalAvailable,foreignPrincipals:result.existingForeignTenantPrincipals?.length,error:result.error}));}}
main().catch(error=>{console.error({name:error.name,message:String(error.message).slice(0,160)});process.exitCode=1;});
