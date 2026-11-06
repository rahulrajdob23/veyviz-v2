'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const base='/run/veyviz-private/i5-complete262-fixture',out='/workspace/inputs/complete262';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const canon=x=>Array.isArray(x)?x.map(canon):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])):x;
const members=['complete-capture-binding.json','history.after.json','history.before.json','hooks.before.yaml','manifest.before.yaml','runtime.before.private.json','stored-release.before.private.json','values.before.json','workloads.before.json'];
const exact=(value,keys)=>assert.deepEqual(Object.keys(value).sort(),keys.slice().sort(),'I5_CAPTURED262_FIELDS_CHANGED');
let stage='PRIVATE_OBJECT';
try{
  assert.equal(fs.lstatSync(base).isSymbolicLink(),false);
  assert.equal(fs.readFileSync(base+'/owner.marker','utf8'),process.env.BUILD_ID,'I5_CAPTURED262_OWNER_CHANGED');
  const file=base+'/members.private.json';assert(fs.statSync(file).size<=32*1024*1024,'I5_CAPTURED262_OBJECT_TOO_LARGE');
  const capsule=JSON.parse(fs.readFileSync(file,'utf8'));
  exact(capsule,['kind','producerBuildId','members','controls']);
  assert.equal(capsule.kind,'i5-authentic-complete262-private-members-v1');
  assert.equal(capsule.producerBuildId,'73f4f0e4-3df6-42b2-ac11-6a9b512974db');
  assert.deepEqual(capsule.members.map(x=>x.name).sort(),members);
  assert.deepEqual(capsule.controls.map(x=>x.name).sort(),['capture-request.json','gateway-image-provider.original.json']);
  fs.mkdirSync(base+'/members',{mode:0o700});
  stage='MEMBER_BINDING';
  for(const row of [...capsule.members,...capsule.controls]){
    exact(row,['name','sha256','bytes','base64']);
    assert(Number.isSafeInteger(row.bytes)&&row.bytes>0&&row.bytes<=24*1024*1024);
    assert(/^[a-f0-9]{64}$/.test(row.sha256));
    const bytes=Buffer.from(row.base64,'base64');assert.equal(bytes.toString('base64'),row.base64,'I5_CAPTURED262_BASE64_REFUSED');
    assert.equal(bytes.length,row.bytes);assert.equal(sha(bytes),row.sha256);
    const target=base+'/'+(members.includes(row.name)?'members/':'')+row.name;
    fs.writeFileSync(target,bytes,{flag:'wx',mode:0o600});
  }
  assert.equal(sha(fs.readFileSync(base+'/capture-request.json')),'ea1d83042c10f58138b2f8421da75312910f09da10f43cbf45962883a91f2c7e');
  assert.equal(sha(fs.readFileSync(base+'/gateway-image-provider.original.json')),'d5ef89f9ff0f4822e7ddace3135fd5764e8e6d8a6e4e729d4036fc2f4041a749');
  stage='OFFICIAL_IMAGE_PROVIDER';
  const original=JSON.parse(fs.readFileSync(base+'/gateway-image-provider.original.json'));
  const actual=JSON.parse(fs.readFileSync(base+'/gateway-image-provider.actual.json'));
  assert.deepEqual(canon(original),canon(actual),'I5_CAPTURED262_OFFICIAL_IMAGE_PROVIDER_CHANGED');
  stage='CONTROL_INPUTS';fs.mkdirSync(out,{recursive:true,mode:0o700});
  stage='CONTROL_INPUT_HASH';
  const pins={};
  for(const [key,name] of [['BASELINE','baseline.json'],['SCOPE','scope.json'],['PLAN','qualification-plan.json']]){
    const raw=Buffer.from(process.env['I5_ACTUAL_'+key+'_B64'],'base64');
    assert.equal(sha(raw),process.env['I5_ACTUAL_'+key+'_SHA']);
    fs.writeFileSync(out+'/'+name,raw,{flag:'wx',mode:0o600});pins[key]={path:out+'/'+name,sha256:sha(raw)};
  }
  const originalRequest='/workspace/inputs/original.json',plan=JSON.parse(fs.readFileSync(out+'/qualification-plan.json'));
  stage='EXECUTOR_SOURCE';
  const executorSourceRevision=require('node:child_process').execFileSync('git',['-C','/workspace','rev-parse','--verify','HEAD^{commit}'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  assert(/^[a-f0-9]{40}$/.test(executorSourceRevision),'I5_CAPTURED262_EXECUTOR_SOURCE_REFUSED');
  const admission={kind:'qualified-i5-original17-ledger-floor-v2',source:plan.source,executorSourceRevision,
    buildServiceAccount:'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com',
    recipe:{baseline:pins.BASELINE,scope:pins.SCOPE,qualificationPlan:pins.PLAN,
      originalRequest:{path:originalRequest,sha256:sha(fs.readFileSync(originalRequest))}}};
  stage='SUCCESSOR_PROOF';
  if(process.env.I5_SELECTED_MODE==='qualified_successor'){
    assert.equal(fs.readFileSync('/workspace/results/successor-image-proof.status','utf8').trim(),'0','I5_CAPTURED262_SUCCESSOR_UNVERIFIED');
    const bindingPath='/workspace/results/successor-image-binding.json',requestPath='/run/veyviz-private/i5-successor-image-'+process.env.BUILD_ID+'/request.json';
    const bindingRaw=fs.readFileSync(bindingPath),requestRaw=fs.readFileSync(requestPath);
    assert.equal(sha(bindingRaw),'9414b2f5ca04a9d23430966e3017b99c1377753151e41f9f69d2d1c4efc0bf31','I5_CAPTURED262_SUCCESSOR_BINDING_CHANGED');
    assert.equal(sha(requestRaw),'56e0c42bf391d78499713f0599f7fb16fa54e8291d4bf6a3014a9ffe1381fae7','I5_CAPTURED262_SUCCESSOR_REQUEST_CHANGED');
    const descriptor={binding:{path:bindingPath,sha256:sha(bindingRaw)},request:{path:requestPath,sha256:sha(requestRaw)},requestNative:{uri:'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/a105c302-25d6-4ddc-bea8-191f598bc34b/image-build-request.original.json',generation:'1793957825203113',sha256:sha(requestRaw)}};
    admission.imageBinding=descriptor;admission.recipe.imageBinding=descriptor;
  }else assert(!process.env.I5_SELECTED_MODE,'I5_CAPTURED262_SUCCESSOR_MODE_REFUSED');
  stage='ADMISSION_WRITE';
  fs.writeFileSync(out+'/request-admission.json',JSON.stringify(admission),{flag:'wx',mode:0o600});
  const records={};
  for(const [key,name] of [['sealed','sealed.json'],['objectMetadata','object-metadata.json'],['captureProvider','capture-provider.json'],['captureRequest','capture-request.json'],['gatewayProvider','gateway-provider.json'],['gatewayProof','gateway-proof.json'],['gatewayImageProvider','gateway-image-provider.original.json']]){
    const path=base+'/'+name;records[key]={path,sha256:sha(fs.readFileSync(path))};
  }
  fs.writeFileSync(out+'/records.json',JSON.stringify(records),{flag:'wx',mode:0o600});
}catch(error){
  const classes=new Set(['AssertionError','TypeError','SyntaxError','RangeError','Error']);
  fs.writeFileSync('/workspace/results/complete262-bootstrap-diagnostic.json',JSON.stringify({kind:'i5-complete262-bootstrap-failure-v1',stage,exceptionClass:classes.has(error.name)?error.name:'UNKNOWN'}));
  process.exitCode=1;
}
