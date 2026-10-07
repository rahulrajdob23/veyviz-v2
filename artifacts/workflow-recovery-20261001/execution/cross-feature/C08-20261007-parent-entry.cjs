'use strict';
// Invoke the pinned parent and supervisor bodies; only the attachment and invocation paths change.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function checked(ref){assert.match(ref?.sha256??'',/^[a-f0-9]{64}$/);const bytes=fs.readFileSync(path.resolve(root,ref.path));assert.equal(sha(bytes),ref.sha256,ref.path);return JSON.parse(bytes.toString().replace(/^\uFEFF/,''));}
function argument(name){const at=process.argv.indexOf(name);assert(at>=0&&process.argv[at+1],name);return process.argv[at+1];}
function validate(d,launch=false){
 const spec=d.c08ParentInvocation;assert(spec&&spec.kind==='C08-existing-parent-invocation');assert.equal(d.runtimeMode,'business');
 assert.equal(path.dirname(path.resolve(d.runtimeDescriptor.prefix)),__dirname);assert.equal(path.basename(d.runtimeDescriptor.prefix),'C08-20261007-parent01');
 assert.equal(d.runtimeDescriptor.wrapper,'artifacts/workflow-recovery-20261001/execution/cross-feature/C08-20261007-parent-entry.cjs');assert.equal(d.runtimeDescriptor.main,d.runtimeDescriptor.wrapper);
 const original=checked(spec.inheritedDescriptor);assert.equal(original.chain,'C05');assert.equal(original.sourcePins['artifacts/workflow-recovery-20261001/execution/cross-feature/C06-C07-C05-C08-image06-lpr-process.cjs'],'e55c5e803c245ae0ab3905cf14ce487b5c33aa8a25992a993a75b6a1696b0613');
 assert.deepEqual(d.bounds,original.bounds);for(const[name,pin]of Object.entries(original.sourcePins))assert.equal(d.sourcePins[name],pin,'inherited selected source unchanged:'+name);
 for(const[name,pin]of Object.entries(d.sourcePins))assert.equal(sha(fs.readFileSync(path.resolve(root,name))),pin,name);
 for(const part of ['wrapper','launcher','monitor','main'])assert.equal(spec.components[part].path,original.runtimeDescriptor[part]);
 const plan=checked(spec.plan);assert.equal(plan.kind,'C08-attached-workflow-SLO');assert.deepEqual(plan.limits,checked(spec.originalPlan).limits);assert.deepEqual(plan.contracts,checked(spec.originalPlan).contracts);assert.equal(plan.scope,null);
 if(launch){assert.equal(d.authorizedBy,'root');assert(d.rootReviewed&&d.runtimeLaunchReady&&spec.rootReviewed);assert.equal(d.familyAccepted,false);assert.equal(d.used,false);assert.equal(plan.rootReviewed,true);
  const route=checked(spec.routeCauseQualification);assert(route.rootReviewed&&route.routeCauseResolved,'actual route-cause qualification required');assert.deepEqual(route.selectedParentDescriptor,spec.inheritedDescriptor,'qualification must select this exact current parent');
  const closure=checked(spec.latestIndependentCleanup);assert(closure.rootReviewed&&closure.authorizedBy==='root'&&closure.physicalResourcesClosedQualified&&closure.ownerDataClosureQualified&&closure.recordedFinalDataQualified&&closure.readbackCompleted&&closure.independentReadClientsClosed);assert.deepEqual(closure.processes.remainingOwnedPids,[]);
 }
 return d;
}
function source(d,part){
 const ref=d.c08ParentInvocation.components[part];assert(ref&&['wrapper','launcher','monitor'].includes(part));let text=fs.readFileSync(path.resolve(root,ref.path),'utf8');assert.equal(sha(text),ref.sha256,ref.path);
 for(const[from,to,count]of ref.replacements){assert.equal(text.split(from).length-1,count,'exact invocation replacement:'+from);text=text.replaceAll(from,to);}return text;
}
function descriptor(launch){return validate(checked({path:argument('--freeze'),sha256:argument('--freeze-sha')}),launch);}
async function main(){
 const d=descriptor(true);assert.equal(process.env.C08_IMAGE06_ATTACH,'approved');assert.equal(process.env.C06_C07_ATTACH,'approved');
 const selected=d.c08ParentInvocation.components.main;assert.equal(sha(fs.readFileSync(path.resolve(root,selected.path))),selected.sha256);
 const attachmentFile=path.join(__dirname,'C06-C07-C05-C08-image06-attachment.cjs'),original=require(attachmentFile),cached=require.cache[require.resolve(attachmentFile)];
 assert.equal(sha(fs.readFileSync(path.join(__dirname,'C08-20261007-live-parent.cjs'))),'075cddb6fb42110c45d706bf17588a210f7a9ce214ba0b7f795dedc9adc86124');
 cached.exports={...original,run:async parent=>{
  const bound=require('./C08-20261007-live-parent.cjs').bind(parent,d.c08ParentInvocation.plan);
  const names=['C08_IMAGE06_REVIEWED_DESCRIPTOR_PATH','C08_IMAGE06_REVIEWED_DESCRIPTOR_SHA'],before=names.map(name=>process.env[name]);process.env[names[0]]=bound.file;process.env[names[1]]=bound.hash;
  try{return await original.run(parent);}finally{names.forEach((name,i)=>before[i]===undefined?delete process.env[name]:process.env[name]=before[i]);}
 }};
 try{return await require(path.resolve(root,selected.path)).main();}finally{cached.exports=original;}
}
module.exports={validate,source,checked,main};
if(require.main===module){
 if(process.argv[2]==='--emit-source'){const d=descriptor(process.argv.includes('--launch'));process.stdout.write(source(d,argument('--part')));}
 else{assert.equal(process.argv[2],'--execute');const d=descriptor(true);assert.equal(process.env.C01_C02_RUNTIME_LEASE,'exclusive');module._compile(source(d,'wrapper'),__filename);module.exports.main=main;}
}
