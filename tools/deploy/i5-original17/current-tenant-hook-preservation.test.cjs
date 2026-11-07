'use strict';
// Source-only identity guards. Existing present-hook image proof stays in the original carrier.
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{createHash}=require('node:crypto');
const source=fs.readFileSync(require('node:path').join(__dirname,'original17-runtime-ledger.mjs'),'utf8');
const start=source.indexOf('function assertTenantHookAbsent('),end=source.indexOf("\nif(phase==='pre')",start);a(start>0&&end>start);
const code=source.slice(start,end),sha=x=>createHash('sha256').update(x).digest('hex');
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const hook='tenant-client-reconcile';
function fixture({legacy=false,present=false}={}){
 const job={kind:'Job',metadata:{name:hook,uid:'original-job'},spec:{fixed:true}};
 const pod={kind:'Pod',metadata:{uid:'original-pod',ownerReferences:[{kind:'Job',name:hook,uid:job.metadata.uid}]},spec:{fixed:true}};
 const before={items:present?[job,pod]:[]},native=Buffer.from(JSON.stringify(before));
 const binding={kind:'i5-current-prerequisite-binding-v1',capture:{workloadsSha256:sha(native)}};
 const state={before:structuredClone(before),native,binding,post:structuredClone(before)};
 const scope=legacy?{}:{currentPrerequisite:binding,currentPrerequisiteSha256:sha(canonical(binding))};
 const context={phase:'post',assert:a,ledgerScope:scope,tenantHookName:hook,createHash,stable:canonical,p:x=>x,json:x=>{a(['pre-workloads.json','post-workloads.json'].includes(x));return x==='pre-workloads.json'?state.before:state.post;},fs:{lstatSync:()=>({isFile:()=>true,isSymbolicLink:()=>false}),readFileSync:x=>{a.equal(x,'current-native-workloads.original.json');return state.native;}},hookMap:()=>new Map([[hook,{}]]),baseHooks:[],candidateHooks:[],eq:(x,y,message)=>a.equal(canonical(x),canonical(y),message)};
 vm.createContext(context);vm.runInContext(code,context);context.assertTenantHookSource=()=>{};return {context,state,scope,after:structuredClone(before)};
}
test('authenticated current absence is an explicit preserved state, not a retained Job',()=>{
 const x=fixture();const receipt=x.context.assertTenantHookExecution(x.after);a.equal(receipt.state,'absent_preserved');a.equal(receipt.retained,false);a.equal(receipt.jobUid,null);a.equal(receipt.writesClaimed,false);a.equal(x.context.recoveredTenantAttempt({metadata:{}},x.after),false);
});
test('legacy still requires its real present tenant Job and Pod',()=>{
 const absent=fixture({legacy:true});a.throws(()=>absent.context.assertTenantHookExecution(absent.after),/native tenant hook missing or duplicate/);
 const present=fixture({legacy:true,present:true});a.equal(present.context.assertTenantHookExecution(present.after).jobUid,'original-job');
 present.after.items=[];a.throws(()=>present.context.assertTenantHookExecution(present.after),/native tenant hook missing or duplicate/);
});
test('current present baseline retains the original UID and disappearance guards',()=>{
 const broken=fixture({present:true});a.equal(broken.context.assertTenantHookExecution(broken.after).jobUid,'original-job');broken.after.items[0].metadata.uid='new-job';a.throws(()=>broken.context.assertTenantHookExecution(broken.after),/native tenant hook owned Pod missing/);
 const x=fixture({present:true});a.equal(x.context.assertTenantHookExecution(x.after).jobUid,'original-job');x.after.items[0].metadata.uid='new-job';x.after.items[1].metadata.ownerReferences[0].uid='new-job';a.throws(()=>x.context.assertTenantHookExecution(x.after),/unexpectedly recreated/);
 const missing=fixture({present:true});a.equal(missing.context.assertTenantHookExecution(missing.after).retained,true);missing.after.items=[];a.throws(()=>missing.context.assertTenantHookExecution(missing.after),/missing or duplicate/);
});
test('valid current absence rejects an orphan on both postcheck and recovery',()=>{
 const x=fixture();a.equal(x.context.assertTenantHookExecution(x.after).state,'absent_preserved');
 x.after.items.push({kind:'Pod',metadata:{ownerReferences:[{kind:'Job',name:hook,uid:'foreign'}]}});
 a.throws(()=>x.context.assertTenantHookExecution(x.after),/absent tenant hook workload appeared/);a.throws(()=>x.context.recoveredTenantAttempt(x.after.items[0],x.after),/absent tenant hook workload appeared/);
});
test('valid current absence rejects suspicious labels and newly created Jobs',()=>{
 for(const item of [{kind:'Pod',metadata:{labels:{'job-name':hook}}},{kind:'Pod',metadata:{labels:{'app.kubernetes.io/name':hook}}},{kind:'Job',metadata:{name:hook}},{kind:'Job',metadata:{name:'other',labels:{'app.kubernetes.io/component':hook}}}]){
  const x=fixture();a.equal(x.context.assertTenantHookExecution(x.after).state,'absent_preserved');x.after.items.push(item);a.throws(()=>x.context.assertTenantHookExecution(x.after),/absent tenant hook workload appeared/);
 }
});
test('a caller boolean, binding drift and native member tamper cannot enable absence',()=>{
 const bool=fixture();bool.scope.currentPrerequisite=true;a.throws(()=>bool.context.assertTenantHookExecution(bool.after),/binding kind changed/);
 const binding=fixture();a.equal(binding.context.assertTenantHookExecution(binding.after).state,'absent_preserved');binding.scope.currentPrerequisiteSha256='0'.repeat(64);a.throws(()=>binding.context.assertTenantHookExecution(binding.after),/binding hash changed/);
 const member=fixture();a.equal(member.context.assertTenantHookExecution(member.after).state,'absent_preserved');member.state.native=Buffer.from('{"items":[]} ');a.throws(()=>member.context.assertTenantHookExecution(member.after),/native capture hash changed/);
});
test('a changed pre-inventory cannot hide behind an authenticated absent producer capture',()=>{
 const x=fixture();a.equal(x.context.assertTenantHookExecution(x.after).state,'absent_preserved');x.state.before.items.push({kind:'Pod',metadata:{labels:{'batch.kubernetes.io/job-name':hook}}});a.throws(()=>x.context.assertTenantHookExecution(x.after),/absent tenant hook workload appeared/);
});


test('recovery cannot hide a transient attempted tenant Job or orphan Pod, or missing post inventory',()=>{
 for(const phase of ['recovery','baseline-post'])for(const item of [{kind:'Job',metadata:{name:hook}},{kind:'Pod',metadata:{ownerReferences:[{kind:'Job',name:hook,uid:'foreign'}]}},null]){
  const x=fixture();x.context.phase=phase;a.equal(x.context.assertTenantHookExecution(x.after).state,'absent_preserved');
  if(item)x.state.post.items.push(item);else x.state.post=undefined;
  a.throws(()=>x.context.assertTenantHookExecution(x.after),item?/absent tenant hook workload appeared/:/tenant hook inventory missing/);
  a.throws(()=>x.context.recoveredTenantAttempt({metadata:{}},x.after),item?/absent tenant hook workload appeared/:/tenant hook inventory missing/);
 }
});
