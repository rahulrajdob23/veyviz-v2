'use strict';
// Reuse A02's native binding/DPAPI/resume implementation; V05 changes only exact scope/cardinality.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),Module=require('node:module'),{createHash}=require('node:crypto');
const sha=value=>createHash('sha256').update(value).digest('hex'),scopeFile=path.join(__dirname,'V05-standalone-current-scope.json');
const actors={operator:'2bf7da32-babe-461f-970d-a3a1bd31148c',viewer:'7af2337f-318c-4f24-ac9e-cc6d898e2b6d'};
function validateSessionInput({humans,coldSessions,http,keycloakBase}){
 assert.equal(humans.length,1,'one_observed_V05_callback_per_checkpoint');const human=humans[0];assert.equal(human.sub,actors[human.key]);assert.equal(human.realm,'f06-8c48a3cf');assert(!Object.hasOwn(human,'password'));assert.equal(new URL(http.webUrl).hostname,'127.0.0.1');assert.equal(new URL(keycloakBase).hostname,'127.0.0.1');
 const proof=coldSessions[human.key]?.callbackProof;assert(proof);assert.equal(proof.human,human.key);assert.equal(proof.realm,human.realm);assert.equal(proof.sub,human.sub);assert.equal(proof.sessionFromNativeCallback,true);assert.equal(proof.codeFlows,1);assert(proof.exchangePaths.some(row=>row.path==='/api/auth/callback/keycloak'&&row.status===302));
}
function implementation(scopeSha,humanKey){
 assert.match(scopeSha,/^[a-f0-9]{64}$/);assert(Object.hasOwn(actors,humanKey));const file='C:/secure/veyviz-V05-genuine-session-'+scopeSha+'-'+humanKey+'.dpapi',sourceFile=path.resolve(__dirname,'../analytics/Analytics-A02-private-session-checkpoint-20261005.cjs');let source=fs.readFileSync(sourceFile,'utf8');
 const replace=(from,to)=>{assert.equal(source.split(from).length,2,'bounded_A02_checkpoint_adaptation');source=source.replace(from,to);};replace("const FILE='C:/secure/veyviz-A02-genuine-session-20261005.dpapi';",'const FILE='+JSON.stringify(file)+';');source=source.replaceAll('a02-observed-native-callbacks-current-user-v1','v05-observed-native-callback-current-user-v1');replace('observedCallbacks:3','observedCallbacks:input.humans.length');
 const mod=new Module(sourceFile,module);mod.filename=sourceFile;mod.paths=Module._nodeModulePaths(path.dirname(sourceFile));const normal=mod.require.bind(mod);mod.require=id=>id==='./Analytics-golden-connected-browser-20261005.cjs'?{validateSessionInput}:id==='./Analytics-golden-connected-execute-20261005.cjs'?{sha,digest:value=>sha(JSON.stringify(value)),admit:authorization=>{assert.equal(authorization.directHumanApproval,true,'V05_specific_human_approval_required');assert.equal(authorization.packetSha256,scopeSha);assert.equal(sha(fs.readFileSync(scopeFile)),scopeSha,'V05_approved_scope_changed');assert.equal(JSON.parse(fs.readFileSync(scopeFile)).privateSessionCheckpoint.authorized,true);}}:normal(id);mod._compile(source,sourceFile);return mod.exports;
}
async function sealObserved({scopeSha,human,http,keycloakBase,context,exchanges}){
 const clean={key:human.key,realm:human.realm,sub:human.sub},input={authorization:{directHumanApproval:true,packetSha256:scopeSha},humans:[clean],coldSessions:{[human.key]:{storageState:await context.storageState(),callbackProof:{human:human.key,realm:human.realm,sub:human.sub,sessionFromNativeCallback:true,codeFlows:1,authMode:'oidc',exchangePaths:exchanges.map(row=>({...row}))}}},http:{webUrl:http.webUrl,authRedisUrl:http.authRedisUrl,nextAuthSecret:http.nextAuthSecret},keycloakBase};
 const helper=implementation(scopeSha,human.key);return{reference:await helper.seal(input,{privateSessionCheckpoint:{authorized:true,path:helper.FILE}}),input};
}
async function resume(reference,scopeSha,{browser,human,receipt}){return implementation(scopeSha,human.key).resume(reference,{directHumanApproval:true,packetSha256:scopeSha},{browser,human,receipt});}
module.exports={actors,validateSessionInput,implementation,sealObserved,resume};
