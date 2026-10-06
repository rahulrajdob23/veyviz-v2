'use strict';
// Native submission providers only. No AppModule/poller/dispatch worker is started here.
const assert=require('node:assert/strict');
function native(){require('reflect-metadata');const r=require('../ai-sync/runtime.cjs');return file=>r.product('forensics',file+'.js');}
function processorAdmission(lease){
 assert.equal(process.env.ROOT_P02_EXCLUSIVE_LEASE,'ready');assert.equal(lease.authorizedBy,'root');assert.equal(lease.authorized,true);assert.equal(lease.used,false);assert.equal(lease.dispatchWorkers,0);assert.equal(lease.externalMessages,0);
 assert.equal(process.env.FORENSICS_DISPATCH_TARGET,'processor');assert.equal(process.env.FORENSICS_PROCESSOR_ENABLED,'true');assert.equal(process.env.FORENSICS_ENFORCE_ALLOWED_PROCESSOR_BASE_URLS,'true');
 for(const key of ['FORENSICS_ALLOWED_SOURCE_HOSTS','FORENSICS_ALLOWED_PROCESSOR_BASE_URLS','FORENSICS_PROCESSOR_BASE_URL','FORENSICS_PROCESSOR_CALLBACK_BASE_URL'])assert(process.env[key]?.trim(),'P02 inherited reviewed native processor input:'+key);
 // The native constructor validates source hosts, the exact processor allowlist and HTTPS callback.
 const load=native(),processor=new(load('services/processor-adapter.service').ForensicsProcessorAdapterService)();assert.equal(processor.isEnabled(),true);assert.equal(new URL(processor.buildCallbackUrl()).protocol,'https:');
 return processor;
}
function construct({db,store,dependency,lease}){
 const load=native(),Db=load('persistence/forensics-db.service').ForensicsDbService,Store=load('services/forensics.store').ForensicsStore,Dependency=load('dependencies/forensics-dependency.client').ForensicsDependencyClient;
 assert(db instanceof Db);assert(store instanceof Store);assert(dependency instanceof Dependency);assert.equal(process.env.FORENSICS_DB_NAME,'workflow_analytics_26ad8a1446c443b1aafeb17999870e63');
 const processor=processorAdmission(lease),Outbox=load('orchestrator/forensics-outbox.store').ForensicsDispatchOutboxStore,Facade=load('domains/forensics/forensics-owner.facade').ForensicsOwnerFacade,Purge=load('domains/forensics/forensics-tenant-purge.service').ForensicsTenantPurgeService,AiStore=load('services/ai-inbox.store').AiInboxStore,Domain=load('domains/forensics/forensics.service').ForensicsDomainService;
 const outbox=new Outbox(db,store),facade=new Facade(dependency),purge=new Purge(db),aiStore=new AiStore(db),domain=new Domain(store,processor,outbox,facade,purge,undefined,undefined,undefined,dependency,aiStore);
 const actual=Reflect.getMetadata('design:paramtypes',Domain);for(const[index,Type]of [[0,Store],[1,processor.constructor],[2,Outbox],[3,Facade],[4,Purge],[8,Dependency],[9,AiStore]])assert.equal(actual[index],Type,'P02 actual native Forensics constructor slot:'+index);
 return{domain,store,db,processor,outbox,facade,purge,aiStore,dependency,dispatchWorkers:0,pollers:0};
}
module.exports={construct,processorAdmission};
if(require.main===module){assert.throws(()=>processorAdmission({}));console.log(JSON.stringify({selfCheck:true,nativeOwnersStarted:0,requests:0,codeFlows:0,grants:0,dataWrites:0,acceptance:false}));}
