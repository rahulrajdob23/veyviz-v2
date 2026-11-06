'use strict';
// The caller must fetch provider by its official regional API and fetch proof by immutable generation.
const crypto=require('node:crypto'),assert=require('node:assert/strict');
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const hash=/^[a-f0-9]{64}$/,rev=/^[a-f0-9]{40}$/,digest=/^sha256:[a-f0-9]{64}$/;
const ids=['admit-source','install-dependencies','start-job-owned-mongo','focused-ledger-tests','actual-alerts-owner-tests','cleanup-job-owned-mongo','retain-evidence','require-tests-and-cleanup','build-qualified-floor','build-qualified-active','verify-image-defaults','prepare-image-default-proof','retain-image-default-proof'];
function verify({requestBytes,requestSha256,provider,proofBytes,proofSha256,proofGeneration,sourceRevision,sourceTree}){
 assert(Buffer.isBuffer(requestBytes)&&sha(requestBytes)===requestSha256&&hash.test(requestSha256),'I5_SUCCESSOR_REQUEST_CHANGED');
 assert(Buffer.isBuffer(proofBytes)&&sha(proofBytes)===proofSha256&&hash.test(proofSha256)&&/^[1-9][0-9]*$/.test(proofGeneration),'I5_SUCCESSOR_PROOF_CHANGED');
 assert(rev.test(sourceRevision)&&rev.test(sourceTree),'I5_SUCCESSOR_SOURCE_REFUSED');
 const request=JSON.parse(requestBytes),proof=JSON.parse(proofBytes),id=provider.id;
 assert(request.options?.requestedVerifyOption==='VERIFIED','I5_SUCCESSOR_REQUEST_PROVENANCE_REFUSED');
 assert(provider.options?.requestedVerifyOption==='VERIFIED','I5_SUCCESSOR_PROVIDER_PROVENANCE_REFUSED');
 assert(/^[a-f0-9-]{36}$/.test(id||'')&&provider.projectId==='veyviz-staging'&&provider.status==='SUCCESS'&&/\/locations\/asia-south1\/builds\//.test(provider.name||''),'I5_SUCCESSOR_PROVIDER_REFUSED');
 const source=request.source?.connectedRepository;assert(source?.repository==='projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'&&source.revision===sourceRevision&&canonical(provider.source?.connectedRepository)===canonical(source),'I5_SUCCESSOR_SOURCE_CHANGED');assert(request.serviceAccount==='projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com'&&provider.serviceAccount===request.serviceAccount,'I5_SUCCESSOR_SERVICE_ACCOUNT_CHANGED');
 assert(!request.secrets&&!request.availableSecrets&&Array.isArray(request.steps)&&request.steps.map(x=>x.id).join('|')===ids.join('|'),'I5_SUCCESSOR_RECIPE_REFUSED');
 for(const o of [request.options||{},provider.options||{}])assert((o.env===undefined||Array.isArray(o.env)&&o.env.length===0)&&(o.secretEnv===undefined||Array.isArray(o.secretEnv)&&o.secretEnv.length===0)&&(o.automapSubstitutions===undefined||o.automapSubstitutions===false),'I5_SUCCESSOR_GLOBAL_ENV_REFUSED');
 // Replace once: escaped dollars and substituted values must not be expanded again.
 const resolve=x=>typeof x==='string'?x.replace(/\$\$|\$\{(BUILD_ID|_[A-Z0-9_]+)\}|\$(BUILD_ID|_[A-Z0-9_]+)\b/g,(token,braced,plain)=>{
  if(token==='$$')return '$';const key=braced??plain;if(key==='BUILD_ID')return id;
  const values=request.substitutions;assert(values&&typeof values==='object'&&!Array.isArray(values)&&Object.hasOwn(values,key)&&typeof values[key]==='string','I5_SUCCESSOR_SUBSTITUTION_REFUSED');return values[key];
 }):Array.isArray(x)?x.map(resolve):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).map(([k,v])=>[k,resolve(v)])):x;
 assert(Array.isArray(provider.steps)&&provider.steps.length===ids.length,'I5_SUCCESSOR_PROVIDER_STEPS_REFUSED');
 for(let i=0;i<ids.length;i++){const actual=provider.steps[i];assert(actual.status==='SUCCESS'&&!actual.exitCode,'I5_SUCCESSOR_STEP_FAILED');const clean=Object.fromEntries(Object.entries(actual).filter(([k])=>!['status','timing','pullTiming','exitCode'].includes(k)));assert.equal(canonical(clean),canonical(resolve(request.steps[i])),'I5_SUCCESSOR_STEP_CHANGED');}
 const names=request.images;assert(Array.isArray(names)&&names.length===2&&names[0]!==names[1]&&names.every(x=>/^asia-south1-docker\.pkg\.dev\/veyviz-staging\/veyviz\/operations-ledger-service:reservation-(floor|active)-(?:verified-)?[a-f0-9]{12}$/.test(x))&&names[0].includes(':reservation-floor-')&&names[1].includes(':reservation-active-')&&names.every(n=>n.endsWith('-'+sourceRevision.slice(0,12))),'I5_SUCCESSOR_IMAGE_SCOPE_REFUSED');
 const images=provider.results?.images;assert(Array.isArray(images)&&images.length===2,'I5_SUCCESSOR_IMAGES_REFUSED');const byName=new Map(images.map(x=>[x.name,x.digest]));assert(byName.size===2&&names.every(n=>digest.test(byName.get(n)||''))&&byName.get(names[0])!==byName.get(names[1]),'I5_SUCCESSOR_DIGEST_REFUSED');
 assert(Object.keys(proof).sort().join(',')==='buildId,images,kind,sourceRevision,sourceTree'&&proof.kind==='i5-ledger-image-default-inspection-v1'&&proof.buildId===id&&proof.sourceRevision===sourceRevision&&proof.sourceTree===sourceTree&&Array.isArray(proof.images)&&proof.images.length===2,'I5_SUCCESSOR_DEFAULT_PROOF_REFUSED');
 for(const [i,phase,want] of [[0,'floor','false'],[1,'active','true']]){const row=proof.images[i];assert(Object.keys(row).sort().join(',')==='configDigest,phase,reservationDefault'&&row.phase===phase&&row.reservationDefault===want&&digest.test(row.configDigest||''),'I5_SUCCESSOR_DEFAULT_CHANGED');}
 assert.notEqual(proof.images[0].configDigest,proof.images[1].configDigest,'I5_SUCCESSOR_DEFAULT_CONFIG_EQUAL');
 return {kind:'i5-ledger-image-binding-v1',variant:'qualified_successor',sourceRevision,sourceTree,providerId:id,requestSha256,proofSha256,proofGeneration,floorDigest:byName.get(names[0]),activeDigest:byName.get(names[1])};
}
function fetchAndVerify({requestBytes,requestSha256,providerId,proofUri,proofGeneration,proofSha256,sourceRevision,sourceTree},run){
 assert(/^[a-f0-9-]{36}$/.test(providerId||''),'I5_SUCCESSOR_PROVIDER_ID_REFUSED');
 assert.equal(proofUri,'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/'+providerId+'/image-defaults.safe.json','I5_SUCCESSOR_PROOF_URI_REFUSED');
 assert(/^[1-9][0-9]*$/.test(proofGeneration||''),'I5_SUCCESSOR_PROOF_GENERATION_REFUSED');
 const providerRaw=run('gcloud',['builds','describe',providerId,'--project=veyviz-staging','--region=asia-south1','--format=json']);
 const proofBytes=run('gcloud',['storage','cat',proofUri+'#'+proofGeneration,'--project=veyviz-staging']);
 const provider=JSON.parse(providerRaw);assert.equal(provider.id,providerId,'I5_SUCCESSOR_PROVIDER_ID_CHANGED');
 return verify({requestBytes,requestSha256,provider,proofBytes,proofSha256,proofGeneration,sourceRevision,sourceTree});
}
function fetchProduction(input){
 const cp=require('node:child_process');return fetchAndVerify(input,(command,args)=>{assert.equal(command,'gcloud');const result=cp.spawnSync(command,args,{encoding:null,timeout:90000,maxBuffer:16*1024*1024,shell:false});assert.equal(result.status,0,'I5_SUCCESSOR_OFFICIAL_FETCH_FAILED');return result.stdout;});
}
if(require.main===module){
 const fs=require('node:fs'),env=process.env,build=env.BUILD_ID;assert(/^[a-f0-9-]{36}$/.test(build||''),'I5_SUCCESSOR_EXECUTOR_BUILD_REFUSED');
 const requestBytes=fs.readFileSync('/workspace/inputs/i5-ledger-dual-request.original.json');
 const result=fetchProduction({requestBytes,requestSha256:env.I5_SUCCESSOR_REQUEST_SHA256,providerId:env.I5_SUCCESSOR_PROVIDER_ID,proofUri:env.I5_SUCCESSOR_PROOF_URI,proofGeneration:env.I5_SUCCESSOR_PROOF_GENERATION,proofSha256:env.I5_SUCCESSOR_PROOF_SHA256,sourceRevision:env.I5_SUCCESSOR_SOURCE_REVISION,sourceTree:env.I5_SUCCESSOR_SOURCE_TREE});
 fs.writeFileSync('/run/veyviz-private/capture-proof-'+build+'/i5-successor-image-binding.json',JSON.stringify(result)+'\n',{flag:'wx',mode:0o600});
}
module.exports={verify,fetchAndVerify,fetchProduction};