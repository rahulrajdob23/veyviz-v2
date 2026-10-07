const fs=require('fs'),assert=require('assert/strict'),{createRequire}=require('module');
const [mode,packetPath,input,tag]=process.argv.slice(2),p=JSON.parse(fs.readFileSync(packetPath));
const yaml=createRequire(p.repoRoot+'/package.json')('js-yaml'),config=yaml.load(fs.readFileSync(p.config.path,'utf8'));
const stable=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
if(mode==='config'){assert.equal(stable(yaml.load(fs.readFileSync(input,'utf8'))),stable(config),'exact deletion-only canonical config required');console.log('canonical_deleted_only_config_PASS');process.exit(0);}
const b=JSON.parse(fs.readFileSync(input));
assert.equal(b.projectId,p.project);assert.match(b.id,/^[a-f0-9-]{36}$/);assert.equal(b.name,`projects/687844045024/locations/${p.region}/builds/${b.id}`);assert.equal(b.status,'SUCCESS');assert.equal(b.serviceAccount,p.serviceAccount);
if(mode==='origin'){
 const old=JSON.parse(fs.readFileSync(p.originalNativeBuild.path));assert.equal(b.id,old.id);assert.deepEqual(b.source.connectedRepository,old.source.connectedRepository);assert.equal(b.substitutions._SOURCE_REVISION,old.substitutions._SOURCE_REVISION);assert.equal(b.substitutions._RELEASE_CONFIG_DIGEST,old.substitutions._RELEASE_CONFIG_DIGEST);assert.equal(stable(b.results.images),stable(old.results.images));assert.deepEqual(b.steps.map(s=>[s.id,s.status]),old.steps.map(s=>[s.id,s.status]));console.log('authenticated_original_27_origins_PASS');process.exit(0);
}
assert.equal(mode,'build');assert.equal(b.options.requestedVerifyOption,'VERIFIED');assert.equal(b.options.logging,'CLOUD_LOGGING_ONLY');
const exact={_REGISTRY:p.registry,_TAG:tag,_RELEASE_SERVICE_ACCOUNT:p.serviceAccount,_SOURCE_REVISION:p.sourceCommit,_RELEASE_CONFIG_DIGEST:p.releaseConfig.digest};for(const[k,v]of Object.entries(exact))assert.equal(b.substitutions[k],v,'native substitution '+k);
assert.equal(b.source.connectedRepository.revision,p.sourceCommit);assert.equal(b.source.connectedRepository.repository,p.repositoryResource);
const subst={...config.substitutions,...b.substitutions,PROJECT_ID:p.project};
const resolve=x=>typeof x==='string'?x.replace(/\$\{([A-Z_0-9]+)\}/g,(m,k)=>Object.hasOwn(subst,k)?subst[k]:m):Array.isArray(x)?x.map(resolve):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).map(([k,v])=>[k,resolve(v)])):x;
assert.deepEqual(b.steps.map(s=>s.id),config.steps.map(s=>s.id));
for(let i=0;i<config.steps.length;i++){assert.equal(b.steps[i].status,'SUCCESS');for(const[k,v]of Object.entries(config.steps[i]))assert.equal(stable(resolve(b.steps[i][k])),stable(resolve(v)),'exact executed canonical step '+i+'.'+k);}
assert.equal(b.results.images.length,1);assert.equal(b.results.images[0].name,`${p.registry}/policy-audit-service:${tag}`);assert.match(b.results.images[0].digest,/^sha256:[a-f0-9]{64}$/);
console.log('authenticated_exact_one_Audit_native_build_PASS; fresh signing/security and runtime proof pending');
