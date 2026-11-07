// Cloud-only owned filesystem fixtures; every gcloud operation is intercepted.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';

const parent='/run/veyviz-private',artifacts='/workspace/artifacts',source='/workspace/tools/deploy/i5-original17';
const prefixes=['capture-','capture-proof-','bootstrap-','i5-control-','i5-current-prerequisite-','capture-final-','capture-final-proof-','bootstrap-final-','capture-effect-diagnostics-'];
const sealed=['initial','diagnostics'].map(name=>`${artifacts}/i5-current-effect-${name}.sealed.json`);
const shim=`#!/usr/bin/env python3
import json,os,pathlib,sys
args=sys.argv[1:];root=pathlib.Path(os.environ['I5_ASSET_MOCK_REMOTE']);prefix=os.environ['I5_ASSET_MOCK_PREFIX'];allowed=json.loads(os.environ['I5_ASSET_MOCK_NAMES'])
def target(uri):
 if not uri.startswith(prefix):raise SystemExit('GCS_SCOPE_REFUSED')
 name=uri[len(prefix):].split('#')[0]
 if name not in allowed:raise SystemExit('GCS_SCOPE_REFUSED')
 return root/name
if args[:2]==['storage','cp']:
 if '--if-generation-match=0' not in args:raise SystemExit('GCS_CREATE_ONLY_REQUIRED')
 uri=next(x for x in args if x.startswith('gs://'));source=pathlib.Path(args[args.index(uri)-1]);dest=target(uri)
 try:
  dest.parent.mkdir(parents=True,exist_ok=True)
  with dest.open('xb') as stream:stream.write(source.read_bytes())
 except FileExistsError:raise SystemExit('GCS_PRECONDITION_FAILED')
elif args[:2]==['builds','describe']:
 if args[2]!=os.environ['BUILD_ID'] or '--region=asia-south1' not in args or '--project=veyviz-staging' not in args:raise SystemExit('PROVIDER_SCOPE_REFUSED')
 print(json.dumps({'id':os.environ['BUILD_ID'],'status':'WORKING','tags':json.loads(os.environ['I5_ASSET_MOCK_TAGS'])}))
elif args[:3]==['storage','objects','describe']:
 dest=target(args[3])
 if not dest.is_file():raise SystemExit('GCS_OBJECT_NOT_FOUND')
 uri=args[3].split('#')[0];bucket,name=uri[5:].split('/',1)
 print(json.dumps({'generation':'1','size':dest.stat().st_size,'bucket':bucket,'name':name}))
elif args[:2]==['storage','cat']:
 if not args[2].endswith('#1'):raise SystemExit('GCS_GENERATION_REQUIRED')
 dest=target(args[2])
 if not dest.is_file():raise SystemExit('GCS_OBJECT_NOT_FOUND')
 sys.stdout.buffer.write(dest.read_bytes())
else:raise SystemExit('GCS_COMMAND_REFUSED')
`;

