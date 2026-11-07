// Fixed private diagnostics for the reviewed effect packet; not an admission.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {sealOriginals} from '/workspace/tools/deploy/cloud-runtime/seal-runtime-originals.mjs';

const build=process.env.BUILD_ID;
assert.match(build??'',/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
const control=`/run/veyviz-private/i5-control-${build}`, bootstrap=`/run/veyviz-private/bootstrap-final-${build}`;
const capture=`/run/veyviz-private/capture-${build}`, proof=`/run/veyviz-private/capture-proof-${build}`, diagnostics=`/run/veyviz-private/capture-effect-diagnostics-${build}`;
const regular=p=>{const s=fs.lstatSync(p);assert(s.isFile()&&!s.isSymbolicLink());};
for(const p of [control,capture,proof]){const s=fs.lstatSync(p);assert(s.isDirectory()&&!s.isSymbolicLink());}
regular(`${control}/owner`);assert.equal(fs.readFileSync(`${control}/owner`,'utf8'),build);
fs.mkdirSync(diagnostics,{mode:0o700});fs.writeFileSync(`${diagnostics}/owner`,build,{mode:0o600,flag:'wx'});
const names=['effect-admission.json','effect-intent.json','capture.stdout.private','capture.stderr.private','input-stage.stdout.private','input-stage.stderr.private','effect.stdout.private.log','effect.stderr.private.log','on-reconciliation.private.jsonl','on.stdout.private.log','on.stderr.private.log','off.stdout.private.log','off.stderr.private.log','evidence-request.stderr.private.log','evidence-collect.stderr.private.log','inflight-error.private.log','final-capture-error.private.log','producer-request.pre.original.json','producer-provider.pre.private.json','current-request-proof.private.json','capture-seal-ref.private.json','capture.sealed.json'];
function copyIfPresent(source,target){let s;try{s=fs.lstatSync(source);}catch(e){if(e.code==='ENOENT')return;throw e;}assert(s.isFile()&&!s.isSymbolicLink()&&s.size<=32*1024*1024);fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL);fs.chmodSync(target,0o600);}
for(const name of names)copyIfPresent(`${control}/${name}`,`${diagnostics}/control-${name}`);
if(fs.existsSync(bootstrap)){
 const s=fs.lstatSync(bootstrap);assert(s.isDirectory()&&!s.isSymbolicLink());
 regular(`${bootstrap}/owner`);assert.equal(fs.readFileSync(`${bootstrap}/owner`,'utf8'),build);
 for(const name of ['credentials','context','history.before.json','values.before.json','manifest.before.yaml','hooks.before.yaml','workloads.before.json','runtime.before.private.json','helm-secret','history.after.json'])copyIfPresent(`${bootstrap}/${name}.stderr.private`,`${diagnostics}/final-${name}.stderr.private`);
}
const publicKey=fs.readFileSync('/workspace/retention-public.pem','utf8');assert.equal(crypto.createHash('sha256').update(publicKey).digest('hex'),'160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c');
const attempt=`stg133-20261010-${build}`;
const diagnosticRoots=[diagnostics];
for(const root of [`/run/veyviz-private/capture-final-${build}`,`/run/veyviz-private/capture-final-proof-${build}`]){
 if(!fs.existsSync(root))continue;
 const s=fs.lstatSync(root);assert(s.isDirectory()&&!s.isSymbolicLink());
 assert(fs.existsSync(bootstrap));regular(`${bootstrap}/owner`);assert.equal(fs.readFileSync(`${bootstrap}/owner`,'utf8'),build);
 diagnosticRoots.push(root);
}
for(const [name,roots] of [['initial',[capture,proof]],['diagnostics',diagnosticRoots]]){
 const value=sealOriginals({roots,publicKey,buildId:build,attempt});
 fs.writeFileSync(`/workspace/artifacts/i5-current-effect-${name}.sealed.json`,JSON.stringify(value),{mode:0o600,flag:'wx'});
}
