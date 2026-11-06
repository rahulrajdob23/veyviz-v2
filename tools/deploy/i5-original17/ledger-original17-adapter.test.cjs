'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const g=require('/workspace/tools/deploy/reports-image-update.cjs'),{appendLedgerIndexJob,compareLedgerCarrier,compareHookEnvelopes,indexReadback,retainedJobProof,floorClosureProof}=require('./ledger-original17-adapter.cjs');
const before={manifest:g.documents(fs.readFileSync('/workspace/ledger-fixture/manifest.before.yaml','utf8')),hooks:g.documents(fs.readFileSync('/workspace/ledger-fixture/hooks.before.yaml','utf8'))},copy=x=>JSON.parse(JSON.stringify(x)),authority=fs.readFileSync(__dirname+'/ledger-index-authority.json');
const old='sha256:36c2abb483b283d5c0cf82d2c50139572ec48ba0eca76878229242ac2bee8794',floor='sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee',active='sha256:fb58b785f361db07d4be309119649858a79c432bc46d677dc601bb852f3b2af6';
function fixture(){const root=fs.mkdtempSync(path.join(os.tmpdir(),'ledger-job-'));fs.mkdirSync(path.join(root,'templates'));const job=appendLedgerIndexJob(root,before,{leaseId:'ledger-original-carrier-fixture'},authority),after=copy(before);after.manifest.find(x=>x.kind==='Deployment'&&x.metadata.name==='operations-ledger-service').spec.template.spec.containers.find(x=>x.name==='operations-ledger-service').image='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/operations-ledger-service@'+floor;after.manifest.push(copy(job.job));return {root,job,after};}
function observed(f){const actual=copy(f.job.job);actual.metadata.uid='job-uid';actual.status={conditions:[{type:'Complete',status:'True'}],succeeded:1};const pod={metadata:{uid:'job-pod',ownerReferences:[{kind:'Job',uid:'job-uid',name:f.job.name}]},spec:{containers:[{name:'migrate-indexes'}]},status:{phase:'Succeeded',containerStatuses:[{restartCount:0,state:{terminated:{exitCode:0}}}]}};const indexes=f.job.authority.migrations[0].collections[0].indexes.map(i=>({collection:'operations_ledger_outbox_events',index:{v:2,name:i.name,key:Object.fromEntries(i.key),...i.options}}));const floorPod={kind:'Pod',metadata:{uid:'floor-pod',ownerReferences:[{uid:'floor-rs'}]},spec:{containers:[{name:'operations-ledger-service',image:'repo@'+floor}]},status:{phase:'Running',conditions:[{type:'Ready',status:'True'}],containerStatuses:[{name:'operations-ledger-service',ready:true,imageID:'repo@'+floor}]}};const runtime={items:[{kind:'Deployment',metadata:{name:'operations-ledger-service',uid:'floor-dep',generation:1},spec:{replicas:1},status:{observedGeneration:1,updatedReplicas:1,readyReplicas:1,availableReplicas:1}},{kind:'ReplicaSet',metadata:{uid:'floor-rs',ownerReferences:[{uid:'floor-dep'}]}},floorPod]};return {actual,pods:[pod],indexes,runtime,env:{'floor-pod':'false'}};}
test('floor adds exactly one regular Job and Ledger image; active preserves the exact Job',()=>{const f=fixture();assert(!Object.keys(f.job.job.metadata.annotations||{}).some(x=>x.startsWith('helm.sh/')));assert(!Object.hasOwn(f.job.job.spec,'ttlSecondsAfterFinished'));assert(!f.job.job.spec.template.spec.containers[0].args[0].includes('.dropIndex('));assert(compareLedgerCarrier(before,f.after,old,floor,f.job,'floor').passed);const activeManifest=copy(f.after);activeManifest.manifest.find(x=>x.kind==='Deployment'&&x.metadata.name==='operations-ledger-service').spec.template.spec.containers.find(x=>x.name==='operations-ledger-service').image='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/operations-ledger-service@'+active;assert(compareLedgerCarrier(f.after,activeManifest,floor,active,f.job,'active').passed);assert.throws(()=>appendLedgerIndexJob(f.root,before,{leaseId:'ledger-original-carrier-fixture'},authority),/LEDGER_JOB_TEMPLATE_ALREADY_EXISTS/);});
for(const [name,edit]of [['changed old hook',f=>f.after.hooks[0].metadata.name+='-changed'],['extra Job',f=>f.after.manifest.push(copy(f.job.job))],['changed Job',f=>f.after.manifest.at(-1).spec.backoffLimit=3],['unrelated manifest',f=>f.after.manifest[0].metadata.annotations={unauthorized:'yes'}]])test('refuses '+name,()=>{const f=fixture();edit(f);assert.throws(()=>compareLedgerCarrier(before,f.after,old,floor,f.job,'floor'));});
const envelopes=before.hooks.map(x=>({name:x.metadata.name,manifest:JSON.stringify(x),events:['pre-install'],weight:0,delete_policies:[]}));
test('preserves every existing Helm hook envelope',()=>{const altered=copy(envelopes);altered[0].weight=(altered[0].weight||0)+1;assert(compareHookEnvelopes(envelopes,copy(envelopes)));assert.throws(()=>compareHookEnvelopes(envelopes,altered),/ORIGINAL_HOOK_ENVELOPES_CHANGED/);});
test('complete floor requires index readbacks and the original complete Job/Pod identity',()=>{const f=fixture(),o=observed(f);assert(indexReadback(f.job.authority,o.indexes));const proof=floorClosureProof(o.runtime,o.actual,o.pods,f.job,o.indexes,o.env,floor);assert.equal(proof.passed,true);assert.deepEqual(retainedJobProof(o.actual,o.pods,f.job,proof.indexJob),proof.indexJob);const replaced=copy(o.actual);replaced.metadata.uid='replacement';assert.throws(()=>retainedJobProof(replaced,o.pods,f.job,proof.indexJob));const wrong=copy(o.indexes);wrong[0].index.unique=true;assert.throws(()=>indexReadback(f.job.authority,wrong));});
test('ready floor cannot close while the Job is incomplete or failed',()=>{const f=fixture(),o=observed(f);for(const status of [{active:1},{conditions:[{type:'Failed',status:'True'}],failed:1}]){const j=copy(o.actual);j.status=status;assert.throws(()=>floorClosureProof(o.runtime,j,o.pods,f.job,o.indexes,o.env,floor),/LEDGER_JOB_NOT_COMPLETE/);}});