function fixture(fn){
 fs.mkdirSync(parent,{recursive:true,mode:0o700});fs.mkdirSync(artifacts,{recursive:true,mode:0o700});
 for(const file of sealed)assert(!fs.existsSync(file),'Refuse pre-existing seal');
 const build=crypto.randomUUID(),run='i5-prerequisite-'+crypto.randomUUID().replaceAll('-','');
 const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'i5-owned-assets-')),remote=path.join(temporary,'remote'),bin=path.join(temporary,'bin');
 fs.mkdirSync(remote);fs.mkdirSync(bin);fs.writeFileSync(path.join(bin,'gcloud'),shim,{mode:0o700,flag:'wx'});
 const roots=prefixes.map(prefix=>path.join(parent,prefix+build));
 for(const prefix of ['capture-','capture-proof-','i5-control-'])fs.mkdirSync(path.join(parent,prefix+build),{mode:0o700});
 const control=path.join(parent,'i5-control-'+build),capture=path.join(parent,'capture-'+build),proof=path.join(parent,'capture-proof-'+build);
 fs.writeFileSync(path.join(control,'owner'),build,{flag:'wx'});
 fs.writeFileSync(path.join(capture,'member.json'),JSON.stringify({sourceFixtureOnly:true,member:'capture'})+'\n',{flag:'wx'});
 fs.writeFileSync(path.join(proof,'proof.json'),JSON.stringify({sourceFixtureOnly:true,member:'proof'})+'\n',{flag:'wx'});
 const sentinel=path.join(parent,'unrelated-fixture-'+build);fs.mkdirSync(sentinel);fs.writeFileSync(path.join(sentinel,'keep'),'unchanged');
 const prefix=`gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/${run}/`,hash=raw=>crypto.createHash('sha256').update(raw).digest('hex');
 const names=['effect-admission.json','expected-indexes.json','diagnostics-initial.sealed.json','diagnostics-diagnostics.sealed.json'];
 function remoteFile(name,raw){names.includes(name)||names.push(name);const file=path.join(remote,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,raw,{flag:'wx'});return {uri:prefix+name,generation:'1',sha256:hash(raw),bytes:raw.length};}
 const expectedIndex=remoteFile('expected-indexes.json',Buffer.from(JSON.stringify({kind:'i5-current-index-readback-v1',sourceFixtureOnly:true,indexes:[]})));
 const priorRequests=Array.from({length:3},()=>{const providerId=crypto.randomUUID();return {providerId,reference:remoteFile(`prior-requests/${providerId}.json`,Buffer.from(JSON.stringify({sourceFixtureOnly:true,providerId})))};});
 const admission={kind:'i5-current-prerequisite-effect-admission-v1',source:{revision:'d883952775185cbf7fe4e1a7c7c6d35e4c5eb604',tree:'7b99dfde9a173445b5c98cc58cb6831faef9477d'},runId:run,lease:{id:crypto.randomUUID(),expiresAtUtc:new Date(Date.now()+4*3600000).toISOString(),minimumRemainingSeconds:4470,onTimeoutSeconds:1800,offRecoveryTimeoutSeconds:1800,captureSealReserveSeconds:600},baseline:{revision:262,releaseSha256:'1'.repeat(64),valuesSha256:'1'.repeat(64),manifestSha256:'1'.repeat(64),hooksSha256:'1'.repeat(64),workloadsStableSha256:'1'.repeat(64),runtimeStableSha256:'1'.repeat(64)},prepared:{planTemplateSha256:'2'.repeat(64),expectedJobsTemplateSha256:'2'.repeat(64)},imageBindingSha256:'9414b2f5ca04a9d23430966e3017b99c1377753151e41f9f69d2d1c4efc0bf31',audit:{sourceSha256:'7ebd762c4cbfe32c4fd67eacecbaeeb8ccc639f751ca7bfa665f260d56112bba'},priorQualifications:priorRequests.map(row=>({providerId:row.providerId,requestSha256:row.reference.sha256,sourceRevision:'a'.repeat(40)})),producerRequestUri:prefix+'request.json',expectedIndexReadback:expectedIndex};
 const admissionRef=remoteFile('effect-admission.json',Buffer.from(JSON.stringify(admission)));
 const descriptor={admission:admissionRef,expectedIndex,priorRequests};
 const env={...process.env,BUILD_ID:build,I5_RUN_ID:run,I5_ASSET_MOCK_REMOTE:remote,I5_ASSET_MOCK_PREFIX:prefix,I5_ASSET_MOCK_NAMES:JSON.stringify(names),I5_ASSET_MOCK_TAGS:JSON.stringify(['i5-current-prerequisite-producer',run]),I5_INPUT_DESCRIPTOR_BASE64:Buffer.from(JSON.stringify(descriptor)).toString('base64'),I5_CURRENT_EFFECT_ADMISSION_SHA256:admissionRef.sha256,SOURCE_TREE:admission.source.tree,I5_CURRENT_EXPECTED_INDEX_SHA256:expectedIndex.sha256,I5_CURRENT_EXPECTED_JOBS_TEMPLATE_SHA256:admission.prepared.expectedJobsTemplateSha256,PATH:bin+path.delimiter+process.env.PATH};
 const execute=(name,shell=false)=>spawnSync(shell?'bash':process.execPath,[path.join(source,name)],{env,encoding:'utf8',timeout:30000,maxBuffer:1024*1024});
 const input=()=>spawnSync('python3',[path.join(source,'current-producer-input-stage.py')],{env,encoding:'utf8',timeout:30000,maxBuffer:1024*1024});
 const pass=result=>assert.equal(result.status,0,`Fixture command failed: ${result.stderr}`);
 const prepare=()=>{pass(input());assert.equal(hash(fs.readFileSync(path.join(control,'image-binding.json'))),admission.imageBindingSha256);pass(execute('current-producer-diagnostic-seal.mjs'));pass(execute('current-producer-retain.sh',true));};
 const reject=(result,code)=>{assert.notEqual(result.status,0);assert.match(result.stderr,new RegExp(code));assert(fs.existsSync(control));assert(fs.existsSync(capture));assert(fs.existsSync(proof));};
 try{fn({build,control,capture,proof,remote,roots,prepare,execute,pass,reject,input,env,descriptor});assert.equal(fs.readFileSync(path.join(sentinel,'keep'),'utf8'),'unchanged');}
 finally{
  // Only this test's generated identifiers may be removed by fixture teardown.
  for(const root of roots)if(fs.existsSync(root)){assert.equal(path.dirname(root),parent);assert(path.basename(root).endsWith(build));assert(!fs.lstatSync(root).isSymbolicLink());fs.rmSync(root,{recursive:true});}
  for(const file of sealed)if(fs.existsSync(file)){const envelope=JSON.parse(fs.readFileSync(file));assert.equal(envelope.buildId,build);assert.equal(envelope.accepted,false);fs.unlinkSync(file);}
  fs.rmSync(sentinel,{recursive:true});fs.rmSync(temporary,{recursive:true});
 }
}
function normal(){fixture(f=>{f.prepare();f.pass(f.execute('current-producer-retain-clean.mjs'));for(const root of f.roots)assert(!fs.existsSync(root));});}

