'use strict';
// ROOT PREPARATION ONLY. Reads authenticated native captures, writes NEW local evidence.
// No Cloud/Storage/signing/submission calls exist here; root admission remains false.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process'),assert=require('node:assert/strict');
const args=process.argv.slice(2),flags={};for(let i=0;i<args.length;i+=2){assert(args[i]?.startsWith('--')&&args[i+1],'named arguments required');flags[args[i]]=args[i+1];}
for(const x of ['--keycloak-build','--keycloak-build-sha256','--tag','--suffix'])assert(flags[x],'missing '+x);
assert(/^[A-Za-z0-9_-]{1,60}$/.test(flags['--suffix']));assert(/^[a-f0-9]{64}$/.test(flags['--keycloak-build-sha256']));
const leaf=__dirname,repo='C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2';
const sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),pin=p=>({path:p,sha256:sha(p)}),read=p=>JSON.parse(fs.readFileSync(p)),stable=x=>JSON.stringify(x,(_,v)=>v&&!Array.isArray(v)&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const draft=leaf+'/signing-derived-two-pending-keycloak-DRAFT-20261006.json';assert.equal(sha(draft),'937f607efa76d7b566ce5fd5ddb909b9572d4f4542a4d1f03f40a85a714fae32');
assert.equal(sha(flags['--keycloak-build']),flags['--keycloak-build-sha256']);
const packetPath=leaf+'/keycloak-only-build-admission-DRAFT02-20261006.json';assert.equal(sha(packetPath),'cf662d71ea96425abe5f4ffe2b8beb8ecd0fdc8bf893661869b99115dd606147');const p=read(packetPath);
assert.equal(sha(p.nativeReadbackHelper.path),p.nativeReadbackHelper.sha256);
const result=cp.spawnSync('node',['--max-old-space-size=100',p.nativeReadbackHelper.path,'build',packetPath,flags['--keycloak-build'],flags['--tag']],{encoding:'utf8',maxBuffer:1024*1024,windowsHide:true});assert.equal(result.status,0,'exact captured Keycloak proof refused: '+result.stderr.slice(0,500));
const c=read(draft),b=read(flags['--keycloak-build']),original=read(c.original.manifest.path);
assert.equal(b.source.connectedRepository.revision,c.executorCommit);assert.equal(b.substitutions._RELEASE_CONFIG_DIGEST,c.executorConfigDigest);
for(const x of [c.original.run,c.original.manifest,c.currentSigningConfig,c.currentSecurityPolicy,c.validator,c.legacySigningCompatibility,c.derivedSupportBuildConfig,...Object.values(c.runtimeInputs),...c.replacements.map(r=>r.originEvidence)])assert.equal(sha(x.path),x.sha256,'immutable continuation input changed');
const evidence=read(c.runtimeInputs.firstPartyBuild.path),image=b.results.images[0],key='keycloak';
const idx=evidence.results.images.findIndex(x=>x.name.split('@')[0].split(':')[0].endsWith('/keycloak'));assert(idx>=0);
evidence.id=b.id;evidence.results.images[idx]=image;evidence.imageOrigins[key]={buildId:b.id,sourceRevision:c.executorCommit,releaseConfigDigest:c.executorConfigDigest};
evidence.sources.push({buildId:b.id,sourceRevision:c.executorCommit,releaseConfigDigest:c.executorConfigDigest});
const suffix=flags['--suffix'],firstPath=leaf+'/signing-effective-first-party-'+suffix+'.json',manifestPath=leaf+'/signing-effective38-'+suffix+'.json';
// Refuse all output collisions BEFORE writes. Interrupted prefixes stay immutable.
const admissionPath=leaf+'/signing-three-replacements-DRAFT-'+suffix+'.json',receiptPath=leaf+'/signing-three-replacements-preparation-'+suffix+'.json';for(const f of [firstPath,manifestPath,admissionPath,receiptPath])assert(!fs.existsSync(f),'immutable output already exists');
fs.writeFileSync(firstPath,JSON.stringify(evidence,null,2)+'\n',{flag:'wx'});
const renderer=repo+'/tools/deploy/generate-image-signing-manifest.mjs';
const rendered=cp.spawnSync('node',['--max-old-space-size=100',renderer,'--build',firstPath,'--external-build',c.runtimeInputs.externalBuild.path,'--external-evidence',c.runtimeInputs.externalEvidence.path,'--out',manifestPath],{encoding:'utf8',maxBuffer:1024*1024,windowsHide:true});assert.equal(rendered.status,0,'canonical effective manifest renderer refused: '+rendered.stderr.slice(0,500));
const fresh=read(manifestPath);assert.equal(fresh.records.length,38);assert.equal(new Set(fresh.records.map(r=>r.key)).size,38);
for(const r of c.effectiveRecords){const n=fresh.records.find(x=>x.key===r.key);assert(n);if(r.key!==key)assert.equal(stable(n),stable(r),'unchanged record relabeled '+r.key);}
const effective=fresh.records.find(r=>r.key===key);assert.equal(effective.imageRef,c.retainedAuthenticated14.proofs.find(x=>x.key===key)?.imageRef||p.registry+'/keycloak@'+image.digest);assert.equal(effective.originBuildId,b.id);assert.equal(effective.classification,'first-party');
c.effectiveRecords=fresh.records;c.replacements.push({key,original:original.records.find(r=>r.key===key),effective,originEvidence:pin(flags['--keycloak-build'])});c.runtimeInputs.firstPartyBuild=pin(firstPath);c.newEligibleKeys.push(key);c.pendingKeycloakReplacement=null;
c.kind='three-native-replacements-pending-root-signing-admission';c.requiredBeforeAdmission=c.requiredBeforeAdmission.filter(x=>!x.startsWith('authenticated exact one-Keycloak'));c.finalizationInputs={pendingDerivedDraft:pin(draft),keycloakNativeCapture:pin(flags['--keycloak-build']),keycloakBuildAdmissionPacket:pin(packetPath),keycloakNativeReadbackHelper:p.nativeReadbackHelper,effectiveManifest:pin(manifestPath),canonicalManifestRenderer:pin(renderer),retainedOriginal38And15NativeIds:true};
assert.equal(c.rootReviewed,false);assert.equal(c.submissionReady,false);assert.equal(c.replacements.length,3);assert.equal(c.newEligibleKeys.length,24);assert(c.retainedAuthenticated14.proofs.every(x=>stable(original.records.find(r=>r.key===x.key))===stable(c.effectiveRecords.find(r=>r.key===x.key))));
fs.writeFileSync(admissionPath,JSON.stringify(c,null,2)+'\n',{flag:'wx'});
fs.writeFileSync(receiptPath,JSON.stringify({schemaVersion:1,admission:pin(admissionPath),effectiveManifest:pin(manifestPath),runtimeFirstParty:pin(firstPath),originalManifest:c.original.manifest,originalSubmittedIDs:c.jobs.length,replacementKeys:c.replacements.map(r=>r.key),retainedProofEligibleCount:14,newEligibleKeys:24,all15PriorIDsMustReadBeforeNewJobs:true,DBAgeGateAtReuse:true,rootExecutorAdmissionPending:true,rootReviewed:false,paidSubmissions:0,remoteCalls:0,sourceChanges:0},null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({admission:pin(admissionPath),preparationReceipt:pin(receiptPath),rootExecutorAdmissionPending:true}));
