import fs from 'node:fs';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import{execFileSync}from'node:child_process';import yaml from'js-yaml';
// ORIGINAL_SOURCE_BINDING_CONTROLS
const expectedRevision='eb62eeb1e67c9424d347e3d6fee26c4a02fe90b5',expectedTree='36aab6afa6844afe0dcf0a03b119baf5ab31a8f2',expectedRepository='projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2';
function assertSourceBinding(x){
 assert.equal(x.envRevision,expectedRevision,'SOURCE_REVISION changed');assert.equal(x.envTree,expectedTree,'SOURCE_TREE changed');
 assert.equal(x.head,expectedRevision,'HEAD changed');assert.equal(x.tree,expectedTree,'tree changed');
 assert.equal(x.trackedClean,true,'tracked source is dirty');
 assert.equal(x.provider.id,process.env.BUILD_ID,'provider job identity changed');assert.equal(x.provider.projectId,'veyviz-staging','provider project changed');
 assert.equal(x.provider.status,'WORKING','provider job is not the current working build');
 assert.equal(x.provider.source?.connectedRepository?.repository,expectedRepository,'provider repository changed');assert.equal(x.provider.source?.connectedRepository?.revision,expectedRevision,'provider source changed');
 assert.equal(x.provider.substitutions?._SOURCE_REVISION,expectedRevision,'provider revision substitution changed');assert.equal(x.provider.substitutions?._SOURCE_TREE,expectedTree,'provider tree substitution changed');
}
const git=(...args)=>execFileSync('git',args,{cwd:'/workspace',encoding:'utf8',maxBuffer:16*1024*1024}).trim();
const binding={envRevision:process.env.SOURCE_REVISION,envTree:process.env.SOURCE_TREE,head:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}'),trackedClean:git('status','--porcelain','--untracked-files=no')==='',provider:JSON.parse(fs.readFileSync('/workspace/u1-results/provider-working.json','utf8'))};
assertSourceBinding(binding);
for(const mutate of [x=>x.head='0'.repeat(40),x=>x.tree='0'.repeat(40),x=>x.envRevision='0'.repeat(40),x=>x.envTree='0'.repeat(40),x=>x.provider.id='wrong',x=>x.provider.status='SUCCESS',x=>x.provider.source.connectedRepository.repository='wrong',x=>x.provider.source.connectedRepository.revision='0'.repeat(40),x=>x.provider.substitutions._SOURCE_REVISION='0'.repeat(40),x=>x.provider.substitutions._SOURCE_TREE='0'.repeat(40),x=>x.trackedClean=false]){const changed=structuredClone(binding);mutate(changed);assert.throws(()=>assertSourceBinding(changed),'source/provider negative control failed');}

const {createRequire}=await import('node:module');const load=createRequire(import.meta.url);
const c='/run/veyviz-private/capture-'+process.env.BUILD_ID,p='/run/veyviz-private/capture-proof-'+process.env.BUILD_ID,json=n=>JSON.parse(fs.readFileSync(n,'utf8'));
const release=json(c+'/helm-release.decoded.json'),dry=json(p+'/dry-run.json'),job=json(p+'/ledger-index-plan.json');const adapter=load(p+'/ledger-original17-adapter.cjs');
const scope=json(p+'/ledger-scope.json'),selected=scope.imageBinding?load(p+'/i5-ledger-image-binding.cjs').select(scope,json(p+'/i5-successor-image-binding.json')):null;const floor=selected?.floorDigest??'sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee';
assert.equal(dry.name,'veyviz-staging');assert.equal(dry.namespace,'veyviz-staging');assert.equal(dry.version,Number(process.env.BASELINE_REVISION)+1);
const baseValues=json(c+'/live.values.json'),candidateValues=structuredClone(baseValues);candidateValues.images['operations-ledger-service'].digest=floor;assert.deepEqual(dry.config,candidateValues,'full values changed beyond Ledger digest');
const docs=x=>yaml.loadAll(x).filter(Boolean),before={manifest:docs(fs.readFileSync(c+'/live.manifest.yaml','utf8')),hooks:(release.hooks||[]).flatMap(h=>docs(h.manifest))},after={manifest:docs(dry.manifest),hooks:(dry.hooks||[]).flatMap(h=>docs(h.manifest))};
const old='sha256:36c2abb483b283d5c0cf82d2c50139572ec48ba0eca76878229242ac2bee8794';
assert.equal(adapter.compareLedgerCarrier(before,after,old,floor,job,'floor').passed,true);assert.equal(adapter.compareHookEnvelopes(release.hooks||[],dry.hooks||[]),true);assert.deepEqual(json(p+'/history.after-dry-run.json'),json(c+'/history.after.json'),'dry-run changed Helm history');
for(const mutate of [x=>x.manifest.push(structuredClone(job.job)),x=>x.manifest.find(o=>o.kind==='Job'&&o.metadata?.name===job.name).spec.backoffLimit=7,x=>x.manifest[0].metadata.annotations={unauthorized:'yes'},x=>x.hooks[0].metadata.name+='-tampered']){const changed=structuredClone(after);mutate(changed);assert.throws(()=>adapter.compareLedgerCarrier(before,changed,old,floor,job,'floor'),'full-scope negative control failed');}
const changedHooks=structuredClone(dry.hooks);changedHooks[0].weight=(changedHooks[0].weight||0)+1;assert.throws(()=>adapter.compareHookEnvelopes(release.hooks,changedHooks),'hook envelope negative control failed');
for(const section of ['manifest','hooks']){const changed=structuredClone(after);assert(changed[section].length>0,'null-resource control needs a real resource');changed[section][0]=null;assert.throws(()=>adapter.compareLedgerCarrier(before,changed,old,floor,job,'floor'),'null resource accepted');}
const result={passed:true,sourceBindingNegativeControls:11,resourceNullNegativeControls:2,manifestNegativeControls:4,hookEnvelopeNegativeControls:1,fullValuesBound:true,ledgerImageOnly:true,oneAdditiveRegularJob:true,originalHooksUnchanged:true,runtimeAcceptance:false};for(const target of[p+'/preview-proof.json','/workspace/u1-proof-public/preview-proof.json'])fs.writeFileSync(target,JSON.stringify(result)+'\n');console.log(JSON.stringify(result));
