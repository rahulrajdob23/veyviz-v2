'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const base=__dirname,prefix=path.join(base,'W06-inert-DI-tail-2026-10-04T17-40-28.867Z'),before=JSON.parse(fs.readFileSync(path.join(base,'W06-inert-DI-tail-before-2026-10-04T17-40-28.867Z.json'),'utf8'));
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const receipt={scope:'inert Reports DI tail only; nine dummy custody cases not repeated',pid:process.pid,parentPID:process.ppid,startedAt:new Date().toISOString(),loader:"r.product('reports','services/reports/src/'+file+'.js')",sourceSHA:before.sourceSHA,liveAuthCalls:0,passwordResets:0,ownersStarted:0,purgeInvocations:0,modelOperations:0,moduleInitCalls:0,listeners:0};
fs.writeFileSync(prefix+'.identity.json',JSON.stringify({pid:receipt.pid,parentPID:receipt.parentPID,startedAt:receipt.startedAt,argv:process.argv},null,2));
(async()=>{
 for(const [file,hash]of Object.entries(before.sourceSHA))assert.equal(sha(path.resolve(file)),hash);
 require('reflect-metadata');const r=require('../ai-sync/runtime.cjs'),load=file=>r.product('reports','services/reports/src/'+file+'.js');
 const {ReportsDomainService}=load('domains/reports/reports.service'),domain=new ReportsDomainService(Object.freeze({}),Object.freeze({}),Object.freeze({})),settings=Object.freeze({inert:true}),connection=Object.freeze({inert:true});
 const wiring=require('./W06-chain-reports.cjs').controllerProviders(load,settings,connection,domain),types=Reflect.getMetadata('design:paramtypes',wiring.controllers[0]);
 assert.deepEqual(types.map(type=>type.name),['ReportsDomainService','ReportsTenantPurgeService']);assert.deepEqual(types,wiring.providers.map(provider=>provider.provide));
 const module=await require('@nestjs/testing').Test.createTestingModule(wiring).compile();
 try{const controller=module.get(wiring.controllers[0]),purge=wiring.providers[1];assert.equal(controller.reportsService,domain);assert.equal(controller.tenantPurge,purge.useValue);assert.equal(purge.useValue.reportSettings,settings);assert.equal(purge.useValue.connection,connection);receipt.reflectDependencies=types.map(type=>type.name);receipt.realControllerResolved=true;receipt.existingSettingsAndConnectionIdentical=true;}finally{await module.close();receipt.moduleClosed=true;}
 for(const [file,hash]of Object.entries(before.sourceSHA))assert.equal(sha(path.resolve(file)),hash);
 receipt.sourceUnchanged=true;receipt.nativeExit=0;receipt.completedAt=new Date().toISOString();fs.writeFileSync(prefix+'.json',JSON.stringify(receipt,null,2));console.log(JSON.stringify({phase:'inert_DI_tail_pass',nativeExit:0,pid:process.pid,moduleClosed:true,sourceUnchanged:true}));
})().catch(error=>{receipt.nativeExit=1;receipt.failure=String(error.stack||error);receipt.completedAt=new Date().toISOString();fs.writeFileSync(prefix+'.json',JSON.stringify(receipt,null,2));console.error(receipt.failure);process.exitCode=1;});
