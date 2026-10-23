'use strict';
// Small executable negative check against the real immutable original captures.
// Local captures here prove predicate behavior, not authenticated reuse.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),yaml=require('yaml'),cp=require('node:child_process');
const v=require('./signing-validator-native-20261006.cjs');
const c=JSON.parse(fs.readFileSync(path.join(__dirname,'signing-continuation-admission-DRAFT-NOT-AUTHORIZED-20261006.json')));
assert.equal(v.inventory(c).old.steps.length,14);
const j=c.jobs.find(j=>j.key==='alerts-service');
const b=JSON.parse(fs.readFileSync(path.join(c.original.submissionDirectory,'alerts-service.json')));
const config=yaml.parse(cp.execFileSync('git',['-C',path.dirname(c.currentSigningConfig.path),'show',c.originalSourceCommit+':cloudbuild.sign-image.yaml'],{encoding:'utf8'}));
v.bindings(c,j,b,config);
const changes=[
  ['native_cloud_id_identity_mismatch',x=>x.id='different-id'],
  ['native_substitution_mismatch:_SOURCE_REVISION',x=>x.substitutions._SOURCE_REVISION='0'.repeat(40)],
  ['native_substitution_mismatch:_IMAGE_REF',x=>x.substitutions._IMAGE_REF=x.substitutions._IMAGE_REF.replace(/.$/,'0')],
  ['native_substitution_mismatch:_ORIGIN_BUILD_ID',x=>x.substitutions._ORIGIN_BUILD_ID='different-origin'],
  ['native_substitution_mismatch:_IMAGE_CLASSIFICATION',x=>x.substitutions._IMAGE_CLASSIFICATION='mirrored-support'],
  ['native_substitution_mismatch:_KMS_KEY_REF',x=>x.substitutions._KMS_KEY_REF+='-wrong'],
  ['native_substitution_mismatch:_RELEASE_CONFIG_DIGEST',x=>x.substitutions._RELEASE_CONFIG_DIGEST='sha256:'+'0'.repeat(64)],
  ['resolved_native_step_mismatch:cosign-verify:args',x=>x.steps.find(s=>s.id==='cosign-verify').args.push('--insecure-ignore-tlog')],
  ['native_signing_not_success:FAILURE',x=>x.status='FAILURE'],
];
for(const [message,change] of changes){const bad=structuredClone(b);change(bad);assert.throws(()=>v.bindings(c,j,bad,config),e=>e.message===message);}
assert.throws(()=>v.objects(c,j,[{uri:'wrong'},{uri:'wrong'},{uri:'wrong'}]),/exact_three_objects_required/);
assert.throws(()=>v.policy(config,c.jobs.find(x=>x.key==='keycloak').record),/current_applicable_policy_expired:keycloak/);
const actualDirectory=path.join(__dirname,'signing-validator-readback-20261006T050455841Z-532e4bed55dd4e1f883991186d71c6e1');
const request=JSON.parse(fs.readFileSync(path.join(actualDirectory,'alerts-service.proof.request.json')));
const genuine=v.evaluate(request);
assert.equal(genuine.valid,false);
assert.equal(genuine.admittedReuse,false);
assert.equal(genuine.blocker,'root_reviewed_integrated_executor_admission_required');
assert.equal(genuine.verifiedNativeConditions.security.maximumDatabaseAgeNanoseconds,432000000000000);
assert.equal(genuine.verifiedNativeConditions.security.expiresAt,'2026-10-09T08:11:47.000Z');
let bad=structuredClone(request);bad.objects[0].generation='0';
assert.throws(()=>v.evaluate(bad),/authenticated_object_generation_mismatch/);
bad=structuredClone(request);bad.objects[0].sha256='0'.repeat(64);
assert.throws(()=>v.evaluate(bad),/authenticated_object_content_hash_mismatch/);
const clock=Date.now;
try {Date.now=()=>Date.parse('2026-10-09T08:11:48Z');assert.throws(()=>v.evaluate(request),/canonical_database_age_expired/);}
finally {Date.now=clock;}
console.log(JSON.stringify({passed:17,localCapturedPredicatesOnly:true,oneActualAuthenticatedTripleReassessed:true,authenticatedReuseAdmitted:false,cloudCalls:0,submissions:0}));
