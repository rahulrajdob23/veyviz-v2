'use strict';
// Explicit same-container/user continuation from native recorded IDs, never setup replay.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),c=require('../lpr-watchlist/W06-runtime-common.cjs');
function validateSupervision(ack,request){
 assert.equal(ack.admitted,true,'business_supervisor_not_admitted');for(const key of ['pid','parentPid','nonce','mode','freezeSHA','wrapperSHA'])assert.equal(ack[key],request[key],'business_supervisor_'+key+'_mismatch');
 assert.equal(typeof ack.creationDate,'string');assert(Number.isFinite(Date.parse(ack.creationDate)),'business_supervisor_start_missing');assert.equal(ack.argvVerified,true);assert.equal(ack.fourStreamsEstablished,true);assert.equal(ack.actualPty,true);
 assert.deepEqual(ack.bounds,{heapMiB:512,coldHeapMiB:128,hostMinimumMiB:1536,vmMinimumMiB:1536,maximumSeconds:600,sampleSeconds:2,hostAbortMiB:512,hostConsecutiveSamples:2,eachNodeRssMaximumMiB:850,aggregateNodeRssMaximumMiB:1536});assert(ack.hostFreeMiB>=1536&&ack.actualVmFreeMiB>=1536,'business_supervisor_resource_refusal');
 return true;
}
async function supervision({freezePath,freezeSHA,prefix,mode}){
 assert.equal(process.stdin.isTTY,true,'business_supervision_actual_PTY_required');assert(['business','rehearsal'].includes(mode));assert.match(freezeSHA,/^[a-f0-9]{64}$/);assert.equal(c.sha(fs.readFileSync(freezePath)),freezeSHA,'business_supervision_freeze_mismatch');
 const descriptor=JSON.parse(fs.readFileSync(freezePath)).runtimeDescriptor;prefix=path.resolve(prefix);assert.equal(prefix,path.resolve(c.root,descriptor.prefix),'P02 exact descriptor prefix');assert.equal(path.dirname(prefix),path.resolve(__dirname),'business_supervision_scoped_prefix');
 const streams={runnerStdout:prefix+'.runner.stdout.log',runnerStderr:prefix+'.runner.stderr.log'};for(const file of Object.values(streams))fs.writeFileSync(file,'',{flag:'wx'});
 for(const [stream,file]of [[process.stdout,streams.runnerStdout],[process.stderr,streams.runnerStderr]]){const original=stream.write;stream.write=function(chunk,...args){fs.appendFileSync(file,Buffer.isBuffer(chunk)?chunk:String(chunk));return original.call(this,chunk,...args);};}
 const request={mode,pid:process.pid,parentPid:process.ppid,nonce:require('node:crypto').randomUUID(),freezePath:path.resolve(freezePath),freezeSHA,wrapperSHA:c.sha(fs.readFileSync(path.join(__dirname,'P02-native-main04-20261006.cjs'))),stdinTTY:process.stdin.isTTY===true,stdoutTTY:process.stdout.isTTY===true,stderrTTY:process.stderr.isTTY===true,startedAt:new Date().toISOString(),streams};
 fs.writeFileSync(prefix+'.request.json',JSON.stringify(request,null,2)+'\n',{flag:'wx'});process.stdout.write(JSON.stringify({type:'w06_business_progress',phase:'supervision_requested',pid:process.pid,parentPid:process.ppid,mode,actualPty:true})+'\n');
 const deadline=Date.now()+30000;let ack;while(Date.now()<deadline){if(fs.existsSync(prefix+'.ack.json')){ack=JSON.parse(fs.readFileSync(prefix+'.ack.json','utf8').replace(/^\uFEFF/,''));break;}await new Promise(resolve=>setTimeout(resolve,100));}assert(ack,'business_supervision_ACK_timeout');validateSupervision(ack,request);
 process.stdout.write(JSON.stringify({type:'w06_business_progress',phase:'supervision_admitted_before_effects',pid:process.pid,mode,creationDate:ack.creationDate,authOwnersStarted:false})+'\n');return {request,ack,prefix};
}
module.exports={supervision,validateSupervision};