const yaml=require('js-yaml'),comparator=require('./original17-ledger-comparator.cjs');
function nativeFixture(){const f=fixture(),hooks=before.hooks.map(x=>({name:x.metadata.name,manifest:yaml.dump(x),events:['pre-install'],weight:0,delete_policies:[]})),values={images:{'operations-ledger-service':{digest:old},web:{digest:'sha256:'+'1'.repeat(64)}},unrelated:{keep:true}},post=copy(values);post.images['operations-ledger-service'].digest=floor;const args={yaml,baselineManifest:fs.readFileSync('/workspace/ledger-fixture/manifest.before.yaml','utf8'),baselineHooks:hooks,baselineValues:values,dry:{name:'veyviz-staging',namespace:'veyviz-staging',version:259,config:post,manifest:f.after.manifest.map(x=>yaml.dump(x)).join('---\n'),hooks:copy(hooks)},approvedOverlay:{images:{'operations-ledger-service':{digest:floor}}},qualifiedPins:{providerSha256:'5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e',archiveSha256:'938f0c6e838cff5e29f76bda89265670bd6ed2d262d1b5be0702fafa3aa5e4d5',configSha256:'d0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5',providerId:'e1762bcd-3ca3-4b12-bcc6-9a8f9a930d05'},scope:{baselineRevision:258},indexJob:f.job};return args;}
test('actual native comparator rejects unrelated values, hook envelope and image provenance changes',()=>{for(const mutate of [a=>a.dry.config.unrelated.keep=false,a=>a.dry.hooks[0].weight++,a=>a.qualifiedPins.archiveSha256='0'.repeat(64)]){const a=nativeFixture();assert.equal(comparator.checkI5Native(a).passed,true);mutate(a);assert.equal(comparator.checkI5Native(a).passed,false);}});

