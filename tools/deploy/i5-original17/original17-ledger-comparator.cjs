'use strict';
// Replacement for the original first-install comparator; inputs are captured within the same admitted Cloud job.
const assert=require('node:assert/strict'),{compareLedgerCarrier,compareHookEnvelopes}=require('./ledger-original17-adapter.cjs');
const canon=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
function checkI5Native({yaml,baselineManifest,baselineHooks,baselineValues,dry,approvedOverlay,qualifiedPins,scope,indexJob,drain,verifiedImageBinding}){try{
 assert.equal(dry.name,'veyviz-staging');assert.equal(dry.namespace,'veyviz-staging');assert.equal(dry.version,scope.baselineRevision+1);
 const old='sha256:36c2abb483b283d5c0cf82d2c50139572ec48ba0eca76878229242ac2bee8794',floor=scope.imageBinding?require('./i5-ledger-image-binding.cjs').select(scope,verifiedImageBinding).floorDigest:'sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee';
 const phase=scope.phase??'floor';assert(['floor','drain','active'].includes(phase),'I5_NATIVE_PHASE_REFUSED');
 assert(qualifiedPins?.providerSha256==='5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e','I5_NATIVE_PROVIDER_SHA_CHANGED');assert(qualifiedPins?.archiveSha256==='938f0c6e838cff5e29f76bda89265670bd6ed2d262d1b5be0702fafa3aa5e4d5','I5_NATIVE_ARCHIVE_SHA_CHANGED');assert(qualifiedPins?.configSha256==='d0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5','I5_NATIVE_CONFIG_SHA_CHANGED');assert(qualifiedPins?.providerId==='e1762bcd-3ca3-4b12-bcc6-9a8f9a930d05','I5_NATIVE_PROVIDER_ID_CHANGED');
 const docs=s=>yaml.loadAll(s).filter(Boolean),b={manifest:docs(baselineManifest),hooks:baselineHooks.flatMap(h=>docs(h.manifest))},n={manifest:docs(dry.manifest),hooks:dry.hooks.flatMap(h=>docs(h.manifest))};
 if(phase==='drain'){
  assert(drain&&typeof drain==='object','I5_NATIVE_DRAIN_CONTEXT_REQUIRED');
  assert(scope.drainNonce===drain.nonce,'I5_NATIVE_DRAIN_SCOPE_NONCE_CHANGED');
  assert(canon(drain.baselineValues)===canon(baselineValues),'I5_NATIVE_DRAIN_BASELINE_VALUES_CHANGED');
  assert(canon(drain.candidateValues)===canon(dry.config),'I5_NATIVE_DRAIN_CANDIDATE_VALUES_CHANGED');
  assert(canon(drain.approvedOverlay)===canon(approvedOverlay),'I5_NATIVE_DRAIN_OVERLAY_CHANGED');
  compareLedgerCarrier(b,n,floor,floor,indexJob,'drain',drain,scope,verifiedImageBinding);compareHookEnvelopes(baselineHooks,dry.hooks);
  return {passed:true,failures:[],facts:{allPoliciesPreserved:true,ledgerImageOnly:false,regularJobAdded:false,alertsAnnotationOnly:true,oneRetainedLedgerIndexJob:true,runtimeAcceptance:false,writesToCluster:0}};
 }
 if(phase==='active'){
  const active=scope.imageBinding?require('./i5-ledger-image-binding.cjs').select(scope,verifiedImageBinding).activeDigest:'sha256:fb58b785f361db07d4be309119649858a79c432bc46d677dc601bb852f3b2af6';
  assert.equal(canon(approvedOverlay),canon({images:{'operations-ledger-service':{digest:active}}}),'I5_NATIVE_PHASE_REFUSED');
  const expected=structuredClone(baselineValues);assert.equal(expected.images['operations-ledger-service'].digest,floor);expected.images['operations-ledger-service'].digest=active;assert.equal(canon(dry.config),canon(expected),'FULL_VALUES_CHANGED');compareLedgerCarrier(b,n,floor,active,indexJob,'active');compareHookEnvelopes(baselineHooks,dry.hooks);return {passed:true,failures:[],facts:{allPoliciesPreserved:true,ledgerImageOnly:true,regularJobAdded:false,oneRetainedLedgerIndexJob:true,writesToCluster:0}};
 }
 assert.equal(canon(approvedOverlay),canon({images:{'operations-ledger-service':{digest:floor}}}));
 const expected=structuredClone(baselineValues);assert.equal(expected.images['operations-ledger-service'].digest,old);expected.images['operations-ledger-service'].digest=floor;assert.equal(canon(dry.config),canon(expected),'FULL_VALUES_CHANGED');compareLedgerCarrier(b,n,old,floor,indexJob,'floor');compareHookEnvelopes(baselineHooks,dry.hooks);return {passed:true,failures:[],facts:{allPoliciesPreserved:true,ledgerImageOnly:true,regularJobAdded:true,writesToCluster:0}};
 }catch(e){return {passed:false,failures:[{message:String(e?.message||'comparison failed')}],facts:{writesToCluster:0}};}}
function checkPoliciesI5(before,after,namespace){try{const items=x=>Array.isArray(x)?x:x.items,view=xs=>items(xs).map(x=>{assert.equal(x.metadata?.namespace,namespace);assert(x.metadata?.uid);return {name:x.metadata.name,namespace:x.metadata.namespace,uid:x.metadata.uid,labels:x.metadata.labels,annotations:x.metadata.annotations,spec:x.spec};}).sort((a,b)=>a.name.localeCompare(b.name));const a=view(before),b=view(after);assert.equal(new Set(a.map(x=>x.name)).size,a.length);assert.equal(canon(a),canon(b),'POLICIES_CHANGED');return {passed:true,failures:[],facts:{before:a.length,after:b.length,allPoliciesPreserved:true}};}catch(e){return {passed:false,failures:[{message:String(e?.message||'policy check failed')}],facts:{}};}}
module.exports={checkI5Native,checkPoliciesI5};
