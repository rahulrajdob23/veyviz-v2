'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),root=path.resolve(__dirname,'../../../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const file=path.join(__dirname,'../cross-feature/C06-C07-C05-image05-packet.json'),bytes=fs.readFileSync(file);assert.equal(sha(bytes),'6449c79e742b94d988e173daa98c7435b6c38b46cb8d2530f4994564fac525f4');
fs.writeFileSync(path.join(__dirname,'policy-audit-candidate-diff-image05-before-physical-pin.json'),bytes,{flag:'wx'});
const p=JSON.parse(bytes);p.policyAudit.source={path:path.join(root,'services/policy-audit/src/policy-audit-runtime.service.ts'),sha256:'c88aaa9e23b2c5f374060e5a460dfe3548f013138b99948ebbd1d485890329ae'};assert.equal(sha(fs.readFileSync(p.policyAudit.source.path)),p.policyAudit.source.sha256);
for(const row of p.files)row.sha256=sha(fs.readFileSync(path.join(root,row.path)));fs.writeFileSync(file,JSON.stringify(p,null,2)+'\n');