// Source-only carrier comparison, rooted in the retained native manifest/hooks/values.
// The completed-Job observation is a test input, never a runtime/provider closure.
function drainFixture(){
 for(const [file,hash]of [['/workspace/ledger-fixture/manifest.before.yaml','cae8a7a512bc07c14d73eb887e2bcb99722c3a4f1cf053cc087a4d5c30ca28fd'],['/workspace/ledger-fixture/hooks.before.yaml','8e96034e8be5a75e3997aa29f583c77f70a69858197f80421fa8965c60e24bb7'],['/workspace/results/projected259/values.before.json','6a9d42b1f9f633586846f34fec458eb9427b89bff306019c46f5fe69916fa72b']])assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash,'I5_DRAIN_RETAINED_FIXTURE_CHANGED');
 const f=fixture(),o=observed(f),baseline=copy(f.after),after=copy(baseline);
 const alerts=baseline.manifest.find(x=>x.kind==='Deployment'&&x.metadata.name==='alerts-service');
 const alertsDigest=alerts.spec.template.spec.containers.find(x=>x.name==='alerts-service').image.split('@')[1];
 const nonce='i5-drain-source-fixture-001';
 const baselineValues=JSON.parse(fs.readFileSync('/workspace/results/projected259/values.before.json','utf8'));
 baselineValues.images['operations-ledger-service'].digest=floor;
 const candidateValues=copy(baselineValues);candidateValues.i5LedgerDrain={alertsNonce:nonce};
 after.manifest.find(x=>x.kind==='Deployment'&&x.metadata.name==='alerts-service').spec.template.metadata.annotations['rollout.veyviz.com/i5-drain']=nonce;
 const drain={nonce,baselineValues,candidateValues,approvedOverlay:{i5LedgerDrain:{alertsNonce:nonce}},alertsDigest,retainedJob:o.actual,retainedPods:o.pods,retainedReceipt:retainedJobProof(o.actual,o.pods,f.job)};
 return {...f,baseline,after,drain,oldDigest:floor,targetDigest:floor};
}
const checkDrain=f=>compareLedgerCarrier(f.baseline,f.after,f.oldDigest,f.targetDigest,f.job,'drain',f.drain);
test('DRAIN source fixture permits only the frozen Alerts annotation and nonce values field',()=>{
 const f=drainFixture(),beforeBytes=JSON.stringify(f.baseline),afterBytes=JSON.stringify(f.after),inputs=JSON.stringify(f.drain);
 const result=checkDrain(f);assert.equal(result.passed,true);assert.equal(result.alertsAnnotationOnly,true);assert.equal(result.ledgerImageOnly,false);assert.equal(result.runtimeAcceptance,false);
 assert.equal(JSON.stringify(f.baseline),beforeBytes);assert.equal(JSON.stringify(f.after),afterBytes);assert.equal(JSON.stringify(f.drain),inputs);
});
test('DRAIN can refresh a previously bound nonce without losing any other field',()=>{
 const f=drainFixture();assert.equal(checkDrain(f).passed,true);
 const prior='i5-drain-prior-source-fixture-001';f.drain.baselineValues.i5LedgerDrain={alertsNonce:prior};
 f.baseline.manifest.find(x=>x.kind==='Deployment'&&x.metadata.name==='alerts-service').spec.template.metadata.annotations['rollout.veyviz.com/i5-drain']=prior;
 assert.equal(checkDrain(f).passed,true);
});
const drainNegatives=[
 ['invalid Alerts digest',f=>f.drain.alertsDigest='bad','I5_DRAIN_ALERTS_DIGEST_REQUIRED'],
 ['unknown baseline nonce scope',f=>f.drain.baselineValues.i5LedgerDrain={alertsNonce:'prior',extra:true},'I5_DRAIN_BASELINE_NONCE_SCOPE_CHANGED'],
 ['replayed unchanged nonce',f=>f.drain.baselineValues.i5LedgerDrain={alertsNonce:f.drain.nonce},'I5_DRAIN_NONCE_UNCHANGED'],
 ['unbound baseline annotation',f=>f.baseline.manifest.find(x=>x.kind==='Deployment'&&x.metadata.name==='alerts-service').spec.template.metadata.annotations['rollout.veyviz.com/i5-drain']='unbound-prior','I5_DRAIN_BASELINE_NONCE_BINDING_CHANGED'],
 ['missing context',f=>f.drain=undefined,'I5_DRAIN_INPUT_REQUIRED'],
 ['extra context field',f=>f.drain.unreviewed=true,'I5_DRAIN_INPUT_FIELDS_CHANGED'],
 ['invalid nonce',f=>f.drain.nonce='bad','I5_DRAIN_NONCE_REFUSED'],
 ['old Ledger recovery image',f=>f.oldDigest=old,'I5_DRAIN_OFF_IMAGE_REQUIRED'],
 ['active Ledger target image',f=>f.targetDigest=active,'I5_DRAIN_OFF_IMAGE_REQUIRED'],
 ['extra overlay field',f=>f.drain.approvedOverlay.images={web:{digest:active}},'I5_DRAIN_OVERLAY_CHANGED'],
 ['wrong overlay nonce',f=>f.drain.approvedOverlay.i5LedgerDrain.alertsNonce+='x','I5_DRAIN_OVERLAY_CHANGED'],
 ['changed unrelated values',f=>f.drain.candidateValues.images.web.digest=active,'I5_DRAIN_VALUES_CHANGED'],
 ['missing selected nonce values',f=>delete f.drain.candidateValues.i5LedgerDrain,'I5_DRAIN_VALUES_CHANGED'],
 ['additional selected values key',f=>f.drain.candidateValues.i5LedgerDrain.unreviewed=true,'I5_DRAIN_VALUES_CHANGED'],
 ['baseline image values disagree with floor',f=>f.drain.baselineValues.images['operations-ledger-service'].digest=old,'I5_DRAIN_BASELINE_IMAGE_VALUES_CHANGED'],
 ['missing Job proof',f=>f.drain.retainedReceipt=null,'I5_DRAIN_RETAINED_JOB_PROOF_REQUIRED'],
 ['incomplete retained Job',f=>f.drain.retainedJob.status={active:1},'I5_DRAIN_RETAINED_JOB_PROOF_REFUSED'],
 ['replaced retained Job UID',f=>f.drain.retainedJob.metadata.uid+='x','I5_DRAIN_RETAINED_JOB_PROOF_REFUSED'],
 ['changed retained Pod UID',f=>f.drain.retainedPods[0].metadata.uid+='x','I5_DRAIN_RETAINED_JOB_PROOF_REFUSED'],
 ['missing baseline Job',f=>f.baseline.manifest=f.baseline.manifest.filter(x=>x.metadata?.name!==f.job.name),'I5_DRAIN_BASELINE_JOB_REQUIRED'],
 ['missing candidate Job',f=>f.after.manifest=f.after.manifest.filter(x=>x.metadata?.name!==f.job.name),'I5_DRAIN_CANDIDATE_JOB_REQUIRED'],
 ['duplicate candidate Job',f=>f.after.manifest.push(copy(f.job.job)),'I5_DRAIN_CANDIDATE_JOB_REQUIRED'],
 ['changed candidate Job body',f=>f.after.manifest.find(x=>x.metadata?.name===f.job.name).spec.backoffLimit=99,'I5_DRAIN_CANDIDATE_JOB_CHANGED'],
 ['changed baseline Job body',f=>f.baseline.manifest.find(x=>x.metadata?.name===f.job.name).spec.backoffLimit=99,'I5_DRAIN_BASELINE_JOB_CHANGED'],
 ['active image hidden in candidate',f=>f.after.manifest.find(x=>x.metadata?.name==='operations-ledger-service'&&x.kind==='Deployment').spec.template.spec.containers[0].image='repo@'+active,'I5_DRAIN_CANDIDATE_IMAGE_CHANGED'],
 ['changed Alerts image',f=>f.after.manifest.find(x=>x.metadata?.name==='alerts-service'&&x.kind==='Deployment').spec.template.spec.containers[0].image='repo@'+active,'I5_DRAIN_CANDIDATE_IMAGE_CHANGED'],
 ['missing annotation',f=>delete f.after.manifest.find(x=>x.metadata?.name==='alerts-service'&&x.kind==='Deployment').spec.template.metadata.annotations['rollout.veyviz.com/i5-drain'],'I5_DRAIN_ANNOTATION_REQUIRED'],
 ['wrong annotation nonce',f=>f.after.manifest.find(x=>x.metadata?.name==='alerts-service'&&x.kind==='Deployment').spec.template.metadata.annotations['rollout.veyviz.com/i5-drain']+='x','I5_DRAIN_ANNOTATION_REQUIRED'],
 ['annotation on another workload',f=>{const a=f.after.manifest.find(x=>x.metadata?.name==='alerts-service'&&x.kind==='Deployment');delete a.spec.template.metadata.annotations['rollout.veyviz.com/i5-drain'];f.after.manifest.find(x=>x.metadata?.name==='operations-ledger-service'&&x.kind==='Deployment').spec.template.metadata.annotations['rollout.veyviz.com/i5-drain']=f.drain.nonce;},'I5_DRAIN_ANNOTATION_REQUIRED'],
 ['second annotation change',f=>f.after.manifest.find(x=>x.metadata?.name==='alerts-service'&&x.kind==='Deployment').spec.template.metadata.annotations.unreviewed='yes','I5_DRAIN_MANIFEST_MULTISET_CHANGED'],
 ['shared rollout annotation change',f=>f.after.manifest.find(x=>x.metadata?.name==='alerts-service'&&x.kind==='Deployment').spec.template.metadata.annotations['db.veyviz.com/authority-rollout']='changed','I5_DRAIN_MANIFEST_MULTISET_CHANGED'],
 ['unrelated manifest addition',f=>f.after.manifest.push({apiVersion:'v1',kind:'ConfigMap',metadata:{name:'unreviewed'}}),'I5_DRAIN_MANIFEST_MULTISET_CHANGED'],
 ['unrelated manifest removal',f=>f.after.manifest=f.after.manifest.filter(x=>!(x.kind==='Deployment'&&x.metadata?.name==='web')),'I5_DRAIN_MANIFEST_MULTISET_CHANGED'],
 ['duplicate selected Deployment',f=>f.after.manifest.push(copy(f.after.manifest.find(x=>x.kind==='Deployment'&&x.metadata?.name==='alerts-service'))),'I5_DRAIN_CANDIDATE_DEPLOYMENT_REQUIRED'],
 ['hook body change',f=>f.after.hooks[0].metadata.name+='x','I5_DRAIN_HOOK_MULTISET_CHANGED'],
 ['hook multiplicity change',f=>f.after.hooks.push(copy(f.after.hooks[0])),'I5_DRAIN_HOOK_MULTISET_CHANGED']
];
for(const [name,mutate,reason]of drainNegatives)test('DRAIN refuses '+name+' at its intended boundary',()=>{
 const f=drainFixture();assert.equal(checkDrain(f).passed,true);mutate(f);
 assert.throws(()=>checkDrain(f),error=>error.code==='ERR_ASSERTION'&&error.message===reason);
});

