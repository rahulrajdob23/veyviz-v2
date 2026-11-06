'use strict';
// Static deployment-input derivation only. No process/provider/database calls.
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {deriveScope}=require('./derive-ledger-scope.cjs');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const canon=x=>Array.isArray(x)?x.map(canon):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])):x;
function deriveBaseline(raw,nonce){
  assert(/^[A-Za-z0-9_-]{24,128}$/.test(nonce),'I5_SOURCE_NONCE_REQUIRED');
  const binding=JSON.parse(raw['complete-capture-binding.json']),release=JSON.parse(raw['stored-release.before.private.json']),values=JSON.parse(raw['values.before.json']);
  assert.equal(binding.revision,262,'I5_COMPLETE262_REQUIRED');assert.equal(binding.sourceFixtureOnly,true);assert.equal(binding.runtimeAcceptance,false);
  assert.equal(release.version,262);assert.equal(release.info.status,'deployed');assert.equal(release.name,'veyviz-staging');assert.equal(release.namespace,'veyviz-staging');
  assert.deepEqual(JSON.parse(raw['history.before.json']),JSON.parse(raw['history.after.json']),'I5_CAPTURE_HISTORY_CHANGED');
  // Exact native step2 shape expression; the original runtime guard stays unchanged.
  const c=release.chart,shape=Object.fromEntries(['metadata','values','schema','lock'].map(k=>[k,c[k]]).concat(['templates','files'].map(k=>[k,Object.fromEntries(c[k].map(r=>[r.name,r.data]))])));
  const b={baselineRevision:262,valuesSha256:sha(raw['values.before.json']),manifestSha256:sha(raw['manifest.before.yaml']),hooksSha256:sha(raw['hooks.before.yaml']),chartSha256:binding.chartSha256,chartShapeSha256:sha(JSON.stringify(canon(shape))),analyticsDigest:values.images['analytics-service'].digest,alertsDigest:values.images['alerts-service'].digest,webDigest:values.images.web.digest,analyticsSource:values.images['analytics-service'].sourceRevision,ledgerJobLeaseId:nonce,reservationNonce:nonce,reservationUri:'gs://veyviz-staging-release-evidence/readiness/I1-backup-reservations/'+nonce+'.json'};
  for(const key of ['analyticsDigest','alertsDigest','webDigest'])assert(/^sha256:[a-f0-9]{64}$/.test(b[key]));assert(/^[a-f0-9]{40}$/.test(b.analyticsSource));
  return b;
}
function deriveCapturedInputs(raw,parsedHooks,originalRequest,nonce,imageBinding=null){
  const binding=JSON.parse(raw['complete-capture-binding.json']);
  for(const row of binding.members){assert(Buffer.isBuffer(raw[row.name]));assert.equal(raw[row.name].length,row.bytes);assert.equal(sha(raw[row.name]),row.sha256);}
  const baseline=deriveBaseline(raw,nonce);assert(Array.isArray(parsedHooks)&&parsedHooks.every(x=>x&&typeof x==='object'));
  const result=deriveScope(baseline,parsedHooks,originalRequest,nonce,null,undefined,imageBinding);
  result.scope.captured262BaselineIdentity={kind:'i5-complete262-baseline-identity-v1',captureBuildId:'73f4f0e4-3df6-42b2-ac11-6a9b512974db',captureSha256:'2628e1a35d5a4a2b2e448bead4df4c7c5a1593305ed8c9f5a8e8f4ed176539ee',captureGeneration:'1793806133994126',gatewayRuntimeProofSha256:'1116c727fe14908195319127e2824f330850500c95fac683919b4149099b87f3'};
  return {baseline,scope:result.scope,indexJob:result.indexJob};
}
function deriveCapturedInputsFromNativeYaml(raw,originalRequest,nonce,imageBinding=null){
  const yaml=require('js-yaml');
  const hooks=yaml.loadAll(raw['hooks.before.yaml'].toString('utf8')).filter(Boolean);
  return deriveCapturedInputs(raw,hooks,originalRequest,nonce,imageBinding);
}
if(require.main===module){
  const config=JSON.parse(fs.readFileSync(process.argv[2])),raw={};
  for(const row of config.members){const data=fs.readFileSync(config.directory+'/'+row.name);assert.equal(sha(data),row.sha256);assert.equal(data.length,row.bytes);raw[row.name]=data;}
  const hooksRaw=fs.readFileSync(config.parsedHooks.path);assert.equal(sha(hooksRaw),config.parsedHooks.sha256);
  const request=fs.readFileSync(config.originalRequest.path);assert.equal(sha(request),config.originalRequest.sha256);
  const result=deriveCapturedInputs(raw,JSON.parse(hooksRaw),request,config.sourceFixtureNonce);
  for(const [name,value] of [['baseline.json',result.baseline],['scope.json',result.scope],['index-job.private.json',result.indexJob]])fs.writeFileSync(config.outputDirectory+'/'+name,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log(JSON.stringify({kind:'i5-static-captured262-derivation-v1',baselineRevision:262,sourceFixtureOnly:true,reservationCreated:false,runtimeAcceptance:false}));
}
module.exports={deriveBaseline,deriveCapturedInputs,deriveCapturedInputsFromNativeYaml};
