'use strict';
// Offline simulation against the genuine encrypted before DTOs and native owner plans.
require('reflect-metadata');
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto'), assert=require('node:assert/strict');
const {isDeepStrictEqual}=require('node:util'), Module=require('node:module');
const custody=require('../permissions/P02-native-graph-inverse-custody20-20261006.cjs');
const stem=path.join(__dirname,'full38-admission-after-history-fix-20261007-'), inverse=require(stem+'gatedcommunity-finite-inverse04.cjs');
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

let masks=0, partialCreates=0;
function checked(current,created){
 const ops=inverse.qualifyPartial(before,current,created);
 const payload=inverse.recoveryPayload(before,current,created,{kind:'DRAFT-simulated-partial-owner-inverse',actualEffectCaptured:false,executionAuthorized:false,simulatedOnly:true,beforeCaptureSHA256:sha(captureBytes),effectReceiptSHA256:null,nativeAdminSHA256:'a6a58865d4c31129a173bdfcc493ec8d0c8d6f0769d986f4981e3853ac6e051e'});
 inverse.validatePayload(payload);
 let restored=structuredClone(current);for(const operation of ops)restored=inverse.nextState(restored,operation,before);assert(isDeepStrictEqual(restored,before));
 const serialized=JSON.stringify(payload);for(const row of before.clients.slice(0,4))if(typeof row.representation.secret==='string'&&row.representation.secret.length)assert(!serialized.includes(row.representation.secret));
 return {ops,payload};
}
for(let mask=0;mask<256;mask++){
 const current=structuredClone(before);let bit=0,count=0;
 for(let i=0;i<4;i++)for(let j=0;j<2;j++,bit++)if(mask&(1<<bit)){current.clients[i].mappers[j]=structuredClone(after.clients[i].mappers[j]);count++;}
 const {ops}=checked(current,null);assert.equal(ops.length,count);assert(ops.every(o=>o.method==='PUT'));masks++;
}
const full=structuredClone(after),evidence='1'.repeat(64),jobUID='00000000-0000-4000-8000-000000000004';
const created={createdId:full.clients[4].id,forwardJobUID:jobUID,creationEvidenceSHA256:evidence,expectedCreated:structuredClone(full.clients[4])};
assert.equal(checked(full,created).ops.length,9);
for(let mapCount=0;mapCount<=2;mapCount++)for(let scopeCount=0;scopeCount<=full.clients[4].defaultClientScopes.length;scopeCount++){
 const current=structuredClone(full);current.clients[4].mappers=current.clients[4].mappers.slice(0,mapCount);current.clients[4].representation.protocolMappers=structuredClone(current.clients[4].mappers);current.clients[4].defaultClientScopes=current.clients[4].defaultClientScopes.slice(0,scopeCount);
 const custody={...created,expectedCreated:structuredClone(current.clients[4])};assert.equal(checked(current,custody).ops.at(-1).method,'DELETE');partialCreates++;
}
const cases=[
 ['secret-drift',x=>{x.clients[1].representation.secret+='-drift';}],
 ['unknown-client-field',x=>{x.clients[0].representation.unrelated=true;}],
 ['foreign-mapper-config',x=>{x.clients[0].mappers[0].config.unrelated='x';}],
 ['extra-mapper',x=>{x.clients[0].mappers.push(structuredClone(x.clients[0].mappers[0]));}],
 ['scope-drift',x=>{x.clients[2].optionalClientScopes=[];}],
 ['client-UUID-swap',x=>{x.clients[0].id=x.clients[1].id;}],
 ['extra-client',x=>{x.clients.push(structuredClone(x.clients[0]));}],
 ['array-order',x=>{x.clients[0].mappers.reverse();}],
 ['native-foreign-field',x=>{x.clients[4].representation.unrelated=true;}],
 ['mapper-null-type',x=>{x.clients[0].mappers[0].config=null;}],
];
for(const [name,change]of cases){const current=structuredClone(full);change(current);assert.throws(()=>inverse.qualifyPartial(before,current,created),undefined,name);}
assert.throws(()=>inverse.qualifyPartial(before,full,null));
assert.throws(()=>inverse.qualifyPartial(before,full,{...created,createdId:before.clients[0].id}));
assert.throws(()=>inverse.qualifyPartial(before,full,{...created,creationEvidenceSHA256:null}));
const rootDrift=structuredClone(created);rootDrift.expectedCreated.representation.unrelated=true;assert.throws(()=>inverse.qualifyPartial(before,full,rootDrift));
const {payload}=checked(full,created);
const changedSecret=structuredClone(full);changedSecret.clients[0].representation.secret+='-drift';assert(!isDeepStrictEqual(inverse.fingerprint(changedSecret),payload.expectedFingerprints[0]));
const reordered=Object.fromEntries(Object.entries(before.clients[0].representation).reverse());assert.equal(inverse.completeJSONSHA256(reordered),inverse.completeJSONSHA256(before.clients[0].representation));
assert.notEqual(inverse.completeJSONSHA256({a:null}),inverse.completeJSONSHA256({}));assert.notEqual(inverse.completeJSONSHA256({a:'1'}),inverse.completeJSONSHA256({a:1}));assert.notEqual(inverse.completeJSONSHA256([1,2]),inverse.completeJSONSHA256([2,1]));
const badStep=structuredClone(payload);badStep.expectedFingerprints[1].clients[1].representationSHA256='0'.repeat(64);assert.throws(()=>inverse.validatePayload(badStep));
const badTarget=structuredClone(payload);badTarget.operations[0].path=badTarget.operations[0].path.replace('gated-community','other');assert.throws(()=>inverse.validatePayload(badTarget));
const badDelete=structuredClone(payload);badDelete.operations.at(-1).path='realms/gated-community/clients/'+before.clients[0].id;assert.throws(()=>inverse.validatePayload(badDelete));
const privatePayloadPath='C:/secure/acceptance-runtime-c7e7c7a-20261007-beforestate01/gatedcommunity-owner-inverse-secret-free-SIMULATION-DRAFT02.json';
const payloadBytes=Buffer.from(JSON.stringify(payload,null,2)+'\n');fs.writeFileSync(privatePayloadPath,payloadBytes,{flag:'wx',mode:0o600});
const result={kind:'offline-source-native-partial-owner-inverse-and-secret-free-full-field-fingerprint-check',completed:true,capture:{path:capturePath,sha256:sha(captureBytes)},nativePrograms:capture.loadedNativePrograms,inverse:{path:stem+'gatedcommunity-finite-inverse04.cjs',sha256:sha(fs.readFileSync(stem+'gatedcommunity-finite-inverse04.cjs'))},beforeAfterMapperMasks:masks,conditionalCreatedClientPartialStates:partialCreates,refusals:cases.map(c=>c[0]).concat('no-created-custody','created-UUID-swap','missing-creation-evidence','changed-admitted-new-client','changed-step','other-tenant','delete-preexisting-client'),fullDTOAndEndpointFingerprintRestorationExact:true,wholeSecretFieldDriftRejected:true,objectKeyReorderEquivalent:true,orderedArraysMissingNullTypesPreserved:true,clientSecretsCopied:false,privateSimulationPayload:{path:privatePayloadPath,sha256:sha(payloadBytes)},actualEffectCaptured:false,actualCreatedUUIDKnown:false,simulationOnly:true,liveCalls:0,ownerExecutions:0,conditionalQualification:'Deployment may proceed only after ROOT adopts this conditional contract. Recovery requires actual authenticated partial current-state receipt and, only if native client exists, independently proven job-created exact UUID/full-state custody; none is synthesized from this simulation.'};
const out=stem+'gatedcommunity-finite-inverse-check04.json',bytes=Buffer.from(JSON.stringify(result,null,2)+'\n');fs.writeFileSync(out,bytes,{flag:'wx'});console.log(JSON.stringify({path:out,sha256:sha(bytes),completed:true,mapperMasks:masks,partialCreates,refusals:result.refusals.length,clientSecretsCopied:false,liveCalls:0}));

