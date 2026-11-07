// Retention readback and owned private cleanup; caller uploads both seals first.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const build=process.env.BUILD_ID,run=process.env.I5_RUN_ID;
assert.match(build??'',/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
assert.match(run??'',/^i5-prerequisite-[a-f0-9]{32}$/);
const parent='/run/veyviz-private',control=`${parent}/i5-control-${build}`,bootstrap=`${parent}/bootstrap-final-${build}`,diag=`${parent}/capture-effect-diagnostics-${build}`;
const regular=(p,code='I5_CURRENT_CLEANUP_INVENTORY_CHANGED')=>{let s;try{s=fs.lstatSync(p);}catch{throw new Error(code);}assert(s.isFile()&&!s.isSymbolicLink(),code);};
const directory=(p,code='I5_CURRENT_CLEANUP_INVENTORY_CHANGED')=>{let s;try{s=fs.lstatSync(p);}catch{throw new Error(code);}assert(s.isDirectory()&&!s.isSymbolicLink(),code);};
const present=p=>{try{fs.lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
directory(control,'I5_CURRENT_CLEANUP_OWNER_CHANGED');regular(`${control}/owner`,'I5_CURRENT_CLEANUP_OWNER_CHANGED');assert.equal(fs.readFileSync(`${control}/owner`,'utf8'),build,'I5_CURRENT_CLEANUP_OWNER_CHANGED');
directory(diag,'I5_CURRENT_CLEANUP_OWNER_CHANGED');regular(`${diag}/owner`,'I5_CURRENT_CLEANUP_OWNER_CHANGED');assert.equal(fs.readFileSync(`${diag}/owner`,'utf8'),build,'I5_CURRENT_CLEANUP_OWNER_CHANGED');
const base=`gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/${run}/`;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
for(const name of ['initial','diagnostics']){
 const local=`/workspace/artifacts/i5-current-effect-${name}.sealed.json`;regular(local);const raw=fs.readFileSync(local),envelope=JSON.parse(raw);
 assert.equal(envelope.kind,'canonical-cloud-runtime-sealed-originals-v1');assert.equal(envelope.buildId,build);assert.equal(envelope.attempt,`stg133-20261010-${build}`);assert.equal(envelope.accepted,false);assert.equal(envelope.publicKeySHA256,'160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c');
 const allowed=name==='initial'?[`${parent}/capture-${build}`,`${parent}/capture-proof-${build}`]:[diag,`${parent}/capture-final-${build}`,`${parent}/capture-final-proof-${build}`];
 assert(Array.isArray(envelope.inventory)&&envelope.inventory.length>0);const seen=new Set();
 for(const row of envelope.inventory){assert(allowed.includes(row.root)&&typeof row.relative==='string'&&!row.relative.includes('..')&&!row.relative.startsWith('/')&&/^[a-f0-9]{64}$/.test(row.sha256)&&Number.isSafeInteger(row.bytes)&&row.bytes>=0);const id=row.root+'\0'+row.relative;assert(!seen.has(id));seen.add(id);}
 const actual=[];
 function walk(dir,root){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const full=path.join(dir,entry.name);assert(!entry.isSymbolicLink());if(entry.isDirectory()){walk(full,root);continue;}assert(entry.isFile());if(entry.name==='runtime.private.json'||/\.(value|token|pem|key)$/.test(entry.name)||/credential|access-token|refresh-token/i.test(entry.name))continue;const bytes=fs.readFileSync(full);actual.push({root,relative:path.relative(root,full),sha256:hash(bytes),bytes:bytes.length});}}
 for(const root of allowed)if(present(root)){directory(root);walk(root,root);}
 const order=x=>x.slice().sort((a,b)=>(a.root+'\0'+a.relative).localeCompare(b.root+'\0'+b.relative));
 assert.deepEqual(order(actual),order(envelope.inventory),'I5_CURRENT_CLEANUP_INVENTORY_CHANGED');
 const uri=base+`diagnostics-${name}.sealed.json`,meta=JSON.parse(execFileSync('gcloud',['storage','objects','describe',uri,'--format=json','--project=veyviz-staging'],{maxBuffer:1024*1024}));
 const generation=String(meta.generation);assert.match(generation,/^[1-9][0-9]*$/);assert.equal(Number(meta.size),raw.length);
 const remote=execFileSync('gcloud',['storage','cat',`${uri}#${generation}`,'--project=veyviz-staging'],{maxBuffer:256*1024*1024});assert.equal(hash(remote),hash(raw),'I5_EFFECT_CLEANUP_REMOTE_HASH');
}
if(present(`${control}/capture-seal-ref.private.json`)){
 regular(`${control}/capture-seal-ref.private.json`);regular(`${control}/capture.sealed.json`);
 const ref=JSON.parse(fs.readFileSync(`${control}/capture-seal-ref.private.json`)),raw=fs.readFileSync(`${control}/capture.sealed.json`);
 assert.deepEqual(Object.keys(ref).sort(),['bytes','generation','sha256','uri']);assert.equal(ref.uri,base+'capture.json');assert.match(ref.generation,/^[1-9][0-9]*$/);assert.equal(ref.bytes,raw.length);assert.equal(ref.sha256,hash(raw));
 const remote=execFileSync('gcloud',['storage','cat',`${ref.uri}#${ref.generation}`,'--project=veyviz-staging'],{maxBuffer:256*1024*1024});assert.equal(hash(remote),ref.sha256,'I5_EFFECT_CLEANUP_REMOTE_HASH');
}
const prefixes=['capture-','capture-proof-','bootstrap-','i5-control-','i5-current-prerequisite-','capture-final-','capture-final-proof-','bootstrap-final-','capture-effect-diagnostics-'];
for(const prefix of prefixes){const target=parent+'/'+prefix+build;if(present(target))directory(target);}
if(present(bootstrap)){regular(`${bootstrap}/owner`,'I5_CURRENT_CLEANUP_FINAL_OWNER_REQUIRED');assert.equal(fs.readFileSync(`${bootstrap}/owner`,'utf8'),build,'I5_CURRENT_CLEANUP_FINAL_OWNER_REQUIRED');}
else assert(!present(`${parent}/capture-final-${build}`)&&!present(`${parent}/capture-final-proof-${build}`),'I5_CURRENT_CLEANUP_FINAL_OWNER_REQUIRED');
for(const prefix of prefixes){const target=parent+'/'+prefix+build;if(present(target))fs.rmSync(target,{recursive:true});assert(!present(target));}
process.stdout.write(JSON.stringify({kind:'i5-current-effect-private-cleanup-v1',retained:true,cleaned:true})+'\n');
