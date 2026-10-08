'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),crypto=require('crypto'),vm=require('vm'),{createRequire}=require('module');
const base=__dirname,prefix='iam-bootstrap-signing-20261008';
const p=JSON.parse(fs.readFileSync(path.join(base,prefix+'-DRAFT.json')));
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const bytes=fs.readFileSync(p.signingConfig.path);assert.equal(sha(bytes),'f9fa3fed45a8d31d19f64a119b5c644e73fd227c3d257276d4f72c677864599b');
const yaml=createRequire(p.repoRoot+'/package.json')('js-yaml'),cfg=yaml.load(bytes.toString());assert.equal(cfg.steps.length,14);
const step=cfg.steps.find(x=>x.id==='write-vulnerability-policy'),code=step.args[step.args.indexOf('-e')+1];
const scanner=cfg.steps.find(x=>x.id==='scan-image-vulnerabilities');assert.equal(scanner.args[scanner.args.indexOf('--fail-on')+1],'critical');
const controls=[];
function record(name,ok){assert(ok,name);controls.push({control:name,passed:true});}
function run(classification,image,date){let written='';const safeFs={writeFileSync:(out,data)=>{assert.equal(out,'/controlled-policy.yml');written=String(data);}};class FixedDate extends Date{constructor(...args){super(...(args.length?args:[date]));}}
 const context={require:name=>{assert.equal(name,'node:fs');return safeFs;},process:{argv:['node',classification,image,'/controlled-policy.yml']},Date:FixedDate,console:{log:()=>{}}};
 vm.runInNewContext(code,context,{timeout:1000});return yaml.load(written);
}
const policy=run('first-party',p.record.imageRef,'2026-10-08T03:00:00Z');
record('actual-first-party-IAM-no-named-acceptances',!policy.ignore||policy.ignore.length===0);
record('actual-canonical-only-fixed-policy',policy['only-fixed']===true);
record('actual-canonical-fail-on-critical',scanner.args.includes('--fail-on')&&scanner.args[scanner.args.indexOf('--fail-on')+1]==='critical');
try{run('mirrored-support','asia-south1-docker.pkg.dev/veyviz-staging/veyviz/mongodb@sha256:'+'0'.repeat(64),'2027-01-01T00:00:00Z');assert.fail('expiry must refuse');}catch(e){record('actual-named-acceptance-expiry-refuses',e.message.includes('vulnerability acceptances expired'));}
record('native-14-security-and-attestation-steps-retained',cfg.steps.length===14&&cfg.steps.some(s=>s.id.includes('verify')&&s.args?.join(' ').includes('verify')));
const result={checkedAt:new Date().toISOString(),pass:true,signingConfigSha256:sha(bytes),controls,exactCanonicalInlinePolicyExecuted:true,controlledFutureDateUsedOnlyForExpiryControl:true,policyWrites:0,cloudCalls:0,signerSubmissions:0,artifactWrites:'receipt only',acceptance:false};
const out=path.join(base,prefix+'-security-check.actual.json');fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({pass:true,controls:controls.length,receipt:out,sha256:sha(fs.readFileSync(out)),submissions:0}));
