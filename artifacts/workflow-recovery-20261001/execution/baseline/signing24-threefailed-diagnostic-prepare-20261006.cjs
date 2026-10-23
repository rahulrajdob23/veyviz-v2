const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{createRequire}=require('node:module');
const repo='C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2',leaf=__dirname;
const yaml=createRequire(repo+'/tools/deploy/signing-validator-native-20261006.cjs')('js-yaml');
const read=p=>JSON.parse(fs.readFileSync(p)),hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),pin=p=>({path:p,sha256:hash(p)});
const canonicalPath=repo+'/cloudbuild.sign-image.yaml';assert.equal(hash(canonicalPath),'f9fa3fed45a8d31d19f64a119b5c644e73fd227c3d257276d4f72c677864599b');
const source=yaml.load(fs.readFileSync(canonicalPath,'utf8'));
const keys=['redis-publisher-bridge','recordings-service','legal-service'];
const ids=['generate-image-sbom','write-vulnerability-policy','scan-image-vulnerabilities','export-vulnerability-evidence'];
const clones=new Map(ids.map(id=>[id,source.steps.find(s=>s.id===id)]));assert([...clones.values()].every(Boolean));
const steps=[],inputs=[];let previous='-';
for(const key of keys){
 const nativePath=path.join(leaf,'signing24-threefailed-'+key+'-actual-20261006.describe.json'),native=read(nativePath);
 assert.equal(native.status,'FAILURE');assert.equal(native.substitutions._IMAGE_CLASSIFICATION,'first-party');assert(/@sha256:[a-f0-9]{64}$/.test(native.substitutions._IMAGE_REF));
 const sbom='/workspace/'+key+'.sbom.cdx.json',policy='/workspace/'+key+'.grype-policy.yaml',report='/workspace/'+key+'.vulnerabilities.json';
 const substitutions={...source.substitutions,_IMAGE_REF:native.substitutions._IMAGE_REF,_IMAGE_CLASSIFICATION:'first-party',_SBOM_PREDICATE:sbom,_VULNERABILITY_POLICY:policy,_VULNERABILITY_REPORT:report,_EVIDENCE_BUCKET:'veyviz-staging-release-evidence',_EVIDENCE_PREFIX:'diagnostics/signing24-threefailed-20261006/${BUILD_ID}/'+key};
 const resolve=v=>typeof v==='string'?v.replace(/\$\{(_[A-Z_]+)\}/g,(m,k)=>substitutions[k]??m):Array.isArray(v)?v.map(resolve):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,resolve(x)])):v;
 for(const id of ids){
   const step=resolve(structuredClone(clones.get(id)));step.id=key+'.'+id;step.waitFor=[previous];
   if(id==='scan-image-vulnerabilities') {step.allowExitCodes=[2];assert.equal(step.args.slice(-2).join(' '),'--fail-on critical');}
   steps.push(step);previous=step.id;
 }
 assert.equal(steps.at(-3).args[1],clones.get('write-vulnerability-policy').args[1]);
 inputs.push({key,imageRef:substitutions._IMAGE_REF,originalFailedBuildId:native.id,nativeFailure:pin(nativePath),reportUri:'gs://'+substitutions._EVIDENCE_BUCKET+'/'+substitutions._EVIDENCE_PREFIX+'/image-vulnerabilities.json'});
}
steps.push({id:'diagnostic-only-final-refusal',name:source.substitutions._NODE_IMAGE,waitFor:[previous],entrypoint:'node',args:['-e',"console.error('Diagnostic reports exported. This job is not release signing or acceptance.'); process.exitCode=2;"]});
const config={steps,serviceAccount:'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com',options:structuredClone(source.options),timeout:'1200s',tags:['diagnostic-only','signing-three-critical-failures']};
assert.equal(config.steps.length,13);assert.equal(config.steps.filter(s=>s.allowExitCodes).length,3);assert(config.steps.every(s=>!s.id.includes('cosign')));assert.equal(config.steps.at(-1).allowExitCodes,undefined);
const configPath=path.join(leaf,'signing24-threefailed-diagnostic-DRAFT-20261006.cloudbuild.json');fs.writeFileSync(configPath,JSON.stringify(config,null,2)+'\n',{flag:'wx'});
const packet={schema:1,kind:'diagnostic-only-three-native-failed-images',rootReviewed:false,submissionReady:false,canonicalSigningConfig:pin(canonicalPath),diagnosticConfig:pin(configPath),preparer:pin(__filename),originalReportLookup:{stdout:pin(path.join(leaf,'signing24-threefailed-original-report-lookup02-actual-20261006.stdout.txt')),stderr:pin(path.join(leaf,'signing24-threefailed-original-report-lookup02-actual-20261006.stderr.txt')),nativeExit:1,requestedExactObjects:6,matchedObjects:0},project:'veyviz-staging',region:'asia-south1',serviceAccount:config.serviceAccount,images:inputs,pinnedTools:{syft:source.substitutions._SYFT_IMAGE,grype:source.substitutions._GRYPE_IMAGE,node:source.substitutions._NODE_IMAGE,cloudSdk:source.substitutions._CLOUD_SDK_IMAGE},canonicalPolicyCodeUnchanged:true,canonicalScannerArgumentsUnchangedExceptPerImagePaths:true,allowedScannerExitCodes:[2],scannerFailuresRemainNativeFailures:true,finalJobExitCode:2,releaseAcceptance:false,signingSteps:0,newImagesBuilt:0,expectedJobs:1,createOnlyReportObjects:3,sbomUploads:0,remoteCalls:0,submissions:0,officialAllowExitCodesContract:'https://docs.cloud.google.com/build/docs/build-config-file-schema#allowexitcodes'};
const out=path.join(leaf,'signing24-threefailed-diagnostic-root-review-DRAFT-20261006.json');fs.writeFileSync(out,JSON.stringify(packet,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({packet:pin(out),config:pin(configPath),steps:13,images:3,policyUnchanged:true,submissions:0}));
