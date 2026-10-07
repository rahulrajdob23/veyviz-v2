'use strict';
// Exact read-only origin checks; no native submission or image creation.
const fs=require('node:fs'),assert=require('node:assert/strict'),{createRequire}=require('node:module');
const [mode,packetPath,input,tag]=process.argv.slice(2);
const p=JSON.parse(fs.readFileSync(packetPath,'utf8'));
const yaml=createRequire(p.repoRoot+'/package.json')('js-yaml');
const config=yaml.load(fs.readFileSync(p.config.path,'utf8'));
const stable=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
if(mode==='config'){
 assert.equal(stable(yaml.load(fs.readFileSync(input,'utf8'))),stable(config));
 console.log('canonical_deletion_only_joint_config_PASS');process.exit(0);
}
assert.equal(mode,'build');
const b=JSON.parse(fs.readFileSync(input,'utf8'));
assert.equal(b.projectId,p.project);assert.match(b.id,/^[a-f0-9-]{36}$/);
assert.equal(b.name,`projects/${p.projectNumber}/locations/${p.region}/builds/${b.id}`);
assert.equal(b.status,'SUCCESS');assert.equal(b.serviceAccount,p.serviceAccount);
assert.equal(b.options.requestedVerifyOption,'VERIFIED');assert.equal(b.options.logging,'CLOUD_LOGGING_ONLY');
assert.equal(b.timeout,config.timeout);
const exact={_REGISTRY:p.registry,_TAG:tag,_RELEASE_SERVICE_ACCOUNT:p.serviceAccount,_SOURCE_REVISION:p.sourceCommit,_RELEASE_CONFIG_DIGEST:p.releaseConfig.digest,_CACHE_TAG:'buildcache'};
for(const[k,v]of Object.entries(exact))assert.equal(b.substitutions[k],v,'native substitution '+k);
assert.equal(b.source.connectedRepository.revision,p.sourceCommit);
assert.equal(b.source.connectedRepository.repository,p.repositoryResource);
assert.deepEqual(b.steps.map(s=>s.id),['verify-release-provenance','buildx-init','reports-service','web']);
assert.deepEqual(b.steps.map(s=>s.id),config.steps.map(s=>s.id));
const subst={...config.substitutions,...b.substitutions,PROJECT_ID:p.project};
const resolve=x=>typeof x==='string'?x.replace(/\$\{([A-Z_0-9]+)\}/g,(m,k)=>Object.hasOwn(subst,k)?subst[k]:m):Array.isArray(x)?x.map(resolve):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).map(([k,v])=>[k,resolve(v)])):x;
for(let i=0;i<config.steps.length;i++){
 assert.equal(b.steps[i].status,'SUCCESS');
 for(const[k,v]of Object.entries(config.steps[i]))assert.equal(stable(resolve(b.steps[i][k])),stable(resolve(v)),'executed canonical retained step '+i+'.'+k);
}
assert.equal(b.results.images.length,2);
for(const key of ['reports-service','web']){
 const images=b.results.images.filter(i=>i.name===`${p.registry}/${key}:${tag}`);
 assert.equal(images.length,1,'one exact actual image result for '+key);
 assert.match(images[0].digest,/^sha256:[a-f0-9]{64}$/);
}
console.log(JSON.stringify({kind:'authenticated_exact_joint_native_origin_readback',passed:true,id:b.id,sourceCommit:p.sourceCommit,steps:4,images:b.results.images.map(i=>({name:i.name,digest:i.digest})),sourceProvenance:b.sourceProvenance??null,sourceProvenanceEmbellished:false,signingAndFull38AdmissionStillRequired:true}));
