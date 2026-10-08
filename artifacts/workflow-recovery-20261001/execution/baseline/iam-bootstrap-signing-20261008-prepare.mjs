import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
const base=path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/,'$1'));
const prefix='iam-bootstrap-signing-20261008';
const sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const ref=p=>({path:p.replaceAll('\\','/'),sha256:sha(p)});
const write=(n,t)=>fs.writeFileSync(path.join(base,prefix+'-'+n),t,{flag:'wx'});
const build=JSON.parse(fs.readFileSync(path.join(base,'iam-bootstrap-build-20261008-r03-ROOT-ADMITTED01.json')));
const origin=JSON.parse(fs.readFileSync(path.join(base,'iam-bootstrap-build-20261008-r03-origin-qualification.actual.json')));
assert.equal(build.sourceCommit,origin.sourceCommit);assert.equal(build.releaseConfig.digest,origin.releaseConfigDigest);
const prior=JSON.parse(fs.readFileSync(path.join(base,'audit-chain-fix-20261008-signer-DRAFT01.json')));
let helper=fs.readFileSync(path.join(base,'audit-chain-fix-20261008-signer-native-readback01.cjs'),'utf8').replaceAll('policy-audit-service','iam-service').replaceAll('one_Audit','one_IAM');
const historical=`
if(mode==='historical'){
 const crypto=require('crypto'),{execFileSync}=require('child_process'),hash=x=>'sha256:'+crypto.createHash('sha256').update(x).digest('hex');
 assert.equal(p.sourceCommit,'${build.sourceCommit}');assert.equal(p.releaseConfig.digest,'${build.releaseConfig.digest}');
 assert.equal(p.releaseConfig.files.length,123);
 for(const e of p.releaseConfig.files){
  if(e.path==='runtime-values-selection'){assert.equal(e.sha256,hash('none'));continue;}
  assert(!e.path.includes('..')&&!e.path.startsWith('external/'));
  const bytes=execFileSync('git',['-C',p.repoRoot,'show',p.sourceCommit+':'+e.path],{maxBuffer:4*1024*1024});assert.equal(hash(bytes),e.sha256,'immutable config '+e.path);
 }
 assert.equal(hash(p.releaseConfig.files.map(e=>e.path+'='+e.sha256).join('\\n')),p.releaseConfig.digest);
 const signing=p.releaseConfig.files.find(e=>e.path==='cloudbuild.sign-image.yaml');assert.equal(signing.sha256,'sha256:f9fa3fed45a8d31d19f64a119b5c644e73fd227c3d257276d4f72c677864599b');
 console.log(JSON.stringify({historicalConfigQualified:true,digest:p.releaseConfig.digest,files:123,commit:p.sourceCommit,currentHeadRequired:false}));process.exit(0);
}
if(mode==='provenance'){
 const a=JSON.parse(fs.readFileSync(input)),items=a.provenance_summary.provenance.filter(x=>x.build?.inTotoSlsaProvenanceV1?.predicateType==='https://slsa.dev/provenance/v1');assert.equal(items.length,1);
 const s=items[0].build.inTotoSlsaProvenanceV1;assert.equal(a.image_summary.fully_qualified_digest,tag);assert.equal(s.subject[0].digest.sha256,tag.split('@sha256:')[1]);
 assert.equal(s.predicate.runDetails.metadata.invocationId,'https://cloudbuild.googleapis.com/v1/projects/veyviz-staging/locations/asia-south1/builds/${origin.jobId}');
 const git=s.predicate.buildDefinition.resolvedDependencies.filter(d=>d.uri==='git+https://github.com/accumenbridge/veyviz-mobile-app-v2.git');assert.equal(git.length,1);assert.equal(git[0].digest.gitCommit,p.sourceCommit);
 assert.equal(s.predicate.buildDefinition.internalParameters.systemSubstitutions.SERVICE_ACCOUNT,p.serviceAccount);
 const cfg=JSON.parse(Buffer.from(s.predicate.buildDefinition.externalParameters.buildConfig,'base64'));assert.equal(cfg.substitutions._RELEASE_CONFIG_DIGEST,p.releaseConfig.digest);
 console.log('authenticated_resolved_e26_SLSA_origin_PASS');process.exit(0);
}
`;
helper=helper.replace("const b=JSON.parse(fs.readFileSync(input));",()=>historical+"\nconst b=JSON.parse(fs.readFileSync(input));");
write('native-readback.cjs',helper);
let executor=fs.readFileSync(path.join(base,'audit-chain-fix-20261008-signer-executor01.ps1'),'utf8').replaceAll('Audit','IAM').replaceAll('audit','iam');
for(const [old,next] of [['53a72655beb41c7de64c52e8eaa9e12e93a9e23b',build.sourceCommit],['sha256:7a8572ac780ebce7a04a2277b4e870bf76ae40752f5e24cb13a1eb29d3e47bc3',build.releaseConfig.digest],['policy-iam-service','iam-service'],['sha256:cd8451928118cd3d698b192d08cc660d12c3639b8d2b380d118ee3946b5887c6',origin.soleImageDigest],['e49c603d-fe0b-41d4-ad35-ba417b3c496c',origin.jobId],['acceptance-policy-iam-order-53a72655b-20261008-build01',build.runId],['iam-order-initial-sign01','iam-bootstrap-initial-sign01']])executor=executor.replaceAll(old,next);
const begin=executor.indexOf('function Get-ActualIAMConfiguration('),end=executor.indexOf("$engine=",begin);
assert(begin>0&&end>begin);
executor=executor.slice(0,begin)+`function Get-ActualIAMConfiguration($Packet){
 $null=Native node @('--max-old-space-size=100',$Packet.nativeReadbackHelper.path,'historical',$Packet.buildAdmission.path,'unused','unused')
 $snapshot=Get-Content -LiteralPath $Packet.configSnapshot.path -Raw|ConvertFrom-Json
 return [pscustomobject]@{config=$snapshot;source=[pscustomobject]@{commit=$Packet.sourceCommit;clean=$true;historicalCleanAtBuildAdmission=$true}}
}
function Assert-SecurityContract($Packet){
 if($Packet.postTerminalCustody.requireActiveCriticalZero -ne $true -or $Packet.postTerminalCustody.requireNativeAll14StepsSuccess -ne $true -or $Packet.postTerminalCustody.requireNativeCosignVerifications -ne $true -or $Packet.postTerminalCustody.requireGenerationLockedGcsEvidence -ne $true -or $Packet.postTerminalCustody.maximumDatabaseAgeNanoseconds -ne 432000000000000 -or $Packet.postTerminalCustody.requireCompiledIamBootstrapQualification -ne $true){throw 'unchanged_security_expiry_compiled_custody_required'}
 $retained=Get-Content -LiteralPath $Packet.retainedAuditSecurity.path -Raw|ConvertFrom-Json
 if($retained.valid -ne $true -or $retained.security.criticalActive -ne 0 -or [DateTimeOffset]::Parse($retained.security.expiresAt) -le [DateTimeOffset]::UtcNow){throw 'retained_Audit_security_expired_or_invalid'}
}
`+executor.slice(end);
const builtExecutor=fs.readFileSync(path.join(base,'iam-bootstrap-build-20261008-r03-command.ps1'),'utf8');
const fbegin=builtExecutor.indexOf('function Assert-FreshMemory'),fend=builtExecutor.indexOf('function Native(',fbegin);
executor=executor.replace('function Native(',()=>builtExecutor.slice(fbegin,fend)+'function Native(');
executor=executor.replace('Assert-OneIAM $p','Assert-OneIAM $p\nAssert-SecurityContract $p');
executor=executor.replace('@($p.sourcePins)){if((Hash $pin.path)', '@($p.sourcePins)+@($p.evidencePins)){if((Hash $pin.path)');
executor=executor.replace('Assert-Origin $p $nativeBuild $registry',()=>"Assert-Origin $p $nativeBuild $registry\n$null=Native node @('--max-old-space-size=100',$p.nativeReadbackHelper.path,'provenance',$p.buildAdmission.path,$p.registryReadback.path,$p.record.imageRef)");
executor=executor.replace('Get-ActualIAMConfiguration $p.configCollector','Get-ActualIAMConfiguration $p');
executor=executor.replace(" $null=Native git @('-C',$repo,'fetch','--quiet','--prune','origin')",()=>" # e26 origin is immutable and source-pinned independently of any later executor HEAD.\n $null=Native git @('-C',$repo,'cat-file','-e',\"$($p.sourceCommit)^{commit}\")");
executor=executor.replace(' $null=New-Item -ItemType Directory -Path $attempt',()=>" $memory=Assert-FreshMemory\n $null=New-Item -ItemType Directory -Path $attempt -ErrorAction Stop\n $lease=[IO.File]::Open((Join-Path $attempt 'submission-once.lock'),[IO.FileMode]::CreateNew);$lease.Dispose()\n Write-New (Join-Path $attempt 'memory-guard.json') $memory");
executor=executor.replace(" if((Native git @('-C',$repo,'rev-parse','HEAD')) -cne $p.sourceCommit -or (Native git @('-C',$repo,'status','--porcelain=v1','--untracked-files=all'))){throw 'source_changed_before_submit'}",()=>" $null=Get-ActualIAMConfiguration $p\n Assert-SecurityContract $p\n Write-New (Join-Path $attempt 'memory-before-submit.json') (Assert-FreshMemory)");
executor=executor.replace('$oldSDK=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE','$oldSDK=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE;$oldContainerADC=$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS');
executor=executor.replace('$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$credentialPath',()=>"$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$credentialPath;$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS='true'");
executor=executor.replace('$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldSDK}',()=>'$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldSDK;$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS=$oldContainerADC}');
const submitBegin=executor.indexOf(' $submitted=Native gcloud.cmd $arguments'),submitEnd=executor.indexOf(' Write-New (Join-Path $attempt \'iam-service.submitted.json\')',submitBegin);
assert(submitBegin>0&&submitEnd>submitBegin);
executor=executor.slice(0,submitBegin)+` $submittedRaw=Native gcloud.cmd $arguments (Join-Path $attempt 'iam-service.native-submit.json')
 $jobId=Save-NativeId $submittedRaw $attempt
 $submitted=$submittedRaw|ConvertFrom-Json
`+executor.slice(submitEnd);
write('executor.ps1',executor);
const p={...prior,kind:'one-native-IAM-signing-root-review',scope:'ONE first-time new IAM signer only; retain all other37 and all prior jobs; no image builds or runtime effects',sourceCommit:build.sourceCommit,releaseConfigDigest:build.releaseConfig.digest,runId:build.runId,signingAttemptId:'iam-bootstrap-initial-sign01',record:{key:'iam-service',imageRef:origin.imageRef,sourceRevision:build.sourceCommit,releaseConfigDigest:build.releaseConfig.digest,originBuildId:origin.jobId,classification:'first-party',mirroredSource:'NONE'}};
p.buildAdmission=ref(path.join(base,'iam-bootstrap-build-20261008-r03-ROOT-ADMITTED01.json'));
p.nativeSubmission=ref(path.join(build.repoRoot,'artifacts/deploy/veyviz-staging-greenfield',build.runId,'submit-native.json'));
p.originBuild=ref(path.join(base,'iam-bootstrap-build-20261008-r03-origin-20261008T023355880Z.json'));
p.registryReadback=ref(path.join(base,'iam-bootstrap-build-20261008-r03-origin-artifact.json'));
p.configSnapshot=ref(path.join(base,'iam-bootstrap-build-20261008-r03-config.json'));
p.configCollector=ref(path.join(base,'iam-bootstrap-build-20261008-r03-collect.ps1'));
p.nativeReadbackHelper=ref(path.join(base,prefix+'-native-readback.cjs'));p.executor=ref(path.join(base,prefix+'-executor.ps1'));p.sourcePins=build.sourcePins;
p.retainedAuditSecurity=ref(path.join(base,'audit-chain-fix-20261008-native-security-component01.json'));
p.evidencePins=['iam-bootstrap-build-20261008-r03-origin-qualification.actual.json','iam-bootstrap-build-20261008-r03-origin-provenance.actual.json','iam-keycloak-posthook-source-qualification-20261008.actual.json','iam-reconcile-bootstrap-review-20261008/check.actual.json','IAM-Audit-current38-runtime-first-party-20261008-DRAFT01.json'].map(f=>ref(path.join(base,f)));
p.evidencePins.push(p.retainedAuditSecurity);
p.postTerminalCustody.evidencePrefix=`release-evidence/${p.runId}/continuations/${p.signingAttemptId}/iam-service`;
delete p.postTerminalCustody.requireActualCompiledAuditOwnerNativePg;
p.postTerminalCustody.maximumDatabaseAgeNanoseconds=432000000000000;p.postTerminalCustody.requireCompiledIamBootstrapQualification=true;
p.rootAuthorization='PENDING ROOT exact one new IAM signer packet/executor adoption; preparation only';
p.historicalImageOrigin={sourceCommit:build.sourceCommit,configDigest:build.releaseConfig.digest,immutableSnapshot:true,currentHeadNotRequired:true,nativeOriginProvenanceRequired:true};
p.retainedJobs={existingIam:'f88d7e2c-b04b-4387-875d-6d43059ee3e6',currentAudit:'71ec12ee-044d-4498-9d44-4fbb22c2fba5',resubmissionAllowed:false,other37SelectionMustRemainUnchanged:true};
p.compiledProof={actualImageInspected:false,componentAndAstOnly:true,nextSafePath:'ROOT-admitted bounded extraction of exact signed digest compiled files under available local resource lease; inspect decorators/entrypoint without Nest context startup first.'};
write('DRAFT.json',JSON.stringify(p,null,2)+'\n');
console.log(JSON.stringify({prepared:true,packet:ref(path.join(base,prefix+'-DRAFT.json')),executor:p.executor,nativeHelper:p.nativeReadbackHelper,source:p.sourceCommit,submissions:0}));
