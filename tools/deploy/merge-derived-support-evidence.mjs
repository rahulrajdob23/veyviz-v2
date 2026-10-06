#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { DERIVED_SUPPORT_BASES, EXTERNAL_IMAGES, EXPECTED_EXTERNAL_SOURCES, derivedSupportIssues } from './generate-helm-image-values.mjs';
import { buildImageSigningManifest } from './generate-image-signing-manifest.mjs';

export function validateDerivedSupportBaseline(packet) {
  assert.equal(packet.originalManifest.sha256,'97c9936044d9ab5676a61fefb209059a294d48dd793e312d400e919732fd966b');
  const read = pin => {
    const bytes=fs.readFileSync(pin.path);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),pin.sha256);
    return JSON.parse(bytes);
  };
  const original=read(packet.originalManifest);
  const firstPartyBuild=read(packet.firstPartyBuild),externalBuild=read(packet.externalBuild),externalEvidence=read(packet.externalEvidence);
  const regenerated=buildImageSigningManifest({firstPartyBuild,externalBuild,externalEvidence});
  assert(regenerated.valid,regenerated.issues.join('\n'));
  assert.equal(regenerated.records.length,38);
  assert.deepEqual(regenerated.records,original.records);
  return true;
}

export function mergeDerivedSupportEvidence({ baseline, externalBuild, derivedBuild, config, registry, sourceRevision, releaseConfigDigest, project = 'veyviz-staging', region = 'asia-south1' }) {
  assert.equal(project, 'veyviz-staging');
  assert.equal(region, 'asia-south1');
  assert.match(sourceRevision, /^[a-f0-9]{40}$/);
  assert.match(releaseConfigDigest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(derivedBuild.status, 'SUCCESS');
  assert.match(derivedBuild.id, /^[a-f0-9-]{36}$/);
  assert.equal(derivedBuild.projectId, project);
  assert.equal(derivedBuild.name, `projects/687844045024/locations/${region}/builds/${derivedBuild.id}`);
  assert.equal(derivedBuild.serviceAccount, `projects/${project}/serviceAccounts/${project}-release-build@${project}.iam.gserviceaccount.com`);
  assert.equal(derivedBuild.substitutions._SOURCE_REVISION, sourceRevision);
  assert.equal(derivedBuild.substitutions._RELEASE_CONFIG_DIGEST, releaseConfigDigest);
  assert.equal(derivedBuild.substitutions._REGISTRY, registry);
  assert(derivedBuild.source?.connectedRepository?.revision === sourceRevision || derivedBuild.sourceProvenance?.resolvedRepoSource?.commitSha === sourceRevision, 'authenticated derived source revision required');
  assert.equal(derivedBuild.options.logging, 'CLOUD_LOGGING_ONLY');
  assert.equal(derivedBuild.options.requestedVerifyOption, 'VERIFIED');
  assert(!derivedBuild.secrets?.length && !derivedBuild.availableSecrets);
  const substitutions = { ...config.substitutions, ...derivedBuild.substitutions, PROJECT_ID: project, LOCATION: region };
  const resolve = v => typeof v === 'string' ? v.replace(/\$\{([A-Z_]+)\}/g, (m,k) => substitutions[k] ?? m) : Array.isArray(v) ? v.map(resolve) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k,x]) => [k,resolve(x)])) : v;
  assert.equal(derivedBuild.steps.length, config.steps.length);
  config.steps.forEach((step,i) => {
    const expected=resolve(step),actual=derivedBuild.steps[i];
    assert.equal(actual.status, 'SUCCESS');
    for(const field of ['id','name','args','env','waitFor','entrypoint','dir','secretEnv','script','volumes','timeout','allowExitCodes','allowFailure','automapSubstitutions']) assert.deepEqual(actual[field] ?? null,expected[field] ?? null,`derived step ${step.id}:${field}`);
  });
  const entries=derivedBuild.results?.images ?? [];
  assert.equal(entries.length,2);
  assert.deepEqual(Object.keys(baseline.images).sort(),[...EXTERNAL_IMAGES].sort());
  assert(externalBuild.id, 'original external origin required');
  const images=structuredClone(baseline.images);
  for(const [key,baseImageRef] of DERIVED_SUPPORT_BASES) {
    const matches=entries.filter(x => x.name === `${registry}/${key}:${derivedBuild.substitutions._TAG}`);
    assert.equal(matches.length,1,`one native digest for ${key}`);
    assert.match(matches[0].digest,/^sha256:[a-f0-9]{64}$/);
    images[key]={repository:`${registry}/${key}`,digest:matches[0].digest,source:'NONE',classification:'derived-support',mirroredSource:'NONE',originBuildId:derivedBuild.id,sourceRevision,releaseConfigDigest,baseImageRef};
    assert.deepEqual(derivedSupportIssues(key,images[key]),[]);
  }
  for(const key of EXTERNAL_IMAGES.filter(k => !DERIVED_SUPPORT_BASES.has(k))) {
    assert.equal(images[key].source,EXPECTED_EXTERNAL_SOURCES.get(key));
    assert.equal(images[key].classification ?? 'mirrored-support','mirrored-support');
    assert.deepEqual(images[key],baseline.images[key]);
  }
  return { ...baseline, images };
}

if(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args=process.argv.slice(2),value=k=>args[args.indexOf(k)+1];
    if(args.includes('--check-baseline')) {
      validateDerivedSupportBaseline(JSON.parse(fs.readFileSync(value('--check-baseline'),'utf8')));
      process.exit(0);
    }
    for(const key of ['--baseline','--external-build','--build','--config','--registry','--source-revision','--release-config-digest','--out']) assert(args.includes(key) && value(key),`${key} required`);
    const read=k=>JSON.parse(fs.readFileSync(value(k),'utf8'));
    const result=mergeDerivedSupportEvidence({baseline:read('--baseline'),externalBuild:read('--external-build'),derivedBuild:read('--build'),config:yaml.load(fs.readFileSync(value('--config'),'utf8')),registry:value('--registry'),sourceRevision:value('--source-revision'),releaseConfigDigest:value('--release-config-digest')});
    fs.writeFileSync(value('--out'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  } catch(error) { console.error(error.message);process.exitCode=1; }
}
