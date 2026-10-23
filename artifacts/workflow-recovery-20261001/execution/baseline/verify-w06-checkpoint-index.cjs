'use strict';
const fs=require('node:fs'),cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const base='artifacts/workflow-recovery-20261001/execution/baseline/';
const manifest=JSON.parse(fs.readFileSync(base+'checkpoint-w06-followup-manifest.json'));
const staged=cp.execFileSync('git',['-c','core.longpaths=true','diff','--cached','--name-only','-z'],{maxBuffer:8*1024*1024}).toString().split('\0').filter(Boolean);
let verified=0;
for(const file of staged){
  assert(!manifest.held.some(row=>row.path===file));
  const row=manifest.rows.find(row=>row.path===file);
  if(!row){assert.equal(file,base+'checkpoint-w06-followup-manifest.json');continue;}
  const bytes=cp.execFileSync('git',['-c','core.longpaths=true','show',':'+file],{maxBuffer:48*1024*1024});
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),row.sha256);
  verified++;
}
assert(staged.length>0);
console.log(JSON.stringify({staged:staged.length,verifiedBytes:verified,heldExcluded:manifest.held.length}));
