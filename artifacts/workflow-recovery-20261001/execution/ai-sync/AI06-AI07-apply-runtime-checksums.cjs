'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),D=require('diff');
const root=process.cwd(),dir=__dirname,sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const review=JSON.parse(fs.readFileSync(path.join(dir,'AI06-AI07-runtime-checksum-review.json'),'utf8'));
const first=JSON.parse(fs.readFileSync(path.join(dir,'AI06-AI07-runtime-wiring-source-freeze.json'),'utf8'));
const custody=path.join(dir,'validator-runtime-checksum-source-before');fs.mkdirSync(custody,{recursive:true});
const changed=[];let patch='';
for(const profile of review.result){
 const file=`deploy/helm/veyviz-hub/templates/runtime-bundle${profile.profile==='default'?'':'-cost-cell'}.yaml`;
 const before=fs.readFileSync(file),initial=first.files.find(row=>row.file===file);assert.equal(sha(before),initial.afterSha256);
 const saved=path.join(custody,file.replaceAll('/','__'));assert(!fs.existsSync(saved));fs.writeFileSync(saved,before);
 let after=before.toString('utf8');
 const distinct=[...new Map(profile.rows.map(row=>[row.before,row.after])).entries()];
 assert.equal(distinct.length,4);
 let replacements=0;
 for(const [old,value]of distinct){assert(old!==value);const occurrences=after.split(old).length-1;assert(occurrences===1||occurrences===2);replacements+=occurrences;after=after.replaceAll(old,value);}
 assert.equal(replacements,6);fs.writeFileSync(file,after);
 const fragment=D.createTwoFilesPatch('a/'+file,'b/'+file,before.toString('utf8'),after,'','',{context:3});patch+=fragment;
 assert.equal(D.applyPatch(after,D.createTwoFilesPatch('a/'+file,'b/'+file,after,before.toString('utf8'),'','',{context:3})),before.toString('utf8'));
 changed.push({file,before:path.relative(root,saved).replaceAll('\\','/'),beforeSha256:sha(before),afterSha256:sha(after),replacements});
}
const allOriginal=first.files.map(row=>{const current=fs.readFileSync(row.file,'utf8'),original=fs.readFileSync(row.before,'utf8');const reverse=D.createTwoFilesPatch('a/'+row.file,'b/'+row.file,current,original,'','',{context:3});assert.equal(D.applyPatch(current,reverse),original);return {...row,currentSha256:sha(current),exactFirstOriginalReverse:true};});
fs.writeFileSync(path.join(dir,'AI06-AI07-runtime-checksums-stage2.patch'),patch);
fs.writeFileSync(path.join(dir,'AI06-AI07-runtime-checksums-stage2-source-freeze.json'),JSON.stringify({capturedAt:new Date().toISOString(),stage:'checksum-only',files:changed,all14OriginalReversal:allOriginal,patchSha256:sha(patch),limits:'Only exact generator dependency checksums; no broad regeneration, apply or runtime mutation.'},null,2)+'\n');
const originalScript=fs.readFileSync(path.join(dir,'AI06-AI07-runtime-checksum-review.mjs'),'utf8');
const verify=originalScript.replace("line===old[index]","line===expected[index]").replace("existing annotation was not generated from the retained prior inputs","current annotation differs from the exact native generator").replaceAll('AI06-AI07-runtime-checksum-review.json','AI06-AI07-runtime-checksum-after-verification.json').replaceAll("status:'read_only_review'","status:'current_generator_verified'");
fs.writeFileSync(path.join(dir,'AI06-AI07-runtime-checksum-after-verification.mjs'),verify);
console.log(JSON.stringify({changed:changed.map(row=>({file:row.file,replacements:row.replacements,sha256:row.afterSha256})),patchSha256:sha(patch),all14OriginalReversal:true}));
