'use strict';
// Offline simulation against the genuine encrypted before DTOs and native owner plans.
require('reflect-metadata');
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto'), assert=require('node:assert/strict');
const {isDeepStrictEqual}=require('node:util'), Module=require('node:module');
const custody=require('../permissions/P02-native-graph-inverse-custody20-20261006.cjs');
const stem=path.join(__dirname,'full38-admission-after-history-fix-20261007-'), inverse=require(stem+'gatedcommunity-finite-inverse01.cjs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const capturePath=stem+'gatedcommunity-client-before04.json', captureBytes=fs.readFileSync(capturePath);
assert.equal(sha(captureBytes),'c3f71f5a1fecd093efab17c07645c122838146a56e5f1f9d190c8b2c8593a880');
const capture=JSON.parse(captureBytes), encrypted=fs.readFileSync(capture.privateBefore.path);
assert.equal(sha(encrypted),capture.privateBefore.sha256);
const clear=custody.protect(Buffer.from(JSON.parse(encrypted).protectedBase64,'base64'),true); let original;
try { original=JSON.parse(clear.toString()); } finally { clear.fill(0); }
const before={realm:original.realm,clients:original.clients}, after=structuredClone(before);
const ownerPath=capture.loadedNativePrograms.owner.path, nativeBytes=fs.readFileSync(ownerPath);
assert.equal(sha(nativeBytes),capture.loadedNativePrograms.owner.sha256);
const local=new Module(ownerPath,module); local.filename=ownerPath; local.paths=Module._nodeModulePaths(path.dirname(ownerPath));
local._compile(nativeBytes.toString()+'\nmodule.exports.comparison={mapperMatchesDesired,isSubsetEqual};',ownerPath);
const owner=new local.exports.KeycloakProvisionerService({}), plans=owner.clientPlans(true);
assert.deepEqual(plans.map(p=>p.clientId),inverse.names);
for(let i=0;i<4;i++) {
  const desired=owner.clientRepresentation(plans[i],'staging.veyviz.com'), row=after.clients[i];
  assert(local.exports.comparison.isSubsetEqual(owner.clientUpdateRepresentation(desired),row.representation));
  for(const mapper of row.mappers) {
    const native=desired.protocolMappers.find(m=>m.name===mapper.name); assert(native);
    const expected={...structuredClone(native),id:mapper.id};
    const old=before.clients[i].mappers.find(m=>m.id===mapper.id); assert(!local.exports.comparison.mapperMatchesDesired(native,old));
    Object.assign(mapper,expected);
    const embedded=row.representation.protocolMappers.find(m=>m.id===mapper.id); Object.assign(embedded,expected);
  }
}
// Simulated server-generated UUIDs only: never actual create custody/admission.
const nativeDesired=owner.clientRepresentation(plans[4],'staging.veyviz.com');
const createdId='00000000-0000-4000-8000-000000000001';
const mappers=nativeDesired.protocolMappers.map((m,i)=>({...structuredClone(m),id:'00000000-0000-4000-8000-00000000000'+(i+2)}));
after.clients[4]={clientId:inverse.names[4],id:createdId,representation:{...structuredClone(nativeDesired),id:createdId,protocolMappers:structuredClone(mappers)},mappers,defaultClientScopes:nativeDesired.defaultClientScopes.map((name,i)=>({name,id:'simulation-default-'+i})),optionalClientScopes:nativeDesired.optionalClientScopes.map((name,i)=>({name,id:'simulation-optional-'+i}))};
const operations=inverse.guardedOperations(before,after,structuredClone(after));
assert.equal(operations.filter(o=>o.method==='PUT').length,8); assert.equal(operations.filter(o=>o.method==='DELETE').length,1);
let restored=structuredClone(after); for(const operation of operations) restored=inverse.nextState(restored,operation,before);
assert(isDeepStrictEqual(restored,before));
const cases=[
 ['unrelated-client-field',x=>{x.clients[0].representation.unreviewed=true;}],
 ['secret-drift',x=>{x.clients[1].representation.secret+='-drift';}],
 ['unknown-mapper-field',x=>{x.clients[0].mappers[0].unreviewed='drift';}],
 ['scope-assignment-drift',x=>{x.clients[1].defaultClientScopes.pop();}],
 ['existing-client-UUID-drift',x=>{x.clients[2].id=createdId;}],
 ['extra-client',x=>{x.clients.push(structuredClone(x.clients[0]));}],
 ['native-client-UUID-swap',x=>{x.clients[4].id=x.clients[0].id;}],
 ['missing-value-vs-null',x=>{x.clients[0].representation.name=null;}],
 ['array-order-drift',x=>{x.clients[0].mappers.reverse();}],
 ['owned-mapper-value-drift',x=>{x.clients[0].mappers[0].config['introspection.token.claim']='true';}],
];
for(const [name,mutate] of cases){const altered=structuredClone(after);mutate(altered);assert.throws(()=>inverse.guardedOperations(before,after,altered),undefined,name);}
const alteredPost=structuredClone(after);alteredPost.clients[0].representation.unreviewed=true;assert.throws(()=>inverse.guardedOperations(before,alteredPost,alteredPost));
const pathOut=stem+'gatedcommunity-finite-inverse-check01.json';
const result={kind:'offline-native-owner-finite-inverse-dry-check',completed:true,capture:{path:capturePath,sha256:sha(captureBytes)},privateBefore:capture.privateBefore,nativePrograms:capture.loadedNativePrograms,inverse:{path:stem+'gatedcommunity-finite-inverse01.cjs',sha256:sha(fs.readFileSync(stem+'gatedcommunity-finite-inverse01.cjs'))},simulatedPostStateOnly:true,actualPostAdmission:false,restorationFullJSONExact:true,mapperOriginalWholeDTOPUTs:8,provenCreatedClientDELETEs:1,refusals:cases.map(c=>c[0]).concat('ROOT-post-unrelated-drift'),allRefusalsBeforeOperations:true,networkRequests:0,liveWrites:0,credentialsRead:0,bodyOrSecretPrinted:false};
const bytes=Buffer.from(JSON.stringify(result,null,2)+'\n');fs.writeFileSync(pathOut,bytes,{flag:'wx'});console.log(JSON.stringify({path:pathOut,sha256:sha(bytes),completed:true,checks:12,liveWrites:0}));