// Full native values and hook envelopes come from the pinned Secret-SHA release;
// image provenance is the existing verifier's output, not a synthetic provider.
function nativeDrainFixture(){
 const f=drainFixture(),releaseBytes=fs.readFileSync('/workspace/ledger-fixture/stored-release.projected.json');
 assert.equal(require('node:crypto').createHash('sha256').update(releaseBytes).digest('hex'),'4f91b18750692edba2efcdd0ea2362bd262af21c98601e2fa5dd8c4a2a1b6067','I5_NATIVE_RELEASE_FIXTURE_CHANGED');
 const release=JSON.parse(releaseBytes);assert.equal(release.version,259);assert.equal(release.info.status,'deployed');
 const qualifiedPins=JSON.parse(fs.readFileSync('/run/veyviz-private/capture-proof-'+process.env.BUILD_ID+'/i5-qualified-pins.json','utf8'));
 const hooks=copy(release.hooks);
 return {yaml,baselineManifest:f.baseline.manifest.map(x=>yaml.dump(x)).join('---\n'),baselineHooks:hooks,baselineValues:copy(f.drain.baselineValues),dry:{name:'veyviz-staging',namespace:'veyviz-staging',version:261,config:copy(f.drain.candidateValues),manifest:f.after.manifest.map(x=>yaml.dump(x)).join('---\n'),hooks:copy(hooks)},approvedOverlay:copy(f.drain.approvedOverlay),qualifiedPins,scope:{baselineRevision:260,phase:'drain',drainNonce:f.drain.nonce},indexJob:f.job,drain:copy(f.drain)};
}
function editNativeManifest(a,edit){const docs=yaml.loadAll(a.dry.manifest).filter(Boolean);edit(docs);a.dry.manifest=docs.map(x=>yaml.dump(x)).join('---\n');}
test('native DRAIN binds full retained values/hooks and verified native pins without claiming runtime drain',()=>{
 const a=nativeDrainFixture(),input=JSON.stringify(a),r=comparator.checkI5Native(a);assert.equal(r.passed,true);
 assert.equal(r.facts.ledgerImageOnly,false);assert.equal(r.facts.regularJobAdded,false);assert.equal(r.facts.alertsAnnotationOnly,true);assert.equal(r.facts.runtimeAcceptance,false);assert.equal(JSON.stringify(a),input);
});
test('native FLOOR still accepts the full retained values/hooks with verified native pins',()=>{
 const a=nativeDrainFixture(),f=fixture();a.scope={baselineRevision:259,phase:'floor'};delete a.drain;
 a.baselineManifest=fs.readFileSync('/workspace/ledger-fixture/manifest.before.yaml','utf8');a.baselineValues.images['operations-ledger-service'].digest=old;
 a.dry.version=260;a.dry.config=copy(a.baselineValues);a.dry.config.images['operations-ledger-service'].digest=floor;a.dry.manifest=f.after.manifest.map(x=>yaml.dump(x)).join('---\n');a.indexJob=f.job;a.approvedOverlay={images:{'operations-ledger-service':{digest:floor}}};
 const r=comparator.checkI5Native(a);assert.equal(r.passed,true);assert.equal(r.facts.ledgerImageOnly,true);assert.equal(r.facts.regularJobAdded,true);
});
const nativeDrainNegatives=[
 ['changed native providerSha256',a=>a.qualifiedPins.providerSha256='changed','I5_NATIVE_PROVIDER_SHA_CHANGED'],
 ['changed native archiveSha256',a=>a.qualifiedPins.archiveSha256='changed','I5_NATIVE_ARCHIVE_SHA_CHANGED'],
 ['changed native configSha256',a=>a.qualifiedPins.configSha256='changed','I5_NATIVE_CONFIG_SHA_CHANGED'],
 ['changed native providerId',a=>a.qualifiedPins.providerId='changed','I5_NATIVE_PROVIDER_ID_CHANGED'],
 ['unqualified ACTIVE phase',a=>a.scope.phase='active','I5_NATIVE_PHASE_REFUSED'],
 ['missing drain context',a=>delete a.drain,'I5_NATIVE_DRAIN_CONTEXT_REQUIRED'],
 ['wrong request nonce',a=>a.scope.drainNonce+='x','I5_NATIVE_DRAIN_SCOPE_NONCE_CHANGED'],
 ['full baseline values changed',a=>a.baselineValues.images.web.digest=active,'I5_NATIVE_DRAIN_BASELINE_VALUES_CHANGED'],
 ['full candidate values changed',a=>a.dry.config.images.web.digest=active,'I5_NATIVE_DRAIN_CANDIDATE_VALUES_CHANGED'],
 ['external overlay changed',a=>a.approvedOverlay.i5LedgerDrain.alertsNonce+='x','I5_NATIVE_DRAIN_OVERLAY_CHANGED'],
 ['matching but unapproved overlay drift',a=>{a.approvedOverlay.extra=true;a.drain.approvedOverlay.extra=true;},'I5_DRAIN_OVERLAY_CHANGED'],
 ['matching but unapproved full values drift',a=>{a.dry.config.images.web.digest=active;a.drain.candidateValues.images.web.digest=active;},'I5_DRAIN_VALUES_CHANGED'],
 ['unexpected drain context field',a=>a.drain.extra=true,'I5_DRAIN_INPUT_FIELDS_CHANGED'],
 ['replaced completed Job UID',a=>a.drain.retainedJob.metadata.uid+='x','I5_DRAIN_RETAINED_JOB_PROOF_REFUSED'],
 ['replaced completed Pod UID',a=>a.drain.retainedPods[0].metadata.uid+='x','I5_DRAIN_RETAINED_JOB_PROOF_REFUSED'],
 ['missing completed Job proof',a=>a.drain.retainedReceipt=null,'I5_DRAIN_RETAINED_JOB_PROOF_REQUIRED'],
 ['missing Alerts annotation',a=>editNativeManifest(a,docs=>delete docs.find(x=>x.kind==='Deployment'&&x.metadata.name==='alerts-service').spec.template.metadata.annotations['rollout.veyviz.com/i5-drain']),'I5_DRAIN_ANNOTATION_REQUIRED'],
 ['changed Alerts image',a=>editNativeManifest(a,docs=>docs.find(x=>x.kind==='Deployment'&&x.metadata.name==='alerts-service').spec.template.spec.containers[0].image='repo@'+active),'I5_DRAIN_CANDIDATE_IMAGE_CHANGED'],
 ['changed OFF Ledger image',a=>editNativeManifest(a,docs=>docs.find(x=>x.kind==='Deployment'&&x.metadata.name==='operations-ledger-service').spec.template.spec.containers[0].image='repo@'+active),'I5_DRAIN_CANDIDATE_IMAGE_CHANGED'],
 ['changed retained Job body',a=>editNativeManifest(a,docs=>docs.find(x=>x.kind==='Job'&&x.metadata.name===a.indexJob.name).spec.backoffLimit=99),'I5_DRAIN_CANDIDATE_JOB_CHANGED'],
 ['changed unselected manifest',a=>editNativeManifest(a,docs=>{const d=docs.find(x=>x.kind==='Deployment'&&x.metadata.name==='web');d.metadata.annotations??={};d.metadata.annotations.unreviewed='yes';}),'I5_DRAIN_MANIFEST_MULTISET_CHANGED'],
 ['changed native hook envelope',a=>a.dry.hooks[0].weight++,'ORIGINAL_HOOK_ENVELOPES_CHANGED']
];
for(const [name,mutate,reason]of nativeDrainNegatives)test('native DRAIN refuses '+name+' at its intended boundary',()=>{
 const a=nativeDrainFixture();assert.equal(comparator.checkI5Native(a).passed,true);mutate(a);const r=comparator.checkI5Native(a);assert.equal(r.passed,false);assert.equal(r.failures.length,1);assert.equal(r.failures[0].message.split('\n')[0],reason);
});

