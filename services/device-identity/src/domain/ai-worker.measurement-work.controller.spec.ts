// Candidate target: services/device-identity/src/domain/ai-worker.measurement-work.controller.spec.ts
import 'reflect-metadata';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {RpcException} from '@nestjs/microservices';
import {AiWorkerController} from './ai-worker.controller';
test('commercial commands require owner authentication and fresh Tenancy proof, with no caller eligibility shortcut',async()=>{
  const before=process.env.MEASUREMENT_PLAN_CONTROL_TOKEN,oldFile=process.env.MEASUREMENT_PLAN_CONTROL_TOKEN_FILE;
  const oldOwner=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
  process.env.MEASUREMENT_PLAN_CONTROL_TOKEN='commercial-controller-fixture';delete process.env.MEASUREMENT_PLAN_CONTROL_TOKEN_FILE;
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN='separate-owner-fixture';
  const calls:unknown[]=[],proofs:unknown[]=[];
  const intent={version:1,authorityEventId:'owner-event',payloadHash:'a'.repeat(64),expectedGeneration:0,
    fence:{tenantId:'tenant-a',planGeneration:1,state:'enabled',sourceOperationId:'operation-a',actorId:'admin-a',
      decision:{version:1,tenantId:'tenant-a',status:'eligible',reason:'plan_includes_ai',planId:'premium',planRevision:1,entitlementRevision:1}}};
  const receipt={install:intent,result:'pending_writer_ack',recordedAt:'2026-11-03T00:00:00.000Z'};
  const controller=new AiWorkerController({} as never,{
    acceptMeasurementPlanControl:async(request:unknown,read:(tenant:string,event:string)=>Promise<unknown>)=>{
      calls.push(request);assert.deepEqual(await read('tenant-a','owner-event'),intent);return receipt;
    },readMeasurementPlanControlAck:async(tenant:string)=>{calls.push(tenant);return {data:null};},
    readMeasurementPlanControlReceipt:async(request:unknown)=>{calls.push(request);return {data:receipt};},
  } as never,{readIntent:async(...scope:unknown[])=>{proofs.push(scope);return intent;}} as never);
  try{
    await assert.rejects(controller.acceptMeasurementPlanControl(intent));
    await assert.rejects(controller.currentMeasurementPlanControl({tenantId:'tenant-a'}));
    await assert.rejects(controller.readMeasurementPlanControlReceipt(intent));
    await assert.rejects(controller.currentMeasurementPlanControl({tenantId:'tenant-a',internalToken:'separate-owner-fixture'}));
    assert.equal(calls.length,0);assert.equal(proofs.length,0);
    assert.deepEqual(await controller.acceptMeasurementPlanControl({...intent,internalToken:'commercial-controller-fixture'}),receipt);
    assert.deepEqual(calls.pop(),intent);assert.deepEqual(proofs,[['tenant-a','owner-event']]);
    assert.deepEqual(await controller.readMeasurementPlanControlReceipt({...intent,internalToken:'commercial-controller-fixture'}),{data:receipt});
    assert.deepEqual(calls.pop(),intent);assert.equal(proofs.length,1,'committed receipt recovery must not require new acceptance proof');
    await assert.rejects(controller.currentMeasurementPlanControl({tenantId:'tenant-a',eligible:true,internalToken:'commercial-controller-fixture'}));
    assert.equal(calls.length,0);
    assert.deepEqual(await controller.currentMeasurementPlanControl({tenantId:'tenant-a',internalToken:'commercial-controller-fixture'}),{data:null});
    assert.equal(calls.pop(),'tenant-a');
    const unavailable=new AiWorkerController({} as never);
    await assert.rejects(unavailable.acceptMeasurementPlanControl({...intent,internalToken:'commercial-controller-fixture'}));
  }finally{
    if(before===undefined)delete process.env.MEASUREMENT_PLAN_CONTROL_TOKEN;else process.env.MEASUREMENT_PLAN_CONTROL_TOKEN=before;
    if(oldFile===undefined)delete process.env.MEASUREMENT_PLAN_CONTROL_TOKEN_FILE;else process.env.MEASUREMENT_PLAN_CONTROL_TOKEN_FILE=oldFile;
    if(oldOwner===undefined)delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN=oldOwner;
  }
});
test('new read commands require owner token and strip it; direct finalization always refuses',async()=>{
  const before=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN,oldFile=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN='d1-controller-test-only';delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
  try{
    const calls:any[]=[];const invoke=async(input:unknown)=>{calls.push(input);return {data:{ok:true}};};
    const controller=new AiWorkerController({resolveMeasurementWork:invoke,authorizeLegacyMeasurementWork:invoke,measurementWorkForCamera:invoke} as never,{
      acknowledgeMeasurementWork:invoke,readRuntimeProjectionIntent:async(input:unknown)=>{calls.push(input);return {data:null};},
    } as never);
    for(const method of ['resolveMeasurementWork','authorizeLegacyMeasurementWork','measurementWorkForCamera','readRuntimeProjectionIntent'] as const){
      await assert.rejects(controller[method]({tenantId:'tenant'}),(error:any)=>error instanceof RpcException&&(error.getError() as any).statusCode===401);
      assert.equal(calls.length,0);
      await controller[method]({tenantId:'tenant',internalToken:'d1-controller-test-only'});assert.deepEqual(calls.pop(),{tenantId:'tenant'});
    }
    await assert.rejects(controller.acknowledgeMeasurementWork({tenantId:'tenant'}),(error:any)=>error instanceof RpcException&&(error.getError() as any).statusCode===401);
    await assert.rejects(controller.acknowledgeMeasurementWork({tenantId:'tenant',internalToken:'d1-controller-test-only'}),
      (error:any)=>error instanceof RpcException&&(error.getError() as any).statusCode===409);
    assert.equal(calls.length,0,'valid owner token cannot bypass the ordered worker with one or two caller-supplied ACKs');
    assert.equal((controller as any).transitionMeasurementWork,undefined);
  }finally{if(before===undefined)delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN=before;
    if(oldFile===undefined)delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
});
