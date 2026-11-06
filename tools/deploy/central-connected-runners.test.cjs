'use strict';
// Cloud-only source fixtures, run after the qualification private root has been cleaned.
// These do not run the release or mutate staging.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),cp=require('node:child_process'),crypto=require('node:crypto');
const qualification='tools/deploy/central-connected-qualification.sh',release='tools/deploy/central-connected-release.sh';
const run=(file,args,env)=>cp.spawnSync('bash',[file,...args],{env,encoding:'utf8',timeout:30000});
test('qualification source phase binds the actual checkout and refuses a foreign revision',()=>{
 const root='/run/veyviz-private/capture-central-qualification',out='/workspace/artifacts/central-qualification',id=crypto.randomUUID(),env={...process.env,BUILD_ID:id};
 assert(!fs.existsSync(root)&&!fs.existsSync(out),'fixture_prior_attempt');
 const revision=cp.execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
 try{assert.notEqual(run(qualification,['verify-source','0'.repeat(40)],env).status,0);assert(!fs.existsSync(root));
  assert.equal(run(qualification,['verify-source',revision],env).status,0);assert.equal(fs.readFileSync(root+'/owner','utf8'),id);
 }finally{if(fs.existsSync(root)){assert.equal(fs.readFileSync(root+'/owner','utf8'),id);fs.rmSync(root,{recursive:true});}if(fs.existsSync(out))fs.rmdirSync(out);}
});
test('release refuses missing Cloud identity before any runtime or toolchain call',()=>{
 const r=run(release,[],{...process.env,BUILD_ID:'not-a-build',PROJECT_ID:'veyviz-staging'});assert.notEqual(r.status,0);assert(!fs.existsSync('/run/veyviz-private/capture-central-connected-runtime'));
});