const successorFixtureBinding={"activeDigest":"sha256:90c28034cf81bf2d59e903be473c968c35ffaa9f4beb189d8e417303bc1fe4ee","floorDigest":"sha256:7371fed1dc0b7954e259ab206ad044d30404cf7e45b24075dd5c154b50eded35","kind":"i5-ledger-image-binding-v1","proofGeneration":"1793957588966463","proofSha256":"ccbd849ccfaaa56e4559467fe09e6f5f86b8d77c5cbd778f38440c9b87231fde","providerId":"a105c302-25d6-4ddc-bea8-191f598bc34b","requestSha256":"56e0c42bf391d78499713f0599f7fb16fa54e8291d4bf6a3014a9ffe1381fae7","sourceRevision":"1942194f19c3044774591ebec6b84627cb1154d8","sourceTree":"d917201e73cf318b03667d15e06f72221f64403c","variant":"qualified_successor"};
test('DRAIN uses the same verified successor floor and refuses altered binding',()=>{
 const f=drainFixture(),binding=copy(successorFixtureBinding),scope={imageBinding:binding,imageBindingSha256:'7c84ad49bb2eeb43ec37638d02699a32366eeb22a4677562d60d32a759af66eb'};
 for(const parts of [f.baseline,f.after])parts.manifest.find(x=>x.kind==='Deployment'&&x.metadata.name==='operations-ledger-service').spec.template.spec.containers.find(x=>x.name==='operations-ledger-service').image='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/operations-ledger-service@'+binding.floorDigest;
 f.drain.baselineValues.images['operations-ledger-service'].digest=binding.floorDigest;f.drain.candidateValues.images['operations-ledger-service'].digest=binding.floorDigest;
 const check=(s,official)=>compareLedgerCarrier(f.baseline,f.after,binding.floorDigest,binding.floorDigest,f.job,'drain',f.drain,s,official);
 assert.equal(check(scope,copy(binding)).passed,true);const bad=copy(binding);bad.activeDigest='sha256:'+'0'.repeat(64);assert.throws(()=>check(scope,bad),/I5_IMAGE_OFFICIAL_BINDING_CHANGED/);
 const altered=copy(scope);altered.imageBinding.floorDigest='sha256:'+'0'.repeat(64);assert.throws(()=>check(altered,binding),/I5_IMAGE_BINDING_CHANGED/);
});