test('actual immutable input staging, seal, retention and cleanup preserve unrelated files',normal);
test('valid first: changed immutable input bytes cannot stage an admission',()=>{
 normal();fixture(f=>{fs.appendFileSync(path.join(f.remote,'expected-indexes.json'),' ');f.reject(f.input(),'I5_INPUT_METADATA');assert(!fs.existsSync(path.join(f.control,'effect-admission.json')));});
 for(const [key,code]of [['SOURCE_TREE','I5_INPUT_SOURCE_TREE_BINDING'],['I5_CURRENT_EXPECTED_INDEX_SHA256','I5_INPUT_EXPECTED_INDEX_BINDING'],['I5_CURRENT_EXPECTED_JOBS_TEMPLATE_SHA256','I5_INPUT_EXPECTED_JOBS_BINDING']])fixture(f=>{f.env[key]='0'.repeat(64);f.reject(f.input(),code);assert(!fs.existsSync(path.join(f.control,'effect-admission.json')));});
});
test('valid first: an actual provider missing its run tag cannot stage an admission',()=>{
 normal();fixture(f=>{f.env.I5_ASSET_MOCK_TAGS=JSON.stringify(['i5-current-prerequisite-producer']);f.reject(f.input(),'I5_INPUT_PROVIDER_TAGS_CHANGED');assert(!fs.existsSync(path.join(f.control,'effect-admission.json')));});
});
test('valid first: changed retained inventory prevents every private deletion',()=>{
 normal();fixture(f=>{f.prepare();fs.appendFileSync(path.join(f.capture,'member.json'),'changed');f.reject(f.execute('current-producer-retain-clean.mjs'),'I5_CURRENT_CLEANUP_INVENTORY_CHANGED');});
});
test('valid first: duplicate upload and missing remote seal cannot authorize cleanup',()=>{
 normal();fixture(f=>{f.prepare();const before=fs.readFileSync(path.join(f.remote,'diagnostics-initial.sealed.json'));const duplicate=f.execute('current-producer-retain.sh',true);assert.notEqual(duplicate.status,0);assert.match(duplicate.stderr,/GCS_PRECONDITION_FAILED/);assert.deepEqual(fs.readFileSync(path.join(f.remote,'diagnostics-initial.sealed.json')),before);fs.unlinkSync(path.join(f.remote,'diagnostics-diagnostics.sealed.json'));f.reject(f.execute('current-producer-retain-clean.mjs'),'GCS_OBJECT_NOT_FOUND');});
});
test('valid first: a foreign control owner cannot delete retained private roots',()=>{
 normal();fixture(f=>{f.prepare();fs.writeFileSync(path.join(f.control,'owner'),crypto.randomUUID());f.reject(f.execute('current-producer-retain-clean.mjs'),'I5_CURRENT_CLEANUP_OWNER_CHANGED');});
});
test('valid first: an empty final root without its bootstrap owner remains held',()=>{
 normal();fixture(f=>{f.prepare();fs.mkdirSync(path.join(parent,'capture-final-'+f.build));f.reject(f.execute('current-producer-retain-clean.mjs'),'I5_CURRENT_CLEANUP_FINAL_OWNER_REQUIRED');});
});
