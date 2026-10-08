'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function checked(ref){assert.match(ref?.sha256??'',/^[a-f0-9]{64}$/);const bytes=fs.readFileSync(path.resolve(root,ref.path));assert.equal(sha(bytes),ref.sha256,ref.path);return JSON.parse(bytes);}
function scope(parent,plan){
 const {graph,receipt,proof,prefix}=parent;assert.equal(plan.rootReviewed,true,'separate ROOT review required');
 assert.equal(path.dirname(path.resolve(prefix)),__dirname);assert.match(path.basename(prefix),/^C08-20261008-parent07-/,'RUN04 cannot attach');
 assert.equal(receipt.independentCold?.code,0);assert.equal(receipt.independentCold?.completed,true);assert(receipt.c06?.completed&&receipt.c07?.completed);
 assert(receipt.c06PredecessorC03?.visitId&&proof?.recording?.id);assert.equal(typeof graph.stopC08Producers,'function');
 assert.equal(graph.connection.name,graph.fixture.database);assert.match(graph.fixture.database,/^workflow_d21_[a-f0-9]{32}$/);
 const replacement=graph.c08ReplacementLpr;assert(replacement&&replacement.pid===receipt.c07.restart.newPID);assert.notEqual(replacement.pid,receipt.c07.restart.oldPID);
 const owner=receipt.c07LprProcesses.find(x=>x.pid===replacement.pid);assert(owner&&!owner.closed&&owner.database===graph.fixture.database&&owner.port===graph.lpr.port);
 const native=owner.ready?.nativeBinding;assert(native,'current replacement child must provide actual signed-image binding IPC');
 assert.equal(native.imageRef,plan.imageBoundSource.imageRef);assert.equal(native.sourceCommit,plan.imageBoundSource.sourceCommit);
 assert.equal(native.extraction.sha256,plan.imageBoundSource.extraction.sha256);assert.equal(native.nativeConsumedBytePins[plan.imageBoundSource.nativeAuthority.path],plan.imageBoundSource.nativeAuthority.sha256);
 assert(receipt.auth.some(x=>x.sub===graph.human.sub&&x.sessionFromNativeCallback===true));
 return{database:graph.fixture.database,tenantId:graph.fixture.scope.tenantId,cameraId:graph.fixture.camera.id,actorId:graph.human.sub};
}
function bind(parent,review){
 const plan=checked(review);assert.equal(plan.runtimeLaunchReady,false,'template is reviewed for a separate parent, not a launch descriptor');
 const actualScope=scope(parent,plan);checked(plan.imageBoundSourceProof);
 for(const pin of plan.sourcePins)assert.equal(sha(fs.readFileSync(path.resolve(root,pin.path))),pin.sha256,pin.path);
 for(const ref of [plan.imageBoundSource.extraction,plan.imageBoundSource.security,plan.imageBoundSource.nativeAuthority])assert.equal(sha(fs.readFileSync(path.resolve(root,ref.path))),ref.sha256,ref.path);
 const descriptor={...plan,scope:actualScope,parentBinding:{prefix:parent.prefix,visitId:parent.receipt.c06PredecessorC03.visitId,recordingId:parent.proof.recording.id,currentReplacementLprPid:parent.graph.c08ReplacementLpr.pid,independentColdPassed:true}};
 const file=parent.prefix+'-live-parent-descriptor.json';fs.writeFileSync(file,JSON.stringify(descriptor,null,2)+'\n',{flag:'wx'});return{file,hash:sha(fs.readFileSync(file))};
}
async function run(parent){
 assert.equal(process.env.C01_C02_RUNTIME_LEASE,'exclusive');assert.equal(process.env.C01_C02_ROOT_SUPERVISED,'admitted');
 const review=bind(parent,{path:process.env.C08_LIVE_PARENT_PLAN_PATH,sha256:process.env.C08_LIVE_PARENT_PLAN_SHA});
 const names=['C08_IMAGE06_REVIEWED_DESCRIPTOR_PATH','C08_IMAGE06_REVIEWED_DESCRIPTOR_SHA'],before=names.map(name=>process.env[name]);
 process.env[names[0]]=review.file;process.env[names[1]]=review.hash;
 try{return await require('./C06-C07-C05-C08-image06-attachment.cjs').run(parent);}finally{names.forEach((name,i)=>before[i]===undefined?delete process.env[name]:process.env[name]=before[i]);}
}
module.exports={scope,bind,run,stopForCleanup:input=>require('./C06-C07-C05-C08-image06-attachment.cjs').stopForCleanup(input)};
