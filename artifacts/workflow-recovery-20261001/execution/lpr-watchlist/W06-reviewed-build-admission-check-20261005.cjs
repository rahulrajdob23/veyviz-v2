'use strict';
// Pure admission check; the BUILD_ID read is simulated, never a build or runtime approval.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const helper=path.join(__dirname,'W06-runtime-common.cjs'),source=fs.readFileSync(helper,'utf8'),moduleStub={exports:{}},env={W06_RUNTIME_GATE:'ready'},currentBuild='reviewed-current-build';
const scopedFs={...fs,readFileSync:(file,...args)=>path.basename(String(file))==='BUILD_ID'?currentBuild+'\n':fs.readFileSync(file,...args)};
vm.runInNewContext(source,{require:name=>name==='node:fs'?scopedFs:require(name),__dirname,module:moduleStub,process:{env}},{filename:helper});
const c=moduleStub.exports,relative='artifacts/workflow-recovery-20261001/execution/lpr-watchlist/W06-runtime-common.cjs',freeze={planId:c.packet().planId,humanAuthorization:true,tenantSubsetAuthorization:true,scopeProposalSha256:c.scopeProposalSha,reportsFinalFreeze:true,webBuildId:currentBuild,sourcePins:c.pins([relative])},cases=[];
assert.equal(c.admit(freeze,{reportsRequired:true}),true);cases.push('reviewed_BUILD_ID_and_current_source_exact');
for(const [name,patch] of [['missing_build',{webBuildId:undefined}],['empty_build',{webBuildId:' '}],['nonstring_build',{webBuildId:1}],['old_build',{webBuildId:'FGrcIRfyh3CPVyDe0vUP_'}],['wrong_build',{webBuildId:'different-build'}],['source_changed',{sourcePins:{[relative]:'0'.repeat(64)}}],['human_approval_missing',{humanAuthorization:false}],['tenant_approval_missing',{tenantSubsetAuthorization:false}],['scope_changed',{scopeProposalSha256:'0'.repeat(64)}],['reports_not_final',{reportsFinalFreeze:false}]]){assert.throws(()=>c.admit({...freeze,...patch},{reportsRequired:true}));cases.push(name);}
delete env.W06_RUNTIME_GATE;assert.throws(()=>c.admit(freeze));cases.push('root_gate_missing');
const result={passed:true,nativeExit:0,checks:cases,helperSHA256:crypto.createHash('sha256').update(source).digest('hex'),runtimeOwners:0,authCalls:0,fixturesCreated:0,qualification:'Pure admission behavior with simulated BUILD_ID; current actual build still requires root canonical-build receipt and exact freeze.'};
fs.writeFileSync(path.join(__dirname,'W06-reviewed-build-admission-check-20261005.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
