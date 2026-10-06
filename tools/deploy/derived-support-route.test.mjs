import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import yaml from 'js-yaml';
import { EXTERNAL_IMAGES, EXPECTED_EXTERNAL_SOURCES, DERIVED_SUPPORT_BASES, buildHelmImageValues } from './generate-helm-image-values.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';
import { buildImageSigningManifest } from './generate-image-signing-manifest.mjs';
import { buildTailscaleImageValues } from './generate-tailscale-image-values.mjs';
import { mergeDerivedSupportEvidence } from './merge-derived-support-evidence.mjs';
import { classifyChangedPaths, deriveImageInputsFromRepo } from './compute-image-build-set.mjs';

const registry='asia-south1-docker.pkg.dev/veyviz-staging/veyviz',revision='a'.repeat(40),digest='sha256:'+'b'.repeat(64),configDigest='sha256:'+'c'.repeat(64);
const config=yaml.load(fs.readFileSync(new URL('../../cloudbuild.tailscale-derived.yaml',import.meta.url),'utf8'));
const firstPartyBuild={id:'original-first-party',results:{images:EXPECTED_IMAGES.map(key=>({name:registry+'/'+key+':original',digest}))}};
const externalBuild={id:'original-external'};
const baseline={images:Object.fromEntries(EXTERNAL_IMAGES.map(key=>[key,{repository:registry+'/'+key,digest,source:EXPECTED_EXTERNAL_SOURCES.get(key)}]))};
const subs={...config.substitutions,_REGISTRY:registry,_TAG:'derived-test',_SOURCE_REVISION:revision,_RELEASE_CONFIG_DIGEST:configDigest,PROJECT_ID:'veyviz-staging',LOCATION:'asia-south1'};
const resolve=v=>typeof v==='string'?v.replace(/\$\{([A-Z_]+)\}/g,(m,k)=>subs[k]??m):Array.isArray(v)?v.map(resolve):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,resolve(x)])):v;
const build={id:'11111111-2222-3333-4444-555555555555',projectId:'veyviz-staging',name:'projects/687844045024/locations/asia-south1/builds/11111111-2222-3333-4444-555555555555',status:'SUCCESS',serviceAccount:config.serviceAccount.replace('${_RELEASE_SERVICE_ACCOUNT}',subs._RELEASE_SERVICE_ACCOUNT),options:config.options,substitutions:subs,source:{connectedRepository:{revision}},steps:config.steps.map(s=>({...resolve(s),status:'SUCCESS'})),results:{images:[...DERIVED_SUPPORT_BASES.keys()].map(key=>({name:registry+'/'+key+':derived-test',digest:'sha256:'+'d'.repeat(64)}))}};
const merge=b=>mergeDerivedSupportEvidence({baseline,externalBuild,derivedBuild:b,config,registry,sourceRevision:revision,releaseConfigDigest:configDigest});

test('exact two derived outputs retain nine original entries and 38 unique signing records',()=>{
  const effective=merge(build);
  for(const key of EXTERNAL_IMAGES.filter(k=>!DERIVED_SUPPORT_BASES.has(k)))assert.deepEqual(effective.images[key],baseline.images[key]);
  assert.deepEqual(baseline.images['tailscale-operator'].digest,digest);
  const manifest=buildImageSigningManifest({firstPartyBuild,externalBuild,externalEvidence:effective});
  assert(manifest.valid,manifest.issues.join('\n'));assert.equal(manifest.records.length,38);assert.equal(new Set(manifest.records.map(r=>r.key)).size,38);
  const regenerated=buildImageSigningManifest({firstPartyBuild,externalBuild,externalEvidence:structuredClone(effective)});
  assert.deepEqual(regenerated.records,manifest.records);
  for(const key of DERIVED_SUPPORT_BASES.keys()) {
    const r=manifest.records.find(r=>r.key===key);assert.equal(r.classification,'derived-support');assert.equal(r.mirroredSource,'NONE');assert.equal(r.baseImageRef,DERIVED_SUPPORT_BASES.get(key));assert.equal(r.originBuildId,build.id);
  }
  assert(buildHelmImageValues({build:firstPartyBuild,external:effective,registry}).valid);
  const values=buildTailscaleImageValues(effective,registry);assert(values.valid);assert.equal(values.values['tailscale-operator'].proxyConfig.image.digest,'sha256:'+'d'.repeat(64));
});

test('native output/source/config/step mismatches refuse before evidence writes',()=>{
  for(const mutation of [b=>b.results.images.pop(),b=>b.results.images.push(b.results.images[0]),b=>b.substitutions._SOURCE_REVISION='f'.repeat(40),b=>b.source.connectedRepository.revision='f'.repeat(40),b=>b.substitutions._RELEASE_CONFIG_DIGEST=digest,b=>b.steps[1].args[4]='docker/unknown/Dockerfile',b=>b.steps[4].status='FAILURE',b=>b.serviceAccount='wrong',b=>b.options.requestedVerifyOption='NOT_VERIFIED']) {const b=structuredClone(build);mutation(b);assert.throws(()=>merge(b));}
});

test('missing/forged derived base, origin, source or classification cannot render or sign',()=>{
  for(const [field,value] of [['baseImageRef','NONE'],['originBuildId',''],['sourceRevision',''],['releaseConfigDigest',''],['mirroredSource','vendor'],['classification','invented']]) {
    const effective=merge(build);effective.images['tailscale-proxy'][field]=value;
    assert.equal(buildImageSigningManifest({firstPartyBuild,externalBuild,externalEvidence:effective}).valid,false);
    assert.equal(buildHelmImageValues({build:firstPartyBuild,external:effective,registry}).valid,false);
    assert.equal(buildTailscaleImageValues(effective,registry).valid,false);
  }
});

test('derived input paths never force first-party builds; unknown Dockerfile still does',()=>{
  const {manifest,issues}=deriveImageInputsFromRepo();assert.deepEqual(issues,[]);
  const committed=JSON.parse(fs.readFileSync(new URL('./image-input-manifest.json',import.meta.url)));assert.deepEqual(manifest,committed);
  const selected=classifyChangedPaths(['cloudbuild.tailscale-derived.yaml','docker/tailscale-operator/Dockerfile','docker/tailscale-proxy/Dockerfile'],manifest);
  assert.equal(selected.full,false);assert.equal(selected.invalidated.size,0);
  assert.equal(classifyChangedPaths(['docker/unknown/Dockerfile'],manifest).full,true);
  assert.deepEqual(config.images,['${_REGISTRY}/tailscale-operator:${_TAG}','${_REGISTRY}/tailscale-proxy:${_TAG}']);
  for(const [key,base] of DERIVED_SUPPORT_BASES){const df=fs.readFileSync(new URL('../../docker/'+key+'/Dockerfile',import.meta.url),'utf8');assert(df.startsWith('FROM '+base+'\n'));assert(!/^(USER|CMD|ENTRYPOINT|WORKDIR|COPY|ADD)\s/m.test(df));assert(df.includes('apk add --upgrade --no-cache libcrypto3=3.5.9-r0 libssl3=3.5.9-r0'));assert(!df.includes('apk upgrade --no-cache libcrypto3='));assert(df.includes('cmp /tmp/packages.before /tmp/packages.after'));assert(df.includes('sha256sum -c /tmp/binaries.before'));}
});
