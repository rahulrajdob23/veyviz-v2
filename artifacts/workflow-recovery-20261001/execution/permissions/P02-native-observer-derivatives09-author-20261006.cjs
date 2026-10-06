'use strict';
// Author only NEW permissions leaves; no runtime or owner imports. Original190 pins stay frozen.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
function replaceOne(text,before,after){assert.equal(text.split(before).length,2,'one exact derivative seam');return text.replace(before,after);}
function write(name,text){const file=path.join(__dirname,name);fs.writeFileSync(file,text,{flag:'wx'});return file;}
function author(){
 let observer=fs.readFileSync(path.join(__dirname,'P02-native-forensics-boundary-diagnostic08-20261006.cjs'),'utf8');
 observer=replaceOne(observer,"function attach({state,receipt,lease,onState=()=>{}}){",`function observed(original,stage,event){
 assert.equal(typeof original,'function');
 const notify=(outcome,error,command)=>{try{event(stage,outcome,error,command);}catch{}};
 return function(...args){const command=stage==='native-dependency.send'?args[0]:undefined;notify('entered',undefined,command);let result;try{result=Reflect.apply(original,this,args);}catch(error){notify('error',error,command);throw error;}if(result instanceof Promise){result.then(()=>notify('returned',undefined,command),error=>notify('error',error,command));return result;}notify('returned',undefined,command);return result;};
}
function attach({state,receipt,lease,onState=()=>{}}){`);
 const before="const wrapper=function(...args){const command=stage==='native-dependency.send'?args[0]:undefined;event(stage,'entered',undefined,command);try{const result=Reflect.apply(original,this,args);if(result&&typeof result.then==='function')return result.then(value=>{event(stage,'returned',undefined,command);return value;},error=>{event(stage,'error',error,command);throw error;});event(stage,'returned',undefined,command);return result;}catch(error){event(stage,'error',error,command);throw error;}};";
 observer=replaceOne(observer,before,"const wrapper=observed(original,stage,event);");
 observer=replaceOne(observer,"const owner=state.additional.forensics;","const owner=state.additional.forensics;for(const[value,name]of [[owner.domain,'ForensicsDomainService'],[owner.facade,'ForensicsOwnerFacade'],[owner.dependency,'ForensicsDependencyClient'],[owner.processor,'ForensicsProcessorAdapterService'],[owner.store,'ForensicsStore'],[owner.outbox,'ForensicsDispatchOutboxStore']])assert.equal(value?.constructor?.name,name,'actual constructed native target:'+name);");
 observer=replaceOne(observer,"const out={name:","const out={code:typeof error?.code==='string'&&/^[A-Z0-9_]{1,64}$/.test(error.code)?error.code:Number.isSafeInteger(error?.code)?error.code:null,name:");
 observer=replaceOne(observer,"module.exports={attach,errorShape};","module.exports={attach,errorShape,observed};");
 observer=replaceOne(observer,"assert.equal(lease.used,false);","assert.equal(lease.used,true,'original composition consumes lease before native graph construction');");
 write('P02-native-forensics-boundary-diagnostic09-20261006.cjs',observer);
 let parent=fs.readFileSync(path.join(__dirname,'P02-native-private-launch05-20261006.cjs'),'utf8');
 parent=replaceOne(parent,"permissions/P02-native-private-launch05-20261006.cjs'","permissions/P02-native-private-launch06-20261006.cjs'");
 parent=replaceOne(parent,"['--max-old-space-size=128','--require',path.join(__dirname,'P02-native-entry-child-rss-20261006.cjs'),","['--max-old-space-size=128','--require',path.join(__dirname,'P02-native-entry-child-rss-20261006.cjs'),'--require',path.join(__dirname,'P02-native-forensics-observer-preload09-20261006.cjs'),");
 parent=replaceOne(parent,"['--max-old-space-size=512',path.join(__dirname,'P02-native-main04-20261006.cjs'),...args]","['--max-old-space-size=512','--require',path.join(__dirname,'P02-native-forensics-observer-preload09-20261006.cjs'),path.join(__dirname,'P02-native-main04-20261006.cjs'),...args]");
 write('P02-native-private-launch06-20261006.cjs',parent);
 let command=fs.readFileSync(path.join(__dirname,'P02-native-ready07-command08-20261006.ps1'),'utf8');
 command=replaceOne(command,'P02-native-launch-ready07-20261006.json','P02-native-launch-ready08-20261006.json');command=replaceOne(command,'P02-native-private-launch05-20261006.cjs','P02-native-private-launch06-20261006.cjs');command=replaceOne(command,'permissions\\P02-native-07-main','permissions\\P02-native-08-main');
 write('P02-native-ready08-command09-20261006.ps1',command);
 return{authoredNewLeaves:3,originalLeavesChanged:0,nativeImports:0,owners:0,requests:0,authFlows:0,backendWrites:0};
}
module.exports={author};if(require.main===module){assert(process.argv.includes('--author-new-only'));console.log(JSON.stringify(author()));}
