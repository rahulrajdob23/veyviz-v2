import {assertComponentPrepared} from './component-selection.mjs';
import {readHistoricalPin,resolveHistoricalPath} from './resolve-historical-pin.mjs';
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';import {pathToFileURL} from 'node:url';
const repo=process.env.ROOT_CLOUD_REPOSITORY;
const dir=path.dirname(process.argv[2]);
const preparation=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));const packet=JSON.parse(readHistoricalPin(preparation.draft));
const out=preparation.privateOut+'/native-'+crypto.randomUUID();fs.mkdirSync(out,{mode:0o700});
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');const pin=p=>{const file=resolveHistoricalPath(p);return {path:file,sha256:hash(fs.readFileSync(file))};};
const write=(name,value)=>{const p=out+'/'+name;fs.writeFileSync(p,typeof value==='string'?value:JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});return p;};
const commands=[];
const native=(file,args,name)=>{const startedUtc=new Date().toISOString();let stdout;try{stdout=execFileSync(file,args,{cwd:repo,encoding:'utf8',timeout:60000,maxBuffer:64*1024*1024,windowsHide:true});}catch(error){write(name+'.failed.stdout',String(error.stdout??''));write(name+'.failed.stderr',String(error.stderr??''));throw Error('Native preparation failed; private diagnostics retained: '+out+'/'+name);}const p=write(name,stdout);commands.push({file,args,startedUtc,finishedUtc:new Date().toISOString(),exitCode:0,output:pin(p)});return p;};
const terraform=repo+'/deploy/terraform/envs/prod';
const reused=null; native('terraform',['-chdir='+terraform,'init','-backend-config=backend-veyviz-staging.hcl','-input=false','-reconfigure'],'terraform-init.stdout'); native('terraform',['-chdir='+terraform,'validate','-no-color'],'terraform-validate.stdout');
for(const [key,name] of [['helm_runtime_values','terraform-runtime.json'],['helm_media_runtime_values','terraform-media.json'],['tailscale_operator_runtime','tailscale-runtime.json']]){
 if(reused){const prior=reused.commands.find(c=>c.file==='terraform'&&c.args.at(-1)===key);assert(prior?.exitCode===0);const bytes=fs.readFileSync(prior.output.path);assert.equal(hash(bytes),prior.output.sha256);write(name,bytes.toString('utf8'));commands.push({kind:'retained-native-output-byte-reuse',key,original:prior,reusedAtUtc:new Date().toISOString(),output:pin(out+'/'+name)});}
 else native('terraform',['-chdir='+terraform,'output','-json',key],name);
}
native(process.execPath,[repo+'/tools/deploy/generate-terraform-helm-runtime-values.mjs','--input',out+'/terraform-runtime.json','--media-input',out+'/terraform-media.json','--out',out+'/terraform-runtime.values.yaml'],'runtime-generator.stdout');
const iteration=JSON.parse(readHistoricalPin(preparation.iteration));
native(process.execPath,[repo+'/tools/deploy/generate-helm-image-values.mjs','--build',resolveHistoricalPath(iteration.runtimeInputs.firstPartyBuild.path),'--external',resolveHistoricalPath(iteration.runtimeInputs.externalEvidence.path),'--registry','asia-south1-docker.pkg.dev/veyviz-staging/veyviz','--out',out+'/image-values.yaml'],'image-generator.stdout');
native(process.execPath,[repo+'/tools/deploy/generate-tailscale-image-values.mjs','--input',resolveHistoricalPath(iteration.runtimeInputs.externalEvidence.path),'--registry','asia-south1-docker.pkg.dev/veyviz-staging/veyviz','--out',out+'/tailscale-image-values.yaml'],'tail-image-generator.stdout');
native(process.execPath,[repo+'/tools/deploy/generate-tailscale-runtime-values.mjs','--input',out+'/tailscale-runtime.json','--out',out+'/tailscale-runtime.values.yaml','--project','veyviz-staging','--secret-prefix','veyviz-staging-premium-cell'],'tail-runtime-generator.stdout');
// This provisional overlay only prepares native bytes. Final custody re-derives and checks it through the canonical checker.
const {resources,resourceHash}=await import(pathToFileURL(repo+'/tools/deploy/assert-reviewed-runtime-custody.mjs'));
const {buildImageSigningManifest}=await import(pathToFileURL(repo+'/tools/deploy/generate-image-signing-manifest.mjs'));
const inputs=Object.fromEntries(Object.entries(iteration.runtimeInputs).map(([k,p])=>[k,JSON.parse(readHistoricalPin(p))]));
const manifest=buildImageSigningManifest(inputs);assert(manifest.valid);
assert(['held-reports-source-admitted-native-render-pending','component-runtime-source-admitted-native-render-pending'].includes(preparation.kind));
await assertComponentPrepared(preparation,packet,iteration);
const live=JSON.parse(readHistoricalPin(packet.hub.values));
const readSelected=p=>{const bytes=readHistoricalPin(p);return JSON.parse(bytes);};
const selectedPath=write('selected-image-values.json',readSelected(preparation.selectedOverlay));
const tailSelectedPath=write('retained-tailscale-image-values.json',readSelected(preparation.selectedTailOverlay));
const hub=['template',packet.release,packet.chart.path,'--dry-run=server','--is-upgrade','--namespace',packet.namespace,'--values',packet.chart.path+'/values.yaml','--values',packet.chart.path+'/veyviz-staging-premium-shared-cost.yaml','--values',packet.runtimeValues.path,'--values',out+'/terraform-runtime.values.yaml','--values',out+'/image-values.yaml','--values',selectedPath,'--set-string','machineIngress.turnTcpProxy.reconcileNonce='+packet.turnReconcileNonce,'--set-string','tenancy.operatorAssertionActiveKid='+live.tenancy.operatorAssertionActiveKid,'--set-string','mongodb.auth.phase=enforced','--set-string','mongodb.networkPolicy.mode=clients','--set-string','mongodb.auth.rolloutNonce='+packet.mongoRolloutNonce];
const tailscale=['template','tailscale-operator',repo+'/deploy/helm/tailscale-operator','--dry-run=server','--is-upgrade','--namespace','tailscale','--values',repo+'/deploy/helm/tailscale-operator/values.yaml','--values',out+'/tailscale-image-values.yaml','--values',out+'/tailscale-runtime.values.yaml','--values',tailSelectedPath];
const argumentsPath=write('native-render-arguments.json',{hub,tailscale});
const hubPath=native('helm',hub,'hub-candidate.yaml');const tailPath=native('helm',tailscale,'tailscale-candidate.yaml');
const result={kind:'focused-native-render-preparation-only',atUtc:new Date().toISOString(),preparation:pin(process.argv[2]),outputDirectory:out,renderArguments:pin(argumentsPath),hubCandidate:pin(hubPath),tailscaleCandidate:pin(tailPath),hubResourceSHA256:resourceHash(fs.readFileSync(hubPath,'utf8')),tailscaleResourceSHA256:resourceHash(fs.readFileSync(tailPath,'utf8')),selectedOverlay:pin(selectedPath),selectedTailOverlay:pin(tailSelectedPath),commands,runtimeWrites:0,familyClosures:0,accepted:false};const receipt=dir+'/native-render-preparation-'+path.basename(out)+'.actual.json';fs.writeFileSync(receipt,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({receipt,commands:commands.length,hubResourceSHA256:result.hubResourceSHA256,accepted:false}));
