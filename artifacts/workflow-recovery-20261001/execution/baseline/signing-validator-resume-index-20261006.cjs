'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const base=__dirname,d=path.join(base,'signing-validator-readback-20261006T051448131Z-ccc5c4b32dbf489583a0e41e65381583');
const pin=p=>({path:p,sha256:crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')});
const continuation=JSON.parse(fs.readFileSync(path.join(d,'consumed-continuation.json')));
const nativeBuilds=continuation.jobs.map(job=>({key:job.key,id:job.id,...pin(path.join(d,job.key+'.'+job.id+'.build.json'))}));
assert.equal(nativeBuilds.length,15);
const retainedProofs=[];
for(const file of fs.readdirSync(d).filter(x=>x.endsWith('.proof.result.json'))){
  const proof=JSON.parse(fs.readFileSync(path.join(d,file)));
  if(!proof.verifiedNativeConditions)continue;
  const key=proof.verifiedNativeConditions.key,job=continuation.jobs.find(j=>j.key===key);
  assert.equal(proof.verifiedNativeConditions.buildId,job.id);
  retainedProofs.push({key,id:job.id,result:pin(path.join(d,file)),request:pin(path.join(d,key+'.proof.request.json')),expiresAt:proof.verifiedNativeConditions.security.expiresAt});
}
assert.equal(retainedProofs.length,9);
const missingKeys=continuation.jobs.filter(j=>j.key!=='keycloak'&&!retainedProofs.some(r=>r.key===j.key)).map(j=>j.key);
assert.deepEqual(missingKeys,['forensics-service','haproxy','iam-service','integration-dispatcher','kubectl']);
const index={schema:1,kind:'authenticated-readback-resume-index',originalRecords:38,originalSubmittedIds:15,sourceDirectory:d,sourceContinuation:pin(path.join(d,'consumed-continuation.json')),authenticatedProject:pin(path.join(d,'authenticated-project.json')),nativeBuilds,nativeOrigins:fs.readdirSync(d).filter(x=>/^origin\..+\.json$/.test(x)).map(x=>pin(path.join(d,x))),retainedProofs,missingKeys,executorAdmissionPending:true,submissions:0,remoteObjectWrites:0};
const out=path.join(base,'signing-validator-resume-index-20261006.json');
fs.writeFileSync(out,JSON.stringify(index,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({index:pin(out),retained:9,missingKeys}));
