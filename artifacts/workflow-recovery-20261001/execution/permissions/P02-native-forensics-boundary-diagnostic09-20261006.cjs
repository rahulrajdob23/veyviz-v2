'use strict';
// Diagnostic custody only: observe genuine native errors, preserve receiver/result/rethrow.
// Loading this leaf imports no owner, opens no resource, and performs no request or write.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../../../..');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
function errorShape(error){
 const out={code:typeof error?.code==='string'&&/^[A-Z0-9_]{1,64}$/.test(error.code)?error.code:Number.isSafeInteger(error?.code)?error.code:null,name:typeof error?.name==='string'?error.name:'non-Error rejection',status:Number.isInteger(error?.status)?error.status:null,statusCode:Number.isInteger(error?.statusCode)?error.statusCode:null};
 if(typeof error?.getStatus==='function'){try{out.httpExceptionStatus=error.getStatus();}catch{out.httpExceptionStatus=null;}}
 // Zod paths/codes identify the schema seam without saving inputs, JWTs, URLs or human labels.
 if(Array.isArray(error?.issues))out.schemaIssues=error.issues.slice(0,16).map(issue=>({path:Array.isArray(issue.path)?issue.path.filter(value=>typeof value==='string'||Number.isInteger(value)).slice(0,10):[],code:typeof issue.code==='string'?issue.code:null}));
 const message=typeof error?.message==='string'?error.message:typeof error==='string'?error:null;
 if(message)out.messageSHA256=sha(message);
 // Only source locations are retained; exception prose and arguments stay out of artifacts.
 out.sourceFrames=String(error?.stack??'').split('\n').flatMap(line=>{const match=line.match(/(?:\(|at )([A-Za-z]:[\\/][^\r\n()]+?\.(?:cjs|mjs|js|ts):\d+:\d+)\)?$/);if(!match)return[];const file=match[1].replaceAll('\\','/');return file.startsWith(root.replaceAll('\\','/')+'/')?[file.slice(root.length+1)]:[];}).slice(0,8);
 if(error&&typeof error==='object'){out.rejectionKeys=Object.keys(error).filter(key=>!/(token|secret|password|cookie|authorization|payload|body|principal|requestedBy)/i.test(key)).slice(0,16);if(error.response&&typeof error.response==='object')out.responseStatusCode=Number.isInteger(error.response.statusCode)?error.response.statusCode:null;}
 return out;
}
function observed(original,stage,event){
 assert.equal(typeof original,'function');
 const notify=(outcome,error,command)=>{try{event(stage,outcome,error,command);}catch{}};
 return function(...args){const command=stage==='native-dependency.send'?args[0]:undefined;notify('entered',undefined,command);let result;try{result=Reflect.apply(original,this,args);}catch(error){notify('error',error,command);throw error;}if(result instanceof Promise){result.then(()=>notify('returned',undefined,command),error=>notify('error',error,command));return result;}notify('returned',undefined,command);return result;};
}
function attach({state,receipt,lease,onState=()=>{}}){
 assert.equal(process.env.ROOT_P02_EXCLUSIVE_LEASE,'ready');assert.equal(lease.authorizedBy,'root');assert.equal(lease.authorized,true);assert.equal(lease.used,true,'original composition consumes lease before native graph construction');
 assert(state.additional?.forensics&&state.http?.gateway);assert(!receipt.p02ForensicsBoundaryDiagnostic,'one diagnostic attachment');
 const artifact=path.join(__dirname,'P02-native-Forensics-boundary-diagnostic-'+Date.now()+'.json'),proof={kind:'P02-actual-native-Forensics-boundary-diagnostic',mode:'observation-only',nativeOwnersUnchanged:true,productResponsesFulfilled:0,extraRequests:0,extraAuthFlows:0,extraGrants:0,extraBackendWrites:0,familyAccepted:false,stages:[],events:[]},restores=[];
 const persist=()=>{fs.writeFileSync(artifact,JSON.stringify(proof,null,2)+'\n');receipt.p02ForensicsBoundaryDiagnostic={path:path.relative(root,artifact).replaceAll('\\','/'),sha256:sha(fs.readFileSync(artifact)),observedErrors:proof.events.filter(event=>event.outcome==='error').length,familyAccepted:false};onState();};
 fs.writeFileSync(artifact,JSON.stringify(proof,null,2)+'\n',{flag:'wx'});
 const allowedCommands=new Set(['iam.allowed_cameras.resolve','watchlist.get','recordings.get','recordings.signed_url','cameras.registry','iam.audit.record','forensics.realtime.publish']);
 const event=(stage,outcome,error,command)=>{try{if(proof.events.length>=96){proof.truncated=true;return;}proof.events.push({stage,outcome,...(allowedCommands.has(command)?{command}:{}),...(outcome==='error'?{error:errorShape(error)}:{})});persist();}catch(captureError){proof.captureFailure={name:captureError.name};receipt.p02ForensicsBoundaryCaptureFailure=true;}};
 function observe(owner,key,stage){assert.equal(typeof owner?.[key],'function','actual native method:'+stage);const original=owner[key],hadOwn=Object.hasOwn(owner,key),descriptor=Object.getOwnPropertyDescriptor(owner,key);const wrapper=observed(original,stage,event);Object.defineProperty(owner,key,{value:wrapper,writable:true,configurable:true});restores.push(()=>{assert.equal(owner[key],wrapper);if(hadOwn)Object.defineProperty(owner,key,descriptor);else delete owner[key];});proof.stages.push(stage);}
 const owner=state.additional.forensics;for(const[value,name]of [[owner.domain,'ForensicsDomainService'],[owner.facade,'ForensicsOwnerFacade'],[owner.dependency,'ForensicsDependencyClient'],[owner.processor,'ForensicsProcessorAdapterService'],[owner.store,'ForensicsStore'],[owner.outbox,'ForensicsDispatchOutboxStore']])assert.equal(value?.constructor?.name,name,'actual constructed native target:'+name);
 for(const[target,key,stage]of [[owner.domain,'startSearch','native-domain.startSearch'],[owner.facade,'hydrateStart','native-facade.hydrateStart'],[owner.dependency,'send','native-dependency.send'],[owner.processor,'assertSourceAllowed','native-processor.assertSourceAllowed'],[owner.processor,'buildCallbackUrl','native-processor.buildCallbackUrl'],[owner.store,'createSearchId','native-store.createSearchId'],[owner.outbox,'persistSearchAndDispatches','native-outbox.persistSearchAndDispatches'],[owner.store,'updateSearch','native-store.updateSearch']])observe(target,key,stage);
 // Locate the already instantiated native provider through this actual Gateway DI graph.
 // No alternate provider, principal, owner or product import is created here.
 const modules=state.http.gateway.container?.getModules();assert(modules&&modules.size<=32);const gateways=[];for(const module of modules.values())for(const provider of module.providers.values()){const value=provider.instance;if(value?.constructor?.name==='ForensicsService'&&typeof value.startSearch==='function')gateways.push(value);}assert.equal(new Set(gateways).size,1,'exact existing Gateway Forensics provider');observe(gateways[0],'startSearch','native-gateway.startSearch');
 persist();return{artifact,proof,detach(){for(const restore of restores.reverse())restore();proof.detached=true;persist();}};
}
module.exports={attach,errorShape,observed};
