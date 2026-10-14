import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {HOME_KEYS,HOME_SOURCE_FILES,homeNativeOrigins,assertHomeQualification} from './home-component-reuse.mjs';
import {deriveSpecialMerge} from './cloud-runtime/component-selection.mjs';
import {mergeSelectedFirstPartyBuildEvidence,mergeFirstPartyBuildEvidence} from './merge-first-party-build-evidence.mjs';
import {EXPECTED_IMAGES} from './validate-cloudbuild-images.mjs';
import {EXTERNAL_IMAGES} from './generate-helm-image-values.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as checker from './assert-reviewed-runtime-custody.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export function homeFixture(){
  const source='a'.repeat(40),archive='b'.repeat(64),config='c'.repeat(64),digest='sha256:'+'d'.repeat(64);
  const storage={bucket:'veyviz-staging-release-evidence',object:'H0/source/archive.tar.gz',generation:'123'},uri='gs://'+storage.bucket+'/'+storage.object+'#'+storage.generation;
  const q={schema:'H0-qualification-v1',qualified:true,buildId:'00000000-0000-4000-8000-000000000001',head:source,sourceGenerationUri:uri,sourceArchiveSha256:archive,configInputDigest:config,
    checks:Object.fromEntries(['setup','mobile-build','gateway-build','alerts-build','mobile-jest','gateway-jest','alerts-jest','contracts-node'].map(key=>[key,0])),
    suites:Object.fromEntries([['mobile-jest',3],['gateway-jest',3],['alerts-jest',4]].map(([key,suiteCount])=>[key,{allPassed:true,suiteCount,passedTests:1,failedTests:0,pendingTests:0}])),
    integrated:{files:HOME_SOURCE_FILES.map(path=>({path,afterSha256:archive}))},qualifiedInputHashes:{files:Object.fromEntries(HOME_SOURCE_FILES.map(path=>[path,archive])),catalogSha256:archive},sourceFreezeSha256:archive,sourceFreezeObject:'gs://veyviz-staging-release-evidence/H0/source/h0-qualified-source.tar.gz'};
  const native={status:'SUCCESS',projectId:'veyviz-staging',id:q.buildId,source:{storageSource:storage},sourceProvenance:{resolvedStorageSource:storage,fileHashes:{[uri]:{fileHash:[{type:'SHA256',value:Buffer.from(archive,'hex').toString('base64')}]}}},substitutions:{_SOURCE_REVISION:source,_RELEASE_CONFIG_DIGEST:config,_SOURCE_ARCHIVE_SHA256:archive},results:{images:HOME_KEYS.map(key=>({name:'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/'+key+':H0',digest}))}};
  const component={kind:'closed-home-three-image-reuse-v1',rootReviewed:true,expiresAt:new Date(Date.now()+600000).toISOString(),homeSourceCommit:source,releaseConfigDigest:'sha256:'+config,buildId:q.buildId,digests:Object.fromEntries(HOME_KEYS.map(key=>[key,digest]))};
  const bind=()=>{const bytes=Buffer.from(JSON.stringify(q));component.qualification={path:'qualification.json',sha256:sha(bytes)};return ()=>bytes;};
  return {component,native,q,bind,readPin:bind()};
}
test('Home admits exactly three qualified archive-native images with explicit freeze provenance',()=>{
  const f=homeFixture(),records=homeNativeOrigins(f.component,f.native,f.readPin);
  assert.deepEqual(records.map(row=>row.key),HOME_KEYS);assert(records.every(row=>row.sourceArchiveSha256===f.q.sourceArchiveSha256&&row.sourceFreezeSha256===f.q.sourceFreezeSha256));
});
test('Home refuses missing, extra, duplicate, substituted services and changed source/config/digest/native evidence',()=>{
  for(const change of [f=>f.native.results.images.pop(),f=>f.native.results.images.push(f.native.results.images[0]),f=>f.native.results.images[1].name='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/web:H0',f=>f.native.results.images[0].digest='sha256:'+'e'.repeat(64),f=>f.native.status='FAILURE',f=>f.native.projectId='other',f=>f.native.sourceControlOnly=true,f=>f.native.substitutions._SOURCE_REVISION='e'.repeat(40),f=>f.native.substitutions._RELEASE_CONFIG_DIGEST='e'.repeat(64),f=>f.component.digests.web='sha256:'+'e'.repeat(64),f=>f.component.expiresAt='2000-01-01T00:00:00Z']){
    const f=homeFixture();change(f);assert.throws(()=>homeNativeOrigins(f.component,f.native,f.readPin));
  }
});
test('Home refuses partial tests, wrong fixture hashes, missing freeze and archive/generation substitution',()=>{
  for(const change of [f=>f.q.qualified=false,f=>f.q.checks.setup=1,f=>delete f.q.checks['contracts-node'],f=>f.q.suites['mobile-jest'].suiteCount=2,f=>f.q.suites['alerts-jest'].allPassed=false,f=>f.q.integrated.files.pop(),f=>f.q.qualifiedInputHashes.files[HOME_SOURCE_FILES[0]]='e'.repeat(64),f=>delete f.q.sourceFreezeSha256,f=>f.native.source.storageSource={...f.native.source.storageSource,generation:'456'},f=>f.native.sourceProvenance.fileHashes={}]){
    const f=homeFixture();change(f);const readPin=f.bind();assert.throws(()=>assertHomeQualification(f.component,f.native,readPin));
  }
  const f=homeFixture();f.component.qualification.sha256='0'.repeat(64);assert.throws(()=>assertHomeQualification(f.component,f.native,f.readPin));
});
test('Home exact original native pins pass real same-capture merger and retain every held image',()=>{
  const f=homeFixture(),files=new Map(),put=(name,value)=>{const bytes=Buffer.from(JSON.stringify(value));files.set(name,bytes);return {path:name,sha256:sha(bytes)};};
  const readPin=ref=>files.get(ref.path),registry='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/',old='sha256:'+'e'.repeat(64);
  f.component.qualification=put('qualification',f.q);f.component.nativeBuild=put('native',f.native);
  const inventory={revision:163,images:Object.fromEntries([...EXPECTED_IMAGES,...EXTERNAL_IMAGES].map(key=>[key,{repository:registry+key,digest:old,originBuildId:'00000000-0000-4000-8000-000000000002',sourceRevision:'f'.repeat(40),releaseConfigDigest:'sha256:'+'f'.repeat(64)}]))};
  const snapshot={capturedUtc:new Date().toISOString(),namespace:'veyviz-staging',context:'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1',helm:{revision:163,status:'deployed'},workloads:HOME_KEYS.map(key=>({name:key,containers:[{name:key,image:registry+key+'@'+old}]}))};
  const inventoryPin=put('inventory',inventory),snapshotPin=put('snapshot',snapshot);
  const result=deriveSpecialMerge({lane:'home3',selection:{selectedKeys:HOME_KEYS,homeComponentReuse:f.component},inventoryPin,snapshotPin,inventoryBytes:files.get('inventory'),snapshotBytes:files.get('snapshot'),readPin,write:put,mergeSelectedFirstPartyBuildEvidence,mergeFirstPartyBuildEvidence,EXPECTED_IMAGES});
  assert.deepEqual(result.nativeBuildPins,[f.component.nativeBuild]);
  assert.deepEqual(JSON.parse(readPin(result.mergeSelectionPin)).selectedKeys,HOME_KEYS);
  for(const row of result.evidence.results.images){const key=row.name.split(':')[0].split('/').at(-1);assert.equal(row.digest,HOME_KEYS.includes(key)?f.component.digests[key]:old);}
  const bad=structuredClone(f.component);bad.digests['mobile-experience-service']=old;
  assert.throws(()=>deriveSpecialMerge({lane:'home3',selection:{selectedKeys:HOME_KEYS,homeComponentReuse:bad},inventoryPin,snapshotPin,inventoryBytes:files.get('inventory'),snapshotBytes:files.get('snapshot'),readPin,write:put,mergeSelectedFirstPartyBuildEvidence,mergeFirstPartyBuildEvidence,EXPECTED_IMAGES}));
});
test('Home real render guard accepts only three image keys across four owners, preserving duplicate resource bodies',()=>{
  assert.equal(process.platform,'linux','Cloud Build only');
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'home-render-'));
  try{
    const pin=(name,text)=>{const file=path.join(directory,name);fs.writeFileSync(file,text);return {path:file,sha256:sha(Buffer.from(text))};};
    const registry='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/',old='sha256:'+'e'.repeat(64),next='sha256:'+'d'.repeat(64);
    const owners=['alerts-service','mobile-experience-service','api-gateway-alerts','api-gateway-core'],key=name=>name.startsWith('api-gateway-')?'api-gateway':name;
    const bodies=owners.map(name=>({apiVersion:'apps/v1',kind:'Deployment',metadata:{name},spec:{template:{spec:{containers:[{name,image:registry+key(name)+'@'+old}]}}}}));
    bodies.push({apiVersion:'v1',kind:'ConfigMap',metadata:{name:'preserved'},data:{fixed:'yes'}});bodies.push(structuredClone(bodies[0]));
    const text=rows=>rows.map(row=>JSON.stringify(row)).join('\n---\n'),before=text(bodies),hooks='';
    const values={images:Object.fromEntries(HOME_KEYS.map(name=>[name,{repository:registry+name,digest:next}]))};
    const packet={chart:{path:path.resolve('deploy/helm/veyviz-hub')},hub:{manifest:pin('manifest',before),hooks:pin('hooks',hooks)},selectedImages:{homeComponentReuse:{rootReviewed:true},baselineCopies:{manifest:bodies.length,hooks:0,total:bodies.length,identities:5,resourcesSHA256:checker.resourceHash(before+'\n---\n'+hooks)}}};
    const after=structuredClone(bodies);for(const body of after)if(body.kind==='Deployment')body.spec.template.spec.containers[0].image=registry+key(body.metadata.name)+'@'+next;
    const check=rows=>checker.assertSelectedResourceCopies({packet,beforeText:before+'\n---\n'+hooks,afterText:text(rows),values,qualifiedImages:HOME_KEYS.flatMap(name=>[registry+name+'@'+old,registry+name+'@'+next])});
    assert.deepEqual(check(after).changed,owners.map(name=>'Deployment/'+name).sort());
    for(const mutate of [rows=>rows.pop(),rows=>rows[4].data.fixed='changed',rows=>rows[0].spec.template.spec.containers.push({name:'extra',image:registry+'alerts-service@'+next}),rows=>rows[0].metadata.name='other']){const bad=structuredClone(after);mutate(bad);assert.throws(()=>check(bad));}
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
