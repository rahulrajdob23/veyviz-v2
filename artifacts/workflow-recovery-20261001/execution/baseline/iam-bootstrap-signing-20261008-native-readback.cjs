const fs=require('fs'),assert=require('assert/strict'),{createRequire}=require('module');
const [mode,packetPath,input,tag]=process.argv.slice(2),p=JSON.parse(fs.readFileSync(packetPath));
const yaml=createRequire(p.repoRoot+'/package.json')('js-yaml'),config=yaml.load(fs.readFileSync(p.config.path,'utf8'));
const stable=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
if(mode==='config'){assert.equal(stable(yaml.load(fs.readFileSync(input,'utf8'))),stable(config),'exact deletion-only canonical config required');console.log('canonical_deleted_only_config_PASS');process.exit(0);}

if(mode==='historical'){
 const crypto=require('crypto'),{execFileSync}=require('child_process'),hash=x=>'sha256:'+crypto.createHash('sha256').update(x).digest('hex');
 assert.equal(p.sourceCommit,'e26c058cff96ffa6c74691eee7a5e996a2860471');assert.equal(p.releaseConfig.digest,'sha256:8326f25b40c51c4b6c1402e6689f57d9a8aa7886372fa8a7d5306635535bb5da');
 assert.equal(p.releaseConfig.files.length,123);
 for(const e of p.releaseConfig.files){
  if(e.path==='runtime-values-selection'){assert.equal(e.sha256,hash('none'));continue;}
  assert(!e.path.includes('..')&&!e.path.startsWith('external/'));
  const bytes=execFileSync('git',['-C',p.repoRoot,'show',p.sourceCommit+':'+e.path],{maxBuffer:4*1024*1024});assert.equal(hash(bytes),e.sha256,'immutable config '+e.path);
 }
 assert.equal(hash(p.releaseConfig.files.map(e=>e.path+'='+e.sha256).join('\n')),p.releaseConfig.digest);
 const signing=p.releaseConfig.files.find(e=>e.path==='cloudbuild.sign-image.yaml');assert.equal(signing.sha256,'sha256:f9fa3fed45a8d31d19f64a119b5c644e73fd227c3d257276d4f72c677864599b');
 console.log(JSON.stringify({historicalConfigQualified:true,digest:p.releaseConfig.digest,files:123,commit:p.sourceCommit,currentHeadRequired:false}));process.exit(0);
}
if(mode==='provenance'){
 const a=JSON.parse(fs.readFileSync(input)),items=a.provenance_summary.provenance.filter(x=>x.build?.inTotoSlsaProvenanceV1?.predicateType==='https://slsa.dev/provenance/v1');assert.equal(items.length,1);
 const s=items[0].build.inTotoSlsaProvenanceV1;assert.equal(a.image_summary.fully_qualified_digest,tag);assert.equal(s.subject[0].digest.sha256,tag.split('@sha256:')[1]);
 assert.equal(s.predicate.runDetails.metadata.invocationId,'https://cloudbuild.googleapis.com/v1/projects/veyviz-staging/locations/asia-south1/builds/f01d0efd-5d11-4854-80ec-ff26410d17dc');
 const git=s.predicate.buildDefinition.resolvedDependencies.filter(d=>d.uri==='git+https://github.com/accumenbridge/veyviz-mobile-app-v2.git');assert.equal(git.length,1);assert.equal(git[0].digest.gitCommit,p.sourceCommit);
 assert.equal(s.predicate.buildDefinition.internalParameters.systemSubstitutions.SERVICE_ACCOUNT,p.serviceAccount);
 const cfg=JSON.parse(Buffer.from(s.predicate.buildDefinition.externalParameters.buildConfig,'base64'));assert.equal(cfg.substitutions._RELEASE_CONFIG_DIGEST,p.releaseConfig.digest);
 console.log('authenticated_resolved_e26_SLSA_origin_PASS');process.exit(0);
}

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
assert.equal(b.results.images.length,1);assert.equal(b.results.images[0].name,`${p.registry}/iam-service:${tag}`);assert.match(b.results.images[0].digest,/^sha256:[a-f0-9]{64}$/);
console.log('authenticated_exact_one_IAM_native_build_PASS; fresh signing/security and runtime proof pending');
